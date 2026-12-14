// What each viewport, cupola and gun sight is: mass, cost, plate, size and view. Starting values.
import { size } from './parts';
import { LIMITS, type CupolaType, type Part, type SightType, type ViewportType } from './types';

/**
 * Relative to the mounting surface: `height` stands out along the plate's normal. A box's `width`
 * runs across the facing and `depth` along it.
 */
export type PartSize =
  | { shape: 'box'; width: number; height: number; depth: number }
  | { shape: 'cylinder'; radius: number; height: number };

export interface View {
  /** Total horizontal arc in radians, centred on the facing (2 pi: all round). */
  azimuth: number;
  /** Total vertical arc in radians. */
  elevation: number;
  /** Metres; 0: nothing can be seen. */
  range: number;
  magnification: number;
}

export interface OpenState extends View {
  /** Plate in mm while open. */
  armor: number;
}

export interface PartSpec {
  name: string;
  /** kg. */
  mass: number;
  cost: number;
  /** Plate in mm, closed. */
  armor: number;
  size: PartSize;
  /** The view while closed (or always, if the part cannot open). */
  view: View;
  /** Null: the part cannot be opened or closed. */
  open: OpenState | null;
}

const rad = (deg: number): number => (deg * Math.PI) / 180;
const view = (azimuth: number, elevation: number, range: number, magnification = 1): View => ({
  azimuth: rad(azimuth),
  elevation: rad(elevation),
  range,
  magnification,
});
const open = (armor: number, v: View): OpenState => ({ armor, ...v });
const box = (width: number, height: number, depth: number): PartSize => ({ shape: 'box', width, height, depth });
const cylinder = (radius: number, height: number): PartSize => ({ shape: 'cylinder', radius, height });

/** The driver looks forward. */
export const DRIVER_SPECS: Record<ViewportType, PartSpec> = {
  slit: { name: 'Vision slit', mass: 8, cost: 20, armor: 30, size: box(0.3, 0.05, 0.08), view: view(50, 20, 250), open: null },
  visor: { name: 'Opening visor', mass: 20, cost: 50, armor: 40, size: box(0.4, 0.1, 0.22), view: view(40, 15, 230), open: open(8, view(110, 50, 500)) },
  periscope: { name: 'Periscope', mass: 12, cost: 130, armor: 15, size: box(0.22, 0.16, 0.18), view: view(100, 35, 450), open: null },
  block: { name: 'Vision block', mass: 15, cost: 80, armor: 35, size: box(0.32, 0.08, 0.14), view: view(80, 30, 400), open: null },
};

/** The commander looks all round. */
export const CUPOLA_SPECS: Record<CupolaType, PartSpec> = {
  hatch: { name: 'Flat hatch', mass: 30, cost: 30, armor: 15, size: cylinder(0.28, 0.06), view: view(0, 0, 0), open: open(8, view(360, 70, 650)) },
  slit: { name: 'Slit cupola', mass: 90, cost: 120, armor: 30, size: cylinder(0.3, 0.22), view: view(360, 15, 450), open: open(10, view(360, 70, 650)) },
  periscope: { name: 'Periscope cupola', mass: 80, cost: 260, armor: 30, size: cylinder(0.32, 0.18), view: view(360, 30, 550), open: open(10, view(360, 70, 700)) },
  ring: { name: 'Open ring', mass: 35, cost: 70, armor: 10, size: cylinder(0.32, 0.12), view: view(360, 80, 650), open: null },
  armored: { name: 'Armoured cupola', mass: 220, cost: 380, armor: 80, size: cylinder(0.34, 0.28), view: view(360, 20, 450), open: open(12, view(360, 70, 750)) },
};

/** A sight looks along its gun. */
export const SIGHT_SPECS: Record<SightType, PartSpec> = {
  // Cost, view and magnification of the telescopic sight follow its magnification setting (partSpec).
  telescopic: { name: 'Telescopic sight', mass: 20, cost: 100, armor: 30, size: cylinder(0.07, 0.12), view: view(15, 11.25, 650, 4), open: null },
  iron: { name: 'Open iron sight', mass: 4, cost: 15, armor: 5, size: box(0.1, 0.18, 0.3), view: view(40, 30, 300), open: null },
  periscope: { name: 'Periscope sight', mass: 15, cost: 120, armor: 20, size: box(0.18, 0.22, 0.22), view: view(30, 22, 500, 1.5), open: null },
  rangefinder: { name: 'Rangefinder', mass: 90, cost: 400, armor: 15, size: box(1.1, 0.18, 0.22), view: view(10, 8, 900, 6), open: null },
  armored: { name: 'Armoured sight', mass: 80, cost: 300, armor: 100, size: box(0.3, 0.25, 0.25), view: view(15, 10, 420, 2), open: open(15, view(50, 35, 650, 2)) },
};

function baseSpec(p: Part): PartSpec {
  if (p.kind === 'driver') return DRIVER_SPECS[p.type];
  if (p.kind === 'cupola') return CUPOLA_SPECS[p.type];
  if (p.type !== 'telescopic') return SIGHT_SPECS[p.type];
  const [min, max] = LIMITS.magnification;
  const m = Math.min(Math.max(size(p.magnification), min), max);
  const s = SIGHT_SPECS.telescopic;
  return { ...s, cost: s.cost + 25 * m, view: view(60 / m, 45 / m, 250 + 100 * m, m) };
}

/** The figures of a fitted part, with its size and magnification settings applied. */
export function partSpec(p: Part): PartSpec {
  const base = baseSpec(p);
  const k = size(p.scale);
  // A bigger part reaches further and shows a little more.
  const gain = 1 + 0.3 * (k - 1);
  const grow = <T extends View>(v: T): T => ({
    ...v,
    azimuth: Math.min(v.azimuth * gain, 2 * Math.PI),
    elevation: Math.min(v.elevation * gain, Math.PI),
    range: v.range * gain,
  });
  const s = base.size;
  return {
    name: base.name,
    mass: base.mass * k * k,
    cost: base.cost * k,
    armor: base.armor,
    size: s.shape === 'box' ? box(s.width * k, s.height * k, s.depth * k) : cylinder(s.radius * k, s.height * k),
    view: grow(base.view),
    open: base.open && grow(base.open),
  };
}

export const canOpen = (p: Part): boolean => baseSpec(p).open !== null;

/** What can be seen through the part; `isOpen` is ignored if it cannot open. */
export function partView(p: Part, isOpen: boolean): View {
  const s = partSpec(p);
  const { azimuth, elevation, range, magnification } = (isOpen && s.open) || s.view;
  return { azimuth, elevation, range, magnification };
}

/** Plate thickness of the part in mm. */
export function partArmor(p: Part, isOpen: boolean): number {
  const s = partSpec(p);
  return isOpen && s.open ? s.open.armor : s.armor;
}
