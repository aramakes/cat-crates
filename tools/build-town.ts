// Builds the town map in content/cat.json. The layout is a neighbourhood of blocks around streets, drawn from the
// measurements below; the items, crates and sunny spots are placed on the grass with a fixed seed, so the same run
// always gives the same town. The result is checked by contentErrors() before it is written.
//
// Run: node tools/build-town.ts   (Node 23.6+ runs TypeScript directly; 22.6+ with --experimental-strip-types)
//
// One map cell is one metre. Where a number is a real-world figure its source is given; where the game departs from
// reality on purpose, the comment says so.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { contentErrors, STRUCTURE, type Content } from '../schemas/content.ts';

// --- research (metres) -------------------------------------------------------------------------------------------

// Cat: an adult domestic cat is about 46 cm from head to base of tail and 23-25 cm tall at the shoulder.
// https://en.wikipedia.org/wiki/Cat (the cat in the game is built about 0.47 m long to match; see src/scene.ts).
export const CAT_LENGTH_M = 0.46;

// Streets: a residential carriageway of about 6.7 m (a US suburban cartway of 22 ft), with lanes of 3.0-3.3 m
// (NACTO, as cited in search results). Footpaths: 1.8 m clear minimum (Minneapolis urban neighbourhood standard,
// 6 ft), 2 m used here. Source: https://sdg.minneapolismn.gov/application/files/4116/1256/8070/2.3_Urban_Neighborhood.pdf
export const PAVEMENT_M = 2;
export const ROAD_M = 7;
export const STREET_M = PAVEMENT_M * 2 + ROAD_M; // 11 m from kerb to kerb, footpath to footpath

// Blocks: real residential blocks are 120-240 m long (Victoria, Australia, urban design guidance:
// https://www.planning.vic.gov.au/guides-and-resources/guides/urban-design-guidelines-for-victoria/urban-structure/urban-structure-principles).
// DEPARTURE: the town uses 40 m blocks, so the cat can cross the whole town in under a minute. Blocks of 120 m or more
// would make the map about 400 m wide.
export const BLOCK_W_M = 40;
export const BLOCK_H_M = 30;
export const BLOCKS_ACROSS = 3;
export const BLOCKS_DOWN = 2;
export const PARK_BLOCK = { bx: 1, by: 0 }; // the park block has no houses

// Houses: a terrace of 5 m frontage (a UK speculative-builder example lists 4.5 m frontage; 5 m is used as a round figure
// with a 1 m side passage every second house). Depth 9 m is an estimate, not a sourced figure.
export const HOUSE_W_M = 5;
export const HOUSE_D_M = 9;
export const FRONT_GARDEN_M = 3; // estimate: a typical front setback
export const SIDE_PASSAGE_M = 1;

// Walls: 3 m, a single-storey house plus roof, and the town edge. The sourced national minimum ceiling height is 2.3 m
// (National Space Standard, gov.uk), but that is for habitable rooms; the 3 m wall is an estimate.
export const WALL_HEIGHT_M = 3.0;

// --- the layout --------------------------------------------------------------------------------------------------

const PERIOD_X = BLOCK_W_M + STREET_M;
const PERIOD_Y = BLOCK_H_M + STREET_M;
export const MAP_W = BLOCKS_ACROSS * PERIOD_X + STREET_M; // 164
export const MAP_H = BLOCKS_DOWN * PERIOD_Y + STREET_M; // 93

type Axis = { street: true; off: number } | { street: false; block: number; off: number };

function axis(i: number, period: number): Axis {
  const r = i % period;
  return r < STREET_M ? { street: true, off: r } : { street: false, block: Math.floor(i / period), off: r - STREET_M };
}

const ROAD_LO = PAVEMENT_M; // road cells sit between the two footpaths
const ROAD_HI = PAVEMENT_M + ROAD_M - 1;

