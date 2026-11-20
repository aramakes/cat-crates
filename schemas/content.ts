// The game's content: what the cat likes and hates, the quests, the crate prizes and the town map.
// content/cat.json is checked against this before the game starts, so bad content fails loudly.
export type ItemKind = 'like' | 'dislike';

export type Item = {
  id: string; // snake_case
  name: string; // shown in quests and the HUD
  glyph: string; // one character used in the map
  emoji: string; // drawn on the map
  kind: ItemKind; // a cat likes it (picks it up, happier) or hates it (steps on it, unhappier)
  rolls?: boolean; // a ball of yarn: a physics body the cat can bat around before she picks it up
};

export type Prize = {
  id: string;
  name: string;
  emoji: string;
  color: string; // #rrggbb wheel segment colour
  weight: number; // relative chance on the wheel
  coins: number; // coins added to the shared purse
};

export type Goal = { type: 'collect'; item: string; count: number } | { type: 'visit'; glyph: string };

export type Quest = { id: string; text: string; goal: Goal; reward: number };

// The 3D town: the map is a grid of one-metre cells, and walls are extruded to this height.
export type World = { wallHeight: number };

export type Content = { v: 2; world: World; items: Item[]; prizes: Prize[]; quests: Quest[]; map: string[] };

// Map characters that are not items. '#' is solid (houses, fences, the town edge); '=' is pavement, '_' is the road,
// '.' is grass and '@' is the cat's start tile (only used once). Only '#' stops the cat.
export const STRUCTURE = { grass: '.', wall: '#', path: '=', road: '_', crate: 'c', place: 'w', start: '@' } as const;
const RESERVED = new Set<string>(Object.values(STRUCTURE));

const ID = /^[a-z][a-z0-9_]*$/;
const HEX = /^#[0-9a-f]{6}$/;
const MIN_PRIZES = 4;
const MAX_PRIZES = 8;
const MIN_QUESTS = 3;
const MIN_CRATES = 2;
// The town is a neighbourhood of blocks, so the map can be large (one cell is one metre; see tools/build-town.ts).
const MIN_MAP_W = 12;
const MAX_MAP_W = 240;
const MIN_MAP_H = 8;
const MAX_MAP_H = 160;

