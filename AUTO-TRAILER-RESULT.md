# Auto-Trailer Result: cat-crates

**Date:** 2026-12-21
**Worktree:** `hq-games-cat-crates-nb9ye` (branch `hq/games-cat-crates-nb9ye`)
**Pitch:** P2 Auto-Trailer — deterministic capture harness for a 30s hub-card loop + 1080p launch cut + stills

## What was built

### 1. Deterministic demo director (`src/demo.ts`)
A pure-logic state machine that drives the cat through town using the game's existing `guide()` pathfinding
and `physics.ts` stepping. No DOM, no 3D — fully testable with vitest.

- **Beats:** collect → collect → visit → idle (4 beats; `idle` pauses a full `IDLE_SECONDS = 2` via `beatTime`)
- **Deterministic:** fixed rng `() => 0.5` carried into `touch()` for quest refills, fixed timestep `1/30s`
- **Fixed-timestep accumulator (`advanceDemo`):** keeps playback speed identical across 30Hz/60Hz/120Hz displays
- **14 unit tests** covering script structure, stepping, idle pause timer, rng propagation, accumulator determinism, full-run completion, and content contract

### 2. `?demo=1` hook (`src/main.ts`)
Read-only addition: when the URL has `?demo=1`, the game boots into demo mode instead of normal play.
- Skips profile writes in both `boot()` (`recordPlay`) and `award()` (`getPlayer`/`putPlayer`) — pure capture, no side effects
- Steps the director with `advanceDemo()` using a fixed-timestep accumulator and locks `Stage.update()` time to `demo.time`
- Exposes read-only `window.__catCratesDemo` status getters (`finished`, `time`, `beatIndex`, `beatCount`) for capture completion verification
- Normal boot path loop kickoff (`requestAnimationFrame(frame)` in `boot()` and end of `frame()`) remains intact outside demo mode
- Renders identically to normal play (same `Stage`, same HUD, same toasts/sounds)

### 3. Capture harness (`tools/trailer.ts`, `tools/cdp.ts`, `tools/png.ts`)
Drives headless Chrome via CDP over Node's built-in `WebSocket` (no puppeteer/playwright dependency) with an integer demo-step `rAF`/`performance.now` clock synced to `DEMO_FPS`.
- Supports `--wide` (1920x1080), `--stills`, `--count`, `--out`, `--url`, `--seconds`, `--fps` (exact divisors of `DEMO_FPS`: `1, 2, 3, 5, 6, 10, 15, 30`), `--allow-incomplete`, `--dry-run`
- Cross-platform binary lookup: `CHROME_BIN` / `FFMPEG_BIN` env override → `PATH` lookup → OS install defaults (macOS/Linux/Windows)
- Verifies non-blank PNG frames (full-frame and center 50% region) via zero-dependency `tools/png.ts` in both stills and video mode, and verifies `window.__catCratesDemo.finished === true` in video mode unless `--allow-incomplete` is passed
- Writes video output to a temp sibling `.mp4` and atomically promotes it only after all frames pass, no page errors occurred, `demo.finished` is true, and `ffmpeg` exits 0; aborts/kills `ffmpeg` and cleans up temp files on failure
- Pipes PNG frames directly to `ffmpeg` (`image2pipe` → H.264 `yuv420p`, `+faststart`) or saves evenly spaced stills
- **13 unit tests** (`tools/trailer.test.ts`, `tools/png.test.ts`) covering binary lookup, CLI/fps validation, injected clock determinism across 30/15/10fps, completion checks, PNG filter decoding, and blank/HUD-only frame detection

## Test results

```
Test Files  8 passed (8)
     Tests  72 passed (72)
```

`npm run check` (`tsc --noEmit && vitest run`) and `npm run build` are clean.

## Honest measurements

| Metric | Value | Notes |
|--------|-------|-------|
| Demo + trailer + PNG tests | 27/27 pass | 14 demo + 9 trailer + 4 PNG tests |
| Full demo run (headless) | 28.87s game time | Beats: 16.70s, 19.83s, 26.87s, idle completes at 28.87s |
| Smoke stills capture | 2 PNGs (57–70K) | `1280x720`, `t=0.00s / 1.90s` via headless Chrome (non-blank verified) |
| Smoke video capture | 83K MP4 (`--allow-incomplete`), plus full 30s @ 10fps (300/300 frames) | `1280x720`, H.264 `yuv420p`, non-blank & completion verified |

## Publishability verdict

**Ready for review.** Both `?demo=1` refresh-rate determinism and the `idle` beat duration bug are fixed with regression tests, and `tools/trailer.ts` performs exact demo-step headless Chrome + ffmpeg capture with cross-platform binary resolution, blank-frame rejection, demo-completion verification, and atomic temp-file output.

## Files changed

- `src/demo.ts` — deterministic demo director, per-beat `beatTime`, `rng` propagation, `advanceDemo()` accumulator
- `src/demo.test.ts` — 14 unit tests (incl. idle beat and 30/60/120Hz regression tests)
- `src/main.ts` — `?demo=1` fixed-timestep accumulator, demo-clocked `Stage.update()`, read-only `award()` guard, `window.__catCratesDemo` status getters
- `tools/cdp.ts` — minimal CDP WebSocket client, headless Chrome launcher, and `terminateChild` cleanup helper
- `tools/png.ts` — zero-dependency 8-bit PNG decoder and blank-frame detector (full + center 50% check)
- `tools/png.test.ts` — 4 unit tests across all 5 PNG filter types, transparent/solid, and HUD-only blank frames
- `tools/trailer.ts` — cross-platform binary lookup, integer demo-step clock, fps divisor validation, completion/non-blank gates, atomic MP4 output
- `tools/trailer.test.ts` — 9 unit tests for lookup, CLI/fps validation, injected clock determinism, and completion errors
- `vite.config.ts` — include `tools/**/*.test.ts` in vitest
