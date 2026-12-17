// Save slots and campaign progress in localStorage. Loading never throws: anything that is not a
// complete, in-range version 2 or 3 design comes back as null.
import { DECOY_SPECS, defaultPaint, MAX_FOLIAGE, MAX_PAINT_COLORS, MUFFLER_SPECS, SMOKE_SPECS } from './camo';
import { buildSolid } from './geometry';
import { defaultParts } from './mounting';
import { GUN_TYPES, gunRanges } from './parts';
import { CUPOLA_SPECS, DRIVER_SPECS, SIGHT_SPECS } from './optics';
import {
  LIMITS,
  type Armor,
  type Cheek,
  type Design,
  type Foliage,
  type Gun,
  type GunType,
  type Internal,
  type Mount,
  type Paint,
  type Part,
  type Running,
  type Shape,
  type Sponson,
  type Turret,
  type V3,
} from './types';

const SLOTS = 5;
const MAX_LEVELS = 3;
const DESIGN_KEY = (slot: number): string => `tank-assembly:v2:design:${slot}`;
const PROGRESS_KEY = 'tank-assembly:v2:progress';
/** Internals and parts may sit anywhere reasonable; the validator judges whether they fit. */
const POS_LIMIT = 6;
/** A design carries at most this many turrets. */
const MAX_TURRETS = 4;
/** A design carries at most one sponson a side; a save may list a few more so the validator can report them. */
const MAX_SPONSONS = 4;
/** The id a version 2 save's single turret gets. */
const OLD_TURRET_ID = 't1';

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

const GUN_TYPE_NAMES = Object.keys(GUN_TYPES) as GunType[];

/** 'mg' is the only known kind (a stray `type` on one is dropped); anything else loads as a cannon of its type. */
function gun(v: unknown): Gun {
  const r = rec(v);
  if (r.kind === 'mg') {
    return { kind: 'mg', caliber: num(r.caliber, 'mgCaliber'), length: num(r.length, 'gunLength'), mantlet: num(r.mantlet, 'mantlet') };
  }
  const type = r.type === undefined ? 'cannon' : oneOf(r.type, GUN_TYPE_NAMES);
  const range = gunRanges(type);
  const inRange = (v: number, [lo, hi]: [number, number]) => (v >= lo && v <= hi ? v : bad());
  return {
    type,
    caliber: inRange(num(r.caliber, 'caliber'), range.caliber),
    length: inRange(num(r.length, 'gunLength'), range.length),
    mantlet: num(r.mantlet, 'mantlet'),
  };
}

/** An optional machine gun field: absent or not a machine gun means none; an mg out of range rejects the save. */
function optionalMg(v: unknown): Gun | null {
  return isRecord(v) && v.kind === 'mg' ? gun(v) : null;
}