/** The fixed part of the town: edge, streets and houses. Items are added to the grass afterwards. */
export function buildBase(): { rows: string[][]; grass: [number, number][] } {
  const rows: string[][] = [];
  const grass: [number, number][] = [];
  for (let y = 0; y < MAP_H; y++) {
    const row: string[] = [];
    for (let x = 0; x < MAP_W; x++) {
      const ax = axis(x, PERIOD_X);
      const ay = axis(y, PERIOD_Y);
      let ch: string = STRUCTURE.grass;
      if (x === 0 || y === 0 || x === MAP_W - 1 || y === MAP_H - 1) {
        ch = STRUCTURE.wall; // the town edge
      } else if (ax.street || ay.street) {
        const roadX = !ax.street || (ax.off >= ROAD_LO && ax.off <= ROAD_HI);
        const roadY = !ay.street || (ay.off >= ROAD_LO && ay.off <= ROAD_HI);
        ch = roadX && roadY ? STRUCTURE.road : STRUCTURE.path;
      } else {
        const park = ax.block === PARK_BLOCK.bx && ay.block === PARK_BLOCK.by;
        if (!park && isHouse(ax.off, ay.off)) ch = STRUCTURE.wall;
      }
      row.push(ch);
      if (ch === STRUCTURE.grass) grass.push([x, y]);
    }
    rows.push(row);
  }
  return { rows, grass };
}

/** Houses: a north row and a south row of terraces, with front gardens on the street side and a shared strip between. */
function isHouse(ox: number, oy: number): boolean {
  const frontDepth = FRONT_GARDEN_M;
  const northRow = oy >= frontDepth && oy < frontDepth + HOUSE_D_M;
  const southStart = BLOCK_H_M - frontDepth - HOUSE_D_M;
  const southRow = oy >= southStart && oy < BLOCK_H_M - frontDepth;
  if (!northRow && !southRow) return false;
  const pair = 2 * HOUSE_W_M + SIDE_PASSAGE_M; // two houses and a passage, then repeat
  const fits = Math.floor(BLOCK_W_M / pair) * pair; // whole groups only: no half houses at the block end
  return ox < fits && ox % pair < 2 * HOUSE_W_M;
}

// --- placing things ----------------------------------------------------------------------------------------------

/** A seeded random source (mulberry32), so the town is the same on every build. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// How many of each thing the town holds. Fish and catnip feed the quests; the dislikes are kept off the main paths.
export const PLAN: Record<string, number> = { F: 8, N: 6, Y: 4, B: 3, U: 3, V: 3, c: 6, w: 3 };
const SPACING = 4; // at least this many cells (Chebyshev) between two things, so the town does not clump

export function buildTownMap(seed = 7): string[] {
  const { rows, grass } = buildBase();
  const rng = seeded(seed);
  const shuffled = [...grass];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  // The cat starts on the road where the first two streets cross, at the top left.
  const start: [number, number] = [PAVEMENT_M + 3, PAVEMENT_M + 3];
  rows[start[1]][start[0]] = STRUCTURE.start;

  const placed: [number, number][] = [start];
  const far = (x: number, y: number) => placed.every(([px, py]) => Math.max(Math.abs(px - x), Math.abs(py - y)) >= SPACING);
  for (const [glyph, count] of Object.entries(PLAN)) {
    let n = 0;
    for (const [x, y] of shuffled) {
      if (n >= count) break;
      if (rows[y][x] !== STRUCTURE.grass || !far(x, y)) continue;
      rows[y][x] = glyph;
      placed.push([x, y]);
      n++;
    }
    if (n < count) throw new Error(`town: only room for ${n} of ${count} "${glyph}"`);
  }
  return rows.map((r) => r.join(''));
}

// --- write content/cat.json --------------------------------------------------------------------------------------

function main(): void {
  const path = fileURLToPath(new URL('../content/cat.json', import.meta.url));
  const content = JSON.parse(readFileSync(path, 'utf8')) as Content;
  const map = buildTownMap();
  const next: Content = { ...content, world: { ...content.world, wallHeight: WALL_HEIGHT_M }, map };
  const problems = contentErrors(next);
  if (problems.length) throw new Error(`town map is invalid:\n${problems.join('\n')}`);
  writeFileSync(path, JSON.stringify(next, null, 2) + '\n');
  console.log(`town: ${MAP_W} x ${MAP_H} m written to content/cat.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