export function contentErrors(c: Content): string[] {
  if (!c || typeof c !== 'object' || c.v !== 2) return ['content: v must be 2'];
  const out: string[] = [];
  const wallHeight = c.world?.wallHeight;
  if (typeof wallHeight !== 'number' || wallHeight < 1 || wallHeight > 4) out.push('world: wallHeight must be 1-4 metres');

  // Items
  const itemIds = new Set<string>();
  const itemGlyphs = new Set<string>();
  for (const it of c.items ?? []) {
    if (!ID.test(it.id)) out.push(`item "${it.id}": id must be snake_case`);
    if (itemIds.has(it.id)) out.push(`item ${it.id}: id used twice`);
    itemIds.add(it.id);
    if (typeof it.glyph !== 'string' || it.glyph.length !== 1) out.push(`item ${it.id}: glyph must be one character`);
    else if (RESERVED.has(it.glyph) || it.glyph === ' ') out.push(`item ${it.id}: glyph "${it.glyph}" is reserved for the map`);
    else if (itemGlyphs.has(it.glyph)) out.push(`item ${it.id}: glyph "${it.glyph}" is used twice`);
    else itemGlyphs.add(it.glyph);
    if (!it.emoji || it.emoji.trim() === '') out.push(`item ${it.id}: needs an emoji`);
    if (it.kind !== 'like' && it.kind !== 'dislike') out.push(`item ${it.id}: kind must be like or dislike`);
    if (it.rolls !== undefined && typeof it.rolls !== 'boolean') out.push(`item ${it.id}: rolls must be true or false`);
    if (typeof it.name !== 'string' || it.name.trim().length < 2 || it.name.length > 24) out.push(`item ${it.id}: name should be 2-24 characters`);
  }

  // Prizes
  const prizeIds = new Set<string>();
  const prizes = c.prizes ?? [];
  if (prizes.length < MIN_PRIZES || prizes.length > MAX_PRIZES) out.push(`prizes: need ${MIN_PRIZES}-${MAX_PRIZES} wheel segments, got ${prizes.length}`);
  for (const p of prizes) {
    if (!ID.test(p.id)) out.push(`prize "${p.id}": id must be snake_case`);
    if (prizeIds.has(p.id)) out.push(`prize ${p.id}: id used twice`);
    prizeIds.add(p.id);
    if (!Number.isInteger(p.weight) || p.weight < 1) out.push(`prize ${p.id}: weight must be a whole number >= 1`);
    if (!Number.isInteger(p.coins) || p.coins < 0 || p.coins > 100) out.push(`prize ${p.id}: coins must be a whole number 0-100`);
    if (!HEX.test(p.color ?? '')) out.push(`prize ${p.id}: color must be #rrggbb`);
    if (!p.emoji || !p.name) out.push(`prize ${p.id}: needs a name and an emoji`);
  }

  // Map
  const map = c.map ?? [];
  const w = map[0]?.length ?? 0;
  if (map.length < MIN_MAP_H || map.length > MAX_MAP_H) out.push(`map: height should be ${MIN_MAP_H}-${MAX_MAP_H} rows, got ${map.length}`);
  if (w < MIN_MAP_W || w > MAX_MAP_W) out.push(`map: width should be ${MIN_MAP_W}-${MAX_MAP_W} columns, got ${w}`);
  const starts: { x: number; y: number }[] = [];
  let crates = 0;
  const seen = new Set<string>();
  map.forEach((row, y) => {
    if (row.length !== w) out.push(`map: row ${y} has ${row.length} columns, expected ${w}`);
    [...row].forEach((ch, x) => {
      if (ch === STRUCTURE.start) starts.push({ x, y });
      else if (ch === STRUCTURE.crate) crates++;
      if (!RESERVED.has(ch) && !itemGlyphs.has(ch)) out.push(`map: unknown character "${ch}" at ${x},${y}`);
      seen.add(ch);
    });
  });
  if (starts.length !== 1) out.push(`map: needs exactly one "${STRUCTURE.start}" start tile, found ${starts.length}`);
  if (crates < MIN_CRATES) out.push(`map: needs at least ${MIN_CRATES} crates ("${STRUCTURE.crate}")`);

  // Quests
  const quests = c.quests ?? [];
  if (quests.length < MIN_QUESTS) out.push(`quests: need at least ${MIN_QUESTS}, got ${quests.length}`);
  const questIds = new Set<string>();
  for (const q of quests) {
    if (!ID.test(q.id)) out.push(`quest "${q.id}": id must be snake_case`);
    if (questIds.has(q.id)) out.push(`quest ${q.id}: id used twice`);
    questIds.add(q.id);
    if (typeof q.text !== 'string' || q.text.length < 8 || q.text.length > 80 || !/[.!?]$/.test(q.text)) out.push(`quest ${q.id}: text should be one sentence, 8-80 characters`);
    if (!Number.isInteger(q.reward) || q.reward < 1 || q.reward > 50) out.push(`quest ${q.id}: reward must be a whole number 1-50`);
    const g = q.goal;
    if (g.type === 'collect') {
      const item = c.items.find((i) => i.id === g.item);
      if (!item) out.push(`quest ${q.id}: collects unknown item "${g.item}"`);
      else if (item.kind !== 'like') out.push(`quest ${q.id}: collect goals must be items the cat likes`);
      else if (!Number.isInteger(g.count) || g.count < 1 || g.count > 10) out.push(`quest ${q.id}: count must be 1-10`);
      else if (!map.some((r) => r.includes(item.glyph))) out.push(`quest ${q.id}: ${item.id} is not on the map`);
    } else if (g.type === 'visit') {
      if (!map.some((r) => r.includes(g.glyph))) out.push(`quest ${q.id}: no "${g.glyph}" place on the map`);
    } else out.push(`quest ${q.id}: goal type must be collect or visit`);
  }

  // Every item and place must be reachable from the start, or the cat could never finish a quest.
  if (starts.length === 1 && w > 0 && map.length > 0) {
    const reach = reachable(map, starts[0]);
    map.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        const isTarget = ch === STRUCTURE.crate || ch === STRUCTURE.place || itemGlyphs.has(ch);
        if (isTarget && !reach.has(`${x},${y}`)) out.push(`map: "${ch}" at ${x},${y} cannot be reached`);
      }),
    );
  }
  return out;
}

// Flood fill over everything that is not a wall.
function reachable(map: string[], start: { x: number; y: number }): Set<string> {
  const seen = new Set<string>([`${start.x},${start.y}`]);
  const queue = [start];
  while (queue.length) {
    const { x, y } = queue.shift()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      const row = map[ny];
      if (!row || nx < 0 || nx >= row.length || row[nx] === STRUCTURE.wall) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return seen;
}