function mgField<K extends string>(key: K, v: unknown): Partial<Record<K, Gun>> {
  const g = optionalMg(v);
  return g ? ({ [key]: g } as Record<K, Gun>) : {};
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
    ...(r.style === undefined ? {} : { style: oneOf(r.style, ['wheels', 'wrap'] as const) }),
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

/** Version 2 saves named their one turret 'turret'; it is now t1. */
const renamed = (v: unknown, old: boolean): unknown => (old && v === 'turret' ? OLD_TURRET_ID : v);

function mount(v: unknown, turretIds: ReadonlySet<string>, old: boolean): Mount {
  const r = rec(v);
  const normal = vec(r.normal, 1.001);
  if (Math.abs(Math.hypot(...normal) - 1) > 0.01) return bad();
  const body = renamed(r.body, old);
  if (body !== 'hull' && body !== 'upper' && !(typeof body === 'string' && turretIds.has(body))) return bad();
  return { body, pos: vec(r.pos, POS_LIMIT), normal };
}

const typesOf = <K extends string>(specs: Record<K, unknown>): K[] => Object.keys(specs) as K[];

function part(v: unknown, seen: Set<string>, turretIds: ReadonlySet<string>, old: boolean): Part {
  const r = rec(v);
  const base = { id: id(r.id, seen), scale: num(r.scale, 'partScale'), mount: mount(r.mount, turretIds, old) };
  switch (oneOf(r.kind, ['driver', 'cupola', 'sight'] as const)) {
    case 'driver':
      return { ...base, kind: 'driver', type: oneOf(r.type, typesOf(DRIVER_SPECS)) };
    case 'cupola':
      return { ...base, kind: 'cupola', type: oneOf(r.type, typesOf(CUPOLA_SPECS)), ...mgField('mg', r.mg) };
    default:
      return {
        ...base,
        kind: 'sight',
        type: oneOf(r.type, typesOf(SIGHT_SPECS)),
        gun: slot(r.gun, turretIds, old),
        magnification: num(r.magnification, 'magnification'),
      };
  }
}

/** 'casemate' or the id of one of the design's turrets. */
function slot(v: unknown, turretIds: ReadonlySet<string>, old: boolean): string {
  const g = renamed(v, old);
  return g === 'casemate' || (typeof g === 'string' && turretIds.has(g)) ? g : bad();
}

/** A field that is absent or 'none' is left out; an unknown value rejects the save. */
function optionalEnum<K extends string, T extends string>(key: K, v: unknown, options: readonly T[]): { [P in K]?: T } {
  if (v === undefined) return {};
  const value = oneOf(v, options);
  return value === 'none' ? {} : ({ [key]: value } as { [P in K]?: T });
}

function paint(v: unknown): Paint {
  const r = rec(v);
  const colors = r.colors;
  if (!Array.isArray(colors) || colors.length < 1 || colors.length > MAX_PAINT_COLORS) return bad();
  return {
    pattern: oneOf(r.pattern, ['solid', 'stripes', 'blotches', 'splinter', 'adaptive'] as const),
    colors: colors.map((c) => (typeof c === 'number' && Number.isInteger(c) && c >= 0 && c <= 0xffffff ? c : bad())),
    scale: num(r.scale, 'paintScale'),
  };
}

function foliage(v: unknown, seen: Set<string>, turretIds: ReadonlySet<string>, old: boolean): Foliage {
  const r = rec(v);
  return { id: id(r.id, seen), kind: oneOf(r.kind, ['foliage'] as const), scale: num(r.scale, 'foliageScale'), mount: mount(r.mount, turretIds, old) };
}

function internal(v: unknown, seen: Set<string>, turretIds: ReadonlySet<string>, old: boolean): Internal {
  const r = rec(v);
  const where = renamed(r.mount, old);
  const base = { id: id(r.id, seen), pos: vec(r.pos, POS_LIMIT), axis: oneOf(r.axis, ['x', 'z'] as const), mount: where === 'hull' || (typeof where === 'string' && turretIds.has(where)) ? where : bad() };
  switch (oneOf(r.kind, ['engine', 'fuel', 'ammo', 'mgbox'] as const)) {
    case 'engine':
      return { ...base, kind: 'engine', cylinders: num(r.cylinders, 'cylinders', true), bore: num(r.bore, 'bore'), stroke: num(r.stroke, 'stroke') };
    case 'fuel':
      return { ...base, kind: 'fuel', length: num(r.length, 'fuelLength'), radius: num(r.radius, 'fuelRadius') };
    case 'mgbox':
      return { ...base, kind: 'mgbox', rounds: num(r.rounds, 'mgRounds', true) };
    default:
      return { ...base, kind: 'ammo', rounds: num(r.rounds, 'rounds', true) };
  }
}

function turret(v: unknown, id: string, parent: string | null): Turret {
  const r = rec(v);
  return {
    id,
    parent,
    shape: shape(r.shape, 'turret'),
    ringZ: num(r.ringZ, 'turretZ'),
    ringX: r.ringX === undefined ? 0 : num(r.ringX, 'turretX'),
    mountYaw: r.mountYaw === undefined ? 0 : num(r.mountYaw, 'mountYaw'),
    ringRadius: num(r.ringRadius, 'ringRadius'),
    armor: armor(r.armor),
    gun: gun(r.gun),
    gunY: num(r.gunY, 'turretY'),
    ...mgField('coax', r.coax),
    ...cheek('cheek', r.cheek),
  };
}

/** The turrets of a version 3 save, or the one of a version 2 save as t1 on the hull deck. */
function turretList(r: Rec, old: boolean): Turret[] {
  if (old) return r.turret === null ? [] : [turret(r.turret, OLD_TURRET_ID, null)];
  if (!Array.isArray(r.turrets) || r.turrets.length > MAX_TURRETS) return bad();
  const ids = new Set<string>();
  return r.turrets.map((v) => {
    const t = rec(v);
    const parent = t.parent === null ? null : id(t.parent, new Set());
    const tid = id(t.id, ids);
    return tid.startsWith('sponson-') ? bad() : turret(t, tid, parent); // those ids name sponson gun slots
  });
}

const clampLimit = (v: unknown, key: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return bad();
  return Math.min(Math.max(v, LIMITS[key][0]), LIMITS[key][1]);
};

/** Values are clamped to LIMITS; anything missing or not a number makes `bad`. */
function sponson(v: unknown): Sponson {
  const r = rec(v);
  const g = rec(r.gun);
  return {
    side: oneOf(r.side, ['left', 'right'] as const),
    z: clampLimit(r.z, 'sponsonZ'),
    y: clampLimit(r.y, 'sponsonY'),
    bulge: clampLimit(r.bulge, 'sponsonBulge'),
    gun:
      g.kind === 'mg'
        ? { kind: 'mg', caliber: clampLimit(g.caliber, 'mgCaliber'), length: clampLimit(g.length, 'gunLength'), mantlet: clampLimit(g.mantlet, 'mantlet') }
        : { type: g.type === undefined ? 'cannon' : oneOf(g.type, GUN_TYPE_NAMES), caliber: clampLimit(g.caliber, 'caliber'), length: clampLimit(g.length, 'gunLength'), mantlet: clampLimit(g.mantlet, 'mantlet') },
    armor: clampLimit(r.armor, 'armor'),
  };
}

/** Saves from before sponsons have none; entries with an unknown side or a bad value are dropped. */
function sponsonList(v: unknown): Sponson[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, MAX_SPONSONS).flatMap((e) => {
    try {
      return [sponson(e)];
    } catch {
      return [];
    }
  });
}

