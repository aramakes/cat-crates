import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import { contentErrors, STRUCTURE, type Content } from '../schemas/content.ts';
import { cellCentre, guide, newGame, questTargets, RESPAWN_MS, tick, touch, type Game, type Thing } from './game.ts';
import { pickPrize, segmentCentre, wheelRotation } from './wheel.ts';

const c = content as Content;
// A fixed random source, so quest order is the same every run.
const rng = () => 0.5;

type Cell = { x: number; y: number };

/** Every map cell holding this character, in reading order. */
function cellsOf(map: string[], ch: string): Cell[] {
  const out: Cell[] = [];
  map.forEach((row, y) => [...row].forEach((c, x) => c === ch && out.push({ x, y })));
  return out;
}

/** The first map cell holding this character (the map must have one). */
function cellOf(map: string[], ch: string): Cell {
  const [first] = cellsOf(map, ch);
  if (!first) throw new Error(`no "${ch}" on the map`);
  return first;
}

/** The cell of the thing that is farthest from a point: a spot the cat is not already touching. */
function farthest(cells: Cell[], from: Cell): Cell {
  return cells.reduce((best, cell) => (Math.hypot(cell.x - from.x, cell.y - from.y) > Math.hypot(best.x - from.x, best.y - from.y) ? cell : best));
}

/** Walking steps from one cell to another, four ways, round the walls (the same rule the quest guide uses). */
function walkSteps(map: string[], from: Cell, to: Cell): number {
  const seen = new Map<string, number>([[`${from.x},${from.y}`, 0]]);
  const queue: Cell[] = [from];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    const d = seen.get(`${cur.x},${cur.y}`)!;
    if (cur.x === to.x && cur.y === to.y) return d;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (ny < 0 || ny >= map.length || nx < 0 || nx >= map[ny].length || map[ny][nx] === STRUCTURE.wall) continue;
      if (seen.has(`${nx},${ny}`)) continue;
      seen.set(`${nx},${ny}`, d + 1);
      queue.push({ x: nx, y: ny });
    }
  }
  return Infinity;
}

/** The thing that sits on map cell (x, y). */
function thingAt(g: Game, cell: Cell): Thing {
  const home = cellCentre(cell.x, cell.y);
  const t = g.things.find((th) => th.home.x === home.x && th.home.z === home.z);
  if (!t) throw new Error(`nothing at ${cell.x},${cell.y}`);
  return t;
}

/** Stand the cat at the middle of a cell and see what she touches. */
function standOn(g: Game, cell: Cell, now = 0): ReturnType<typeof touch> {
  g.cat = cellCentre(cell.x, cell.y);
  return touch(g, now, rng);
}

