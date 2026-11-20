// Turning keys and the touch stick into a walk direction on the ground. Pure functions, so the tests can check them.
// Screen up is north (-z): the camera looks down the town from the south.
import type { Vec2 } from './game.ts';

export type Dir = 'up' | 'down' | 'left' | 'right';

/** Held arrow keys as a unit vector (diagonals are not faster), or zero. */
export function keyVector(held: ReadonlySet<Dir>): Vec2 {
  const x = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  const z = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0);
  const len = Math.hypot(x, z);
  return len === 0 ? { x: 0, z: 0 } : { x: x / len, z: z / len };
}

/**
 * First-person steering: left and right turn the cat (turn is -1 to 1, right is positive), and up and down walk her
 * forward or back along the way she faces. Heading is the angle of her facing, measured so that (sin h, cos h) is the
 * direction she walks; pi faces north (-z, up the screen), as the third-person view does at the start.
 */
export function firstPerson(move: Vec2, heading: number): { walk: Vec2; turn: number } {
  const forward = -move.z; // up is forward, down is back
  return {
    walk: { x: Math.sin(heading) * forward, z: Math.cos(heading) * forward },
    turn: move.x,
  };
}

/**
 * The touch stick: the finger's offset (dx, dy in screen pixels) from the stick's centre, as a walk vector of
 * length 0 to 1. Inside the dead zone (a fraction of the radius) the cat stands still; past the radius she walks at
 * full speed; in between the speed ramps up smoothly from zero, so small nudges make small steps.
 */
export function stickVector(dx: number, dy: number, radius: number, dead = 0.15): Vec2 {
  const len = Math.hypot(dx, dy);
  if (len === 0 || radius <= 0) return { x: 0, z: 0 };
  const reach = Math.min(1, len / radius);
  if (reach <= dead) return { x: 0, z: 0 };
  const speed = (reach - dead) / (1 - dead);
  return { x: (dx / len) * speed, z: (dy / len) * speed };
}
