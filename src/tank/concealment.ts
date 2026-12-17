// How hard a tank is to pick out. `factor` multiplies the range at which an observer's optics see it:
//
//   left   = (1 - W.paint * paint) * (1 - W.still * still) * (1 - W.size * size)
//          * (1 - W.cover * cover) * (1 - W.vegetation * vegetation) * (1 - W.hullDown * hullDown)
//   factor = clamp(left / ORDINARY, FLOOR, 1)
//
// Each score is 0..1 and each weight W is the share of the view range that score takes away at its best.
// ORDINARY is what any tank hides without trying (still, small, one coat of fitting paint): the view
// ranges of the optics are quoted against such a tank, so only what is hidden beyond it counts.
// Moving keeps only MOVING_KEEP of what paint, cover and vegetation hide, and loses `still`. A tank
// that has just fired has no concealment at all. Pure.
import { MUD_ID, paintColors } from './camo';
import { boundsOf, hullSolids } from './geometry';
import { highestRoof } from './turrets';
import { groundColor, linearOfHex, smooth, type RGB } from './groundColor';
import { TRACK_THICKNESS } from './running';
import type { Prop } from './scenery';
import type { Terrain } from './terrain';
import type { Cover, Design, V3 } from './types';

export type { Cover };

const SHARES = {
  /** The factor never goes below this: the best concealed tank is seen at half the range. */
  FLOOR: 0.5,
  WEIGHT: {
    /** Paint that matches the ground. */
    paint: 0.35,
    /** Standing still. */
    still: 0.1,
    /** A low, small shape. */
    size: 0.1,
    /** Foliage and nets fitted. */
    cover: 0.4,
    /** Bushes and trees in the way. */
    vegetation: 0.35,
    /** Standing with the hull below the ground line toward the observer. */
    hullDown: 0.3,
  },
  /** Share of the paint, cover and vegetation scores a moving tank keeps. */
  MOVING_KEEP: 0.35,
  /** Mud: share of what the paint does not yet hide that it takes away. */
  MUD: 0.3,
  /**
   * Adaptive paint: the match it reaches standing still for ADAPT_SECONDS. Its match grows linearly from
   * 0 with that time and is scored like a pattern (the square of the average match), in place of the
   * match to the ground, so at full match it scores ADAPT_MATCH squared, the best case of a pattern.
   */
  ADAPT_MATCH: 1,
  ADAPT_SECONDS: 4,
  /** Hull-down: how far toward the observer the ground is sampled (m). */
  HULL_DOWN_REACH: 3,
  /** A sneaking tank counts as at least this still. */
  SNEAK_STILL: 0.6,
  /** Fully still up to this speed (m/s), fully moving from the second. */
  STILL_SPEED: 0.3,
  MOVING_SPEED: 1.5,
  /** Paint: Oklab distance to the ground that still counts as a full match, and from which it counts nothing. */
  MATCH_FULL: 0.04,
  MATCH_NONE: 0.12,
  /**
   * A solid paint keeps only this share of its match, one flat colour leaving the outline whole. A
   * pattern of two or more colours scores the square of their average match: it breaks the outline up,
   * but a colour that clashes costs more than its share.
   */
  SOLID: 0.35,
  /** The ground is sampled under the tank and this far beyond it, away from the observer (m). */
  BACKGROUND: [0, 6, 12],
  /** Size: heights (m, to the turret roof) and ground areas (m2) scoring 1 and 0; height counts most. */
  LOW: 1.4,
  TALL: 2.6,
  SMALL: 9,
  BIG: 16,
  HEIGHT_SHARE: 0.65,
  /** Cover: per foliage bunch of size 1, and per net. */
  BUNCH: 0.08,
  NET: { hull: 0.45, turret: 0.25 },
  /** Vegetation counts this far from the tank toward the observer (m). */
  VEG_REACH: 25,
  /** Half the width of a tank, as far as screening it goes (m). */
  TANK_HALF: 1.6,
  /** A tree hides like a ball of this radius, this much of what a bush does. */
  TREE_RADIUS: 1.2,
  TREE_OPACITY: 0.6,
  /** This much screening (bushes squarely in the way) scores 1. */
  VEG_FULL: 1.5,
} as const;

/** A tank this small in its size score, about the Scout's, is nothing out of the ordinary. */
const ORDINARY_SIZE = 0.6;

export const CONCEALMENT = {
  ...SHARES,
  /** See the top of the file. */
  ORDINARY: (1 - SHARES.WEIGHT.paint * SHARES.SOLID) * (1 - SHARES.WEIGHT.still) * (1 - SHARES.WEIGHT.size * ORDINARY_SIZE),
} as const;

