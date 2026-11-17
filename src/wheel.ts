// The prize wheel: which segment wins, and how far to turn the wheel so the winning segment sits under the pointer.
import type { Prize } from '../schemas/content.ts';

/** Index of the prize picked by a uniform random number r in [0, 1), weighted by each prize's weight. */
export function pickPrize(prizes: Prize[], r: number): number {
  const total = prizes.reduce((s, p) => s + p.weight, 0);
  const target = Math.min(0.999999, Math.max(0, r)) * total;
  let acc = 0;
  for (let i = 0; i < prizes.length; i++) {
    acc += prizes[i].weight;
    if (target < acc) return i;
  }
  return prizes.length - 1;
}

/** Centre angle of segment i, measured clockwise from the top of the wheel, in degrees. */
export function segmentCentre(i: number, n: number): number {
  return ((i + 0.5) * 360) / n;
}

/**
 * The total clockwise rotation (degrees) that stops segment i under the pointer at the top after `turns` full
 * turns. `offset` moves the stop within the segment, from -0.5 (one edge) to 0.5 (the other); 0 is the middle.
 */
export function wheelRotation(i: number, n: number, turns: number, offset = 0): number {
  const seg = 360 / n;
  const angle = (360 - segmentCentre(i, n) + offset * seg + 360) % 360;
  return turns * 360 + angle;
}

/** The CSS conic-gradient stops for the wheel background, one solid colour per segment. */
export function wheelGradient(colors: string[]): string {
  const seg = 360 / colors.length;
  const stops = colors.map((c, i) => `${c} ${i * seg}deg ${(i + 1) * seg}deg`);
  return `conic-gradient(${stops.join(', ')})`;
}
