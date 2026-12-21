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
- Renders identically to normal play (same `Stage`, same HUD, same toasts/sounds)

### 3. Capture harness (`tools/trailer.ts`, `tools/cdp.ts`)
Drives headless Chrome via CDP over Node's built-in `WebSocket` (no puppeteer/playwright dependency) with a deterministic `rAF`/`performance.now` clock.
- Supports `--wide` (1920x1080), `--stills`, `--count`, `--out`, `--url`, `--seconds`, `--fps`, `--dry-run`
- Cross-platform binary lookup: `CHROME_BIN` / `FFMPEG_BIN` env override → `PATH` lookup → OS install defaults (macOS/Linux/Windows)
- Pipes PNG frames directly to `ffmpeg` (`image2pipe` → H.264 `yuv420p`, `+faststart`) or saves evenly spaced stills
- **7 unit tests** (`tools/trailer.test.ts`) covering binary lookup, CLI parsing, still selection, and ffmpeg args

## Test results

```
Test Files  7 passed (7)
     Tests  66 passed (66)
```

`npm run check` (`tsc --noEmit && vitest run`) and `npm run build` are clean.

## Honest measurements

| Metric | Value | Notes |
|--------|-------|-------|
| Demo + trailer tests | 21/21 pass | 14 demo + 7 trailer helper tests |
| Full demo run (headless) | 28.87s game time | Beats: 16.70s, 19.83s, 26.87s, idle completes at 28.87s |
| Smoke stills capture | 3 PNGs (61–70K) | `1280x720`, `t=0.00s / 1.00s / 1.90s` via headless Chrome |
| Smoke video capture | 83K MP4 | `1280x720`, `1.00s @ 10fps`, H.264 `yuv420p` |

## Publishability verdict

**Ready for review.** Both `?demo=1` refresh-rate determinism and the `idle` beat duration bug are fixed with regression tests, and `tools/trailer.ts` performs real headless Chrome + ffmpeg capture with cross-platform binary resolution.

## Files changed

- `src/demo.ts` — deterministic demo director, per-beat `beatTime`, `rng` propagation, `advanceDemo()` accumulator
- `src/demo.test.ts` — 14 unit tests (incl. idle beat and 30/60/120Hz regression tests)
- `src/main.ts` — `?demo=1` fixed-timestep accumulator, demo-clocked `Stage.update()`, read-only `award()` guard
- `tools/cdp.ts` — minimal CDP WebSocket client and headless Chrome launcher
- `tools/trailer.ts` — cross-platform binary lookup and real CDP stills/MP4 capture harness
- `tools/trailer.test.ts` — 7 unit tests for lookup and CLI helpers
- `vite.config.ts` — include `tools/**/*.test.ts` in vitest