/** An `on` blanket keeps this share of `left`, and lowers the factor floor to BLANKET_FLOOR (a third of the range). */
export const BLANKET_LEFT = 0.6;
export const BLANKET_FLOOR = 0.34;

const C = CONCEALMENT;

/** The vegetation and ground a tank is seen against. */
export interface ConcealmentScene {
  terrain: Terrain;
  bushes: readonly Prop[];
  /** Felled trees hide nothing. */
  trees: readonly (Prop & { fallen?: unknown })[];
}

export interface ConcealmentTarget extends Cover {
  design: Design;
  /** World position of the design origin. */
  pos: V3;
  /** How fast it is moving (m/s, turning on the spot included). */
  motion: number;
  /** Has just fired. */
  revealed: boolean;
  /** Sneaking: counts as at least SNEAK_STILL of standing still. */
  sneak?: boolean;
  /** Seconds standing still, for adaptive paint. */
  stillFor?: number;
  /** What hits have knocked off (mud is 'mud'). */
  knocked?: readonly string[];
  /** The blanket's state; only `on` hides anything, and counts as fully still. */
  blanket?: 'off' | 'deploying' | 'on' | 'lost';
}

export interface Concealment {
  /** Multiplies the view range, FLOOR..1. */
  factor: number;
  /** 0 (in plain view) to 1 (as hidden as a tank can be), for display. */
  amount: number;
  revealed: boolean;
  paint: number;
  still: number;
  size: number;
  cover: number;
  vegetation: number;
  /** 0 (hull above the ground line) to 1 (all of it below). */
  hullDown: number;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Linear RGB to Oklab, where equal distances look about equally different. */
function oklab([r, g, b]: RGB): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Ground-plane unit vector from the observer to the tank; null without an observer. */
function sightDirection(pos: V3, eye: V3 | null): [number, number] | null {
  if (!eye) return null;
  const x = pos[0] - eye[0];
  const z = pos[2] - eye[2];
  const d = Math.hypot(x, z);
  return d > 1e-6 ? [x / d, z / d] : null;
}

function paintScore(design: Design, pos: V3, eye: V3 | null, terrain: Terrain, stillFor: number): number {
  if (design.paint.pattern === 'adaptive') {
    const match = C.ADAPT_MATCH * clamp01(stillFor / C.ADAPT_SECONDS);
    return match * match;
  }
  const colors = paintColors(design.paint).map((c) => oklab(linearOfHex(c)));
  const away = sightDirection(pos, eye);
  const offsets = away ? C.BACKGROUND : [0];
  let total = 0;
  for (const d of offsets) {
    const ground = oklab(groundColor(terrain, pos[0] + (away?.[0] ?? 0) * d, pos[2] + (away?.[1] ?? 0) * d));
    const match = colors.map(
      (c) => 1 - smooth(C.MATCH_FULL, C.MATCH_NONE, Math.hypot(c[0] - ground[0], c[1] - ground[1], c[2] - ground[2])),
    );
    const mean = match.reduce((a, b) => a + b, 0) / match.length;
    total += new Set(paintColors(design.paint)).size > 1 ? mean * mean : C.SOLID * mean;
  }
  return total / offsets.length;
}

/** The size score only depends on the design's shape, so it is worked out once. */
const sizes = new WeakMap<Design, number>();
const heights = new WeakMap<Design, number>();
/** Height from the ground to the turret roof (m); 0 for no hull. */
function tankHeight(d: Design): number {
  let height = heights.get(d);
  if (height !== undefined) return height;
  const hull = boundsOf(hullSolids(d));
  if (!hull) return 0;
  const roof = highestRoof(d);
  const top = roof ? Math.max(hull.max[1], roof.y) : hull.max[1];
  // The hull's lowest plate stands about a wheel's radius and a track off the ground.
  height = top - hull.min[1] + d.running.wheelRadius + TRACK_THICKNESS;
  heights.set(d, height);
  return height;
}
function sizeScore(d: Design): number {
  let score = sizes.get(d);
  if (score !== undefined) return score;
  const hull = boundsOf(hullSolids(d));
  if (!hull) return 0;
  const height = tankHeight(d);
  const area = (hull.max[2] - hull.min[2]) * 2 * (hull.max[0] + d.running.trackWidth);
  const low = clamp01((C.TALL - height) / (C.TALL - C.LOW));
  const small = clamp01((C.BIG - area) / (C.BIG - C.SMALL));
  score = C.HEIGHT_SHARE * low + (1 - C.HEIGHT_SHARE) * small;
  sizes.set(d, score);
  return score;
}

function coverScore({ foliage, nets }: Cover): number {
  const net = (nets === 'hull' || nets === 'both' ? C.NET.hull : 0) + (nets === 'turret' || nets === 'both' ? C.NET.turret : 0);
  return clamp01(net + foliage.reduce((sum, f) => sum + C.BUNCH * f.scale * f.scale, 0));
}

/**
 * How much of the tank the plants hide, seen along (dx, dz) from `back` metres away. `height(d)` is the
 * height of the sight line d metres short of the tank.
 */
function screening(scene: ConcealmentScene, pos: V3, dx: number, dz: number, back: number, height: (d: number) => number): number {
  let total = 0;
  const add = (p: Prop, radius: number, opacity: number): void => {
    const x = p.x - pos[0];
    const z = p.z - pos[2];
    if (Math.abs(x) > C.VEG_REACH + radius || Math.abs(z) > C.VEG_REACH + radius) return;
    /** Metres from the tank toward the observer. */
    const along = -(x * dx + z * dz);
    // A plant the tank stands in counts; one behind it, or by the observer, does not.
    if (along < -radius / 2 || along > Math.min(C.VEG_REACH, back / 2)) return;
    const across = Math.abs(x * dz - z * dx);
    const overlap = clamp01((radius + C.TANK_HALF - across) / (2 * Math.min(radius, C.TANK_HALF)));
    if (overlap <= 0 || height(Math.max(0, along)) > scene.terrain.heightAt(p.x, p.z) + p.h + 0.3) return;
    total += overlap * opacity;
  };
  for (const b of scene.bushes) add(b, b.r, 1);
  for (const t of scene.trees) if (!t.fallen) add(t, C.TREE_RADIUS, C.TREE_OPACITY);
  return clamp01(total / C.VEG_FULL);
}

/** The share of the hull below the ground 3 m toward the observer; 0 with no observer. */
function hullDownScore(target: ConcealmentTarget, eye: V3 | null, heightAt: (x: number, z: number) => number): number {
  const away = sightDirection(target.pos, eye);
  const height = tankHeight(target.design);
  if (!away || !(height > 0)) return 0;
  const here = heightAt(target.pos[0], target.pos[2]);
  const ahead = heightAt(target.pos[0] - away[0] * C.HULL_DOWN_REACH, target.pos[2] - away[1] * C.HULL_DOWN_REACH);
  return clamp01((ahead - here) / height);
}

/** Bearings averaged over when there is no particular observer. */
const BEARINGS = 8;

function vegetationScore(pos: V3, eye: V3 | null, scene: ConcealmentScene): number {
  const middle = pos[1] + 0.5;
  const direction = sightDirection(pos, eye);
  if (eye && direction) {
    const back = Math.hypot(pos[0] - eye[0], pos[2] - eye[2]);
    return screening(scene, pos, direction[0], direction[1], back, (d) => middle + ((eye[1] - middle) * d) / back);
  }
  let total = 0;
  for (let i = 0; i < BEARINGS; i++) {
    const a = (i / BEARINGS) * Math.PI * 2;
    total += screening(scene, pos, Math.sin(a), Math.cos(a), Infinity, () => middle);
  }
  return total / BEARINGS;
}

/**
 * How concealed `target` is from an observer looking from `eye` (a world point), or, with null, all
 * round: the ground under it and the plants about it.
 */
export function concealment(
  target: ConcealmentTarget,
  eye: V3 | null,
  scene: ConcealmentScene,
  heightAt: (x: number, z: number) => number = () => 0,
): Concealment {
  const covered = target.blanket === 'on';
  const still0 = covered ? 1 : 1 - smooth(C.STILL_SPEED, C.MOVING_SPEED, target.motion);
  const still = target.sneak ? Math.max(still0, C.SNEAK_STILL) : still0;
  const keep = C.MOVING_KEEP + (1 - C.MOVING_KEEP) * still;
  let paint = paintScore(target.design, target.pos, eye, scene.terrain, target.stillFor ?? 0);
  if (target.design.mud && !target.knocked?.includes(MUD_ID)) paint = 1 - (1 - paint) * (1 - C.MUD);
  const scores = {
    paint,
    still,
    size: sizeScore(target.design),
    cover: coverScore(target),
    vegetation: vegetationScore(target.pos, eye, scene),
    hullDown: hullDownScore(target, eye, heightAt),
  };
  const w = C.WEIGHT;
  const left =
    (covered ? BLANKET_LEFT : 1) *
    (1 - w.paint * scores.paint * keep) *
    (1 - w.still * scores.still) *
    (1 - w.size * scores.size) *
    (1 - w.cover * scores.cover * keep) *
    (1 - w.vegetation * scores.vegetation * keep) *
    (1 - w.hullDown * scores.hullDown * keep);
  const floor = covered ? BLANKET_FLOOR : C.FLOOR;
  const factor = target.revealed ? 1 : Math.min(1, Math.max(floor, left / C.ORDINARY));
  return { factor, amount: (1 - factor) / (1 - floor), revealed: target.revealed, ...scores };
}
