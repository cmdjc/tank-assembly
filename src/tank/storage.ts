// Save slots and campaign progress in localStorage. Loading never throws: anything that is not a
// complete, in-range version 2 design comes back as null.
import { defaultPaint, MAX_FOLIAGE, MAX_PAINT_COLORS, SMOKE_SPECS } from './camo';
import { buildSolid } from './geometry';
import { defaultParts } from './mounting';
import { CUPOLA_SPECS, DRIVER_SPECS, SIGHT_SPECS } from './optics';
import {
  LIMITS,
  type Armor,
  type Cheek,
  type Design,
  type Foliage,
  type Gun,
  type Internal,
  type Mount,
  type Paint,
  type Part,
  type Running,
  type Shape,
  type V3,
} from './types';

const SLOTS = 5;
const MAX_LEVELS = 3;
const DESIGN_KEY = (slot: number): string => `tank-assembly:v2:design:${slot}`;
const PROGRESS_KEY = 'tank-assembly:v2:progress';
/** Internals and parts may sit anywhere reasonable; the validator judges whether they fit. */
const POS_LIMIT = 6;

export interface Progress {
  /** 0..3 */
  levelsCompleted: number;
}

export const SLOT_COUNT = SLOTS;

function defaultStore(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null; // blocked cookies
  }
}

const validSlot = (slot: number): boolean => Number.isInteger(slot) && slot >= 0 && slot < SLOTS;

function readJson(store: Storage | null, key: string): unknown {
  try {
    const raw = store?.getItem(key) ?? null;
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Thrown inside the parser to bail out of a bad file; always caught in loadDesign. */
class Bad extends Error {}
const bad = (): never => {
  throw new Bad();
};

function num(v: unknown, key: string, whole = false): number {
  const [min, max] = LIMITS[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v))) return bad();
  return v;
}
const rec = (v: unknown): Rec => (isRecord(v) ? v : bad());
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T => (options.includes(v as T) ? (v as T) : bad());

function shape(v: unknown, prefix: 'hull' | 'turret'): Shape {
  if (!Array.isArray(v)) return bad();
  const s = v.map((p) => {
    const r = rec(p);
    return { z: num(r.z, `${prefix}Z`), y: num(r.y, `${prefix}Y`), w: num(r.w, `${prefix}W`) };
  });
  return buildSolid(s) ? s : bad();
}

function armor(v: unknown): Armor {
  const r = rec(v);
  const out: Armor = { front: num(r.front, 'armor'), side: num(r.side, 'armor'), rear: num(r.rear, 'armor'), top: num(r.top, 'armor') };
  if (r.cheek !== undefined) out.cheek = num(r.cheek, 'armor');
  return out;
}

/** Saves from before cheeks have no field at all: they load without one. */
function cheek<K extends 'cheek' | 'upperCheek'>(key: K, v: unknown): Partial<Record<K, Cheek>> {
  if (v === undefined) return {};
  const r = rec(v);
  return { [key]: { depth: num(r.depth, 'cheekDepth'), width: num(r.width, 'cheekWidth') } } as Record<K, Cheek>;
}

function gun(v: unknown): Gun {
  const r = rec(v);
  return { caliber: num(r.caliber, 'caliber'), length: num(r.length, 'gunLength'), mantlet: num(r.mantlet, 'mantlet') };
}

function running(v: unknown): Running {
  const r = rec(v);
  const end = (e: unknown) => {
    const o = rec(e);
    return { z: num(o.z, 'endZ'), y: num(o.y, 'endY') };
  };
  const ends = rec(r.ends);
  return {
    wheelCount: num(r.wheelCount, 'wheelCount', true),
    wheelRadius: num(r.wheelRadius, 'wheelRadius'),
    wheelStyle: oneOf(r.wheelStyle, ['large', 'bogie', 'interleaved'] as const),
    sprocket: oneOf(r.sprocket, ['front', 'rear'] as const),
    trackWidth: num(r.trackWidth, 'trackWidth'),
    ends: { front: end(ends.front), rear: end(ends.rear) },
  };
}

/** An id shared by no other internal or part. */
function id(v: unknown, seen: Set<string>): string {
  if (typeof v !== 'string' || v === '' || v.length > 40 || seen.has(v)) return bad();
  seen.add(v);
  return v;
}

function vec(v: unknown, limit: number): V3 {
  if (!Array.isArray(v) || v.length !== 3) return bad();
  return v.map((n) => (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= limit ? n : bad())) as V3;
}

function mount(v: unknown): Mount {
  const r = rec(v);
  const normal = vec(r.normal, 1.001);
  if (Math.abs(Math.hypot(...normal) - 1) > 0.01) return bad();
  return { body: oneOf(r.body, ['hull', 'upper', 'turret'] as const), pos: vec(r.pos, POS_LIMIT), normal };
}

const typesOf = <K extends string>(specs: Record<K, unknown>): K[] => Object.keys(specs) as K[];

function part(v: unknown, seen: Set<string>): Part {
  const r = rec(v);
  const base = { id: id(r.id, seen), scale: num(r.scale, 'partScale'), mount: mount(r.mount) };
  switch (oneOf(r.kind, ['driver', 'cupola', 'sight'] as const)) {
    case 'driver':
      return { ...base, kind: 'driver', type: oneOf(r.type, typesOf(DRIVER_SPECS)) };
    case 'cupola':
      return { ...base, kind: 'cupola', type: oneOf(r.type, typesOf(CUPOLA_SPECS)) };
    default:
      return {
        ...base,
        kind: 'sight',
        type: oneOf(r.type, typesOf(SIGHT_SPECS)),
        gun: oneOf(r.gun, ['turret', 'casemate'] as const),
        magnification: num(r.magnification, 'magnification'),
      };
  }
}