/** A clean copy of a design, or null if `data` is not a complete, in-range version 2 or 3 design. Version 2 is migrated. */
export function parseDesign(data: unknown): Design | null {
  try {
    const r = rec(data);
    if ((r.version !== 2 && r.version !== 3) || typeof r.name !== 'string') return null;
    const old = r.version === 2;
    const hull = rec(r.hull);
    const turrets = turretList(r, old);
    const turretIds = new Set(turrets.map((t) => t.id));
    const casemate = r.casemate === null ? null : rec(r.casemate);
    if (!Array.isArray(r.internals) || r.internals.length > 40) return null;
    // Saves from before fitted parts have no list at all: they get the default ones.
    const listed = r.parts === undefined ? null : Array.isArray(r.parts) && r.parts.length <= 8 ? r.parts : bad();
    // Saves from before camouflage have none of its fields: they load as plain tanks.
    const bunches = r.foliage === undefined ? [] : Array.isArray(r.foliage) && r.foliage.length <= MAX_FOLIAGE ? r.foliage : bad();
    const seen = new Set<string>();
    const design: Design = {
      version: 3,
      name: r.name.slice(0, 60),
      hull: {
        shape: shape(hull.shape, 'hull'),
        upper: hull.upper === null ? null : shape(hull.upper, 'hull'),
        armor: armor(hull.armor),
        ...cheek('cheek', hull.cheek),
        ...cheek('upperCheek', hull.upperCheek),
      },
      running: running(r.running),
      turrets,
      casemate: casemate && { gun: gun(casemate.gun), y: num(casemate.y, 'hullY') },
      internals: r.internals.map((i) => internal(i, seen, turretIds, old)),
      parts: [],
      paint: r.paint === undefined ? defaultPaint() : paint(r.paint),
      foliage: [],
      nets: r.nets === undefined ? 'none' : oneOf(r.nets, ['none', 'hull', 'turret', 'both'] as const),
      smoke: r.smoke === undefined ? 'none' : oneOf(r.smoke, typesOf(SMOKE_SPECS)),
      ...(r.beam === true && { beam: true }),
      ...(r.mud === true && { mud: true }),
      ...(r.skirts === true && { skirts: true }),
      ...(r.flashHider === true && { flashHider: true }),
      ...(r.silencer === true && { silencer: true }),
      ...(r.blanket === true && { blanket: true }),
      ...optionalEnum('muffler', r.muffler, typesOf(MUFFLER_SPECS)),
      ...optionalEnum('decoy', r.decoy, typesOf(DECOY_SPECS)),
    };
    const sponsons = sponsonList(r.sponsons);
    if (sponsons.length) design.sponsons = sponsons;
    if (isRecord(r.bowGun)) {
      const g = optionalMg(r.bowGun.gun);
      if (g) design.bowGun = { gun: g, y: num(r.bowGun.y, 'hullY') };
    }
    design.parts = listed ? listed.map((p) => part(p, seen, turretIds, old)) : defaultParts(design);
    design.foliage = bunches.map((f) => foliage(f, seen, turretIds, old));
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
