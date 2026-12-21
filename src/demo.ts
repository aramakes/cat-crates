// The auto-trailer demo director: a deterministic "best hits" sequence for the trailer capture.
// It drives the cat around town using the same pure rules the game uses (game.ts, physics.ts), so a headless
// browser running ?demo=1 performs the exact same route every time. No DOM, no 3D: the tests run it directly.
//
// The director follows the quest guide (guide() in game.ts) from beat to beat. Each beat is "done" once the
// cat has touched a quest target (a pickup, a visit) or, for the idle beat, after a short pause. The crate
// and prize-wheel moment is a separate scripted overlay in the page, not part of this walking director.
import { guide, newGame, tick, touch, type Ev, type Game } from './game.ts';
import { buildPhysics, drive, stepPhysics, syncRolling, type Physics } from './physics.ts';
import type { Content } from '../schemas/content.ts';

export const DEMO_FPS = 30;
export const DEMO_DT = 1 / DEMO_FPS;
export const IDLE_SECONDS = 2;
export const MAX_FRAME_DT = 0.05;
export const MAX_CATCHUP_STEPS = Math.ceil(MAX_FRAME_DT / DEMO_DT) + 1;
const TIME_EPS = 1e-9;

/** One beat of the scripted sequence. `kind` says what the beat is for. */
export type Beat = {
  kind: 'collect' | 'visit' | 'idle';
  label: string;
  done: boolean;
};

export type DemoState = {
  game: Game;
  physics: Physics;
  beats: Beat[];
  beatIndex: number;
  beatTime: number; // seconds spent in the current beat
  time: number; // seconds since the demo started
  events: Ev[]; // events fired since the last poll (the page shows toasts, sounds)
  finished: boolean;
  rng: () => number; // deterministic RNG carried through quest refills
};

/** The scripted beats, in order. Follow the quest guide; idle at the end for the closing shot. */
export function scriptBeats(_content: Content): Beat[] {
  return [
    { kind: 'collect', label: 'Round up the fish', done: false },
    { kind: 'collect', label: 'A ball of yarn', done: false },
    { kind: 'visit', label: 'A nap in the sunny window', done: false },
    { kind: 'idle', label: 'Happy cat, full purse', done: false },
  ];
}

export function newDemo(content: Content, rng: () => number = () => 0.5): DemoState {
  const game = newGame(content, rng);
  const physics = buildPhysics(game, content);
  return {
    game,
    physics,
    beats: scriptBeats(content),
    beatIndex: 0,
    beatTime: 0,
    time: 0,
    events: [],
    finished: false,
    rng,
  };
}

function finishBeat(d: DemoState, beat: Beat): void {
  beat.done = true;
  d.beatIndex++;
  d.beatTime = 0;
}

/** The beat the director is working on right now, or null when the script is done. */
export function currentBeat(d: DemoState): Beat | null {
  return d.beats[d.beatIndex] ?? null;
}

/** Advance the demo by one frame. Returns the events that fired this frame (toasts, sounds, coins). */
export function stepDemo(d: DemoState): Ev[] {
  if (d.finished) return [];
  const beat = currentBeat(d);
  d.events = [];
  const nowMs = d.time * 1000;

  if (beat && !beat.done) {
    if (beat.kind === 'idle') {
      // Just stand still for a couple of seconds so the final shot breathes.
      drive(d.physics, { x: 0, z: 0 }, false, d.game.busy);
      stepPhysics(d.physics, DEMO_DT);
      syncRolling(d.physics);
      d.game.cat = { x: d.physics.cat.position.x, z: d.physics.cat.position.z };
      d.events.push(...touch(d.game, nowMs, d.rng));
      tick(d.game, nowMs);
      d.beatTime += DEMO_DT;
      if (d.beatTime + TIME_EPS >= IDLE_SECONDS) finishBeat(d, beat);
    } else {
      // collect / visit: follow the quest guide toward the nearest active target.
      const hint = guide(d.game);
      if (!hint) {
        finishBeat(d, beat);
      } else {
        drive(d.physics, hint.toward, false, d.game.busy);
        stepPhysics(d.physics, DEMO_DT);
        syncRolling(d.physics);
        d.game.cat = { x: d.physics.cat.position.x, z: d.physics.cat.position.z };
        const evs = touch(d.game, nowMs, d.rng);
        d.events.push(...evs);
        tick(d.game, nowMs);
        d.beatTime += DEMO_DT;
        // A beat is done when the guide no longer points at the same target (we met it),
        // or when we fired any event (pickup, quest completion).
        const after = guide(d.game);
        if (evs.length > 0 || !after || after.target.id !== hint.target.id) {
          finishBeat(d, beat);
        }
      }
    }
  }

  d.time += DEMO_DT;
  if (d.beatIndex >= d.beats.length) d.finished = true;
  return d.events;
}

/**
 * Advance the demo with a fixed-timestep accumulator so playback speed matches wall-clock time
 * regardless of display refresh rate (30Hz, 60Hz, 120Hz, etc.).
 */
export function advanceDemo(
  d: DemoState,
  accumulator: number,
  dt: number,
  maxSteps = MAX_CATCHUP_STEPS,
): { accumulator: number; steps: number; events: Ev[] } {
  if (d.finished) return { accumulator: 0, steps: 0, events: [] };
  const clampedDt = Math.max(0, Math.min(MAX_FRAME_DT, dt));
  let acc = accumulator + clampedDt;
  const events: Ev[] = [];
  let steps = 0;
  while (acc + TIME_EPS >= DEMO_DT && steps < maxSteps && !d.finished) {
    events.push(...stepDemo(d));
    acc = Math.max(0, acc - DEMO_DT);
    steps++;
  }
  if (d.finished) acc = 0;
  return { accumulator: acc, steps, events };
}

/** Run the whole demo headless (no rendering) and collect every event. Used by the tests and the capture recipe. */
export function runDemo(content: Content, maxSeconds = 120, rng: () => number = () => 0.5): { state: DemoState; events: Ev[] } {
  const d = newDemo(content, rng);
  const events: Ev[] = [];
  const maxFrames = Math.ceil(maxSeconds / DEMO_DT);
  for (let i = 0; i < maxFrames && !d.finished; i++) {
    events.push(...stepDemo(d));
  }
  return { state: d, events };
}
