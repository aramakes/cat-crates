import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import { STRUCTURE, type Content } from '../schemas/content.ts';
import { newGame, type Thing } from './game.ts';
import { buildPhysics, CAT_RADIUS, drive, isGrounded, type Physics, stepPhysics, syncRolling } from './physics.ts';

const c = content as Content;
const rng = () => 0.5;
const FRAME = 1 / 60;

/** Run the physics for a number of seconds with the same input each frame. */
function run(p: Physics, seconds: number, move = { x: 0, z: 0 }, jump = false): void {
  for (let i = 0; i < seconds / FRAME; i++) {
    drive(p, move, jump && i === 0, false);
    stepPhysics(p, FRAME);
  }
}

function fresh(): { p: Physics; yarn: Thing } {
  const g = newGame(c, rng);
  const p = buildPhysics(g, c);
  const yarn = g.things.find((t) => t.id === 'yarn')!;
  return { p, yarn };
}

/** A row of the map that is open (no walls) from column x0 to x0 + n - 1, so the cat can walk along it. */
function openRun(map: string[], x0: number, y: number, n: number): boolean {
  for (let x = x0; x < x0 + n; x++) if (map[y][x] === STRUCTURE.wall) return false;
  return true;
}

describe('the cat in the 3D town', () => {
  it('walks until a wall stops her', () => {
    const { p } = fresh();
    // Row 5 of the town starts with the town edge at x 0 to 1: she starts at x 1.5 and walks west into it.
    expect(c.map[5][0]).toBe(STRUCTURE.wall);
    p.cat.position.set(1.5, CAT_RADIUS + 0.01, 5.5);
    run(p, 3, { x: -1, z: 0 });
    // The wall's face is at x = 1, so her centre stops one radius out, a little deeper for the physics' contact margin.
    expect(p.cat.position.x).toBeGreaterThan(1 + CAT_RADIUS - 0.05);
    expect(p.cat.position.x).toBeLessThan(1 + CAT_RADIUS + 0.1);
  });

  it('stands on the ground and jumps off it', () => {
    const { p } = fresh();
    run(p, 1); // settle
    expect(isGrounded(p)).toBe(true);
    drive(p, { x: 0, z: 0 }, true, false);
    stepPhysics(p, 0.1);
    expect(p.cat.position.y).toBeGreaterThan(CAT_RADIUS + 0.2);
    expect(isGrounded(p)).toBe(false);
    run(p, 2); // lands again
    expect(isGrounded(p)).toBe(true);
    expect(p.cat.position.y).toBeCloseTo(CAT_RADIUS, 1);
  });

  it('pushes a yarn ball out of its way', () => {
    const { p, yarn } = fresh();
    // Find a yarn ball with three open cells to its west, stand the cat there and walk her east into the ball.
    const y = yarn.home.z - 0.5;
    const yx = yarn.home.x - 0.5;
    expect(openRun(c.map, yx - 3, Math.floor(y), 4)).toBe(true);
    p.cat.position.set(yarn.home.x - 2.5, CAT_RADIUS + 0.01, yarn.home.z);
    const ball = p.rolling.get(yarn)!;
    const before = ball.position.x;
    run(p, 2, { x: 1, z: 0 });
    expect(ball.position.x).toBeGreaterThan(before + 0.2);
    syncRolling(p);
    expect(yarn.pos.x).toBeCloseTo(ball.position.x, 6);
  });

  it('a picked-up yarn ball leaves the world and comes back at its spot', () => {
    const { p, yarn } = fresh();
    const ball = p.rolling.get(yarn)!;
    expect(p.world.bodies).toContain(ball);
    yarn.gone = true;
    syncRolling(p);
    expect(p.world.bodies).not.toContain(ball);
    yarn.gone = false;
    syncRolling(p);
    expect(p.world.bodies).toContain(ball);
    expect(ball.position.x).toBeCloseTo(yarn.home.x, 6);
    expect(ball.position.z).toBeCloseTo(yarn.home.z, 6);
  });
});
