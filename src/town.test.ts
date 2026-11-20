import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import { STRUCTURE, type Content } from '../schemas/content.ts';
import { solidRects } from './town.ts';

const c = content as Content;

describe('the solid parts of the town', () => {
  it('covers every wall cell exactly once and nothing else', () => {
    const covered = new Map<string, number>();
    for (const s of solidRects(c.map)) {
      for (let y = s.z; y < s.z + s.d; y++) for (let x = s.x; x < s.x + s.w; x++) covered.set(`${x},${y}`, (covered.get(`${x},${y}`) ?? 0) + 1);
    }
    let walls = 0;
    c.map.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === STRUCTURE.wall) walls++;
        expect(covered.get(`${x},${y}`) ?? 0).toBe(ch === STRUCTURE.wall ? 1 : 0);
      }),
    );
    expect(covered.size).toBe(walls);
  });

  it('merges a straight run of walls into one piece', () => {
    expect(solidRects(['#####', '.....'])).toEqual([{ x: 0, z: 0, w: 5, d: 1 }]);
  });

  it('merges a block of walls into one rectangle', () => {
    expect(solidRects(['##.', '##.', '...'])).toEqual([{ x: 0, z: 0, w: 2, d: 2 }]);
  });

  it('makes far fewer pieces than there are wall cells', () => {
    const cells = [...c.map.join('')].filter((ch) => ch === STRUCTURE.wall).length;
    expect(solidRects(c.map).length).toBeLessThan(cells / 4);
  });
});
