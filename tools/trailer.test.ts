import { describe, expect, it } from 'vitest';
import { buildFfmpegArgs, findChrome, findFfmpeg, findOnPath, parseArgs, stillFrameIndices } from './trailer.ts';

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
      width: 1280,
      height: 720,
      out: 'out/trailer.mp4',
      url: 'http://localhost:5173/?demo=1',
      seconds: 30,
      fps: 30,
      stillCount: 6,
    });

    const opts = parseArgs(['--wide', '--stills', '--count=4', '--seconds=10', '--fps=15', '--url=http://127.0.0.1:4173/?demo=1', '--dry-run']);
    expect(opts.width).toBe(1920);
    expect(opts.height).toBe(1080);
    expect(opts.out).toBe('out/stills');
    expect(opts.stillCount).toBe(4);
    expect(opts.seconds).toBe(10);
    expect(opts.fps).toBe(15);
    expect(opts.dryRun).toBe(true);
  });

  it('rejects unknown flags and invalid numeric options', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['--seconds=0'])).toThrow(/Invalid --seconds/);
    expect(() => parseArgs(['--fps=abc'])).toThrow(/Invalid --fps/);
    expect(() => parseArgs(['--count=1.5'])).toThrow(/Invalid --count/);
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
