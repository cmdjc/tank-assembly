// The ground as a square height grid. The mesh data here is the single source for rendering, physics
// and every height query, so heightAt and raycastGround follow its triangles exactly.

import type { V3 } from './types';

/** The ground is a square from -GROUND_HALF to GROUND_HALF in x and z. */
export const GROUND_HALF = 500;
const HALF = GROUND_HALF;
const CELL = 10;
/** Cells per side. */
const N = (2 * HALF) / CELL;
/** Vertices per side. */
const ROW = N + 1;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** World x or z in cells from the grid's low edge. */
const toGrid = (v: number): number => (v + HALF) / CELL;

export class Terrain {
  /** xyz per vertex, rows of constant z, both running from -GROUND_HALF to GROUND_HALF. */
  readonly vertices = new Float32Array(ROW * ROW * 3);
  /** Two upward-facing triangles per cell, split from (+x, -z) to (-x, +z). */
  readonly indices = new Uint32Array(N * N * 6);

  /** Samples `height` at the grid vertices; flat without it. */
  constructor(height: (x: number, z: number) => number = () => 0) {
    for (let iz = 0; iz < ROW; iz++) {
      for (let ix = 0; ix < ROW; ix++) {
        const x = ix * CELL - HALF;
        const z = iz * CELL - HALF;
        this.vertices.set([x, height(x, z), z], (iz * ROW + ix) * 3);
      }
    }
    for (let iz = 0; iz < N; iz++) {
      for (let ix = 0; ix < N; ix++) {
        const a = iz * ROW + ix;
        const b = a + 1;
        const c = a + ROW;
        this.indices.set([a, c, b, b, c, c + 1], (iz * N + ix) * 6);
      }
    }
  }

  /** Ground height; points outside the grid take the height of the nearest edge point. */
  heightAt(x: number, z: number): number {
    const gx = clamp(toGrid(x), 0, N);
    const gz = clamp(toGrid(z), 0, N);
    const ix = Math.min(Math.floor(gx), N - 1);
    const iz = Math.min(Math.floor(gz), N - 1);
    const u = gx - ix;
    const v = gz - iz;
    const i = iz * ROW + ix;
    const y = (k: number): number => this.vertices[k * 3 + 1];
    if (u + v <= 1) return y(i) + (y(i + 1) - y(i)) * u + (y(i + ROW) - y(i)) * v;
    const far = y(i + ROW + 1);
    return far + (y(i + ROW) - far) * (1 - u) + (y(i + 1) - far) * (1 - v);
  }

  /**
   * Where the segment a->b first reaches the ground, as a fraction of its length: 0 if it starts on or
   * below the ground, null if it stays above.
   */
  raycastGround(a: V3, b: V3): number | null {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const above = (t: number): number => a[1] + d[1] * t - this.heightAt(a[0] + d[0] * t, a[2] + d[2] * t);

    let t0 = 0;
    let h0 = above(0);
    if (h0 <= 0) return 0;
    // The height above ground is linear between the triangle edges the segment crosses, so checking
    // those crossings (and the end) finds the first contact however thin the crest is.
    const stops = [1];
    const cross = (from: number, to: number, lines: number): void => {
      const lo = Math.max(0, Math.ceil(Math.min(from, to)));
      const hi = Math.min(lines, Math.floor(Math.max(from, to)));
      for (let k = lo; k <= hi; k++) {
        const t = (k - from) / (to - from);
        if (t > 0 && t < 1) stops.push(t);
      }
    };
    const [ax, az, bx, bz] = [toGrid(a[0]), toGrid(a[2]), toGrid(b[0]), toGrid(b[2])];
    cross(ax, bx, N);
    cross(az, bz, N);
    cross(ax + az, bx + bz, 2 * N); // cell diagonals
    stops.sort((p, q) => p - q);

    for (const t of stops) {
      const h = above(t);
      if (h <= 0) return t0 + ((t - t0) * h0) / (h0 - h);
      t0 = t;
      h0 = h;
    }
    return null;
  }
}
