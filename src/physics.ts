// The physics of the town, in metres and seconds: gravity, the ground, walls from the map, the cat as a ball that
// walks, jumps and bumps into things, and yarn balls she can knock about. No DOM and no 3D, so the tests can run it.
import * as CANNON from 'cannon-es';
import type { Content } from '../schemas/content.ts';
import { STRUCTURE } from '../schemas/content.ts';
import { cellCentre, startPos, type Game, type Thing, type Vec2 } from './game.ts';

export const CAT_RADIUS = 0.32;
export const WALK_SPEED = 3.2; // metres per second
export const JUMP_SPEED = 6.5; // about a metre high
export const YARN_RADIUS = 0.22;
const GRAVITY = -18;
const FIXED_STEP = 1 / 60;

export type Physics = {
  world: CANNON.World;
  cat: CANNON.Body;
  rolling: Map<Thing, CANNON.Body>; // yarn balls the cat can push
};

export function buildPhysics(g: Game, content: Content): Physics {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, GRAVITY, 0) });

  // The cat slides along walls and over the ground without friction, so she does not stick to corners. Cannon only
  // uses a contact material when both bodies name its materials, so the ground and walls share one explicitly.
  const catMat = new CANNON.Material('cat');
  const solidMat = new CANNON.Material('solid');
  world.addContactMaterial(new CANNON.ContactMaterial(catMat, solidMat, { friction: 0, restitution: 0 }));

  const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: solidMat });
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0); // the plane faces up
  world.addBody(ground);

  const cat = new CANNON.Body({
    mass: 1,
    shape: new CANNON.Sphere(CAT_RADIUS),
    material: catMat,
    linearDamping: 0.01,
    fixedRotation: true,
  });
  const start = startPos(content);
  cat.position.set(start.x, CAT_RADIUS + 0.01, start.z);
  world.addBody(cat);

  const wallH = content.world.wallHeight;
  content.map.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== STRUCTURE.wall) return;
      const c = cellCentre(x, y);
      const wall = new CANNON.Body({ mass: 0, material: solidMat, shape: new CANNON.Box(new CANNON.Vec3(0.5, wallH / 2, 0.5)) });
      wall.position.set(c.x, wallH / 2, c.z);
      world.addBody(wall);
    }),
  );

  const rolling = new Map<Thing, CANNON.Body>();
  for (const t of g.things) {
    if (!rollsOnTheFloor(content, t)) continue;
    const ball = new CANNON.Body({
      mass: 0.5,
      shape: new CANNON.Sphere(YARN_RADIUS),
      linearDamping: 0.4,
      angularDamping: 0.4,
    });
    ball.position.set(t.home.x, YARN_RADIUS, t.home.z);
    world.addBody(ball);
    rolling.set(t, ball);
  }
  return { world, cat, rolling };
}

function rollsOnTheFloor(content: Content, t: Thing): boolean {
  return t.kind === 'like' && content.items.find((i) => i.id === t.id)?.rolls === true;
}

/**
 * Set the cat's walk and jump for this frame. move is a direction in the ground plane (x, z) with length 0 to 1.
 * While the prize wheel is open (frozen) she stands still. Call before stepPhysics(). Returns true if she jumped.
 */
export function drive(p: Physics, move: Vec2, jump: boolean, frozen: boolean): boolean {
  const v = p.cat.velocity;
  if (frozen) {
    v.x = 0;
    v.z = 0;
    return false;
  }
  v.x = move.x * WALK_SPEED;
  v.z = move.z * WALK_SPEED;
  if (!jump || !isGrounded(p)) return false;
  v.y = JUMP_SPEED;
  return true;
}

export function isGrounded(p: Physics): boolean {
  return p.cat.position.y <= CAT_RADIUS + 0.05 && Math.abs(p.cat.velocity.y) < 0.5;
}

/** Advance the world by dt seconds (the fixed step keeps it steady when the frame rate drops). */
export function stepPhysics(p: Physics, dt: number): void {
  p.world.step(FIXED_STEP, dt, 5);
}

/**
 * Keep the yarn bodies in step with the rules: a picked-up ball leaves the world until it comes back, at its
 * home spot, and the rules' position for each rolling ball is read from the body.
 */
export function syncRolling(p: Physics): void {
  for (const [t, ball] of p.rolling) {
    const inWorld = p.world.bodies.includes(ball);
    if (t.gone && inWorld) {
      p.world.removeBody(ball);
    } else if (!t.gone && !inWorld) {
      ball.position.set(t.home.x, YARN_RADIUS, t.home.z);
      ball.velocity.set(0, 0, 0);
      ball.angularVelocity.set(0, 0, 0);
      p.world.addBody(ball);
    }
    if (!t.gone) t.pos = { x: ball.position.x, z: ball.position.z };
  }
}
