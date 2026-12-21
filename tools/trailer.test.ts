import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import type { Content } from '../schemas/content.ts';
import { advanceDemo, DEMO_FPS, newDemo } from '../src/demo.ts';
import {
  buildFfmpegArgs,
  clockBootstrapScript,
  demoCompletionError,
  demoStepForFrame,
  findChrome,
  findFfmpeg,
  findOnPath,
  parseArgs,
  stillFrameIndices,
  validFpsValues,
} from './trailer.ts';

const c = content as Content;

const existsFrom = (paths: string[]) => {
  const set = new Set(paths);
  return (p: string) => set.has(p);
};

describe('binary lookup', () => {
  it('finds executables on POSIX PATH and skips empty segments', () => {
    const exists = existsFrom(['/custom/bin/chromium']);
    expect(findOnPath('chromium', { PATH: ':/usr/bin::/custom/bin' }, 'linux', exists)).toBe('/custom/bin/chromium');
    expect(findOnPath('ffmpeg', { PATH: '/usr/bin:/custom/bin' }, 'linux', exists)).toBeNull();
  });

  it('finds executables on Windows PATH using PATHEXT', () => {
    const exists = existsFrom(['C:\\tools\\ffmpeg.EXE']);
    expect(findOnPath('ffmpeg', { PATH: 'C:\\Windows;C:\\tools' }, 'win32', exists)).toBe('C:\\tools\\ffmpeg.EXE');
  });

  it('resolves Chrome from CHROME_BIN, then PATH, then OS defaults', () => {
    const macDefault = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    expect(
      findChrome({
        env: { CHROME_BIN: '/opt/my-chrome', PATH: '/usr/bin' },
        platform: 'darwin',
        exists: existsFrom(['/opt/my-chrome', '/usr/bin/google-chrome', macDefault]),
      }),
    ).toBe('/opt/my-chrome');

    expect(
      findChrome({
        env: { PATH: '/usr/local/bin:/usr/bin' },
        platform: 'linux',
        exists: existsFrom(['/usr/bin/chromium', '/usr/bin/google-chrome-stable']),
      }),
    ).toBe('/usr/bin/google-chrome-stable');

    expect(
      findChrome({
        env: { PATH: '', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' },
        platform: 'win32',
        exists: existsFrom(['C:\\Users\\dev\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe']),
      }),
    ).toBe('C:\\Users\\dev\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe');

    expect(findChrome({ env: { PATH: '' }, platform: 'linux', exists: existsFrom([]) })).toBeNull();
  });

  it('resolves ffmpeg from FFMPEG_BIN, then PATH, then OS defaults', () => {
    expect(
      findFfmpeg({
        env: { FFMPEG_BIN: '/custom/ffmpeg', PATH: '/usr/bin' },
        platform: 'linux',
        exists: existsFrom(['/custom/ffmpeg', '/usr/bin/ffmpeg']),
      }),
    ).toBe('/custom/ffmpeg');

    expect(
      findFfmpeg({
        env: { PATH: '/opt/bin:/usr/bin' },
        platform: 'darwin',
        exists: existsFrom(['/opt/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg']),
      }),
    ).toBe('/opt/bin/ffmpeg');

    expect(
      findFfmpeg({
        env: { PATH: '', HOME: '/Users/dev' },
        platform: 'darwin',
        exists: existsFrom(['/Users/dev/ara/ring-bridge/node_modules/ffmpeg-for-homebridge/ffmpeg']),
      }),
    ).toBe('/Users/dev/ara/ring-bridge/node_modules/ffmpeg-for-homebridge/ffmpeg');

    expect(findFfmpeg({ env: { PATH: '' }, platform: 'win32', exists: existsFrom(['C:\\ffmpeg\\bin\\ffmpeg.exe']) })).toBe('C:\\ffmpeg\\bin\\ffmpeg.exe');
  });
});

describe('trailer CLI helpers', () => {
  it('parses defaults and overrides', () => {
    expect(parseArgs([])).toEqual({
      help: false,
      dryRun: false,
      wide: false,
      stills: false,
      allowIncomplete: false,
      width: 1280,
      height: 720,
      out: 'out/trailer.mp4',
      url: 'http://localhost:5173/?demo=1',
      seconds: 30,
      fps: 30,
      stillCount: 6,
    });

    const opts = parseArgs(['--wide', '--stills', '--count=4', '--seconds=10', '--fps=15', '--url=http://127.0.0.1:4173/?demo=1', '--dry-run', '--allow-incomplete']);
    expect(opts.width).toBe(1920);
    expect(opts.height).toBe(1080);
    expect(opts.out).toBe('out/stills');
    expect(opts.stillCount).toBe(4);
    expect(opts.seconds).toBe(10);
    expect(opts.fps).toBe(15);
    expect(opts.dryRun).toBe(true);
    expect(opts.allowIncomplete).toBe(true);
  });

  it('rejects unknown flags, invalid numeric options, and fps values that do not divide DEMO_FPS', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['--seconds=0'])).toThrow(/Invalid --seconds/);
    expect(() => parseArgs(['--fps=abc'])).toThrow(/Invalid --fps/);
    expect(() => parseArgs(['--fps=24'])).toThrow(/must evenly divide demo tick rate 30/);
    expect(() => parseArgs(['--fps=60'])).toThrow(/must evenly divide demo tick rate 30/);
    expect(() => parseArgs(['--fps=7.5'])).toThrow(/must evenly divide demo tick rate 30/);
    expect(() => parseArgs(['--count=1.5'])).toThrow(/Invalid --count/);
    expect(validFpsValues(DEMO_FPS)).toEqual([1, 2, 3, 5, 6, 10, 15, 30]);
    expect(demoStepForFrame(3, 10, DEMO_FPS)).toBe(9);
  });

  it('steps the injected clock identically at 30fps, 15fps, and 10fps without skipping or duplicating steps', () => {
    function runClockAtFps(fps: number, seconds: number) {
      let nextRaf: ((t: number) => void) | null = null;
      const win: {
        requestAnimationFrame?: (cb: (t: number) => void) => number;
        cancelAnimationFrame?: () => void;
        __trailerReady?: () => boolean;
        __advanceTrailerToStep?: (step: number) => number;
      } = {};
      const perf = { now: () => 999 };
      const doc = { querySelector: () => ({ width: 1280, height: 720 }) };
      new Function('window', 'performance', 'document', clockBootstrapScript(DEMO_FPS))(win, perf, doc);

      const d = newDemo(c, () => 0.5);
      let acc = 0;
      let lastFrame = perf.now();
      let started = false;
      let totalSteps = 0;
      const frame = (t: number) => {
        const dt = Math.max(0, Math.min(0.05, (t - lastFrame) / 1000));
        lastFrame = t;
        const res = advanceDemo(d, acc, started ? dt : 0);
        started = true;
        acc = res.accumulator;
        totalSteps += res.steps;
        nextRaf = frame;
        win.requestAnimationFrame!(frame);
      };
      nextRaf = frame;
      win.requestAnimationFrame!(frame);
      expect(win.__trailerReady!()).toBe(true);
      expect(nextRaf).not.toBeNull();

      const totalFrames = Math.round(seconds * fps);
      for (let i = 0; i <= totalFrames; i++) {
        win.__advanceTrailerToStep!(demoStepForFrame(i, fps, DEMO_FPS));
      }
      return { totalSteps, time: d.time, cat: d.game.cat, acc };
    }

    const r30 = runClockAtFps(30, 2);
    const r15 = runClockAtFps(15, 2);
    const r10 = runClockAtFps(10, 2);
    expect(r30.totalSteps).toBe(60);
    expect(r15.totalSteps).toBe(60);
    expect(r10.totalSteps).toBe(60);
    expect(r15.time).toBeCloseTo(r30.time, 10);
    expect(r10.time).toBeCloseTo(r30.time, 10);
    expect(r15.cat).toEqual(r30.cat);
    expect(r10.cat).toEqual(r30.cat);
    expect(r30.acc).toBeLessThan(1e-9);
  });

  it('reports demo completion errors for missing hooks and unfinished runs', () => {
    expect(demoCompletionError(null, 30)).toMatch(/__catCratesDemo/);
    expect(demoCompletionError({ finished: false, time: 12.5, beatIndex: 1, beatCount: 4 }, 30)).toMatch(/12\.50s, beat 1\/4/);
    expect(demoCompletionError({ finished: true, time: 28.87, beatIndex: 4, beatCount: 4 }, 30)).toBeNull();
  });

  it('picks evenly spaced still frame indices and builds ffmpeg args', () => {
    expect(stillFrameIndices(10, 4)).toEqual([0, 3, 6, 9]);
    expect(stillFrameIndices(3, 8)).toEqual([0, 1, 2]);
    expect(stillFrameIndices(10, 1)).toEqual([0]);
    expect(buildFfmpegArgs(30, 'out/trailer.mp4')).toEqual([
      '-y',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-framerate',
      '30',
      '-i',
      '-',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      'out/trailer.mp4',
    ]);
  });
});
