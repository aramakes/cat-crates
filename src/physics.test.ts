import { describe, expect, it } from 'vitest';
import content from '../content/cat.json';
import type { Content } from '../schemas/content.ts';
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

describe('the cat in the 3D town', () => {
  it('walks until a wall stops her', () => {
    const { p } = fresh();
    // The start is in cell (2,3); the wall at x 0 to 1 stops her centre at x = 1 + her radius.
    run(p, 3, { x: -1, z: 0 });
    expect(p.cat.position.x).toBeGreaterThan(1.2);
    expect(p.cat.position.x).toBeLessThan(1.6);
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
    p.cat.position.set(10.5, CAT_RADIUS + 0.01, 7.5); // the yarn is at (13.5, 7.5)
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
