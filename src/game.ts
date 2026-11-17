// The rules of the town: where the cat is, how she feels, which quests are running. Plain data and
// functions, no DOM, so the tests can drive it directly. Coins are not paid here; step() reports them as events
// and main.ts writes them to the shared profile.
import type { Content, Goal, Quest } from '../schemas/content.ts';
import { STRUCTURE } from '../schemas/content.ts';

export type Dir = 'up' | 'down' | 'left' | 'right';
const DELTA: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

export const MAX_MOOD = 5;
export const START_MOOD = 3;
// A cat at this mood or above gets double quest coins.
export const HAPPY_MOOD = 4;
export const HAPPY_BONUS = 2;
export const ACTIVE_QUESTS = 3;
// A picked-up item comes back on its tile after this long (ms), so the fish quests can always be finished.
export const RESPAWN_MS = 12_000;

export type ActiveQuest = { id: string; progress: number };
export type Respawn = { x: number; y: number; glyph: string; at: number };

export type Game = {
  content: Content;
  tiles: string[][]; // the town as it is now; items sit on their tiles until picked up
  w: number;
  h: number;
  cat: { x: number; y: number };
  facing: Dir;
  mood: number;
  active: ActiveQuest[];
  finished: string[]; // quest ids done in this pass through the pool
  respawn: Respawn[];
  busy: boolean; // true while the prize wheel is open; the cat does not move
};

export type Ev =
  | { kind: 'purr'; text: string }
  | { kind: 'hiss'; text: string }
  | { kind: 'pickup'; text: string }
  | { kind: 'crate' }
  | { kind: 'quest'; text: string; coins: number };

export function newGame(content: Content, rng: () => number = Math.random): Game {
  const tiles = content.map.map((row) => [...row]);
  let cat = { x: 1, y: 1 };
  let w = 0;
  let h = tiles.length;
  tiles.forEach((row, y) => {
    w = row.length;
    row.forEach((ch, x) => {
      if (ch === STRUCTURE.start) {
        cat = { x, y };
        row[x] = STRUCTURE.grass;
      }
    });
  });
  const g: Game = {
    content,
    tiles,
    w,
    h,
    cat,
    facing: 'down',
    mood: START_MOOD,
    active: [],
    finished: [],
    respawn: [],
    busy: false,
  };
  refill(g, rng);
  return g;
}

/** Move the cat one tile. Returns what happened. Does nothing while the wheel is open or into a wall. */
export function step(g: Game, dir: Dir, now: number, rng: () => number = Math.random): Ev[] {
  if (g.busy) return [];
  g.facing = dir;
  const [dx, dy] = DELTA[dir];
  const nx = g.cat.x + dx;
  const ny = g.cat.y + dy;
  if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h) return [];
  const ch = g.tiles[ny][nx];
  if (ch === STRUCTURE.wall) return [];
  g.cat = { x: nx, y: ny };

  const evs: Ev[] = [];
  const item = g.content.items.find((i) => i.glyph === ch);
  if (ch === STRUCTURE.crate) {
    g.tiles[ny][nx] = STRUCTURE.path;
    g.busy = true;
    evs.push({ kind: 'crate' });
  } else if (ch === STRUCTURE.place) {
    for (const q of g.active) {
      const quest = questById(g, q.id);
      if (quest && quest.goal.type === 'visit' && quest.goal.glyph === STRUCTURE.place) q.progress = 1;
    }
  } else if (item?.kind === 'like') {
    g.tiles[ny][nx] = STRUCTURE.grass;
    g.respawn.push({ x: nx, y: ny, glyph: item.glyph, at: now + RESPAWN_MS });
    g.mood = Math.min(MAX_MOOD, g.mood + 1);
    for (const q of g.active) {
      const quest = questById(g, q.id);
      if (quest && quest.goal.type === 'collect' && quest.goal.item === item.id) q.progress = Math.min(quest.goal.count, q.progress + 1);
    }
    evs.push({ kind: 'purr', text: `Purr! ${item.name}.` });
    evs.push({ kind: 'pickup', text: item.name });
  } else if (item?.kind === 'dislike') {
    g.mood = Math.max(0, g.mood - 1);
    evs.push({ kind: 'hiss', text: `Hsss! Not the ${item.name.toLowerCase()}.` });
  }
  evs.push(...completeQuests(g, rng));
  return evs;
}

/** Bring picked-up items back once their time is up, unless the cat is standing on the tile. */
export function tick(g: Game, now: number): void {
  g.respawn = g.respawn.filter((r) => {
    if (r.at > now) return true;
    if (g.cat.x === r.x && g.cat.y === r.y) return true;
    if (g.tiles[r.y][r.x] === STRUCTURE.grass) g.tiles[r.y][r.x] = r.glyph;
    return false;
  });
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
