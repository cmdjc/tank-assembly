import type { SimTank, SimWorld } from '../../src/sim/world';

export const DT = 1 / 60;

/** Steps the physics for `secs`, calling `each` before every step. */
export function run(w: SimWorld, secs: number, each?: (t: number) => void): void {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    each?.(i * DT);
    w.step(DT);
  }
}

/** y component of the tank's up vector: 1 when level. */
export function upY(t: SimTank): number {
  const q = t.pose().quat;
  return 1 - 2 * (q[0] * q[0] + q[2] * q[2]);
}

/** Height of each track contact point above the ground under it. */
export function trackGaps(w: SimWorld, t: SimTank): number[] {
  return t.trackPoints().map((p) => {
    const at = t.toWorld(p);
    return at[1] - w.terrain.heightAt(at[0], at[2]);
  });
}
