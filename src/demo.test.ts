import { describe, expect, it, vi } from 'vitest';
import content from '../content/cat.json';
import { contentErrors, type Content } from '../schemas/content.ts';
import { advanceDemo, currentBeat, DEMO_DT, DEMO_FPS, IDLE_SECONDS, newDemo, runDemo, scriptBeats, stepDemo } from './demo.ts';
import { cellCentre, newGame } from './game.ts';
import { STRUCTURE } from '../schemas/content.ts';

const c = content as Content;
const rng = () => 0.5;

describe('the demo script', () => {
  it('has collect, visit and idle beats in order', () => {
    const beats = scriptBeats(c);
    expect(beats.map((b) => b.kind)).toEqual(['collect', 'collect', 'visit', 'idle']);
    expect(beats.every((b) => !b.done)).toBe(true);
  });

  it('starts at the first beat with a fresh game', () => {
    const d = newDemo(c, rng);
    expect(currentBeat(d)?.kind).toBe('collect');
    expect(d.time).toBe(0);
    expect(d.finished).toBe(false);
    expect(d.game.mood).toBe(3);
  });
});

describe('stepping the demo', () => {
  it('advances time by one frame each step', () => {
    const d = newDemo(c, rng);
    stepDemo(d);
    expect(d.time).toBeCloseTo(DEMO_DT, 10);
    stepDemo(d);
    expect(d.time).toBeCloseTo(2 * DEMO_DT, 10);
  });

  it('walks the cat toward the first quest target', () => {
    const d = newDemo(c, rng);
    const start = { ...d.game.cat };
    for (let i = 0; i < 30; i++) stepDemo(d);
    const moved = Math.hypot(d.game.cat.x - start.x, d.game.cat.z - start.z);
    expect(moved).toBeGreaterThan(0.5);
  });

  it('stops stepping once the script is finished', () => {
    const d = newDemo(c, rng);
    d.finished = true;
    const before = d.time;
    expect(stepDemo(d)).toEqual([]);
    expect(d.time).toBe(before);
  });

  it('pauses in the idle beat for IDLE_SECONDS even when global demo time is past 28s', () => {
    const d = newDemo(c, rng);
    for (let i = 0; i < d.beats.length - 1; i++) d.beats[i].done = true;
    d.beatIndex = d.beats.length - 1;
    d.beatTime = 0;
    d.time = 30;
    const startCat = { ...d.game.cat };
    const idleFrames = IDLE_SECONDS * DEMO_FPS;

    for (let i = 0; i < idleFrames - 1; i++) {
      stepDemo(d);
      expect(currentBeat(d)?.kind).toBe('idle');
      expect(d.finished).toBe(false);
    }
    expect(d.beatTime).toBeCloseTo(IDLE_SECONDS - DEMO_DT, 6);
    expect(Math.hypot(d.game.cat.x - startCat.x, d.game.cat.z - startCat.z)).toBeLessThan(0.05);

    stepDemo(d);
    expect(d.finished).toBe(true);
    expect(d.beats.every((b) => b.done)).toBe(true);
    expect(d.beatTime).toBe(0);
    expect(d.time).toBeCloseTo(30 + IDLE_SECONDS, 6);
  });

  it('uses the demo rng rather than Math.random when touching finishes a quest', () => {
    const randomSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be called in deterministic demo mode');
    });
    try {
      const d = newDemo(c, () => 0.25);
      // Force the active visit quest target under the cat so touch() completes a quest and calls refill(g, rng).
      const place = d.game.things.find((t) => t.kind === 'place')!;
      const visitQuest = d.game.content.quests.find((q) => q.goal.type === 'visit')!;
      d.game.active = [{ id: visitQuest.id, progress: 0 }];
      d.game.cat = { ...place.pos };
      d.physics.cat.position.set(place.pos.x, d.physics.cat.position.y, place.pos.z);
      d.beatIndex = d.beats.length - 1;
      const evs = stepDemo(d);
      expect(evs.some((e) => e.kind === 'quest')).toBe(true);
      expect(randomSpy).not.toHaveBeenCalled();
    } finally {
      randomSpy.mockRestore();
    }
  });
});

