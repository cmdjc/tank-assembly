import { describe, expect, it } from 'vitest';
import { LEVELS, type LevelDef, type ObstacleSpec } from '../../src/tank/levels';
import { levelScenery } from '../../src/tank/scenery';

type P = [number, number];

const spawns = (l: LevelDef): P[] => [l.playerStart, ...l.enemies.map((e) => e.pos)].map((p) => [p[0], p[2]]);
const dist = (a: { x: number; z: number }, [x, z]: P): number => Math.hypot(a.x - x, a.z - z);
/** The ground the two sides fight over. */
const inPlay = (p: { x: number; z: number }): boolean => Math.abs(p.x) < 200 && p.z > -250 && p.z < 260;

function segmentDist(p: { x: number; z: number }, [ax, az]: P, [bx, bz]: P): number {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - ax - dx * t, p.z - az - dz * t);
}

/** Ground-plane distance from a point to an obstacle's footprint (0 inside). */
function boxDist(p: { x: number; z: number }, o: ObstacleSpec): number {
  const yaw = o.yaw ?? 0;
  const [dx, dz] = [p.x - o.center[0], p.z - o.center[2]];
  const u = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const v = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  return Math.hypot(Math.max(0, Math.abs(u) - o.half[0]), Math.max(0, Math.abs(v) - o.half[2]));
}

describe('level ground', () => {
  for (const level of [LEVELS[0], LEVELS[2]]) {
    it(`level ${level.id} is exactly flat`, () => {
      const { vertices } = levelScenery(level).terrain;
      expect(vertices.filter((_, i) => i % 3 === 1).some((y) => y !== 0)).toBe(false);
    });
  }

  const level = LEVELS[1];
  const { terrain } = levelScenery(level);
  const heights = terrain.vertices.filter((_, i) => i % 3 === 1);

  it('level 2 has ridges and valleys of a few metres to 15 m, level towards the edge', () => {
    const hi = heights.reduce((a, b) => Math.max(a, b));
    const lo = heights.reduce((a, b) => Math.min(a, b));
    expect(hi).toBeGreaterThanOrEqual(10);
    expect(hi).toBeLessThanOrEqual(16);
    expect(lo).toBeLessThanOrEqual(-4);
    expect(lo).toBeGreaterThanOrEqual(-10);
    const v = terrain.vertices;
    for (let i = 0; i < v.length; i += 3) {
      if (Math.abs(v[i]) >= 490 || Math.abs(v[i + 2]) >= 490) expect(v[i + 1]).toBe(0);
    }
  });

  it('level 2 slopes are under 15 degrees everywhere', () => {
    const { vertices: v, indices } = terrain;
    let steepest = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const e = [0, 1, 2].map((k) => v[b + k] - v[a + k]);
      const f = [0, 1, 2].map((k) => v[c + k] - v[a + k]);
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      steepest = Math.max(steepest, Math.atan2(Math.hypot(n[0], n[2]), n[1]));
    }
    expect((steepest * 180) / Math.PI).toBeLessThan(15);
  });

  it('level 2 is flat within 8 m of every spawn', () => {
    for (const [sx, sz] of spawns(level)) {
      for (let x = -8; x <= 8; x += 2) {
        for (let z = -8; z <= 8; z += 2) expect(Math.abs(terrain.heightAt(sx + x, sz + z))).toBeLessThan(0.15);
      }
    }
  });

  it('level 2: the ridges cut long sight lines, but the enemies are in view from the start', () => {
    expect(terrain.raycastGround([-400, 2, 0], [400, 2, 0])).not.toBeNull();
    const [[sx, sz], ...enemies] = spawns(level);
    for (const [x, z] of enemies) expect(terrain.raycastGround([sx, 1.7, sz], [x, 1.7, z])).toBeNull();
  });
});

