import { describe, expect, it } from 'vitest';
import { LEVELS, type LevelDef, type ObstacleSpec } from '../../src/tank/levels';
import { levelScenery } from '../../src/tank/scenery';

type P = [number, number];

const spawns = (l: LevelDef): P[] => [l.playerStart, ...l.enemies.map((e) => e.pos)].map((p) => [p[0], p[2]]);
const dist = (a: { x: number; z: number }, [x, z]: P): number => Math.hypot(a.x - x, a.z - z);
const inPlay = (p: { x: number; z: number }): boolean => Math.abs(p.x) < 30 && p.z > -10 && p.z < 50;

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

  it('level 2 has a crest of 1.8 m or more between the player and the enemies', () => {
    let top = 0;
    for (let x = -8; x <= 9; x++) for (let z = 8; z <= 30; z++) top = Math.max(top, terrain.heightAt(x, z));
    expect(top).toBeGreaterThanOrEqual(1.8);
  });

  it('level 2 heights stay within 0..2.8 m and vanish towards the arena edge', () => {
    const v = terrain.vertices;
    let [lo, hi, edge] = [0, 0, 0];
    for (let i = 0; i < v.length; i += 3) {
      lo = Math.min(lo, v[i + 1]);
      hi = Math.max(hi, v[i + 1]);
      if (Math.abs(v[i]) > 85 || Math.abs(v[i + 2]) > 85) edge = Math.max(edge, v[i + 1]);
    }
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThanOrEqual(2.2);
    expect(hi).toBeLessThanOrEqual(2.8);
    expect(edge).toBe(0);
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

  it('level 2 is very nearly flat within 6 m of every spawn', () => {
    for (const [sx, sz] of spawns(level)) {
      let top = 0;
      for (let x = -6; x <= 6; x += 0.5) {
        for (let z = -6; z <= 6; z += 0.5) {
          if (Math.hypot(x, z) <= 6) top = Math.max(top, terrain.heightAt(sx + x, sz + z));
        }
      }
      expect(top).toBeLessThan(0.15);
    }
  });

  it('level 2: the central hill stops a low ray and lets a high one pass', () => {
    const t = terrain.raycastGround([0, 1.2, 0], [0, 1.2, 38])!;
    expect(t).toBeGreaterThan(0.1);
    expect(t).toBeLessThan(0.5);
    expect(terrain.heightAt(0, 38 * t)).toBeCloseTo(1.2, 5);
    expect(terrain.raycastGround([0, 3, 0], [0, 3, 38])).toBeNull();
  });
});

describe('level props', () => {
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

      it('has a few dozen stones and about a hundred trees of the right sizes', () => {
        expect(stones.length).toBeGreaterThanOrEqual(30);
        expect(stones.length).toBeLessThanOrEqual(60);
        expect(trees.length).toBeGreaterThanOrEqual(90);
        expect(trees.length).toBeLessThanOrEqual(160);
        for (const s of stones) {
          expect(s.r >= 0.7 && s.r <= 1.8 && s.h >= 1.2 && s.h <= 2.2).toBe(true);
        }
        for (const t of trees) {
          expect(t.r >= 0.2 && t.r <= 0.35 && t.h >= 3.5 && t.h <= 6).toBe(true);
        }
      });

      it('has several stones usable as cover, and fewer trees in the fighting area', () => {
        expect(stones.filter(inPlay).length).toBeGreaterThanOrEqual(8);
        const play = 60 * 60;
        const inside = trees.filter(inPlay).length / play;
        const outside = trees.filter((t) => !inPlay(t)).length / (180 * 180 - play);
        expect(inside).toBeLessThan(outside / 2);
      });

      it('keeps stones 4 m clear of the lines from the start to the enemies', () => {
        for (const s of stones) {
          for (const e of enemies) expect(segmentDist(s, start, e) - s.r).toBeGreaterThanOrEqual(4);
        }
      });

      it('keeps the spawns clear for 6 m', () => {
        for (const p of all) {
          for (const at of [start, ...enemies]) expect(dist(p, at) - p.r).toBeGreaterThanOrEqual(6);
        }
      });

      it('overlaps nothing: stones, trees and obstacles', () => {
        stones.forEach((s, i) => {
          for (const o of stones.slice(i + 1)) expect(dist(s, [o.x, o.z])).toBeGreaterThan(s.r + o.r);
          for (const t of trees) expect(dist(s, [t.x, t.z])).toBeGreaterThan(s.r + t.r);
        });
        trees.forEach((t, i) => {
          for (const o of trees.slice(i + 1)) expect(dist(t, [o.x, o.z])).toBeGreaterThan(t.r + o.r);
        });
        for (const p of all) {
          for (const o of level.obstacles) expect(boxDist(p, o)).toBeGreaterThan(p.r);
        }
      });

      it('stays inside 90 m', () => {
        for (const p of all) {
          expect(Math.max(Math.abs(p.x), Math.abs(p.z)) + p.r).toBeLessThan(90);
        }
      });
    });
  }
});
