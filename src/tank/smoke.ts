// Smoke clouds: where they are and which sight lines they cut. They stop no shells. Starting values. Pure.
import type { V3 } from './types';

export const SMOKE = {
  /** A salvo's cloud forms this far (m) ahead of the turret, or of the hull without one. */
  DISTANCE: 16,
  /** Radius (m) of the full-grown cloud on the ground, and its height as a share of that. */
  RADIUS: 10,
  SQUASH: 0.5,
  /** Height of the cloud's middle above the ground (m). */
  RISE: 1.5,
  /** A new cloud is this share of the full size and takes this long (s) to reach it. */
  START: 0.3,
  GROW: 1.5,
  /** A cloud blocks sight this long (s), thinning visibly over the last FADE of it. */
  LIFE: 15,
  FADE: 2,
  /** Between two salvos of one tank (s). */
  COOLDOWN: 8,
} as const;

export interface SmokeCloud {
  id: number;
  /** World position of the middle. */
  pos: V3;
  /** Seconds since it was fired. */
  age: number;
}

/** Radius on the ground at this age; 0 once gone. */
export function smokeRadius(age: number): number {
  if (!(age >= 0) || age >= SMOKE.LIFE) return 0;
  return age >= SMOKE.GROW ? SMOKE.RADIUS : SMOKE.RADIUS * (SMOKE.START + ((1 - SMOKE.START) * age) / SMOKE.GROW);
}

/** How thick a cloud looks, 1 to 0. */
export const smokeFade = (age: number): number => Math.max(0, Math.min(1, (SMOKE.LIFE - age) / SMOKE.FADE));

/** True if a cloud is anywhere on the line from `from` to `to`. */
export function smokeBlocks(clouds: readonly SmokeCloud[], from: V3, to: V3): boolean {
  return clouds.some(({ pos, age }) => {
    const r = smokeRadius(age);
    if (r <= 0) return false;
    // Stretched upward, the squashed cloud is a ball.
    const local = (p: V3): V3 => [p[0] - pos[0], (p[1] - pos[1]) / SMOKE.SQUASH, p[2] - pos[2]];
    const a = local(from);
    const b = local(to);
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const length = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = length > 0 ? Math.max(0, Math.min(1, -(a[0] * d[0] + a[1] * d[1] + a[2] * d[2]) / length)) : 0;
    return Math.hypot(a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t) <= r;
  });
}
