import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import { contentErrors, STRUCTURE, type Content } from '../schemas/content.ts';
import { newGame, RESPAWN_MS, step, tick, type Game } from './game.ts';
import { pickPrize, segmentCentre, wheelRotation } from './wheel.ts';

const c = content as Content;
// A fixed random source, so quest order is the same every run.
const rng = () => 0.5;

function at(g: Game, x: number, y: number): void {
  g.cat = { x, y };
}

describe('content', () => {
  it('the shipped content passes its validator', () => {
    expect(contentErrors(c)).toEqual([]);
  });

  it('catches a map with a wall-sealed item and a bad row', () => {
    const bad: Content = {
      ...c,
      map: c.map.map((row, i) => (i === 1 ? row.slice(0, -1) : row)),
    };
    expect(contentErrors(bad).join()).toMatch(/columns/);
    // Walling in the four neighbours of the start tile (2,3) leaves everything else out of reach.
    const seal = new Set(['1,3', '3,3', '2,2', '2,4']);
    const sealedMap = c.map.map((row, y) => [...row].map((ch, x) => (seal.has(`${x},${y}`) ? STRUCTURE.wall : ch)).join(''));
    expect(contentErrors({ ...c, map: sealedMap }).join()).toMatch(/cannot be reached/);
  });

  it('catches a quest that asks for something not on the map, and a like-goal on a dislike item', () => {
    const q1: Content = { ...c, quests: [...c.quests.slice(0, 2), { id: 'x', text: 'Find a bath for me.', goal: { type: 'collect', item: 'bath', count: 1 }, reward: 5 }] };
    expect(contentErrors(q1).join()).toMatch(/cats likes|likes/);
    const q2: Content = { ...c, quests: [...c.quests.slice(0, 2), { id: 'y', text: 'Go to the moon today.', goal: { type: 'visit', glyph: 'Z' }, reward: 5 }] };
    expect(contentErrors(q2).join()).toMatch(/no "Z" place/);
  });
});

describe('the cat in town', () => {
  it('starts on the start tile and cannot walk through walls', () => {
    const g = newGame(c, rng);
    expect(g.cat).toEqual({ x: 2, y: 3 });
    at(g, 1, 3); // (0,3) is a wall
    expect(step(g, 'left', 0, rng)).toEqual([]);
    expect(g.cat).toEqual({ x: 1, y: 3 });
  });

  it('a liked item is picked up, cheers the cat up and comes back later', () => {
    const g = newGame(c, rng);
    at(g, 18, 1); // fish at 19,1
    const evs = step(g, 'right', 1000, rng);
    expect(evs.map((e) => e.kind)).toContain('purr');
    expect(g.mood).toBe(4);
    expect(g.tiles[1][19]).toBe(STRUCTURE.grass);
    tick(g, 1000 + RESPAWN_MS - 1);
    expect(g.tiles[1][19]).toBe(STRUCTURE.grass);
    // Standing on the empty tile keeps it empty; once the cat steps off, the fish comes back.
    tick(g, 1000 + RESPAWN_MS);
    expect(g.tiles[1][19]).toBe(STRUCTURE.grass);
    step(g, 'left', 1000 + RESPAWN_MS, rng);
    tick(g, 1000 + RESPAWN_MS);
    expect(g.tiles[1][19]).toBe('F');
  });

  it('a disliked item lowers the mood and stays where it is', () => {
    const g = newGame(c, rng);
    at(g, 18, 2); // bath at 19,2
    const evs = step(g, 'right', 0, rng);
    expect(evs[0].kind).toBe('hiss');
    expect(g.mood).toBe(2);
    expect(g.tiles[2][19]).toBe('B');
  });

  it('mood stays within 0 to 5', () => {
    const g = newGame(c, rng);
    g.mood = 0;
    at(g, 18, 2);
    step(g, 'right', 0, rng);
    expect(g.mood).toBe(0);
  });

  it('stepping on a crate opens it once and stops movement until the wheel is closed', () => {
    const g = newGame(c, rng);
    at(g, 2, 1); // crate at 3,1
    const evs = step(g, 'right', 0, rng);
    expect(evs.map((e) => e.kind)).toEqual(['crate']);
    expect(g.tiles[1][3]).toBe(STRUCTURE.path);
    expect(step(g, 'left', 0, rng)).toEqual([]);
    expect(g.cat).toEqual({ x: 3, y: 1 });
    g.busy = false;
    expect(step(g, 'left', 0, rng)).toEqual([]); // plain grass: moves, no event
    expect(g.cat).toEqual({ x: 2, y: 1 });
  });

  it('visiting the sunny window finishes a visit quest and pays coins', () => {
    const g = newGame(
      { ...c, quests: [{ id: 'sunny_nap', text: 'Have a nap in the sunny window.', goal: { type: 'visit', glyph: 'w' }, reward: 6 }, ...c.quests.slice(0, 2)] },
      rng,
    );
    g.active = [{ id: 'sunny_nap', progress: 0 }];
    at(g, 10, 9); // the window is at 11,9
    const evs = step(g, 'right', 0, rng);
    const quest = evs.find((e) => e.kind === 'quest');
    expect(quest).toMatchObject({ kind: 'quest', coins: 6 });
  });

  it('collecting fish for a quest pays double when the cat is happy', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 2 }];
    g.mood = 4;
    at(g, 3, 7); // fish at 4,7
    const evs = step(g, 'right', 0, rng);
    const quest = evs.find((e) => e.kind === 'quest');
    expect(quest).toMatchObject({ kind: 'quest', coins: 20 });
  });
});

describe('the prize wheel', () => {
  it('picks prizes by weight', () => {
    const prizes = c.prizes;
    const total = prizes.reduce((s, p) => s + p.weight, 0);
    expect(pickPrize(prizes, 0)).toBe(0);
    expect(pickPrize(prizes, (prizes[0].weight - 0.5) / total)).toBe(0);
    expect(pickPrize(prizes, (prizes[0].weight + 0.5) / total)).toBe(1);
    expect(pickPrize(prizes, 0.999999)).toBe(prizes.length - 1);
  });

  it('a wheel stop puts the chosen segment under the top pointer', () => {
    for (let n = 4; n <= 8; n++) {
      for (let i = 0; i < n; i++) {
        const rot = wheelRotation(i, n, 5) % 360;
        const off = (((segmentCentre(i, n) + rot) % 360) + 360) % 360; // distance past the pointer, around the circle
        expect(Math.min(off, 360 - off)).toBeCloseTo(0, 6);
      }
    }
  });
});
