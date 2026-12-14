import { describe, expect, it, vi } from 'vitest';
import { Terrain } from '../../src/tank/terrain';
import type { V3 } from '../../src/tank/types';
import { mulberry32 } from '../helpers/harness2';

/** A rough field, so that the choice of cell diagonal matters. */
const rough = (x: number, z: number): number => Math.sin(x * 1.7) * Math.cos(z * 2.3) * 1.5;

/** Height of the mesh triangle above (x, z), found from vertices/indices alone. */
function meshHeight(t: Terrain, x: number, z: number): number {
  const { vertices: v, indices } = t;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    const det = (v[b + 2] - v[c + 2]) * (v[a] - v[c]) + (v[c] - v[b]) * (v[a + 2] - v[c + 2]);
    const wa = ((v[b + 2] - v[c + 2]) * (x - v[c]) + (v[c] - v[b]) * (z - v[c + 2])) / det;
    const wb = ((v[c + 2] - v[a + 2]) * (x - v[c]) + (v[a] - v[c]) * (z - v[c + 2])) / det;
    const wc = 1 - wa - wb;
    if (wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9) return wa * v[a + 1] + wb * v[b + 1] + wc * v[c + 1];
  }
  throw new Error(`no triangle at ${x}, ${z}`);
}

describe('Terrain grid', () => {
  it('covers 1000 x 1000 m in 10 m cells', () => {
    const t = new Terrain();
    expect(t.vertices.length).toBe(101 * 101 * 3);
    expect(t.indices.length).toBe(100 * 100 * 2 * 3);
    const xs = t.vertices.filter((_, i) => i % 3 === 0);
    const zs = t.vertices.filter((_, i) => i % 3 === 2);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]).toEqual([-500, 500, -500, 500]);
  });

  it('winds every triangle facing up', () => {
    const { vertices: v, indices } = new Terrain(rough);
    let down = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const ny = (v[b + 2] - v[a + 2]) * (v[c] - v[a]) - (v[b] - v[a]) * (v[c + 2] - v[a + 2]);
      if (!(ny > 0)) down++;
    }
    expect(down).toBe(0);
  });

  it('heightAt is on the mesh triangle at random points', () => {
    const t = new Terrain(rough);
    const rng = mulberry32(7);
    for (let i = 0; i < 100; i++) {
      const x = rng() * 1000 - 500;
      const z = rng() * 1000 - 500;
      expect(t.heightAt(x, z)).toBeCloseTo(meshHeight(t, x, z), 9);
    }
    expect(t.heightAt(500, 500)).toBeCloseTo(meshHeight(t, 500, 500), 9);
  });

  it('heightAt clamps outside the grid', () => {
    const t = new Terrain(rough);
    expect(t.heightAt(900, 3.3)).toBe(t.heightAt(500, 3.3));
    expect(t.heightAt(-4.7, -900)).toBe(t.heightAt(-4.7, -500));
    expect(t.heightAt(-501, 501)).toBe(t.heightAt(-500, 500));
  });
});

describe('Terrain.raycastGround', () => {
  const flat = new Terrain();

  it('hits flat ground where the segment reaches it', () => {
    expect(flat.raycastGround([0, 3, 0], [8, -1, 8])).toBeCloseTo(0.75, 9);
    expect(flat.raycastGround([0, 3, 0], [8, 0, 8])).toBeCloseTo(1, 9);
    expect(flat.raycastGround([5, 4, 5], [5, -4, 5])).toBeCloseTo(0.5, 9);
  });

  it('misses above the ground', () => {
    expect(flat.raycastGround([0, 3, 0], [50, 1, 50])).toBeNull();
    expect(flat.raycastGround([-150, 1, 0], [150, 1, 0])).toBeNull();
  });

  it('returns 0 when it starts on or below the ground', () => {
    expect(flat.raycastGround([0, -1, 0], [0, 5, 0])).toBe(0);
    expect(flat.raycastGround([0, 0, 0], [3, 2, 0])).toBe(0);
  });

  it('does not skip over a crest one vertex wide in a long segment', () => {
    const wall = new Terrain((x) => (x === 10 ? 3 : 0));
    // The face rises from 0 at x = 0 to 3 at x = 10: height 2 is at x = 6 2/3.
    expect(wall.raycastGround([-90, 2, 1], [90, 2, 1])).toBeCloseTo((6 + 2 / 3 + 90) / 180, 9);
    expect(wall.raycastGround([-90, 3.1, 1], [90, 3.1, 1])).toBeNull();
  });

  it('does not skip over a single peak crossed slantwise', () => {
    const peak = new Terrain((x, z) => (x === 0 && z === 0 ? 3 : 0));
    const a: V3 = [-15.5, 2.8, -13.5];
    const b: V3 = [15.5, 2.8, 13.5];
    const t = peak.raycastGround(a, b)!;
    expect(t).toBeGreaterThan(0.3);
    expect(t).toBeLessThan(0.5);
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    expect(peak.heightAt(x, z)).toBeCloseTo(2.8, 6);
  });

  it('looks only at the cells the segment crosses, not the whole map', () => {
    const t = new Terrain();
    const heightAt = vi.spyOn(t, 'heightAt');
    // One sub-step of a fast shell.
    expect(t.raycastGround([100, 3, 100], [103, 3, 108])).toBeNull();
    expect(heightAt.mock.calls.length).toBeLessThan(12);
  });
});
