// A level's ground and props. Everything follows from the level definition and its seed, so a level
// looks and plays the same every time.

import type { LevelDef, ObstacleSpec } from './levels';
import { Terrain } from './terrain';

/** A prop standing at (x, z): radius r, height h above the ground there. */
export interface Prop {
  x: number;
  z: number;
  r: number;
  h: number;
}
/** Blocks tanks and shells. */
export type Stone = Prop;
/** Blocks nothing; r is the trunk radius. */
export type Tree = Prop;

export interface Scenery {
  terrain: Terrain;
  stones: Stone[];
  trees: Tree[];
}

/**
 * Round hills [x, z, radius, height] with a raised-cosine profile: exactly zero beyond the radius,
 * steepest slope height*pi/(2*radius). They stay clear of level 2's spawns and the arena edge.
 */
const HILLS: [number, number, number, number][] = [
  [0, 20, 13, 1.9], // between the player and the enemies
  [-28, 14, 18, 2.5],
  [28, 16, 18, 2.4],
  [-30, 54, 18, 2.5],
  [28, 60, 18, 2.3],
  [2, 64, 20, 2.5],
  [8, -28, 20, 2.5],
  [-36, -22, 22, 2.5],
  [52, -12, 22, 2.5],
  [-60, 28, 22, 2.4],
  [58, 42, 22, 2.5],
  [-50, -60, 22, 2.5],
  [42, -58, 22, 2.4],
  [-58, 62, 20, 2.3],
];

function hillHeight(x: number, z: number): number {
  let y = 0;
  for (const [cx, cz, r, h] of HILLS) {
    const d = Math.hypot(x - cx, z - cz);
    if (d < r) y += (h / 2) * (1 + Math.cos((Math.PI * d) / r));
  }
  return y;
}

/** Where the fighting happens; some stones are put here and most trees are not. */
const PLAY = { x: 30, zMin: -10, zMax: 50 };
const NEAR_STONES = 14;
const FAR_STONES = 30;
const TREES = 120;

export function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = [number, number];

function segmentDist(x: number, z: number, [ax, az]: P, [bx, bz]: P): number {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/** Ground-plane distance to an obstacle's footprint. */
function obstacleDist(x: number, z: number, o: ObstacleSpec): number {
  const c = Math.cos(o.yaw ?? 0);
  const s = Math.sin(o.yaw ?? 0);
  const dx = x - o.center[0];
  const dz = z - o.center[2];
  return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - o.half[0]), Math.max(0, Math.abs(dx * s + dz * c) - o.half[2]));
}

export function levelScenery(level: LevelDef): Scenery {
  const rng = mulberry32(level.seed);
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();

  const start: P = [level.playerStart[0], level.playerStart[2]];
  const enemies = level.enemies.map((e): P => [e.pos[0], e.pos[2]]);
  const stones: Stone[] = [];
  const trees: Tree[] = [];

  /** Whether p leaves `gap` metres to every spawn-free circle, obstacle and prop placed so far. */
  const clear = (p: Prop, gap: number): boolean =>
    [start, ...enemies].every(([x, z]) => Math.hypot(p.x - x, p.z - z) >= 6 + p.r) &&
    level.obstacles.every((o) => obstacleDist(p.x, p.z, o) > p.r + gap) &&
    [...stones, ...trees].every((q) => Math.hypot(p.x - q.x, p.z - q.z) > p.r + q.r + gap);
  /** Stones also stay out of the lanes, since the AI drives straight and cannot path-find. */
  const offLanes = (p: Prop): boolean => enemies.every((e) => segmentDist(p.x, p.z, start, e) >= 4 + p.r);

  const addStones = (count: number, x: number, zMin: number, zMax: number): void => {
    const target = stones.length + count;
    for (let i = 0; i < 5000 && stones.length < target; i++) {
      const s = { x: between(-x, x), z: between(zMin, zMax), r: between(0.7, 1.8), h: between(1.2, 2.2) };
      if (offLanes(s) && clear(s, 1)) stones.push(s);
    }
  };
  addStones(NEAR_STONES, PLAY.x - 2, PLAY.zMin + 2, PLAY.zMax - 2);
  addStones(FAR_STONES, 85, -85, 85);

  for (let i = 0; i < 20000 && trees.length < TREES; i++) {
    const t = { x: between(-89, 89), z: between(-89, 89), r: between(0.2, 0.35), h: between(3.5, 6) };
    const outside = Math.hypot(Math.max(0, Math.abs(t.x) - PLAY.x), Math.max(0, PLAY.zMin - t.z, t.z - PLAY.zMax));
    // Thin near the fight, full density about 30 m away from it.
    if (rng() < 0.08 + outside / 30 && clear(t, 0.8)) trees.push(t);
  }

  return { terrain: new Terrain(level.terrain === 'hills' ? hillHeight : undefined), stones, trees };
}
