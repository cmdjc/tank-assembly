import { cloneDesign, computeStats, validate } from './design';
import { defaultParts } from './mounting';
import { turretsOf } from './turrets';
import { casematePreset, leePreset, scoutPreset } from './presets';
import type { Design, V3 } from './types';

export interface EnemySpec {
  design: Design;
  pos: V3;
  /** Initial heading (rad, forward = (sin yaw, 0, cos yaw)). */
  yaw?: number;
  /** AI aim error as an angle in milliradians (metres at 1 km). Default 0. */
  inaccuracy?: number;
  /** AI reaction time in seconds. Default 0.4. */
  reaction?: number;
}

export interface ObstacleSpec {
  kind: 'box' | 'ramp';
  roof?: { rise: number; across: boolean };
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
  terrain: 'flat' | 'hills' | 'wooded' | 'village' | 'cover';
  /** Money the player's design may cost at most. */
  budget: number;
  /** Fixes the layout of stones and trees (see scenery.ts). */
  seed: number;
  playerStart: V3;
  enemies: EnemySpec[];
  obstacles: ObstacleSpec[];
}

export interface Progress {
  levelsCompleted: number;
}

/** Light enemy: a scout with thin plates, a short gun and poor optics. */
export function gruntDesign(): Design {
  const d = scoutPreset();
  d.name = 'Grunt';
  d.hull.armor = { front: 20, side: 15, rear: 12, top: 10 };
  turretsOf(d)[0].armor = { front: 25, side: 15, rear: 12, top: 10 };
  turretsOf(d)[0].gun = { type: 'cannon', caliber: 40, length: 35, mantlet: 25 };
  d.parts = defaultParts(d, { driver: 'slit', cupola: 'hatch', magnification: 3 });
  return d;
}

/** The scout preset as an enemy. */
export function raiderDesign(): Design {
  const d = scoutPreset();
  d.name = 'Raider';
  return d;
}

/** Assault gun with a thinner front than the player's preset. */
export function stalkerDesign(): Design {
  const d = casematePreset();
  d.name = 'Stalker';
  d.hull.armor = { front: 50, side: 25, rear: 20, top: 12 };
  d.casemate!.gun = { type: 'cannon', caliber: 60, length: 40, mantlet: 55 };
  d.parts = defaultParts(d, { driver: 'block', cupola: 'slit', casemateSight: 'periscope' });
  return d;
}

/** Medium tank with both guns and heavier plates. */
export function bulwarkDesign(): Design {
  const d = leePreset();
  d.name = 'Bulwark';
  d.hull.armor = { front: 75, side: 45, rear: 35, top: 20 };
  turretsOf(d)[0].armor = { front: 70, side: 40, rear: 30, top: 18 };
  turretsOf(d)[0].gun = { type: 'cannon', caliber: 50, length: 50, mantlet: 70 };
  d.casemate!.gun = { type: 'cannon', caliber: 75, length: 40, mantlet: 70 };
  d.parts = defaultParts(d, { driver: 'block', cupola: 'armored', casemateSight: 'periscope', magnification: 5 });
  return d;
}

const FACE_PLAYER = Math.PI;

/** The grass of the three battlefields, which all average out to about this. */
const FIELD_GREEN = 0x7b933f;

/** The design in one coat of paint to suit the ground it fights on. */
const fieldPainted = (d: Design): Design => ({ ...d, paint: { pattern: 'solid', colors: [FIELD_GREEN], scale: 1 } });

/** The design with a set of light smoke launchers. */
const smoking = (d: Design): Design => ({ ...d, smoke: 'light' });

/** The design with a flash hider: its shots reveal it for less time and from less far. */
const hiding = (d: Design): Design => ({ ...d, flashHider: true });

/** The design with a muffler and a coat of mud, so it is heard from less far and hard to pick out. */
const quieted = (d: Design): Design => ({ ...d, muffler: 'muffler', mud: true });