describe('level props', () => {
  it('have their bushes the same every time too', () => {
    for (const level of LEVELS) {
      expect(levelScenery(level).bushes).toEqual(levelScenery(level).bushes);
      expect(levelScenery({ ...level, seed: level.seed + 1 }).bushes).not.toEqual(levelScenery(level).bushes);
    }
  });

  it('are the same every time for the same seed, and change with it', () => {
    for (const level of LEVELS) {
      const a = levelScenery(level);
      const b = levelScenery(level);
      expect(b.stones).toEqual(a.stones);
      expect(b.trees).toEqual(a.trees);
      const other = levelScenery({ ...level, seed: level.seed + 1 });
      expect(other.stones).not.toEqual(a.stones);
      expect(other.trees).not.toEqual(a.trees);
    }
  });

  for (const level of LEVELS) {
    describe(`level ${level.id}`, () => {
      const { stones, trees } = levelScenery(level);
      const all = [...stones, ...trees];
      const [start, ...enemies] = spawns(level);

      it('has a few hundred stones and over a thousand trees of the right sizes', () => {
        expect(stones.length).toBeGreaterThanOrEqual(180);
        expect(stones.length).toBeLessThanOrEqual(400);
        expect(trees.length).toBeGreaterThanOrEqual(900);
        expect(trees.length).toBeLessThanOrEqual(1600);
        for (const s of stones) {
          expect(s.r >= 0.7 && s.r <= 1.8 && s.h >= 1.2 && s.h <= 2.2).toBe(true);
        }
        for (const t of trees) {
          expect(t.r >= 0.2 && t.r <= 0.35 && t.h >= 3.5 && t.h <= 6).toBe(true);
        }
      });

      it('gathers them in rock clusters, tree lines and groves, spread over the whole map', () => {
        for (const [list, near] of [
          [stones, 12],
          [trees, 10],
        ] as const) {
          const close = list.filter((p) => list.some((q) => q !== p && Math.hypot(p.x - q.x, p.z - q.z) < near));
          expect(close.length).toBeGreaterThan(0.75 * list.length);
          for (const [sx, sz] of [
            [-1, -1],
            [-1, 1],
            [1, -1],
            [1, 1],
          ]) {
            expect(list.filter((p) => p.x * sx > 100 && p.z * sz > 100).length).toBeGreaterThan(0.04 * list.length);
          }
        }
      });

      it('has stones usable as cover between the two sides', () => {
        expect(stones.filter(inPlay).length).toBeGreaterThanOrEqual(50);
      });

      it('keeps stones 4 m, trees 12 m and walls 4 m clear of the lines from the start to the enemies', () => {
        for (const e of enemies) {
          for (const s of stones) expect(segmentDist(s, start, e) - s.r).toBeGreaterThanOrEqual(4);
          for (const t of trees) expect(segmentDist(t, start, e) - t.r).toBeGreaterThanOrEqual(12);
          for (const o of level.obstacles) {
            const centre = { x: o.center[0], z: o.center[2] };
            expect(segmentDist(centre, start, e) - Math.max(o.half[0], o.half[2])).toBeGreaterThanOrEqual(4);
          }
        }
      });

      it('keeps the spawns clear for 10 m', () => {
        for (const p of all) {
          for (const at of [start, ...enemies]) expect(dist(p, at) - p.r).toBeGreaterThanOrEqual(10);
        }
      });

      it('overlaps nothing: stones, trees and obstacles', () => {
        const sorted = [...all].sort((a, b) => a.x - b.x);
        sorted.forEach((p, i) => {
          for (let j = i + 1; j < sorted.length && sorted[j].x - p.x < 4; j++) {
            expect(Math.hypot(p.x - sorted[j].x, p.z - sorted[j].z)).toBeGreaterThan(p.r + sorted[j].r);
          }
          for (const o of level.obstacles) expect(boxDist(p, o)).toBeGreaterThan(p.r);
        });
      });

      it('stays on the part of the map tanks can reach', () => {
        for (const p of all) {
          expect(Math.max(Math.abs(p.x), Math.abs(p.z)) + p.r).toBeLessThan(480);
        }
      });
    });
  }

  for (const level of LEVELS) {
    describe(`level ${level.id} bushes`, () => {
      const { bushes, stones, trees } = levelScenery(level);
      const [start, ...enemies] = spawns(level);

      it('are a few hundred, of bush sizes, growing in clumps', () => {
        expect(bushes.length).toBeGreaterThanOrEqual(200);
        expect(bushes.length).toBeLessThanOrEqual(600);
        for (const b of bushes) expect(b.r >= 0.8 && b.r <= 1.7 && b.h >= 1.1 && b.h <= 2.2).toBe(true);
        const close = bushes.filter((p) => bushes.some((q) => q !== p && Math.hypot(p.x - q.x, p.z - q.z) < 5));
        expect(close.length).toBeGreaterThan(0.85 * bushes.length);
      });

      it('give cover in the area fought over, and near every spawn', () => {
        expect(bushes.filter(inPlay).length).toBeGreaterThanOrEqual(120);
        for (const at of [start, ...enemies]) expect(bushes.filter((b) => dist(b, at) < 45).length).toBeGreaterThanOrEqual(5);
      });

      it('grow clear of the spawns and of the lines of sight between them, on the map', () => {
        for (const b of bushes) {
          for (const at of [start, ...enemies]) expect(dist(b, at) - b.r).toBeGreaterThanOrEqual(8);
          for (const e of enemies) expect(segmentDist(b, start, e) - b.r).toBeGreaterThanOrEqual(6);
          expect(Math.max(Math.abs(b.x), Math.abs(b.z)) + b.r).toBeLessThan(480);
        }
      });

      it('do not grow into stones, trees or walls', () => {
        for (const b of bushes) {
          for (const p of [...stones, ...trees]) expect(Math.hypot(p.x - b.x, p.z - b.z)).toBeGreaterThan(p.r + b.r);
          for (const o of level.obstacles) expect(boxDist(b, o)).toBeGreaterThan(b.r);
        }
      });
    });
  }
});
