// The solid parts of the town as rectangles. A town of thousands of wall cells would be thousands of physics bodies and
// meshes, so runs of wall are merged into the fewest rectangles that cover them exactly (each cell in one rectangle).
// No DOM and no 3D, so the physics and the view can both use it, and the tests can check it.
import { STRUCTURE } from '../schemas/content.ts';

/** A solid rectangle in metres: its near corner (x, z) and its size (w along x, d along z). */
export type Solid = { x: number; z: number; w: number; d: number };

export function solidRects(map: string[]): Solid[] {
  const used = map.map((row) => new Array<boolean>(row.length).fill(false));
  const solids: Solid[] = [];
  const isSolid = (x: number, y: number) => y >= 0 && y < map.length && x >= 0 && x < map[y].length && map[y][x] === STRUCTURE.wall && !used[y][x];
  for (let y = 0; y < map.length; y++) {
    for (let x = 0; x < map[y].length; x++) {
      if (!isSolid(x, y)) continue;
      let w = 1;
      while (isSolid(x + w, y)) w++;
      // Grow downwards while every cell of the next row across this run is solid and free.
      let d = 1;
      const rowFits = (yy: number) => {
        for (let i = 0; i < w; i++) if (!isSolid(x + i, yy)) return false;
        return true;
      };
      while (rowFits(y + d)) d++;
      for (let yy = y; yy < y + d; yy++) for (let xx = x; xx < x + w; xx++) used[yy][xx] = true;
      solids.push({ x, z: y, w, d });
    }
  }
  return solids;
}
