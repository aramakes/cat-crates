// The rules of the town: how the cat feels, which quests are running, and what she touches. Plain data and
// functions, no 3D and no physics, so the tests can drive them directly. The physics (physics.ts) moves the cat
// and any rolling yarn and writes their positions here; touch() reports what happened as events, and main.ts
// pays the coins to the shared profile.
import type { Content, Goal, Quest } from '../schemas/content.ts';
import { STRUCTURE } from '../schemas/content.ts';

export type Vec2 = { x: number; z: number };

export const MAX_MOOD = 5;
export const START_MOOD = 3;
// A cat at this mood or above gets double quest coins.
export const HAPPY_MOOD = 4;
export const HAPPY_BONUS = 2;
export const ACTIVE_QUESTS = 3;
// A picked-up item comes back after this long (ms), so the fish quests can always be finished.
export const RESPAWN_MS = 12_000;
// The cat touches a thing when her centre is this close to it (metres; one map cell is one metre).
export const TOUCH_RADIUS = 0.6;

/** Something on the map the cat can meet: an item, a crate or the sunny window. */
export type Thing = {
  kind: 'like' | 'dislike' | 'crate' | 'place';
  id: string; // item id, or 'crate' / 'place'
  glyph: string; // the map character it came from
  home: Vec2; // where it sits on the map (middle of its cell)
  pos: Vec2; // where it is now: rolling yarn moves, everything else stays at home
  gone: boolean; // picked up or opened; crates stay gone, items come back
  goneAt: number; // when a picked-up item comes back (ms)
  near: boolean; // the cat is touching it right now, so one touch counts once
};

export type ActiveQuest = { id: string; progress: number };

export type Game = {
  content: Content;
  w: number;
  h: number;
  things: Thing[];
  cat: Vec2; // where the cat is now (written by the physics each frame)
  mood: number;
  active: ActiveQuest[];
  finished: string[]; // quest ids done in this pass through the pool
  busy: boolean; // true while the prize wheel is open; the cat does not move
};

export type Ev =
  | { kind: 'purr'; text: string }
  | { kind: 'hiss'; text: string }
  | { kind: 'pickup'; text: string }
  | { kind: 'crate' }
  | { kind: 'quest'; text: string; coins: number };

/** Where the cat starts: the middle of the start cell. */
export function startPos(content: Content): Vec2 {
  for (let y = 0; y < content.map.length; y++) {
    const x = content.map[y].indexOf(STRUCTURE.start);
    if (x >= 0) return cellCentre(x, y);
  }
  throw new Error('map has no start tile');
}

export function cellCentre(x: number, y: number): Vec2 {
  return { x: x + 0.5, z: y + 0.5 };
}

export function newGame(content: Content, rng: () => number = Math.random): Game {
  const itemByGlyph = new Map(content.items.map((i) => [i.glyph, i]));
  const things: Thing[] = [];
  content.map.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const home = cellCentre(x, y);
      const item = itemByGlyph.get(ch);
      if (ch === STRUCTURE.crate) things.push(makeThing('crate', 'crate', ch, home));
      else if (ch === STRUCTURE.place) things.push(makeThing('place', 'place', ch, home));
      else if (item) things.push(makeThing(item.kind, item.id, ch, home));
    });
  });
  const g: Game = {
    content,
    w: content.map[0].length,
    h: content.map.length,
    things,
    cat: startPos(content),
    mood: START_MOOD,
    active: [],
    finished: [],
    busy: false,
  };
  refill(g, rng);
  return g;
}

function makeThing(kind: Thing['kind'], id: string, glyph: string, home: Vec2): Thing {
  return { kind, id, glyph, home, pos: { ...home }, gone: false, goneAt: 0, near: false };
}

/**
 * Settle what the cat is touching right now. Each thing counts once per visit: it fires when the cat comes
 * close and again only after she has gone away from it. Returns the events for main.ts to show and pay.
 */
export function touch(g: Game, now: number, rng: () => number = Math.random): Ev[] {
  if (g.busy) return [];
  const evs: Ev[] = [];
  for (const t of g.things) {
    const near = !t.gone && dist(t.pos, g.cat) < TOUCH_RADIUS;
    if (!near) {
      t.near = false;
      continue;
    }
    if (t.near) continue;
    t.near = true;
    evs.push(...meet(g, t, now, rng));
  }
  return evs;
}

function meet(g: Game, t: Thing, now: number, rng: () => number): Ev[] {
  switch (t.kind) {
    case 'crate':
      t.gone = true;
      g.busy = true;
      return [{ kind: 'crate' }];
    case 'place':
      for (const q of g.active) {
        const quest = questById(g, q.id);
        if (quest && quest.goal.type === 'visit' && quest.goal.glyph === t.glyph) q.progress = 1;
      }
      return completeQuests(g, rng);
    case 'like': {
      t.gone = true;
      t.goneAt = now + RESPAWN_MS;
      g.mood = Math.min(MAX_MOOD, g.mood + 1);
      for (const q of g.active) {
        const quest = questById(g, q.id);
        if (quest && quest.goal.type === 'collect' && quest.goal.item === t.id) q.progress = Math.min(quest.goal.count, q.progress + 1);
      }
      const name = itemName(g, t.id);
      return [{ kind: 'purr', text: `Purr! ${name}.` }, { kind: 'pickup', text: name }, ...completeQuests(g, rng)];
    }
    case 'dislike': {
      g.mood = Math.max(0, g.mood - 1);
      return [{ kind: 'hiss', text: `Hsss! Not the ${itemName(g, t.id).toLowerCase()}.` }];
    }
  }
}

