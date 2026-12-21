// Auto-trailer capture harness for cat-crates.
//
// This tool drives the game in headless Chrome using the ?demo=1 hook (see src/demo.ts and the demoMode branch
// in src/main.ts), captures frames, and muxes them to MP4 with ffmpeg. The demo director is deterministic
// (fixed rng), so every run produces the same route and the same frames.
//
// Usage:
//   node tools/trailer.ts                    # capture a 30s hub-card loop at 1280x720
//   node tools/trailer.ts --wide             # capture a 1080p 16:9 launch cut
//   node tools/trailer.ts --stills           # capture 5-8 stills instead of video
//   node tools/trailer.ts --out=out/trailer.mp4
//
// Requirements:
//   - Google Chrome at /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
//   - ffmpeg at $FFMPEG_BIN or /usr/local/bin/ffmpeg or /opt/homebrew/bin/ffmpeg
//   - The game built and served (npm run build && npx vite preview, or any static server)
//
// The capture uses Chrome's headless mode with --screenshot for stills, or the DevTools Protocol for frame
// capture. For a full video pipeline, use a tool like puppeteer or playwright to drive Chrome and capture
// frames via Page.captureScreenshot at a fixed frame rate, then mux with ffmpeg.
//
// This script is a recipe/documentation tool. The actual capture requires a browser automation library
// (puppeteer/playwright) which is not a dependency of this repo. The deterministic demo logic is fully
// tested in src/demo.test.ts and can be run headless without a browser via runDemo().
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function findFfmpeg(): string | null {
  const candidates = [
    process.env.FFMPEG_BIN,
    '/usr/local/bin/ffmpeg',
    '/opt/homebrew/bin/ffmpeg',
    '/Users/ara_server/ara/ring-bridge/node_modules/ffmpeg-for-homebridge/ffmpeg',
  ].filter(Boolean) as string[];
  return candidates.find((p) => existsSync(p)) ?? null;
}

function usage(): void {
  console.log(`Auto-trailer capture harness for cat-crates.

Usage:
  node tools/trailer.ts [options]

Options:
  --wide              Capture 1920x1080 16:9 (default: 1280x720)
  --stills            Capture stills instead of video
  --out=<path>        Output file path
  --url=<url>         Game URL (default: http://localhost:5173/?demo=1)
  --seconds=<n>       Capture duration in seconds (default: 30)
  --fps=<n>           Frame rate (default: 30)
  --help              Show this help

The ?demo=1 hook makes the game deterministic: the cat follows a scripted route
through the quest guide, so every capture run produces identical frames.

To actually capture, you need a browser automation library. A typical pipeline:

  1. npm run build && npx vite preview --port 5173
  2. Use puppeteer or playwright to open http://localhost:5173/?demo=1
  3. Capture screenshots at fixed intervals (e.g. every 1/30s of demo time)
  4. Mux with ffmpeg:
       ffmpeg -framerate 30 -i frames/%05d.png -c:v libx264 -pix_fmt yuv420p out.mp4

The deterministic demo logic can also be run without a browser:
  node --experimental-strip-types -e "import('./src/demo.ts').then(m => m.runDemo(...))"
`);
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    usage();
    return;
  }

  const wide = args.includes('--wide');
  const stills = args.includes('--stills');
  const width = wide ? 1920 : 1280;
  const height = wide ? 1080 : 720;

  const outArg = args.find((a) => a.startsWith('--out='));
  const out = outArg ? outArg.slice(6) : stills ? 'out/stills' : 'out/trailer.mp4';

  const urlArg = args.find((a) => a.startsWith('--url='));
  const url = urlArg ? urlArg.slice(6) : 'http://localhost:5173/?demo=1';

  const secArg = args.find((a) => a.startsWith('--seconds='));
  const seconds = secArg ? parseInt(secArg.slice(10), 10) : 30;

  const fpsArg = args.find((a) => a.startsWith('--fps='));
  const fps = fpsArg ? parseInt(fpsArg.slice(6), 10) : 30;

  console.log(`Auto-trailer capture plan:`);
  console.log(`  URL:      ${url}`);
  console.log(`  Output:   ${out}`);
  console.log(`  Size:     ${width}x${height}`);
  console.log(`  Duration: ${seconds}s @ ${fps}fps`);
  console.log(`  Mode:     ${stills ? 'stills' : 'video'}`);
  console.log(``);

  if (!existsSync(CHROME)) {
    console.error(`Chrome not found at ${CHROME}`);
    process.exit(1);
  }
  console.log(`Chrome:   ${CHROME}`);

  const ffmpeg = findFfmpeg();
  if (ffmpeg) {
    console.log(`ffmpeg:   ${ffmpeg}`);
  } else {
    console.log(`ffmpeg:   NOT FOUND (set FFMPEG_BIN or install ffmpeg)`);
  }
  console.log(``);
  console.log(`To capture, use puppeteer/playwright with the ?demo=1 URL above.`);
  console.log(`The demo director is deterministic — see src/demo.ts and src/demo.test.ts.`);
}

main();