describe('fixed-timestep demo accumulator', () => {
  function runAtHz(hz: number, seconds: number) {
    const d = newDemo(c, rng);
    let acc = 0;
    let totalSteps = 0;
    const events: string[] = [];
    const frames = hz * seconds;
    for (let i = 0; i < frames; i++) {
      const res = advanceDemo(d, acc, 1 / hz);
      acc = res.accumulator;
      totalSteps += res.steps;
      for (const e of res.events) events.push(e.kind);
    }
    return { d, acc, totalSteps, events };
  }

  it('advances at identical speed on 30Hz, 60Hz, and 120Hz displays', () => {
    const r30 = runAtHz(30, 1);
    const r60 = runAtHz(60, 1);
    const r120 = runAtHz(120, 1);
    expect(r30.totalSteps).toBe(30);
    expect(r60.totalSteps).toBe(30);
    expect(r120.totalSteps).toBe(30);
    expect(r60.d.time).toBeCloseTo(r30.d.time, 10);
    expect(r120.d.time).toBeCloseTo(r30.d.time, 10);
    expect(r60.d.game.cat).toEqual(r30.d.game.cat);
    expect(r120.d.game.cat).toEqual(r30.d.game.cat);
    expect(r60.events).toEqual(r30.events);
    expect(r120.events).toEqual(r30.events);
  });

  it('clamps negative and huge dt and clears accumulator when finished', () => {
    const d = newDemo(c, rng);
    const neg = advanceDemo(d, 0, -0.5);
    expect(neg.steps).toBe(0);
    expect(neg.accumulator).toBe(0);

    // A 10s tab-switch spike is clamped to MAX_FRAME_DT (0.05s) instead of jumping 300 frames.
    const spike = advanceDemo(d, 0, 10);
    expect(spike.steps).toBe(1);
    expect(d.time).toBeCloseTo(DEMO_DT, 10);

    d.finished = true;
    const done = advanceDemo(d, 0.02, DEMO_DT);
    expect(done).toEqual({ accumulator: 0, steps: 0, events: [] });
  });
});

describe('running the whole demo headless', () => {
  it('completes within the time budget and fires pickup events', { timeout: 30000 }, () => {
    const { state, events } = runDemo(c, 120, rng);
    expect(state.finished).toBe(true);
    const kinds = new Set(events.map((e) => e.kind));
    // The cat should pick up at least one liked item (purr/pickup) on the way.
    expect(kinds.has('purr') || kinds.has('pickup')).toBe(true);
  });

  it('is deterministic: two runs with the same rng produce the same events', { timeout: 60000 }, () => {
    const a = runDemo(c, 60, rng);
    const b = runDemo(c, 60, rng);
    expect(a.events.map((e) => e.kind)).toEqual(b.events.map((e) => e.kind));
    expect(a.state.game.cat).toEqual(b.state.game.cat);
  });

  it('finishes every beat, including the idle', { timeout: 60000 }, () => {
    const { state } = runDemo(c, 180, rng);
    expect(state.beats.every((b) => b.done)).toBe(true);
    expect(state.beatIndex).toBe(state.beats.length);
  });
});

describe('the demo hook contract', () => {
  it('the shipped content passes its validator (the demo uses the real content)', () => {
    expect(contentErrors(c)).toEqual([]);
  });

  it('a fresh game from the demo has the same start as a normal game', () => {
    const d = newDemo(c, rng);
    const g = newGame(c, rng);
    expect(d.game.cat).toEqual(g.cat);
    const start = c.map.findIndex((row) => row.includes(STRUCTURE.start));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(cellCentre(c.map[start].indexOf(STRUCTURE.start), start)).toEqual(d.game.cat);
  });
});
