// Auto-trailer capture harness for cat-crates.
//
// Launches headless Chrome against a served ?demo=1 build, drives a deterministic rAF/performance.now clock
// over the Chrome DevTools Protocol (CDP) using Node's built-in WebSocket (no puppeteer/playwright dependency),
// captures PNG frames via Page.captureScreenshot, and either saves evenly spaced stills or pipes frames to ffmpeg.
//
// Usage:
//   node tools/trailer.ts                    # capture a 30s hub-card loop at 1280x720
//   node tools/trailer.ts --wide             # capture a 1080p 16:9 launch cut
//   node tools/trailer.ts --stills           # capture 6 evenly spaced stills instead of video
//   node tools/trailer.ts --out=out/trailer.mp4
//   node tools/trailer.ts --dry-run          # print capture plan and resolved binaries without launching Chrome
//
// Requirements:
//   - Google Chrome / Chromium (CHROME_BIN, PATH lookup, or standard OS install paths)
//   - ffmpeg for video mode (FFMPEG_BIN, PATH lookup, or standard OS install paths)
//   - The game built and served (npm run build && npx vite preview --port 5173)
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, launchChrome } from './cdp.ts';

const MAX_CLOCK_SLICE_MS = 45; // stay below src/demo.ts MAX_FRAME_DT (50ms) so no sub-step is clipped

export type TrailerOptions = {
  help: boolean;
  dryRun: boolean;
  wide: boolean;
  stills: boolean;
  width: number;
  height: number;
  out: string;
  url: string;
  seconds: number;
  fps: number;
  stillCount: number;
};

export type LookupOptions = {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  exists?: (filePath: string) => boolean;
};

