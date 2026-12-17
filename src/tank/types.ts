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
  /** 'wrap' runs one track round the whole hull profile; absent means 'wheels'. */
  style?: 'wheels' | 'wrap';
  /** Offsets in metres of the end wheels from their automatic place; z positive = outward, y positive = up. */
  ends: { front: { z: number; y: number }; rear: { z: number; y: number } };
}

export type GunType = 'cannon' | 'highVelocity' | 'howitzer' | 'autocannon';

export interface Gun {
  /** 'mg' is a machine gun (see mgSpec); absent means a cannon. */
  kind?: 'mg';
  /** The cannon family; absent means 'cannon'. Ignored for a machine gun. */
  type?: GunType;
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
  /** 'hull', or the id of the turret it sits in. */
  mount: 'hull' | string;
}

export type Internal =
  | (InternalBase & { kind: 'engine'; cylinders: number; bore: number; stroke: number })
  | (InternalBase & { kind: 'fuel'; length: number; radius: number })
  | (InternalBase & { kind: 'ammo'; rounds: number })
  | (InternalBase & { kind: 'mgbox'; rounds: number });

export interface Turret {
  /** Unique among the design's turrets; a gun mounted in it uses this as its slot. */
  id: string;
  /** What it stands on: null for the hull deck, else another turret's id. */
  parent: string | null;
  /** Local coordinates: origin at the ring centre, y = 0 at the base. */
  shape: Shape;
  ringZ: number;
  /** Sideways offset (metres) of the ring centre in the parent's frame (hull deck or parent turret, mount heading applied). */
  ringX: number;
  ringRadius: number;
  /** Radians: the heading the turret faces at traverse yaw 0, relative to its parent's frame. */
  mountYaw: number;
  armor: Armor;
  gun: Gun;
  gunY: number;
  /** A coaxial machine gun; it aims as the main gun does (always kind 'mg'). */
  coax?: Gun;
  cheek?: Cheek;
}

/**
 * A side gun in a box that bulges out of the hull side. `side` 'left' is +x, 'right' is -x (+z is
 * forward, +y up). `z` and `y` are the box centre in hull coordinates; `bulge` is how far the box
 * stands out past the hull's side at that point, in metres; `armor` is its plate thickness in mm.
 */
export interface Sponson {
  side: 'left' | 'right';
  z: number;
  y: number;
  bulge: number;
  gun: Gun;
  armor: number;
}

export interface Casemate {
  gun: Gun;
  y: number;
}

/** A machine gun in the hull front beside the casemate; `y` is its height (always kind 'mg'). */
export interface BowGun {
  gun: Gun;
  y: number;
}

/** 'casemate', 'bow', 'cupola:<partId>', 'coax:<turretId>', a sponson slot, or the id of the turret that carries the gun. */
export type GunSlot = 'casemate' | string;

export type ViewportType = 'slit' | 'visor' | 'periscope' | 'block';
export type CupolaType = 'hatch' | 'slit' | 'periscope' | 'ring' | 'armored';
export type SightType = 'telescopic' | 'iron' | 'periscope' | 'rangefinder' | 'armored';

/** The body a part is bolted to: lower hull, superstructure, or a turret by id. */
export type PartBody = 'hull' | 'upper' | string;

export interface Mount {
  body: PartBody;
  /** A point on the armor: hull coordinates for hull and upper, turret coordinates for the turret. */
  pos: V3;
  /** Outward unit normal of the plate there, in the same frame. */
  normal: V3;
}

interface PartBase {
  id: string;
  mount: Mount;
  /** Size setting; 1 is the standard part. */
  scale: number;
}

/** A fitted viewport, cupola or gun sight. Its figures are in optics.ts. */
export type Part =
  | (PartBase & { kind: 'driver'; type: ViewportType })
  | (PartBase & { kind: 'cupola'; type: CupolaType; /** A pintle machine gun (kind 'mg'). */ mg?: Gun })
  | (PartBase & { kind: 'sight'; type: SightType; gun: GunSlot; /** Telescopic sights only. */ magnification: number });