/** The design with a blanket: a sentry that throws it over itself when it has seen nothing for a while. */
const covered = (d: Design): Design => ({ ...d, blanket: true });

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: 'Open Field',
    terrain: 'flat',
    budget: 5000,
    seed: 1,
    playerStart: [0, 0.6, -200],
    enemies: [{ design: fieldPainted(gruntDesign()), pos: [0, 0.6, 150], yaw: FACE_PLAYER, inaccuracy: 10, reaction: 0.8 }],
    obstacles: [],
  },
  {
    id: 2,
    name: 'Rolling Hills',
    terrain: 'hills',
    budget: 8000,
    seed: 2,
    playerStart: [0, 0.6, -200],
    enemies: [
      { design: fieldPainted(raiderDesign()), pos: [-70, 0.6, 160], yaw: FACE_PLAYER, inaccuracy: 12, reaction: 0.6 },
      { design: fieldPainted(hiding(smoking(gruntDesign()))), pos: [90, 0.6, 200], yaw: FACE_PLAYER, inaccuracy: 12, reaction: 0.6 },
    ],
    obstacles: [],
  },
  {
    id: 3,
    name: 'Fortified Ridge',
    terrain: 'cover',
    budget: 12000,
    seed: 3,
    playerStart: [0, 0.6, -200],
    enemies: [
      { design: fieldPainted(quieted(smoking(bulwarkDesign()))), pos: [0, 0.6, 220], yaw: FACE_PLAYER, inaccuracy: 4, reaction: 0.75 },
      { design: fieldPainted(stalkerDesign()), pos: [-120, 0.6, 180], yaw: FACE_PLAYER, inaccuracy: 6, reaction: 0.9 },
      { design: fieldPainted(covered(raiderDesign())), pos: [130, 0.6, 180], yaw: FACE_PLAYER, inaccuracy: 6, reaction: 0.9 },
    ],
    // Flanking cover only: nothing sits on the straight lines between the start and the enemies
    // (the AI cannot path-find), so enemies are never stuck pressing against a wall.
    obstacles: [
      // Beside the player's start.
      { kind: 'box', center: [-14, 1, -180], half: [2.5, 1, 0.4] },
      { kind: 'box', center: [14, 1, -180], half: [2.5, 1, 0.4] },
      { kind: 'box', center: [-30, 1, -160], half: [0.4, 1, 3] },
      { kind: 'box', center: [30, 1, -160], half: [0.4, 1, 3] },
      // Half way across.
      { kind: 'box', center: [-35, 1, -20], half: [6, 1, 0.4] },
      { kind: 'box', center: [40, 1, 10], half: [6, 1, 0.4] },
      // The enemy line.
      { kind: 'box', center: [-20, 1, 200], half: [5, 1, 0.4] },
      { kind: 'box', center: [20, 1, 200], half: [5, 1, 0.4] },
      { kind: 'box', center: [-145, 1, 160], half: [5, 1, 0.4] },
      { kind: 'box', center: [155, 1, 160], half: [5, 1, 0.4] },
    ],
  },
];

const clampLevels = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(LEVELS.length, Math.floor(n))) : 0);

/** Pure: levelsCompleted = max(current, id), clamped to 0..3; never lowers progress. */
export function completeLevel(p: Progress, id: number): Progress {
  return { ...p, levelsCompleted: Math.max(clampLevels(p.levelsCompleted), clampLevels(id)) };
}

/** Level N is playable iff N-1 levels are completed. */
export function isLevelAvailable(p: Progress, id: number): boolean {
  return Number.isInteger(id) && id >= 1 && id <= LEVELS.length && p.levelsCompleted >= id - 1;
}

export { cloneDesign };

/** Why `design` cannot start `level`, or null if it can. */
export function canEnter(level: LevelDef, design: Design, progress: Progress): string | null {
  if (!isLevelAvailable(progress, level.id)) return `Locked: beat level ${level.id - 1} first`;
  const errors = validate(design);
  if (errors.length) return `Design is not valid: ${errors[0]}`;
  const cost = computeStats(design).cost;
  if (cost > level.budget) return `Over budget: the design costs ${cost}, this level allows ${level.budget}`;
  return null;
}
