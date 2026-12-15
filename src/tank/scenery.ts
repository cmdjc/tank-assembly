// A level's ground and props. Everything follows from the level definition and its seed, so a level
// looks and plays the same every time.

import type { LevelDef, ObstacleSpec } from './levels';
import { GROUND_HALF, Terrain } from './terrain';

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
/** Hides tanks (concealment.ts); blocks nothing, shells and the AI's line of fire included. */
export type Bush = Prop;

export interface Scenery {
  terrain: Terrain;
  stones: Stone[];
  trees: Tree[];
  bushes: Bush[];
}

/**
 * Level 2's ridges and valleys, [x, z, radius along x, radius along z, height] with a raised-cosine
 * profile: exactly zero outside the ellipse, steepest slope height*pi/(2*smaller radius). They stay clear
 * of the spawns and the edge of the map.
 */
const HILLS: [number, number, number, number, number][] = [
  [0, 0, 320, 130, -7], // the valley the two sides face each other across
  [-75, 45, 90, 50, 3.5], // swells on its floor, to fight from behind
  [85, -55, 80, 50, 3],
  [-250, 20, 110, 300, 13], // flanking ridges
  [270, 60, 115, 290, 15],
  [-60, -370, 300, 95, 9], // behind the two lines
  [60, 365, 320, 100, 11],
  [-370, 340, 110, 110, 12],
  [360, -300, 130, 160, 11],
  [-340, -270, 120, 120, 9],
];

function hillHeight(x: number, z: number): number {
  let y = 0;
  for (const [cx, cz, rx, rz, h] of HILLS) {
    const d = Math.hypot((x - cx) / rx, (z - cz) / rz);
    if (d < 1) y += (h / 2) * (1 + Math.cos(Math.PI * d));
  }
  return y;
}

// Tree-covered shoulders flank a shallow pass. Taper into the existing hills.
function valleyHeight(x: number, z: number) {
  const shoulder = Math.max(0, 1 - Math.abs(Math.abs(x) - 78) / 72);
  const crest = 0.5 - 0.5 * Math.cos(Math.PI * shoulder);
  const fade = Math.max(0, Math.min(1, (310 - Math.abs(z)) / 100));
  return hillHeight(x,z) + fade * crest * (20 + 6 * Math.sin(z / 28 + Math.sign(x)) + 3 * Math.cos(z / 15));
}

/** Props stay this far inside the middle of the map, within reach of the tanks. */
const SPREAD = GROUND_HALF - 30;
/** Where the two sides fight: some rock clusters are put here. */
const PLAY = { x: 180, zMin: -230, zMax: 250 };
const NEAR_CLUSTERS = 18;
const FAR_CLUSTERS = 30;
const LONE_STONES = 30;
const TREE_LINES = 26;
const GROVES = 28;
const LONE_TREES = 80;
/** Spawns are clear for this far; trees keep this far off the lanes, so that they do not hide the enemy. */
const SPAWN_CLEAR = 10;
const TREE_LANE = 12;
/** Bush clumps scattered where the two sides fight, over the rest of the map, and round every spawn. */
const PLAY_CLUMPS = 40;
const FAR_CLUMPS = 30;
const SPAWN_CLUMPS = 4;
/**
 * Bushes keep this far off spawns, and off the lines between the start and the enemies, so that nothing
 * is screened at the start of a level and there is cover to move into.
 */
const BUSH_SPAWN_CLEAR = 8;
const BUSH_LANE = 6;
/** Side of a cell of the placement lookup; no smaller than two props and their gap. */
const CELL = 8;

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

export function villageLane(z: number) {
  return 4.8 * Math.sin(z * 0.047) + 2.1 * Math.sin(z * 0.081);
}

