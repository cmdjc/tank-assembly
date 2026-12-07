import { CATALOG } from '../parts/catalog';
import type { PartDef, PlacedPart, TankDesign } from '../parts/types';
import type { Progress } from './storage';

type V3 = [number, number, number];

export interface EnemySpec {
  design: TankDesign;
  pos: V3;
  /** Initial heading (rad, forward = (sin yaw, 0, cos yaw)). Defaults to facing the player start. */
  yaw?: number;
  /** AI aim error in metres at the target (see EnemyController). Default 0. */
  inaccuracy?: number;
  /** AI reaction time in seconds. Default 0.4. */
  reaction?: number;
}

export interface ObstacleSpec {
  kind: 'box' | 'ramp';
  center: V3;
  /** Half extents in metres. */
  half: V3;
  yaw?: number;
  /** Positive pitch raises the +z end (before yaw). */
  pitch?: number;
}

export interface LevelDef {
  id: 1 | 2 | 3;
  name: string;
  terrain: 'flat' | 'hills' | 'cover';
  playerStart: V3;
  enemies: EnemySpec[];
  obstacles: ObstacleSpec[];
}

const part = (uid: string, defId: string, pos: V3, rot: 0 | 1 | 2 | 3 = 0): PlacedPart => ({ uid, defId, pos, rot });

/** Light enemy: starter layout without the armor plate (weaker than the player's starter). */
function scout(): TankDesign {
  return {
    name: 'Scout',
    parts: [
      part('hull', 'hull-light', [0, 0, 0]),
      part('track-l', 'track-light', [-1, 0, 0]),
      part('track-r', 'track-light', [4, 0, 0]),
      part('engine', 'engine-small', [1, 2, 0]),
      part('ring', 'turret-ring', [1, 2, 2]),
      part('gun', 'gun-light', [1, 2, 4]),
    ],
  };
}

/** Starter layout with an armor plate behind. */
function raider(): TankDesign {
  return {
    name: 'Raider',
    parts: [...scout().parts, part('armor', 'armor-plate', [1, 0, -1])],
  };
}

/** Heavy hull, heavy tracks, large engine, heavy gun. */
function bulwark(): TankDesign {
  return {
    name: 'Bulwark',
    parts: [
      part('hull', 'hull-heavy', [0, 0, 0]),
      part('track-l', 'track-heavy', [-1, 0, 0]),
      part('track-r', 'track-heavy', [6, 0, 0]),
      part('engine', 'engine-large', [1, 2, 0]),
      part('ring', 'turret-ring', [2, 2, 3]),
      part('gun', 'gun-heavy', [2, 2, 5]),
    ],
  };
}

const FACE_PLAYER = Math.PI;
const deg = (d: number): number => (d * Math.PI) / 180;

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: 'Open Field',
    terrain: 'flat',
    playerStart: [0, 0.5, 0],
    enemies: [{ design: scout(), pos: [0, 0.5, 35], yaw: FACE_PLAYER, inaccuracy: 4, reaction: 0.8 }],
    obstacles: [],
  },
  {
    id: 2,
    name: 'Rolling Hills',
    terrain: 'hills',
    playerStart: [0, 0.5, 0],
    enemies: [
      { design: raider(), pos: [-8, 0.5, 36], yaw: FACE_PLAYER, inaccuracy: 4, reaction: 0.6 },
      { design: scout(), pos: [9, 0.5, 38], yaw: FACE_PLAYER, inaccuracy: 4, reaction: 0.6 },
    ],
    obstacles: [
      { kind: 'ramp', center: [-12, 0.85, 14], half: [4, 0.25, 5], pitch: deg(12) },
      { kind: 'ramp', center: [10, 0.85, 18], half: [4, 0.25, 5], pitch: deg(12), yaw: deg(180) },
      { kind: 'ramp', center: [0, 0.85, 24], half: [3, 0.25, 4], pitch: deg(10), yaw: deg(90) },
    ],
  },
  {
    id: 3,
    name: 'Fortified Ridge',
    terrain: 'cover',
    playerStart: [0, 0.5, 0],
    enemies: [
      { design: bulwark(), pos: [0, 0.5, 38], yaw: FACE_PLAYER, inaccuracy: 5, reaction: 0.7 },
      { design: scout(), pos: [-12, 0.5, 34], yaw: FACE_PLAYER, inaccuracy: 6, reaction: 0.8 },
      { design: scout(), pos: [12, 0.5, 34], yaw: FACE_PLAYER, inaccuracy: 6, reaction: 0.8 },
    ],
    // Flanking cover only: nothing sits on the straight lines between the start and the enemies
    // (the AI cannot path-find), so enemies are never stuck pressing against a wall.
    obstacles: [
      { kind: 'box', center: [-9, 1, 9], half: [2.5, 1, 0.4] },
      { kind: 'box', center: [9, 1, 9], half: [2.5, 1, 0.4] },
      { kind: 'box', center: [-15, 1, 20], half: [0.4, 1, 3] },
      { kind: 'box', center: [15, 1, 20], half: [0.4, 1, 3] },
    ],
  },
];

const clampLevels = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(3, Math.floor(n))) : 0);

/** Pure: levelsCompleted = max(current, id), clamped to 0..3; never lowers progress. */
export function completeLevel(p: Progress, id: number): Progress {
  return { ...p, levelsCompleted: Math.max(clampLevels(p.levelsCompleted), clampLevels(id)) };
}

/** Level N is playable iff N-1 levels are completed. */
export function isLevelAvailable(p: Progress, id: number): boolean {
  return Number.isInteger(id) && id >= 1 && id <= LEVELS.length && p.levelsCompleted >= id - 1;
}

export function availableParts(p: Progress): PartDef[] {
  return CATALOG.filter((d) => d.unlockedAfter <= p.levelsCompleted);
}

export function newlyUnlocked(before: Progress, after: Progress): PartDef[] {
  const had = new Set(availableParts(before).map((d) => d.id));
  return availableParts(after).filter((d) => !had.has(d.id));
}
