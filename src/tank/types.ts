// Units: metres, kg, mm for armor/caliber/bore/stroke. +z forward, +y up.

export type V3 = [number, number, number];

/** w is the half width; the point is mirrored to x = ±w. */
export interface ShapePoint {
  z: number;
  y: number;
  w: number;
}
export type Shape = ShapePoint[]; // 4..8 points

/** Plate thickness in mm per face class; the bottom uses `top`. */
export interface Armor {
  front: number;
  side: number;
  rear: number;
  top: number;
  /** The cheek plates; the front thickness while unset. */
  cheek?: number;
}

export type FaceClass = 'front' | 'side' | 'rear' | 'top' | 'bottom' | 'cheek';

/**
 * Angled front corners, mirrored left and right: a vertical plate cut across each. `depth` is how far
 * back from the nose it reaches, `width` how far in from the side, both in metres. Zero in either
 * means no cheek.
 */
export interface Cheek {
  depth: number;
  width: number;
}

export interface Running {
  wheelCount: number;
  wheelRadius: number;
  wheelStyle: 'large' | 'bogie' | 'interleaved';
  sprocket: 'front' | 'rear';
  trackWidth: number;
  /** Offsets in metres of the end wheels from their automatic place; z positive = outward, y positive = up. */
  ends: { front: { z: number; y: number }; rear: { z: number; y: number } };
}

export interface Gun {
  caliber: number;
  /** In calibers. */
  length: number;
  mantlet: number;
}

interface InternalBase {
  id: string;
  /** Centre. */
  pos: V3;
  axis: 'x' | 'z';
  mount: 'hull' | 'turret';
}

export type Internal =
  | (InternalBase & { kind: 'engine'; cylinders: number; bore: number; stroke: number })
  | (InternalBase & { kind: 'fuel'; length: number; radius: number })
  | (InternalBase & { kind: 'ammo'; rounds: number });

export interface Turret {
  /** Local coordinates: origin at the ring centre, y = 0 at the base. */
  shape: Shape;
  ringZ: number;
  ringRadius: number;
  armor: Armor;
  gun: Gun;
  gunY: number;
  cheek?: Cheek;
}

export interface Casemate {
  gun: Gun;
  y: number;
}

export interface Design {
  version: 2;
  name: string;
  /** `upper` is an optional superstructure block, in hull coordinates, with the hull's armor. */
  hull: { shape: Shape; upper: Shape | null; armor: Armor; cheek?: Cheek; upperCheek?: Cheek };
  running: Running;
  turret: Turret | null;
  casemate: Casemate | null;
  internals: Internal[];
}

/** Inclusive [min, max] for every adjustable design value. */
export const LIMITS: Record<string, [number, number]> = {
  wheelCount: [3, 8],
  wheelRadius: [0.2, 0.55],
  trackWidth: [0.25, 0.8],
  caliber: [20, 152],
  gunLength: [20, 70],
  armor: [10, 200],
  mantlet: [10, 200],
  cheekDepth: [0, 8],
  cheekWidth: [0, 2],
  cylinders: [2, 12],
  bore: [60, 170],
  stroke: [60, 200],
  fuelLength: [0.3, 2.5],
  fuelRadius: [0.1, 0.6],
  rounds: [1, 60],
  ringRadius: [0.35, 1.2],
  hullZ: [-4, 4],
  hullY: [0, 2],
  hullW: [0.5, 2],
  turretZ: [-2, 2],
  turretY: [0, 1.4],
  turretW: [0.3, 1.6],
  endZ: [-0.4, 1.2],
  endY: [-0.2, 0.8],
};