describe('content', () => {
  it('the shipped content passes its validator', () => {
    expect(contentErrors(c)).toEqual([]);
  });

  it('the shipped town is a neighbourhood, not a single room', () => {
    expect(c.map[0].length).toBeGreaterThanOrEqual(120);
    expect(c.map.length).toBeGreaterThanOrEqual(80);
  });

  it('catches a map with a bad row', () => {
    const bad: Content = { ...c, map: c.map.map((row, i) => (i === 1 ? row.slice(0, -1) : row)) };
    expect(contentErrors(bad).join()).toMatch(/columns/);
  });

  it('catches a map with a sealed-off item', () => {
    // Walling in the four neighbours of the start tile leaves everything else out of reach.
    const s = cellOf(c.map, STRUCTURE.start);
    const seal = new Set([`${s.x - 1},${s.y}`, `${s.x + 1},${s.y}`, `${s.x},${s.y - 1}`, `${s.x},${s.y + 1}`]);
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
    expect(g.cat).toEqual(cellCentre(cellOf(c.map, STRUCTURE.start).x, cellOf(c.map, STRUCTURE.start).y));
  });

  it('builds one thing per item, crate and window on the map', () => {
    const g = newGame(c, rng);
    const plain = [STRUCTURE.grass, STRUCTURE.wall, STRUCTURE.path, STRUCTURE.road, STRUCTURE.start] as string[];
    const expected = [...c.map.join('')].filter((ch) => !plain.includes(ch)).length;
    expect(g.things.length).toBe(expected);
  });

  it('a liked item is picked up, cheers the cat up and comes back later', () => {
    const g = newGame(c, rng);
    const start = cellOf(c.map, STRUCTURE.start);
    const fishCell = farthest(cellsOf(c.map, 'F'), start); // far enough from the start that standing there is one visit
    const fish = thingAt(g, fishCell);
    const evs = standOn(g, fishCell, 1000);
    expect(evs.map((e) => e.kind)).toContain('purr');
    expect(g.mood).toBe(4);
    expect(fish.gone).toBe(true);
    // Still gone before the time is up, and still gone while the cat is standing right by it.
    g.cat = cellCentre(start.x, start.y);
    tick(g, 1000 + RESPAWN_MS - 1);
    expect(fish.gone).toBe(true);
    g.cat = cellCentre(fishCell.x, fishCell.y);
    tick(g, 1000 + RESPAWN_MS);
    expect(fish.gone).toBe(true);
    // Once the cat has stepped away, the fish is back on its spot.
    g.cat = cellCentre(start.x, start.y);
    tick(g, 1000 + RESPAWN_MS);
    expect(fish.gone).toBe(false);
    expect(fish.pos).toEqual(fish.home);
  });

  it('a disliked item lowers the mood and stays where it is, and hisses once per visit', () => {
    const g = newGame(c, rng);
    const start = cellOf(c.map, STRUCTURE.start);
    const bathCell = cellOf(c.map, 'B');
    const bath = thingAt(g, bathCell);
    const first = standOn(g, bathCell);
    expect(first[0].kind).toBe('hiss');
    expect(g.mood).toBe(2);
    expect(standOn(g, bathCell)).toEqual([]); // still standing in it: no second hiss
    expect(bath.gone).toBe(false);
    standOn(g, start); // walk away
    expect(standOn(g, bathCell)[0].kind).toBe('hiss'); // and back again: it counts again
  });

  it('mood stays within 0 to 5', () => {
    const g = newGame(c, rng);
    g.mood = 0;
    standOn(g, cellOf(c.map, 'B'));
    expect(g.mood).toBe(0);
  });

  it('touching a crate opens it once and freezes the cat until the wheel is closed', () => {
    const g = newGame(c, rng);
    const crateCell = cellOf(c.map, STRUCTURE.crate);
    const crate = thingAt(g, crateCell);
    const evs = standOn(g, crateCell);
    expect(evs.map((e) => e.kind)).toEqual(['crate']);
    expect(crate.gone).toBe(true);
    expect(g.busy).toBe(true);
    expect(touch(g, 0, rng)).toEqual([]); // the wheel is open
    g.busy = false;
    expect(standOn(g, crateCell)).toEqual([]); // the crate is gone for good
  });

  it('visiting the sunny window finishes a visit quest and pays coins', () => {
    const g = newGame(
      { ...c, quests: [{ id: 'sunny_nap', text: 'Have a nap in the sunny window.', goal: { type: 'visit', glyph: 'w' }, reward: 6 }, ...c.quests.slice(0, 2)] },
      rng,
    );
    g.active = [{ id: 'sunny_nap', progress: 0 }];
    const evs = standOn(g, cellOf(c.map, STRUCTURE.place));
    expect(evs.find((e) => e.kind === 'quest')).toMatchObject({ kind: 'quest', coins: 6 });
  });

  it('collecting fish for a quest pays double when the cat is happy', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 2 }];
    g.mood = 4;
    const evs = standOn(g, cellOf(c.map, 'F'));
    expect(evs.find((e) => e.kind === 'quest')).toMatchObject({ kind: 'quest', coins: 20 });
  });
});

describe('the quest guide', () => {
  it('leads to the nearest wanted item by walking distance, round the walls', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 0 }];
    const hint = guide(g)!;
    const start = cellOf(c.map, STRUCTURE.start);
    const fishCells = cellsOf(c.map, 'F');
    const nearest = Math.min(...fishCells.map((f) => walkSteps(c.map, start, f)));
    expect(hint.target.id).toBe('fish');
    expect(hint.steps).toBe(nearest);
    expect(hint.steps).toBeLessThan(Infinity);
    expect(Math.hypot(hint.toward.x, hint.toward.z)).toBeCloseTo(1, 6);
  });

  it('skips items that are gone and points at the next one', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 0 }];
    const first = guide(g)!;
    first.target.gone = true;
    const hint = guide(g)!;
    expect(hint.target.id).toBe('fish');
    expect(hint.target).not.toBe(first.target);
    expect(hint.steps).toBeGreaterThanOrEqual(first.steps);
  });

  it('leads to the sunny window for a visit quest', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'sunny_nap', progress: 0 }];
    expect(guide(g)!.target.kind).toBe('place');
  });

  it('aims straight at a target that is only a step or two away', () => {
    const g = newGame(c, rng);
    g.active = [{ id: 'bring_fish', progress: 0 }];
    // A fish with an open cell on its east side: the cat stands there, so the fish is one step to the west.
    const fish = cellsOf(c.map, 'F').find((f) => c.map[f.y][f.x + 1] !== STRUCTURE.wall)!;
    g.cat = cellCentre(fish.x + 1, fish.y);
    const hint = guide(g)!;
    expect(hint.steps).toBe(1);
    expect(hint.toward.x).toBeCloseTo(-1, 6);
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