function defaultExists(filePath: string): boolean {
  try {
    accessSync(filePath, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findOnPath(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (filePath: string) => boolean = defaultExists,
): string | null {
  const rawPath = env.PATH ?? env.Path ?? '';
  const sep = platform === 'win32' ? ';' : ':';
  const join = platform === 'win32' ? win32.join : posix.join;
  const exts =
    platform === 'win32'
      ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM')
          .split(';')
          .map((e) => e.trim())
          .filter(Boolean)
      : [''];
  for (const dir of rawPath.split(sep)) {
    const clean = dir.trim();
    if (!clean) continue;
    const names = platform === 'win32' && !exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase())) ? exts.map((e) => name + e) : [name];
    for (const candidateName of names) {
      const candidate = join(clean, candidateName);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

export function findChrome(opts: LookupOptions = {}): string | null {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const exists = opts.exists ?? defaultExists;

  if (env.CHROME_BIN && exists(env.CHROME_BIN)) return env.CHROME_BIN;

  for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    const found = findOnPath(bin, env, platform, exists);
    if (found) return found;
  }

  const fallbacks: string[] = [];
  if (platform === 'darwin') {
    fallbacks.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    );
  } else if (platform === 'linux') {
    fallbacks.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium');
  } else if (platform === 'win32') {
    fallbacks.push('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe');
    if (env.LOCALAPPDATA) fallbacks.push(win32.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  return fallbacks.find((p) => exists(p)) ?? null;
}

export function findFfmpeg(opts: LookupOptions = {}): string | null {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const exists = opts.exists ?? defaultExists;

  if (env.FFMPEG_BIN && exists(env.FFMPEG_BIN)) return env.FFMPEG_BIN;

  const onPath = findOnPath('ffmpeg', env, platform, exists);
  if (onPath) return onPath;

  const fallbacks: string[] = [];
  if (platform === 'darwin') {
    fallbacks.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg');
    if (env.HOME) fallbacks.push(posix.join(env.HOME, 'ara/ring-bridge/node_modules/ffmpeg-for-homebridge/ffmpeg'));
  } else if (platform === 'linux') {
    fallbacks.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/snap/bin/ffmpeg');
  } else if (platform === 'win32') {
    fallbacks.push('C:\\ffmpeg\\bin\\ffmpeg.exe', 'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe');
  }
  return fallbacks.find((p) => exists(p)) ?? null;
}

function parsePositiveNumber(flag: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} value "${raw}": expected a positive number`);
  }
  return value;
}

export function parseArgs(argv: string[]): TrailerOptions {
  if (argv.includes('--help') || argv.includes('-h')) {
    return {
      help: true,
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
    };
  }

  let wide = false;
  let stills = false;
  let dryRun = false;
  let out: string | undefined;
  let url = 'http://localhost:5173/?demo=1';
  let seconds = 30;
  let fps = 30;
  let stillCount = 6;

  for (const arg of argv) {
    if (arg === '--wide') wide = true;
    else if (arg === '--stills') stills = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--out=')) out = arg.slice(6);
    else if (arg.startsWith('--url=')) url = arg.slice(6);
    else if (arg.startsWith('--seconds=')) seconds = parsePositiveNumber('--seconds', arg.slice(10));
    else if (arg.startsWith('--fps=')) fps = parsePositiveNumber('--fps', arg.slice(6));
    else if (arg.startsWith('--count=')) {
      const n = parsePositiveNumber('--count', arg.slice(8));
      if (!Number.isInteger(n)) throw new Error(`Invalid --count value "${arg.slice(8)}": expected a whole number`);
      stillCount = n;
    } else {
      throw new Error(`Unknown option: ${arg} (run with --help for usage)`);
    }
  }

  return {
    help: false,
    dryRun,
    wide,
    stills,
    width: wide ? 1920 : 1280,
    height: wide ? 1080 : 720,
    out: out ?? (stills ? 'out/stills' : 'out/trailer.mp4'),
    url,
    seconds,
    fps,
    stillCount,
  };
}

export function buildFfmpegArgs(fps: number, outPath: string): string[] {
  return ['-y', '-f', 'image2pipe', '-vcodec', 'png', '-framerate', String(fps), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outPath];
}

export function stillFrameIndices(totalFrames: number, count: number): number[] {
  const safeTotal = Math.max(1, totalFrames);
  const safeCount = Math.max(1, Math.min(safeTotal, count));
  if (safeCount === 1) return [0];
  return Array.from({ length: safeCount }, (_, i) => Math.round((i * (safeTotal - 1)) / (safeCount - 1)));
}

function usage(): void {
  console.log(`Auto-trailer capture harness for cat-crates.

Usage:
  node tools/trailer.ts [options]

Options:
  --wide              Capture 1920x1080 16:9 (default: 1280x720)
  --stills            Capture evenly spaced PNG stills instead of video
  --count=<n>         Number of stills in --stills mode (default: 6)
  --out=<path>        Output file path (video) or directory (stills)
  --url=<url>         Game URL (default: http://localhost:5173/?demo=1)
  --seconds=<n>       Capture duration in seconds (default: 30)
  --fps=<n>           Frame rate (default: 30)
  --dry-run           Print the capture plan and resolved binaries without launching Chrome
  --help              Show this help

Environment variables:
  CHROME_BIN          Explicit path to Chrome/Chromium binary
  FFMPEG_BIN          Explicit path to ffmpeg binary
`);
}

function clockBootstrapScript(): string {
  return `(() => {
    let nowMs = 0;
    let nextId = 1;
    const rafQueue = new Map();
    performance.now = () => nowMs;
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };
    const flush = () => {
      const callbacks = [...rafQueue.values()];
      rafQueue.clear();
      for (const cb of callbacks) cb(nowMs);
    };
    window.__trailerReady = () => Boolean(document.querySelector('canvas')) && rafQueue.size > 0;
    window.__advanceTrailerTo = (targetMs) => {
      const target = Math.max(nowMs, Number(targetMs) || 0);
      if (target === nowMs) {
        flush();
        return nowMs;
      }
      while (nowMs < target) {
        nowMs = Math.min(target, nowMs + ${MAX_CLOCK_SLICE_MS});
        flush();
      }
      return nowMs;
    };
  })();`;
}

async function captureWithChrome(chromeBin: string, ffmpegBin: string | null, opts: TrailerOptions): Promise<void> {
  const userDataDir = mkdtempSync(join(tmpdir(), 'cat-crates-trailer-'));
  let chrome: ChildProcess | null = null;
  let cdp: CdpClient | null = null;
  let ffmpeg: ChildProcess | null = null;
  let ffmpegStderr = '';
  const pageErrors: string[] = [];

  try {
    const launched = await launchChrome(chromeBin, opts, userDataDir);
    chrome = launched.proc;

    const targetRes = await fetch(`http://127.0.0.1:${launched.port}/json/new?about:blank`, { method: 'PUT' });
    if (!targetRes.ok) throw new Error(`Failed to open Chrome target tab: HTTP ${targetRes.status}`);
    const target = (await targetRes.json()) as { webSocketDebuggerUrl: string };

    cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    cdp.on('Runtime.exceptionThrown', (params) => {
      const details = (params as { exceptionDetails?: { exception?: { description?: string }; text?: string } })?.exceptionDetails;
      const desc = details?.exception?.description ?? details?.text ?? 'Unknown page error';
      pageErrors.push(desc);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: clockBootstrapScript() });
    await cdp.send('Page.navigate', { url: opts.url });

    const deadline = Date.now() + 20_000;
    let ready = false;
    while (Date.now() < deadline) {
      const evalRes = await cdp.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
        expression: 'Boolean(window.__trailerReady && window.__trailerReady())',
        returnByValue: true,
      });
      if (evalRes.result?.value === true) {
        ready = true;
        break;
      }
      if (pageErrors.length) throw new Error(`Page threw while booting ${opts.url}:\n${pageErrors.join('\n')}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error(`Timed out waiting for ?demo=1 canvas and rAF loop at ${opts.url}. Is the game served?`);

    const totalFrames = Math.max(1, Math.round(opts.seconds * opts.fps));
    const frameMs = 1000 / opts.fps;

    if (opts.stills) {
      const outDir = resolve(opts.out);
      mkdirSync(outDir, { recursive: true });
      const targets = new Set(stillFrameIndices(totalFrames, opts.stillCount));
      let saved = 0;
      for (let i = 0; i < totalFrames; i++) {
        await cdp.send('Runtime.evaluate', { expression: `window.__advanceTrailerTo(${i * frameMs})`, returnByValue: true });
        if (!targets.has(i)) continue;
        const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        saved++;
        const file = join(outDir, `still-${String(saved).padStart(2, '0')}.png`);
        writeFileSync(file, Buffer.from(shot.data, 'base64'));
        console.log(`Saved ${file} (t=${((i * frameMs) / 1000).toFixed(2)}s)`);
      }
      return;
    }

    if (!ffmpegBin) {
      throw new Error('ffmpeg not found. Install ffmpeg on PATH or set FFMPEG_BIN before capturing video.');
    }
    const outFile = resolve(opts.out);
    mkdirSync(dirname(outFile), { recursive: true });
    ffmpeg = spawn(ffmpegBin, buildFfmpegArgs(opts.fps, outFile), { stdio: ['pipe', 'ignore', 'pipe'] });
    ffmpeg.stderr?.on('data', (chunk) => {
      ffmpegStderr += String(chunk);
    });
    const ffmpegExit = once(ffmpeg, 'close') as Promise<[number | null, NodeJS.Signals | null]>;

    for (let i = 0; i < totalFrames; i++) {
      await cdp.send('Runtime.evaluate', { expression: `window.__advanceTrailerTo(${i * frameMs})`, returnByValue: true });
      const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(shot.data, 'base64');
      if (!ffmpeg.stdin!.write(buf)) await once(ffmpeg.stdin!, 'drain');
      if ((i + 1) % Math.max(1, Math.round(opts.fps)) === 0 || i + 1 === totalFrames) {
        console.log(`Captured frame ${i + 1}/${totalFrames} (t=${((i * frameMs) / 1000).toFixed(2)}s)`);
      }
    }

    ffmpeg.stdin!.end();
    const [code] = await ffmpegExit;
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}:\n${ffmpegStderr}`);
    console.log(`Wrote ${outFile}`);
  } finally {
    cdp?.close();
    if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill('SIGTERM');
    if (chrome && chrome.exitCode === null) {
      chrome.kill('SIGTERM');
      await Promise.race([once(chrome, 'exit').catch(() => undefined), new Promise((r) => setTimeout(r, 2_000))]);
      if (chrome.exitCode === null) chrome.kill('SIGKILL');
    }
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    usage();
    return;
  }

  console.log(`Auto-trailer capture plan:`);
  console.log(`  URL:      ${opts.url}`);
  console.log(`  Output:   ${opts.out}`);
  console.log(`  Size:     ${opts.width}x${opts.height}`);
  console.log(`  Duration: ${opts.seconds}s @ ${opts.fps}fps`);
  console.log(`  Mode:     ${opts.stills ? `stills (${opts.stillCount})` : 'video'}`);
  console.log(``);

  const chrome = findChrome();
  const ffmpeg = findFfmpeg();
  console.log(`Chrome:   ${chrome ?? 'NOT FOUND (set CHROME_BIN or install Chrome/Chromium on PATH)'}`);
  console.log(`ffmpeg:   ${ffmpeg ?? 'NOT FOUND (set FFMPEG_BIN or install ffmpeg on PATH)'}`);
  console.log(``);

  if (opts.dryRun) return;
  if (!chrome) throw new Error('Chrome/Chromium not found. Install Chrome on PATH or set CHROME_BIN.');
  if (!opts.stills && !ffmpeg) throw new Error('ffmpeg not found. Install ffmpeg on PATH or set FFMPEG_BIN.');

  await captureWithChrome(chrome, ffmpeg, opts);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