export type PartKind = Part['kind'];

export type PaintPattern = 'solid' | 'stripes' | 'blotches' | 'splinter' | 'adaptive';

/** Covers the whole tank. */
export interface Paint {
  pattern: PaintPattern;
  /** One to three 0xrrggbb colours, the base first; a solid paint shows only that one. */
  colors: number[];
  /** Size of the pattern's figures; 1 is the standard size. */
  scale: number;
}

/** A bunch of branches tied to the armor. Its figures are in camo.ts. */
export interface Foliage {
  id: string;
  kind: 'foliage';
  mount: Mount;
  scale: number;
}

/** Anything placed on the armor by the helpers in mounting.ts. */
export type Mountable = Part | Foliage;

/** Which bodies a camo net covers; 'hull' includes the superstructure. */
export type NetCover = 'none' | 'hull' | 'turret' | 'both';

/** Smoke launchers: none, or a set with two or three salvos (camo.ts). */
export type SmokeType = 'none' | 'light' | 'heavy' | 'dense' | 'engine';

/** Engine silencing: none, a muffler or a quiet engine (camo.ts MUFFLER_SPECS). */
export type Muffler = 'none' | 'muffler' | 'quiet';

/** A dummy tank to drop: none, a light one (1 use) or a heavy one (2 uses) (camo.ts DECOY_SPECS). */
export type DecoyType = 'none' | 'light' | 'heavy';

/** What is fitted to hide a tank; once hits have knocked pieces off, what is left of it (camo.ts). */
export interface Cover {
  foliage: readonly Foliage[];
  nets: NetCover;
}

export interface Design {
  version: 3;
  name: string;
  /** `upper` is an optional superstructure block, in hull coordinates, with the hull's armor. */
  hull: { shape: Shape; upper: Shape | null; armor: Armor; cheek?: Cheek; upperCheek?: Cheek };
  running: Running;
  turrets: Turret[];
  casemate: Casemate | null;
  internals: Internal[];
  parts: Part[];
  paint: Paint;
  foliage: Foliage[];
  nets: NetCover;
  smoke: SmokeType;
  /** At most one per side; absent means none. */
  sponsons?: Sponson[];
  /** A machine gun in the hull front; absent means none. */
  bowGun?: BowGun;
  /** An unditching beam on the roof (design.ts BEAM); absent means none. */
  beam?: boolean;
  /** Stealth gear (camo.ts); absent means none. */
  mud?: boolean;
  skirts?: boolean;
  flashHider?: boolean;
  silencer?: boolean;
  /** A camouflage blanket the tank can throw over itself (camo.ts BLANKET). */
  blanket?: boolean;
  muffler?: Muffler;
  decoy?: DecoyType;
}

/** Inclusive [min, max] for every adjustable design value. */
/** The most turrets a design may have. */
export const MAX_TURRETS = 4;

export const LIMITS: Record<string, [number, number]> = {
  wheelCount: [3, 8],
  wheelRadius: [0.2, 0.55],
  trackWidth: [0.25, 0.8],
  caliber: [20, 305],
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
  mgCaliber: [7, 15],
  mgRounds: [100, 2000],
  ringRadius: [0.35, 1.2],
  hullZ: [-4, 4],
  hullY: [0, 2],
  hullW: [0.5, 2],
  turretZ: [-2, 2],
  turretX: [-1.5, 1.5],
  mountYaw: [-Math.PI, Math.PI],
  turretY: [0, 1.4],
  turretW: [0.3, 1.6],
  endZ: [-0.4, 1.2],
  endY: [-0.2, 0.8],
  partScale: [0.75, 1.5],
  magnification: [2, 8],
  paintScale: [0.5, 2],
  foliageScale: [0.6, 1.6],
  sponsonBulge: [0.3, 1.6],
  sponsonZ: [-2, 2],
  sponsonY: [0, 2],
};