export function levelScenery(level: LevelDef): Scenery {
  const rng = mulberry32(level.seed);
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();

  const start: P = [level.playerStart[0], level.playerStart[2]];
  const enemies = level.enemies.map((e): P => [e.pos[0], e.pos[2]]);
  const stones: Stone[] = [];
  const trees: Tree[] = [];
  const cells = new Map<number, Prop[]>();
  const cellKey = (cx: number, cz: number): number => cx * 4096 + cz;

  /** Whether p leaves `gap` metres to every obstacle and prop placed so far. */
  const free = (p: Prop, gap: number): boolean => {
    if (!level.obstacles.every((o) => obstacleDist(p.x, p.z, o) > p.r + gap)) return false;
    const cx = Math.floor(p.x / CELL);
    const cz = Math.floor(p.z / CELL);
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        for (const q of cells.get(cellKey(i, j)) ?? []) if (Math.hypot(p.x - q.x, p.z - q.z) <= p.r + q.r + gap) return false;
      }
    }
    return true;
  };
  /**
   * Puts p in `list` if it is on the map, off the spawns, free of other things and at least `lane`
   * metres off the lines from the start to the enemies (the AI drives straight and cannot path-find).
   */
  const put = (list: Prop[], p: Prop, gap: number, lane: number): boolean => {
    if (level.terrain === 'village' && Math.abs(p.x-villageLane(p.z)) < p.r + 3.4) return false;
    if (Math.abs(p.x) > SPREAD || Math.abs(p.z) > SPREAD) return false;
    if (![start, ...enemies].every(([x, z]) => Math.hypot(p.x - x, p.z - z) >= SPAWN_CLEAR + p.r)) return false;
    if (!enemies.every((e) => segmentDist(p.x, p.z, start, e) >= lane + p.r) || !free(p, gap)) return false;
    list.push(p);
    const key = cellKey(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
    const cell = cells.get(key);
    if (cell) cell.push(p);
    else cells.set(key, [p]);
    return true;
  };
  const stone = (x: number, z: number): boolean =>
    put(stones, { x, z, r: between(0.7, 1.8), h: between(1.2, 2.2) }, 1, 4);
  const tree = (x: number, z: number): boolean =>
    put(trees, { x, z, r: between(0.2, 0.35), h: between(3.5, 6) }, 0.8, TREE_LANE);
  /** A point of the disc of radius r about (x, z). */
  const around = (x: number, z: number, r: number): P => {
    const a = between(0, Math.PI * 2);
    const d = Math.sqrt(rng()) * r;
    return [x + Math.cos(a) * d, z + Math.sin(a) * d];
  };

  const cluster = (x: number, z: number): void => {
    for (let n = Math.floor(between(3, 8)), tries = 0; n > 0 && tries < 30; tries++) if (stone(...around(x, z, 9))) n--;
  };
  for (let i = 0; i < NEAR_CLUSTERS; i++) cluster(between(-PLAY.x, PLAY.x), between(PLAY.zMin, PLAY.zMax));
  for (let i = 0; i < FAR_CLUSTERS; i++) cluster(between(-SPREAD, SPREAD), between(-SPREAD, SPREAD));
  for (let i = 0; i < LONE_STONES; i++) stone(between(-SPREAD, SPREAD), between(-SPREAD, SPREAD));

  // Tree lines, like hedgerows, mostly along or across the fight.
  for (let i = 0; i < TREE_LINES; i++) {
    let x = between(-SPREAD, SPREAD);
    let z = between(-SPREAD, SPREAD);
    const a = Math.floor(rng() * 2) * (Math.PI / 2) + between(-0.3, 0.3);
    for (let left = between(60, 180); left > 0; ) {
      tree(x + between(-1.5, 1.5), z + between(-1.5, 1.5));
      const step = between(4, 8);
      x += Math.cos(a) * step;
      z += Math.sin(a) * step;
      left -= step;
    }
  }
  for (let i = 0; i < GROVES; i++) {
    const x = between(-SPREAD, SPREAD);
    const z = between(-SPREAD, SPREAD);
    const radius = between(12, 28);
    for (let n = Math.floor(between(12, 32)); n > 0; n--) tree(...around(x, z, radius));
  }
  for (let i = 0; i < LONE_TREES; i++) tree(between(-SPREAD, SPREAD), between(-SPREAD, SPREAD));

  // Plant the valley last to keep existing rivalry tree IDs stable.
  if (level.terrain === 'wooded') {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 1150; i++) {
        const z = between(-210, 210);
        const x = side * (between(11, 101) + 6 * Math.sin(z / 19));
        put(trees, { x, z, r: between(0.24, 0.38), h: between(6, 12) }, 2.1, 9);
      }
    }
  }
  const bushes = growBushes(level, start, enemies, free);
  return { terrain: new Terrain(level.terrain === 'wooded' ? valleyHeight : level.terrain === 'hills' ? hillHeight : undefined), stones, trees, bushes };
}

/**
 * Clumps of bushes. They have a random stream of their own, so that they leave the stones and trees
 * where they are; within a clump they grow into one another.
 */
function growBushes(level: LevelDef, start: P, enemies: P[], free: (p: Prop, gap: number) => boolean): Bush[] {
  const rng = mulberry32(level.seed ^ 0x5eed);
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
  const bushes: Bush[] = [];
  const fits = (b: Bush): boolean =>
    (level.terrain !== 'village' || Math.abs(b.x-villageLane(b.z)) >= b.r+3.4) &&
    Math.max(Math.abs(b.x), Math.abs(b.z)) <= SPREAD &&
    [start, ...enemies].every(([x, z]) => Math.hypot(b.x - x, b.z - z) >= BUSH_SPAWN_CLEAR + b.r) &&
    enemies.every((e) => segmentDist(b.x, b.z, start, e) >= BUSH_LANE + b.r) &&
    bushes.every((q) => Math.hypot(b.x - q.x, b.z - q.z) > 0.6 * (b.r + q.r)) &&
    free(b, 0.3);
  /** Returns how many bushes it managed to plant. */
  const clump = (x: number, z: number): number => {
    let planted = 0;
    for (let n = Math.floor(between(3, 7)), tries = 0; planted < n && tries < 20; tries++) {
      const a = between(0, Math.PI * 2);
      const d = Math.sqrt(rng()) * 4;
      const b: Bush = { x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, r: between(0.8, 1.7), h: between(1.1, 2.2) };
      if (!fits(b)) continue;
      bushes.push(b);
      planted++;
    }
    return planted;
  };
  for (const [sx, sz] of [start, ...enemies]) {
    for (let n = 0, tries = 0; n < SPAWN_CLUMPS && tries < 40; tries++) {
      const a = between(0, Math.PI * 2);
      const d = between(16, 38);
      if (clump(sx + Math.cos(a) * d, sz + Math.sin(a) * d) >= 3) n++;
    }
  }
  for (let i = 0; i < PLAY_CLUMPS; i++) clump(between(-PLAY.x, PLAY.x), between(PLAY.zMin, PLAY.zMax));
  for (let i = 0; i < FAR_CLUMPS; i++) clump(between(-SPREAD, SPREAD), between(-SPREAD, SPREAD));
  return bushes;
}
