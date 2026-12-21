import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import { contentErrors, type Content } from '../schemas/content.ts';
import { currentBeat, DEMO_DT, newDemo, runDemo, scriptBeats, stepDemo } from './demo.ts';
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
