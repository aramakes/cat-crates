import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import { contentErrors, STRUCTURE, type Content } from '../schemas/content.ts';
import { cellCentre, guide, newGame, questTargets, RESPAWN_MS, tick, touch, type Game, type Thing } from './game.ts';
import { pickPrize, segmentCentre, wheelRotation } from './wheel.ts';

const c = content as Content;
// A fixed random source, so quest order is the same every run.
const rng = () => 0.5;

/** The thing that sits on map cell (x, y). */
function thingAt(g: Game, x: number, y: number): Thing {
  const home = cellCentre(x, y);
  const t = g.things.find((th) => th.home.x === home.x && th.home.z === home.z);
  if (!t) throw new Error(`nothing at ${x},${y}`);
  return t;
}

/** Stand the cat at the middle of cell (x, y) and see what she touches. */
function standOn(g: Game, x: number, y: number, now = 0): ReturnType<typeof touch> {
  g.cat = cellCentre(x, y);
  return touch(g, now, rng);
}

describe('content', () => {
  it('the shipped content passes its validator', () => {
    expect(contentErrors(c)).toEqual([]);
  });

  it('catches a map with a bad row', () => {
    const bad: Content = { ...c, map: c.map.map((row, i) => (i === 1 ? row.slice(0, -1) : row)) };
    expect(contentErrors(bad).join()).toMatch(/columns/);
  });

  it('catches a map with a sealed-off item', () => {
    // Walling in the four neighbours of the start tile (2,3) leaves everything else out of reach.
    const seal = new Set(['1,3', '3,3', '2,2', '2,4']);
    const sealedMap = c.map.map((row, y) => [...row].map((ch, x) => (seal.has(`${x},${y}`) ? STRUCTURE.wall : ch)).join(''));
    expect(contentErrors({ ...c, map: sealedMap }).join()).toMatch(/cannot be reached/);
  });

  it('catches a quest that asks for something not on the map, and a like-goal on a dislike item', () => {
    const q1: Content = { ...c, quests: [...c.quests.slice(0, 2), { id: 'x', text: 'Find a bath for me.', goal: { type: 'collect', item: 'bath', count: 1 }, reward: 5 }] };
    expect(contentErrors(q1).join()).toMatch(/likes/);
    const q2: Content = { ...c, quests: [...c.quests.slice(0, 2), { id: 'y', text: 'Go to the moon today.', goal: { type: 'visit', glyph: 'Z' }, reward: 5 }] };
    expect(contentErrors(q2).join()).toMatch(/no "Z" place/);
  });

  it('catches a wall height that is not a sensible number of metres', () => {
    expect(contentErrors({ ...c, world: { wallHeight: 0 } }).join()).toMatch(/wallHeight/);
    expect(contentErrors({ ...c, world: { wallHeight: 9 } }).join()).toMatch(/wallHeight/);
  });

  it('wants version 2 content', () => {
    expect(contentErrors({ ...c, v: 1 } as unknown as Content).join()).toMatch(/v must be 2/);
  });
});