/** Bring picked-up items back once their time is up, unless the cat is standing close to them. */
export function tick(g: Game, now: number): void {
  for (const t of g.things) {
    if (t.kind !== 'like' || !t.gone || t.goneAt > now) continue;
    if (dist(t.home, g.cat) < TOUCH_RADIUS) continue;
    t.gone = false;
    t.pos = { ...t.home };
  }
}

/** Things that would move an active quest along right now: items a collect goal wants, places a visit goal names. */
export function questTargets(g: Game): Thing[] {
  const items = new Set<string>();
  const places = new Set<string>();
  for (const a of g.active) {
    const q = questById(g, a.id);
    if (!q) continue;
    if (q.goal.type === 'collect') items.add(q.goal.item);
    else places.add(q.goal.glyph);
  }
  return g.things.filter((t) => !t.gone && ((t.kind === 'like' && items.has(t.id)) || (t.kind === 'place' && places.has(t.glyph))));
}

export type Guide = { target: Thing; toward: Vec2; steps: number };

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
// The hint aims this many cells along the walking route, so it bends round corners instead of pointing into walls.
const LOOKAHEAD = 2;

/**
 * Which way to walk for the closest quest target, by walking distance through the town (not as the crow flies).
 * toward is a unit vector in the ground plane; steps is the route length in cells. Null when nothing is wanted or
 * nothing wanted can be reached.
 */
export function guide(g: Game): Guide | null {
  const targets = questTargets(g);
  if (!targets.length) return null;
  const map = g.content.map;
  const key = (x: number, y: number) => y * g.w + x;
  const cellOf = (p: Vec2) => key(Math.floor(p.x), Math.floor(p.z));

  // Breadth-first search over the open cells, from the cat outwards.
  const start = cellOf(g.cat);
  const parent = new Map<number, number>([[start, -1]]);
  const dist = new Map<number, number>([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i];
    const x = k % g.w;
    const y = Math.floor(k / g.w);
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h || map[ny][nx] === STRUCTURE.wall) continue;
      const nk = key(nx, ny);
      if (dist.has(nk)) continue;
      dist.set(nk, dist.get(k)! + 1);
      parent.set(nk, k);
      queue.push(nk);
    }
  }

  let best: Thing | null = null;
  let bestSteps = Infinity;
  for (const t of targets) {
    const d = dist.get(cellOf(t.pos));
    if (d !== undefined && d < bestSteps) {
      best = t;
      bestSteps = d;
    }
  }
  if (!best) return null;

  // Walk the route back from the target, then aim LOOKAHEAD cells along it (or at the target when it is that close).
  const route: number[] = [];
  for (let k = cellOf(best.pos); k !== -1; k = parent.get(k)!) route.push(k);
  route.reverse(); // route[0] is the cat's own cell
  const aim = route.length - 1 <= LOOKAHEAD ? best.pos : cellCentre(route[LOOKAHEAD] % g.w, Math.floor(route[LOOKAHEAD] / g.w));
  const dx = aim.x - g.cat.x;
  const dz = aim.z - g.cat.z;
  const len = Math.hypot(dx, dz) || 1;
  return { target: best, toward: { x: dx / len, z: dz / len }, steps: bestSteps };
}

/** Coins are paid by main.ts from the events; this only settles quests and deals the next ones. */
function completeQuests(g: Game, rng: () => number): Ev[] {
  const evs: Ev[] = [];
  const done = g.active.filter((q) => {
    const quest = questById(g, q.id);
    return quest !== undefined && questDone(quest, q.progress);
  });
  for (const q of done) {
    const quest = questById(g, q.id)!;
    const coins = quest.reward * (g.mood >= HAPPY_MOOD ? HAPPY_BONUS : 1);
    evs.push({ kind: 'quest', text: quest.text, coins });
    g.finished.push(quest.id);
  }
  g.active = g.active.filter((q) => !done.some((d) => d.id === q.id));
  refill(g, rng);
  return evs;
}

function itemName(g: Game, id: string): string {
  return g.content.items.find((i) => i.id === id)?.name ?? id;
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function questDone(q: Quest, progress: number): boolean {
  return progress >= goalCount(q.goal);
}

export function goalCount(goal: Goal): number {
  return goal.type === 'collect' ? goal.count : 1;
}

export function questById(g: Game, id: string): Quest | undefined {
  return g.content.quests.find((q) => q.id === id);
}

/** Top the active list back up to ACTIVE_QUESTS, from quests not yet finished this pass. */
export function refill(g: Game, rng: () => number): void {
  if (g.content.quests.length === g.finished.length) g.finished = [];
  const open = g.content.quests.filter((q) => !g.finished.includes(q.id) && !g.active.some((a) => a.id === q.id));
  const pool = shuffle(open, rng);
  while (g.active.length < ACTIVE_QUESTS && pool.length) g.active.push({ id: pool.pop()!.id, progress: 0 });
}

export function shuffle<T>(xs: T[], rng: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function moodLabel(mood: number): string {
  return mood >= HAPPY_MOOD ? 'Happy' : mood >= 2 ? 'Okay' : 'Grumpy';
}