function paint(v: unknown): Paint {
  const r = rec(v);
  const colors = r.colors;
  if (!Array.isArray(colors) || colors.length < 1 || colors.length > MAX_PAINT_COLORS) return bad();
  return {
    pattern: oneOf(r.pattern, ['solid', 'stripes', 'blotches', 'splinter'] as const),
    colors: colors.map((c) => (typeof c === 'number' && Number.isInteger(c) && c >= 0 && c <= 0xffffff ? c : bad())),
    scale: num(r.scale, 'paintScale'),
  };
}

function foliage(v: unknown, seen: Set<string>): Foliage {
  const r = rec(v);
  return { id: id(r.id, seen), kind: oneOf(r.kind, ['foliage'] as const), scale: num(r.scale, 'foliageScale'), mount: mount(r.mount) };
}

function internal(v: unknown, seen: Set<string>): Internal {
  const r = rec(v);
  const base = { id: id(r.id, seen), pos: vec(r.pos, POS_LIMIT), axis: oneOf(r.axis, ['x', 'z'] as const), mount: oneOf(r.mount, ['hull', 'turret'] as const) };
  switch (oneOf(r.kind, ['engine', 'fuel', 'ammo'] as const)) {
    case 'engine':
      return { ...base, kind: 'engine', cylinders: num(r.cylinders, 'cylinders', true), bore: num(r.bore, 'bore'), stroke: num(r.stroke, 'stroke') };
    case 'fuel':
      return { ...base, kind: 'fuel', length: num(r.length, 'fuelLength'), radius: num(r.radius, 'fuelRadius') };
    default:
      return { ...base, kind: 'ammo', rounds: num(r.rounds, 'rounds', true) };
  }
}

/** A clean copy of a design, or null if `data` is not a complete, in-range version 2 design. */
export function parseDesign(data: unknown): Design | null {
  try {
    const r = rec(data);
    if (r.version !== 2 || typeof r.name !== 'string') return null;
    const hull = rec(r.hull);
    const turret = r.turret === null ? null : rec(r.turret);
    const casemate = r.casemate === null ? null : rec(r.casemate);
    if (!Array.isArray(r.internals) || r.internals.length > 40) return null;
    // Saves from before fitted parts have no list at all: they get the default ones.
    const listed = r.parts === undefined ? null : Array.isArray(r.parts) && r.parts.length <= 8 ? r.parts : bad();
    // Saves from before camouflage have none of its fields: they load as plain tanks.
    const bunches = r.foliage === undefined ? [] : Array.isArray(r.foliage) && r.foliage.length <= MAX_FOLIAGE ? r.foliage : bad();
    const seen = new Set<string>();
    const design: Design = {
      version: 2,
      name: r.name.slice(0, 60),
      hull: {
        shape: shape(hull.shape, 'hull'),
        upper: hull.upper === null ? null : shape(hull.upper, 'hull'),
        armor: armor(hull.armor),
        ...cheek('cheek', hull.cheek),
        ...cheek('upperCheek', hull.upperCheek),
      },
      running: running(r.running),
      turret: turret && {
        shape: shape(turret.shape, 'turret'),
        ringZ: num(turret.ringZ, 'turretZ'),
        ringRadius: num(turret.ringRadius, 'ringRadius'),
        armor: armor(turret.armor),
        gun: gun(turret.gun),
        gunY: num(turret.gunY, 'turretY'),
        ...cheek('cheek', turret.cheek),
      },
      casemate: casemate && { gun: gun(casemate.gun), y: num(casemate.y, 'hullY') },
      internals: r.internals.map((i) => internal(i, seen)),
      parts: [],
      paint: r.paint === undefined ? defaultPaint() : paint(r.paint),
      foliage: [],
      nets: r.nets === undefined ? 'none' : oneOf(r.nets, ['none', 'hull', 'turret', 'both'] as const),
      smoke: r.smoke === undefined ? 'none' : oneOf(r.smoke, typesOf(SMOKE_SPECS)),
    };
    design.parts = listed ? listed.map((p) => part(p, seen)) : defaultParts(design);
    design.foliage = bunches.map((f) => foliage(f, seen));
    return design;
  } catch {
    return null;
  }
}

/** False if the slot is invalid, the design cannot be written, or the storage refuses. */
export function saveDesign(slot: number, d: Design, store?: Storage): boolean {
  if (!validSlot(slot)) return false;
  try {
    const s = store ?? defaultStore();
    if (!s) return false;
    s.setItem(DESIGN_KEY(slot), JSON.stringify(d));
    return true;
  } catch {
    return false; // quota, blocked storage or a design that cannot be serialised
  }
}

export function loadDesign(slot: number, store?: Storage): Design | null {
  if (!validSlot(slot)) return null;
  return parseDesign(readJson(store ?? defaultStore(), DESIGN_KEY(slot)));
}

export function listDesigns(store?: Storage): (Design | null)[] {
  const s = store ?? defaultStore() ?? undefined;
  return Array.from({ length: SLOTS }, (_, i) => loadDesign(i, s));
}

function clampLevels(v: unknown): number {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? Math.min(MAX_LEVELS, Math.max(0, Math.floor(n))) : 0;
}

export function loadProgress(store?: Storage): Progress {
  const data = readJson(store ?? defaultStore(), PROGRESS_KEY);
  return { levelsCompleted: isRecord(data) ? clampLevels(data.levelsCompleted) : 0 };
}

export function saveProgress(p: Progress, store?: Storage): void {
  try {
    (store ?? defaultStore())?.setItem(PROGRESS_KEY, JSON.stringify({ levelsCompleted: clampLevels(p?.levelsCompleted) }));
  } catch {
    // ignore: progress is a convenience
  }
}
