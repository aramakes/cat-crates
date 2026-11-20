import { describe, expect, it } from 'vitest';
import { firstPerson, keyVector, stickVector, type Dir } from './input.ts';

describe('keys', () => {
  it('give a unit direction, and diagonals are not faster', () => {
    expect(keyVector(new Set<Dir>())).toEqual({ x: 0, z: 0 });
    expect(keyVector(new Set<Dir>(['up']))).toEqual({ x: 0, z: -1 });
    const diag = keyVector(new Set<Dir>(['down', 'right']));
    expect(Math.hypot(diag.x, diag.z)).toBeCloseTo(1, 6);
    expect(diag.x).toBeGreaterThan(0);
    expect(diag.z).toBeGreaterThan(0);
  });

  it('cancel out when opposite keys are held', () => {
    expect(keyVector(new Set<Dir>(['left', 'right']))).toEqual({ x: 0, z: 0 });
  });
});

describe('the touch stick', () => {
  it('stands still in the middle and inside the dead zone', () => {
    expect(stickVector(0, 0, 50)).toEqual({ x: 0, z: 0 });
    expect(stickVector(5, 0, 50)).toEqual({ x: 0, z: 0 });
  });

  it('walks at full speed at the edge and past it', () => {
    expect(stickVector(50, 0, 50).x).toBeCloseTo(1, 6);
    expect(stickVector(0, 200, 50).z).toBeCloseTo(1, 6); // finger far below: full speed south (towards the camera)
  });

  it('ramps up smoothly from the edge of the dead zone', () => {
    const justOut = stickVector(8, 0, 50).x;
    const half = stickVector(29, 0, 50).x;
    expect(justOut).toBeGreaterThan(0);
    expect(justOut).toBeLessThan(0.05);
    expect(half).toBeGreaterThan(0.4);
    expect(half).toBeLessThan(0.6);
  });

  it('never goes faster than full speed on a diagonal', () => {
    const v = stickVector(100, -100, 50);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(1, 6);
  });
});

describe('first person', () => {
  it('up walks her forward along her heading, and down walks her back', () => {
    const north = Math.PI; // facing up the screen, -z
    const fwd = firstPerson({ x: 0, z: -1 }, north);
    expect(fwd.walk.x).toBeCloseTo(0, 6);
    expect(fwd.walk.z).toBeCloseTo(-1, 6);
    expect(fwd.turn).toBe(0);
    const back = firstPerson({ x: 0, z: 1 }, north);
    expect(back.walk.z).toBeCloseTo(1, 6);
  });

  it('walks along whichever way she is turned', () => {
    const east = Math.PI / 2;
    const fwd = firstPerson({ x: 0, z: -1 }, east);
    expect(fwd.walk.x).toBeCloseTo(1, 6);
    expect(fwd.walk.z).toBeCloseTo(0, 6);
  });

  it('left and right do not walk her sideways: they turn her', () => {
    const right = firstPerson({ x: 1, z: 0 }, Math.PI);
    expect(Math.hypot(right.walk.x, right.walk.z)).toBeCloseTo(0, 6); // no forward or back, so no walk at all
    expect(right.turn).toBe(1);
    expect(firstPerson({ x: -1, z: 0 }, 0).turn).toBe(-1);
  });
});