describe('the cat in town', () => {
  it('starts in the middle of the start cell', () => {
    const g = newGame(c, rng);
    expect(g.cat).toEqual({ x: 2.5, z: 3.5 });
  });

  it('builds one thing per item, crate and window on the map', () => {
    const g = newGame(c, rng);
    const expected = [...c.map.join('')].filter((ch) => ch !== STRUCTURE.grass && ch !== STRUCTURE.wall && ch !== STRUCTURE.path && ch !== STRUCTURE.start).length;
    expect(g.things.length).toBe(expected);
  });

  it('a liked item is picked up, cheers the cat up and comes back later', () => {
    const g = newGame(c, rng);
    const fish = thingAt(g, 19, 1);
    const evs = standOn(g, 19, 1, 1000);
    expect(evs.map((e) => e.kind)).toContain('purr');
    expect(g.mood).toBe(4);
    expect(fish.gone).toBe(true);
    // Still gone before the time is up, and still gone while the cat is standing right by it.
    g.cat = cellCentre(1, 3);
    tick(g, 1000 + RESPAWN_MS - 1);
    expect(fish.gone).toBe(true);
    g.cat = cellCentre(19, 1);
    tick(g, 1000 + RESPAWN_MS);
    expect(fish.gone).toBe(true);
    // Once the cat has stepped away, the fish is back on its spot.
    g.cat = cellCentre(1, 3);
    tick(g, 1000 + RESPAWN_MS);
    expect(fish.gone).toBe(false);
    expect(fish.pos).toEqual(fish.home);
  });

  it('a disliked item lowers the mood and stays where it is, and hisses once per visit', () => {
    const g = newGame(c, rng);
    const bath = thingAt(g, 19, 2);
    const first = standOn(g, 19, 2);
    expect(first[0].kind).toBe('hiss');
    expect(g.mood).toBe(2);
    expect(standOn(g, 19, 2)).toEqual([]); // still standing in it: no second hiss
    expect(bath.gone).toBe(false);
    standOn(g, 17, 2); // walk away
    expect(standOn(g, 19, 2)[0].kind).toBe('hiss'); // and back again: it counts again
  });

  it('mood stays within 0 to 5', () => {
    const g = newGame(c, rng);
    g.mood = 0;
    standOn(g, 19, 2);
    expect(g.mood).toBe(0);
  });

  it('touching a crate opens it once and freezes the cat until the wheel is closed', () => {
    const g = newGame(c, rng);
    const crate = thingAt(g, 3, 1);
    const evs = standOn(g, 3, 1);
    expect(evs.map((e) => e.kind)).toEqual(['crate']);
    expect(crate.gone).toBe(true);
    expect(g.busy).toBe(true);
    expect(touch(g, 0, rng)).toEqual([]); // the wheel is open
    g.busy = false;
    expect(standOn(g, 3, 1)).toEqual([]); // the crate is gone for good
  });

  it('visiting the sunny window finishes a visit quest and pays coins', () => {
    const g = newGame(
      { ...c, quests: [{ id: 'sunny_nap', text: 'Have a nap in the sunny window.', goal: { type: 'visit', glyph: 'w' }, reward: 6 }, ...c.quests.slice(0, 2)] },
      rng,
    );
    g.active = [{ id: 'sunny_nap', progress: 0 }];
    const evs = standOn(g, 11, 9);
    expect(evs.find((e) => e.kind === 'quest')).toMatchObject({ kind: 'quest', coins: 6 });
  });

  it('collecting fish for a quest pays double when the cat is happy', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 2 }];
    g.mood = 4;
    const evs = standOn(g, 4, 7);
    expect(evs.find((e) => e.kind === 'quest')).toMatchObject({ kind: 'quest', coins: 20 });
  });
});

describe('the quest guide', () => {
  it('leads to the nearest wanted item by walking distance, round the walls', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 0 }];
    const hint = guide(g)!;
    // From the start (2,3) the fish at (4,7) is behind the wall along row 5; the way round is through the gap at
    // (5,5): 3 right and 2 down to the gap, then 1 left and 2 down to the fish.
    expect(hint.target).toBe(thingAt(g, 4, 7));
    expect(hint.steps).toBe(8);
    // So the hint points east, towards the gap, not straight south into the wall.
    expect(hint.toward.x).toBeGreaterThan(0.5);
    expect(Math.hypot(hint.toward.x, hint.toward.z)).toBeCloseTo(1, 6);
  });

  it('skips items that are gone and points at the next one', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 0 }];
    thingAt(g, 4, 7).gone = true;
    const hint = guide(g)!;
    expect(hint.target.id).toBe('fish');
    expect(hint.target).not.toBe(thingAt(g, 4, 7));
    expect(hint.steps).toBeGreaterThan(8);
  });

  it('leads to the sunny window for a visit quest', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'sunny_nap', progress: 0 }];
    expect(guide(g)!.target.kind).toBe('place');
  });

  it('aims straight at a target that is only a step or two away', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 0 }];
    g.cat = cellCentre(3, 7); // the fish is in the next cell east
    const hint = guide(g)!;
    expect(hint.steps).toBe(1);
    expect(hint.toward.x).toBeCloseTo(1, 6);
  });

  it('has nothing to say when no quest wants anything', () => {
    const g = newGame(c, rng);
    g.active = [];
    expect(guide(g)).toBeNull();
    expect(questTargets(g)).toEqual([]);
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
