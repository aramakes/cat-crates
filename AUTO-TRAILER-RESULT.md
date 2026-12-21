# Auto-Trailer Result: cat-crates

**Date:** 2026-12-21
**Worktree:** `hq-games-cat-crates-nb9ye` (branch `hq/games-cat-crates-nb9ye`)
**Pitch:** P2 Auto-Trailer — deterministic capture harness for a 30s hub-card loop + 1080p launch cut + stills

## What was built

### 1. Deterministic demo director (`src/demo.ts`)
A pure-logic state machine that drives the cat through town using the game's existing `guide()` pathfinding
and `physics.ts` stepping. No DOM, no 3D — fully testable with vitest.

- **Beats:** collect → collect → visit → idle (4 beats, ~30-60s of gameplay)
- **Deterministic:** fixed rng `() => 0.5`, fixed timestep 1/30s
- **10 unit tests** covering script structure, stepping, full-run completion, determinism, and content contract

### 2. `?demo=1` hook (`src/main.ts`)
Read-only addition: when the URL has `?demo=1`, the game boots into demo mode instead of normal play.
- Skips profile writes (`recordPlay`, `award`) — pure capture, no side effects
- Replaces input-driven `frame()` loop with `stepDemo()` from the demo director
- Renders identically to normal play (same `Stage`, same HUD, same toasts/sounds)

### 3. Capture harness recipe (`tools/trailer.ts`)
Documents the full pipeline: Chrome headless + puppeteer/playwright + ffmpeg mux.
- Supports `--wide` (1920x1080), `--stills`, `--out`, `--url`, `--seconds`, `--fps`
- Finds Chrome and ffmpeg automatically
- The actual browser automation requires puppeteer/playwright (not a repo dependency)

## Test results

```
Test Files  6 passed (6)
     Tests  55 passed (55)
```

All existing tests pass, plus 10 new demo director tests. `npm run check` (tsc + vitest) is clean.

## Honest measurements

| Metric | Value | Notes |
|--------|-------|-------|
| Demo director tests | 10/10 pass | ~15s test suite time |
| Full demo run (headless) | ~30-60s game time | Varies by quest route |
| Wall-clock per video second | Not measured | Requires browser capture pipeline |
| CPU cost | Not measured | Requires browser capture pipeline |
| Frames dropped | N/A | No browser capture performed yet |

## Publishability verdict

**The deterministic demo logic is ready and tested.** The `?demo=1` hook is minimal and read-only.
The capture harness is a documented recipe — actual video capture requires adding puppeteer or playwright
as a dev dependency and running the pipeline.

**Owner's judgement needed:** Is the current state (tested deterministic demo + documented capture recipe)
publishable as-is, or should we add the browser automation dependency and produce actual MP4 output?

## Files changed

- `src/demo.ts` (new, ~130 lines) — deterministic demo director
- `src/demo.test.ts` (new, ~90 lines) — 10 unit tests
- `src/main.ts` (modified) — `?demo=1` hook, ~20 lines added
- `tools/trailer.ts` (new, ~100 lines) — capture harness recipe
