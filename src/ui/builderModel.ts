// The builder's state and edit rules; no DOM.
import { FIRST_TURRET_ID, firstTurretId, isTurretBody, parentChain, sponsonsOf, turretById, turretHeadingOf, turretOriginOf, turretSlot, turretsOf } from '../tank/turrets';
import { DECOY_SPECS, MAX_FOLIAGE, MAX_PAINT_COLORS, MUFFLER_SPECS, netParts, SMOKE_SPECS } from '../tank/camo';
import { cloneDesign, computeStats, internalFits, ringFits, sponsonErrors, validate, type Stats } from '../tank/design';
import { defaultParts, hasGun, mountPoint, partName, resnapParts, snapToSurface, type PartChoices } from '../tank/mounting';
import { boundsOf, buildSolid, hullSolids, raySolids, SPONSON_HALF_LENGTH, turretSolidById, type Solid } from '../tank/geometry';
import { GUN_TYPES, clampGun } from '../tank/parts';
import { endsFit } from '../tank/running';
import { isMg, MG_GUN } from '../tank/parts';
import {
  LIMITS,
  MAX_TURRETS,
  type Cheek,
  type CupolaType,
  type Design,
  type Foliage,
  type GunSlot,
  type GunType,
  type Internal,
  type Mount,
  type Mountable,
  type DecoyType,
  type Muffler,
  type NetCover,
  type PaintPattern,
  type Part,
  type Running,
  type Shape,
  type ShapePoint,
  type SightType,
  type SmokeType,
  type Gun,
  type Sponson,
  type Turret,
  type V3,
  type ViewportType,
} from '../tank/types';

export type ShapeTarget = 'hull' | 'upper' | 'turret';

/** The guns as the builder names them; for now every turret gun is 'turret'. */
export type UiGun = 'turret' | 'casemate';

/** A tank holds at most one part in each: the viewport, the cupola and a sight per gun. */
export type PartSlot = 'driver' | 'cupola' | UiGun;

/** The slot the gun is stored under: the first turret's id, or 'casemate'. */
const slotOf = (d: Design, gun: UiGun, turretId?: string | null): GunSlot =>
  gun === 'turret' ? turretSlot(pickTurret(d, turretId)?.id ?? firstTurretId(d)) : 'casemate';

/** The turret with this id, else the first one: what a turret edit acts on when nothing valid is selected. */
export const pickTurret = (d: Design, id?: string | null): Turret | undefined => (id ? turretById(d, id) : undefined) ?? d.turrets[0];

/** The part in a slot; the 'turret' sight is the one of turret `turretId` (default: the first). */
export const partIn = (d: Design, slot: PartSlot, turretId?: string | null): Part | undefined =>
  d.parts.find((p) => (slot === 'driver' || slot === 'cupola' ? p.kind === slot : p.kind === 'sight' && p.gun === slotOf(d, slot, turretId)));

/** A part for an empty slot, on this design's armor; `type` defaults to the usual one. */
function newPart(d: Design, slot: PartSlot, type?: Part['type'], turretId?: string | null): Part | undefined {
  const choices: PartChoices = {
    driver: slot === 'driver' ? (type as ViewportType | undefined) : undefined,
    cupola: slot === 'cupola' ? (type as CupolaType | undefined) : undefined,
    turretSight: slot === 'turret' ? (type as SightType | undefined) : undefined,
    casemateSight: slot === 'casemate' ? (type as SightType | undefined) : undefined,
  };
  return partIn({ ...d, parts: defaultParts(d, choices) }, slot, turretId);
}

const PAINT_PATTERNS: readonly PaintPattern[] = ['solid', 'stripes', 'blotches', 'splinter', 'adaptive'];

/** Colours a pattern takes when it has too few of its own: dark green and earth brown. */
const SECOND_COLORS = [0x3a4a2a, 0x6e5a3a];

/** Places tried for a new bunch of foliage, as fractions of the hull's half width, height and half length. */
const BUNCH_SPOTS: { at: V3; normal: V3; turret?: boolean }[] = [
  { at: [-0.6, 1, -0.6], normal: [0, 1, 0], turret: true },
  { at: [0.6, 1, -0.6], normal: [0, 1, 0], turret: true },
  { at: [1, 0.6, -0.3], normal: [1, 0, 0], turret: true },
  { at: [-1, 0.6, -0.3], normal: [-1, 0, 0], turret: true },
  { at: [0, 0.6, -1], normal: [0, 0, -1], turret: true },
  { at: [0.55, 0.8, 0.85], normal: [0, 0.8, 0.6] },
  { at: [-0.55, 0.8, 0.85], normal: [0, 0.8, 0.6] },
  { at: [1, 0.9, 0.3], normal: [1, 0, 0] },
  { at: [-1, 0.9, 0.3], normal: [-1, 0, 0] },
  { at: [1, 0.9, -0.65], normal: [1, 0, 0] },
  { at: [-1, 0.9, -0.65], normal: [-1, 0, 0] },
  { at: [0.6, 1, -0.9], normal: [0, 1, 0] },
  { at: [-0.6, 1, -0.9], normal: [0, 1, 0] },
  { at: [0, 0.6, -1], normal: [0, 0, -1] },
  { at: [0, 0.4, 1], normal: [0, 0, 1] },
  { at: [1, 1, 0.75], normal: [0, 1, 0] },
  { at: [-1, 1, 0.75], normal: [0, 1, 0] },
];

/** A new bunch counts as clear of others this far from them (m). */
const BUNCH_GAP = 0.5;

/**
 * Where to tie the next bunch: the first usual spot well clear of the other bunches and the fitted
 * parts, else the clearest one.
 */
function freeSpot(d: Design, bunch: Foliage): Mount | null {
  const box = boundsOf(hullSolids(d));
  if (!box) return null;
  const turret = turretSolidById(d, firstTurretId(d));
  const turretBox = turret && boundsOf([turret]);
  const taken = [...d.foliage, ...d.parts].map((x) => mountPoint(d, x.mount));
  let best: Mount | null = null;
  let bestGap = -1;
  for (const spot of BUNCH_SPOTS) {
    if (spot.turret && !turretBox) continue;
    const b = spot.turret ? turretBox! : box;
    const origin: V3 = spot.turret ? mountPoint(d, { body: firstTurretId(d), pos: [0, 0, 0], normal: [0, 1, 0] }) : [0, 0, 0];
    const point: V3 = [
      origin[0] + spot.at[0] * b.max[0],
      origin[1] + spot.at[1] * b.max[1],
      origin[2] + spot.at[2] * (spot.at[2] < 0 ? -b.min[2] : b.max[2]),
    ];
    const mount = snapToSurface(d, bunch, point, spot.normal);
    if (!mount) continue;
    const at = mountPoint(d, mount);
    const gap = Math.min(BUNCH_GAP, ...taken.map((q) => Math.hypot(q[0] - at[0], q[1] - at[1], q[2] - at[2])));
    if (gap > bestGap) {
      best = mount;
      bestGap = gap;
    }
    if (gap >= BUNCH_GAP) break;
  }
  return best;
}

/** The part or bunch with an id nothing else in the design has. */
function withFreeId<T extends Part | Foliage>(d: Design, part: T): T {
  const used = new Set([...d.parts, ...d.foliage, ...d.internals].map((x) => x.id));
  let id = part.id;
  for (let n = 2; used.has(id); n++) id = `${part.id}-${n}`;
  return { ...structuredClone(part), id };
}

/** The fitted part or bunch of foliage with this id. */
export const mountable = (d: Design, id: string): Mountable | undefined =>
  d.parts.find((p) => p.id === id) ?? d.foliage.find((f) => f.id === id);

const stashKey = (d: Design, slot: PartSlot, turretId?: string | null): string =>
  slot === 'turret' ? `turret:${pickTurret(d, turretId)?.id ?? FIRST_TURRET_ID}` : slot;

export const clampTo = (v: number, key: string): number => Math.min(Math.max(v, LIMITS[key][0]), LIMITS[key][1]);

export const shapeOf = (d: Design, target: ShapeTarget, turretId?: string | null): Shape | null =>
  target === 'hull' ? d.hull.shape : target === 'upper' ? d.hull.upper : (pickTurret(d, turretId)?.shape ?? null);

/** The stored cheek of a body; zero by zero when it has none. */
export const cheekOf = (d: Design, target: ShapeTarget, turretId?: string | null): Cheek =>
  (target === 'hull' ? d.hull.cheek : target === 'upper' ? d.hull.upperCheek : pickTurret(d, turretId)?.cheek) ?? { depth: 0, width: 0 };

function putCheek(d: Design, target: ShapeTarget, cheek: Cheek | undefined, turretId?: string | null): void {
  const [owner, key] =
    target === 'turret' ? [pickTurret(d, turretId), 'cheek' as const] : [d.hull, target === 'hull' ? ('cheek' as const) : ('upperCheek' as const)];
  const o = owner as Partial<Record<typeof key, Cheek>>;
  if (cheek) o[key] = cheek;
  else delete o[key];
}

function clampPoint(p: ShapePoint, target: ShapeTarget): ShapePoint {
  const key = target === 'turret' ? 'turret' : 'hull';
  return { z: clampTo(p.z, `${key}Z`), y: clampTo(p.y, `${key}Y`), w: clampTo(p.w, `${key}W`) };
}

const finite = (p: Partial<ShapePoint>): boolean => Object.values(p).every((v) => Number.isFinite(v));


/** The first free spot that fits (0.1 m grid: low first, then near the centreline, then rear to front). */
function findInternalSpot(d: Design, proto: Internal, solids: Solid[]): Internal | null {
  const box = boundsOf(solids);
  if (!box) return null;
  const tenth = (v: number): number => Math.round(v * 10);
  const range = (a: number, b: number): number[] => Array.from({ length: Math.max(0, tenth(b) - tenth(a) + 1) }, (_, k) => (tenth(a) + k) / 10);
  const xs = range(box.min[0], box.max[0]).sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  for (const y of range(box.min[1], box.max[1])) {
    for (const x of xs) {
      for (const z of range(box.min[2], box.max[2])) {
        for (const axis of ['z', 'x'] as const) {
          const candidate = { ...proto, axis, pos: [x, y, z] as V3 } as Internal;
          if (internalFits(d, candidate, solids)) return candidate;
        }
      }
    }
  }
  return null;
}

/** The ring radii a new or squeezed turret may take, widest first. */
const RING_RADII = [0.6, 0.5, 0.45, 0.4, 0.35];

/** True if the turret's ring fits its parent's roof (or the hull deck) and clears the other turrets there. */
function ringOk(d: Design, t: Turret): boolean {
  const roof = t.parent === null ? hullSolids(d) : [turretSolidById(d, t.parent)].filter((x): x is Solid => x !== null);
  if (!roof.length || !ringFits(roof, t.ringZ, t.ringRadius, t.ringX)) return false;
  return d.turrets.every((o) => o.id === t.id || o.parent !== t.parent || Math.hypot(o.ringX - t.ringX, o.ringZ - t.ringZ) >= o.ringRadius + t.ringRadius - 1e-6);
}

/** A ring position for `t` (its parent set, the rest of `d` as is): its own if it fits, else the nearest ringZ, else a smaller ring. */
function findRing(d: Design, t: Turret, shrink = true): { ringZ: number; ringRadius: number } | null {
  const zs = Array.from({ length: 61 }, (_, k) => (k - 30) / 10).sort((a, b) => Math.abs(a - t.ringZ) - Math.abs(b - t.ringZ));
  for (const ringRadius of shrink ? [t.ringRadius, ...RING_RADII.filter((r) => r < t.ringRadius)] : [t.ringRadius]) {
    for (const ringZ of [t.ringZ, ...zs]) {
      if (ringOk(d, { ...t, ringZ, ringRadius })) return { ringZ, ringRadius };
    }
  }
  return null;
}

/** The turret the builder adds: the first turret's default, scaled to a ring of this radius. */
function defaultTurret(id: string, parent: string | null, ringZ: number, ringRadius: number): Turret {
  const k = ringRadius / 0.6;
  const base: Shape = [
    { z: 0.75, y: 0, w: 0.65 },
    { z: 0.5, y: 0.55, w: 0.48 },
    { z: -0.65, y: 0.55, w: 0.52 },
    { z: -0.8, y: 0, w: 0.65 },
  ];
  return {
    id,
    parent,
    shape: base.map((p) => ({ z: p.z * k, y: p.y * k, w: p.w * k })),
    ringZ,
    ringX: 0,
    ringRadius,
    mountYaw: 0,
    armor: { front: 40, side: 25, rear: 20, top: 12 },
    gun: { type: 'cannon', caliber: 50, length: 45, mantlet: 45 },
    gunY: 0.28 * k,
  };
}

/** Heading in whole degrees for display (radians stored). */
export const headingDegrees = (rad: number): number => Math.round((rad * 180) / Math.PI);

/** Radians for a heading typed or slid in degrees. */
export const headingFromDegrees = (deg: number): number => (deg * Math.PI) / 180;

/**
 * Where a ring dragged to hull-frame point (hullX, hullZ) sits in its parent's frame: the offset from
 * the parent's ring centre, turned back by the parent's heading. Unknown turret: the point itself.
 */
export function planToRingOffset(d: Design, id: string, hullX: number, hullZ: number): { x: number; z: number } {
  const t = turretById(d, id);
  if (!t || t.parent === null) return { x: hullX, z: hullZ };
  const o = turretOriginOf(d, t.parent);
  const h = turretHeadingOf(d, t.parent);
  const [dx, dz] = [hullX - o[0], hullZ - o[2]];
  return { x: dx * Math.cos(h) - dz * Math.sin(h), z: dx * Math.sin(h) + dz * Math.cos(h) };
}

const NETS_WITHOUT_TURRET: Record<NetCover, NetCover> = { none: 'none', hull: 'hull', turret: 'none', both: 'hull' };

/** Takes turret `id` out of the draft and fixes up what stood on, in or on it; notes say what happened. */
function takeOutTurret(draft: Design, id: string, notes: string[]): void {
  const t = turretById(draft, id)!;
  const home = t.parent ?? 'hull';
  // Cupola and foliage keep their place in hull space and land on the nearest armor of the new home.
  const carried = [...draft.parts, ...draft.foliage].filter((m) => m.mount.body === id && (m.kind === 'cupola' || m.kind === 'foliage'));
  for (const m of carried) {
    const at = mountPoint(draft, m.mount);
    const origin = t.parent === null ? ([0, 0, 0] as V3) : turretOriginOf(draft, t.parent);
    m.mount = { ...m.mount, body: home, pos: [at[0] - origin[0], at[1] - origin[1], at[2] - origin[2]] };
  }
  if (carried.length) notes.push(`${carried.length === 1 ? partName(carried[0]) : `${carried.length} parts`} moved to ${t.parent === null ? 'the hull' : `turret "${t.parent}"`}.`);
  const children = draft.turrets.filter((c) => c.parent === id);
  children.forEach((c) => (c.parent = t.parent));
  draft.turrets = draft.turrets.filter((x) => x.id !== id);
  draft.parts = draft.parts.filter((p) => p.kind !== 'sight' || p.gun !== id);
  const racks = draft.internals.filter((i) => i.mount === id);
  draft.internals = draft.internals.filter((i) => i.mount !== id);
  for (const rack of racks) {
    const spot = findInternalSpot(draft, { ...rack, mount: 'hull' }, hullSolids(draft));
    if (spot) {
      draft.internals.push(spot);
      notes.push(`Ammo rack "${rack.id}" moved to the hull.`);
    } else {
      notes.push(`Ammo rack "${rack.id}" had no room in the hull and was removed.`);
    }
  }
  for (const c of children) {
    if (ringOk(draft, c)) continue;
    const spot = findRing(draft, c);
    if (spot) {
      Object.assign(turretById(draft, c.id)!, spot);
      notes.push(`Turret "${c.id}" was moved to fit.`);
    } else {
      notes.push(`Turret "${c.id}" no longer fit and was removed too.`);
      takeOutTurret(draft, c.id, notes);
    }
  }
  if (!draft.turrets.length) draft.nets = NETS_WITHOUT_TURRET[draft.nets];
}

/** Wheel count and radius only matter for wheeled running gear. */
export const wheelControlsActive = (r: Running): boolean => r.style !== 'wrap';

export class BuilderModel {
  private current: Design;
  private past: Design[] = [];
  private future: Design[] = [];
  private dragStart: Design | null = null;
  /** Parts last taken off, to be put back as they were; null: that slot was left empty. */
  private stash: Record<string, Part | null | undefined> = {};
  /** The turret the turret tab and turret edits act on; null until one is chosen (then the first). */
  private selected: string | null = null;
  /** Where the cupola was on a removed turret, and where on the hull it went. */
  private cupolaMoved: { from: Mount; to: Mount } | null = null;
  /** The cannon a slot had before it became an MG, to put back. */
  private cannons: Record<string, Gun> = {};
  /** The foliage that came off with the last turret. */
  private turretFoliage: Foliage[] = [];
  /** The nets before the turret was removed, and what was left of them. */
  private netsMoved: { from: NetCover; to: NetCover } | null = null;

  constructor(initial: Design) {
    this.current = cloneDesign(initial);
  }

  /** Replaced, never mutated, by every edit. */
  get design(): Design {
    return this.current;
  }

  /** The id of the turret that turret edits act on: the chosen one, else the first; null with no turret. */
  get selectedTurretId(): string | null {
    return pickTurret(this.current, this.selected)?.id ?? null;
  }

  /** False, and no change, for an unknown id. */
  selectTurret(id: string): boolean {
    if (!turretById(this.current, id)) return false;
    this.selected = id;
    return true;
  }

  /** The selected turret of `d` (default: the current design). */
  turretIn(d: Design = this.current): Turret | undefined {
    return pickTurret(d, this.selected);
  }

  /** The part in a slot; the 'turret' sight is the selected turret's. */
  partFor(slot: PartSlot): Part | undefined {
    return partIn(this.current, slot, this.selected);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  errors(): string[] {
    return validate(this.current);
  }

  stats(): Stats {
    return computeStats(this.current);
  }

  movePoint(target: ShapeTarget, index: number, patch: Partial<ShapePoint>): boolean {
    const point = shapeOf(this.current, target, this.selected)?.[index];
    if (!point || !finite(patch)) return false;
    const next = clampPoint({ ...point, ...patch }, target);
    return this.reshape(target, (shape) => shape.map((p, i) => (i === index ? next : p)));
  }

  /** Sets the half widths of several points at once (a dragged side edge); all or nothing. */
  setWidths(target: ShapeTarget, indices: number[], widths: number[]): boolean {
    const shape = shapeOf(this.current, target, this.selected);
    if (!shape || !widths.every(Number.isFinite) || indices.some((i) => !shape[i])) return false;
    const key = target === 'turret' ? 'turretW' : 'hullW';
    return this.reshape(target, (s) =>
      s.map((p, i) => (indices.includes(i) ? { ...p, w: clampTo(widths[indices.indexOf(i)], key) } : p)),
    );
  }

  addPoint(target: ShapeTarget, p: ShapePoint): boolean {
    if (!finite(p)) return false;
    return this.reshape(target, (shape) => [...shape, clampPoint(p, target)]);
  }

  removePoint(target: ShapeTarget, index: number): boolean {
    if (!shapeOf(this.current, target, this.selected)?.[index]) return false;
    return this.reshape(target, (shape) => shape.filter((_, i) => i !== index));
  }

  cheek(target: ShapeTarget): Cheek {
    return cheekOf(this.current, target, this.selected);
  }

  /**
   * Sets a cheek's depth, width or both, clamped so the plates stop at the centreline and the rear.
   * The first value given to a body without a cheek sets the other to match (a 45 degree plate), for
   * as long as that gesture lasts. False if there is no such body or a value is not finite.
   */
  setCheek(target: ShapeTarget, patch: Partial<Cheek>): boolean {
    const shape = shapeOf(this.current, target, this.selected);
    if (!shape || !Object.values(patch).every((v) => Number.isFinite(v))) return false;
    const before = cheekOf(this.dragStart ?? this.current, target, this.selected);
    const next = { ...cheekOf(this.current, target, this.selected), ...patch };
    if (patch.depth === undefined && before.depth === 0 && patch.width !== undefined) next.depth = patch.width;
    if (patch.width === undefined && before.width === 0 && patch.depth !== undefined) next.width = patch.depth;
    const zs = shape.map((p) => p.z);
    const limit = (v: number, max: number): number => Math.round(Math.min(Math.max(v, 0), max) * 1000) / 1000;
    const cheek = {
      depth: limit(next.depth, Math.max(...zs) - Math.min(...zs)),
      width: limit(next.width, Math.max(...shape.map((p) => p.w))),
    };
    const draft = cloneDesign(this.current);
    putCheek(draft, target, cheek.depth > 0 || cheek.width > 0 ? cheek : undefined, this.selected);
    this.commit(draft);
    return true;
  }

  /** Adds or removes the superstructure block. A new one sits on the lower hull's flat top. */
  setUpper(on: boolean): void {
    if (!on) {
      if (this.current.hull.upper) {
        this.update((d) => {
          d.hull.upper = null;
          delete d.hull.upperCheek;
        });
      }
      return;
    }
    if (this.current.hull.upper) return;
    const upper = defaultUpper(this.current.hull.shape);
    if (upper) this.update((d) => void (d.hull.upper = upper));
  }

  /** Barrel length in calibers, clamped to the limits. False if the slot is empty or the value not finite. */
  setGunLength(slot: UiGun, calibers: number): boolean {
    if (!Number.isFinite(calibers)) return false;
    const gun = slot === 'turret' ? this.turretIn()?.gun : this.current.casemate?.gun;
    if (!gun) return false;
    const length = clampTo(calibers, 'gunLength');
    const draft = cloneDesign(this.current);
    (slot === 'turret' ? this.turretIn(draft)!.gun : draft.casemate!.gun).length = length;
    this.commit(draft);
    return true;
  }

  /**
   * Sets the gun class of the selected turret's gun ('turret') or the hull gun ('casemate'), pulling its
   * caliber and barrel length into the new class's ranges. Returns a sentence when that changed a value,
   * or when the edit was refused (design unchanged); null otherwise. One undo step.
   */
  setGunType(slot: UiGun, type: GunType): string | null {
    if (!Object.hasOwn(GUN_TYPES, type)) return 'There is no such gun type.';
    const gun = slot === 'turret' ? this.turretIn()?.gun : slot === 'casemate' ? this.current.casemate?.gun : undefined;
    if (!gun) return 'There is no such gun.';
    if (isMg(gun)) return 'A machine gun has no gun type.';
    const draft = cloneDesign(this.current);
    const target = slot === 'turret' ? this.turretIn(draft)!.gun : draft.casemate!.gun;
    target.type = type;
    const fitted = clampGun(target);
    target.caliber = fitted.caliber;
    target.length = fitted.length;
    this.commit(draft);
    const t = GUN_TYPES[type];
    const name = t.label.toLowerCase();
    const notes: string[] = [];
    if (fitted.caliber !== gun.caliber) notes.push(`Caliber set to ${fitted.caliber} mm: a ${name} is ${t.caliber[0]} to ${t.caliber[1]} mm.`);
    if (fitted.length !== gun.length) notes.push(`Barrel set to ${fitted.length} calibers: a ${name} is ${t.length[0]} to ${t.length[1]} calibers.`);
    return notes.length ? notes.join(' ') : null;
  }

  /**
   * Moves a track end wheel (offsets in metres from its automatic place), clamped to the limits.
   * False and unchanged if not finite, or the wheel would overlap a road wheel or dip below them.
   */
  setTrackEnd(which: 'front' | 'rear', z: number, y: number): boolean {
    if (!Number.isFinite(z) || !Number.isFinite(y)) return false;
    const draft = cloneDesign(this.current);
    draft.running.ends[which] = { z: clampTo(z, 'endZ'), y: clampTo(y, 'endY') };
    const box = boundsOf(hullSolids(draft));
    if (!box || !endsFit(draft.running, box.min, box.max)) return false;
    this.commit(draft);
    return true;
  }

  /**
   * Adds an internal in the first free spot that fits (0.1 m grid: low first, then near the centreline,
   * then rear to front) and returns its id; null, and no change, if there is none.
   * Turret-mounted ones are ammo racks only, in turret coordinates.
   */
  addInternal(kind: Internal['kind'], mount: string = 'hull', rounds?: number): string | null {
    const d = this.current;
    // 'turret' is the selected turret; any other name must be a turret id.
    const turretId = mount === 'hull' ? null : mount === 'turret' ? (this.turretIn()?.id ?? null) : (turretById(d, mount)?.id ?? null);
    if (mount !== 'hull' && (turretId === null || (kind !== 'ammo' && kind !== 'mgbox'))) return null;
    const solids = turretId !== null ? [turretSolidById(d, turretId)].filter((x) => x !== null) : hullSolids(d);
    const box = boundsOf(solids);
    if (!box) return null;
    let n = 1;
    while (d.internals.some((i) => i.id === `${kind}-${n}`)) n++;
    const base = { id: `${kind}-${n}`, pos: [0, 0, 0] as V3, axis: 'z' as const, mount: turretId ?? ('hull' as const) };
    const proto: Internal =
      kind === 'engine'
        ? { ...base, kind, cylinders: 6, bore: 100, stroke: 110 }
        : kind === 'fuel'
          ? { ...base, kind, length: 0.8, radius: 0.2 }
          : kind === 'mgbox'
            ? { ...base, kind, rounds: rounds ?? 500 }
            : { ...base, kind, rounds: rounds ?? 10 };

    const spot = findInternalSpot(d, proto, solids);
    if (!spot) return null;
    const draft = cloneDesign(d);
    draft.internals.push(spot);
    this.commit(draft);
    return spot.id;
  }

  /**
   * Moves an internal into the hull or a turret (ammo racks only go in turrets), to the first spot that
   * fits there. False, and no change, for an unknown internal or turret, an engine or tank bound for a
   * turret, or no room.
   */
  setInternalMount(id: string, mount: string): boolean {
    const d = this.current;
    const item = d.internals.find((i) => i.id === id);
    const turret = mount === 'hull' ? null : turretById(d, mount);
    if (!item || (mount !== 'hull' && (!turret || (item.kind !== 'ammo' && item.kind !== 'mgbox')))) return false;
    const solids = turret ? [turretSolidById(d, turret.id)].filter((x): x is Solid => x !== null) : hullSolids(d);
    const rest = { ...d, internals: d.internals.filter((i) => i.id !== id) };
    const spot = findInternalSpot(rest, { ...item, mount: turret?.id ?? 'hull' }, solids);
    if (!spot) return false;
    const draft = cloneDesign(d);
    draft.internals = draft.internals.map((i) => (i.id === id ? spot : i));
    this.commit(draft);
    return true;
  }

  /** Not checked against the hull: a misplaced internal shows up as a validation error. Clamped to ±6 m. */
  moveInternal(id: string, pos: V3): void {
    if (pos.length !== 3 || !pos.every(Number.isFinite)) return;
    const at = pos.map((v) => Math.min(Math.max(v, -6), 6)) as V3;
    this.editInternal(id, (i) => void (i.pos = at));
  }

  rotateInternal(id: string): void {
    this.editInternal(id, (i) => void (i.axis = i.axis === 'z' ? 'x' : 'z'));
  }

  removeInternal(id: string): boolean {
    if (!this.current.internals.some((i) => i.id === id)) return false;
    this.update((d) => void (d.internals = d.internals.filter((i) => i.id !== id)));
    return true;
  }


  /**
   * Adds a default turret standing on the hull (parent null) or on turret `parent`, on the first ring
   * position that fits, selects it and returns its id. Null, and no change, at MAX_TURRETS, for an
   * unknown parent, or when no ring fits there.
   */
  addTurret(parent: string | null): string | null {
    const d = this.current;
    if (d.turrets.length >= MAX_TURRETS || (parent !== null && !turretById(d, parent))) return null;
    let n = 1;
    while (turretById(d, `t${n}`)) n++;
    const id = `t${n}`;
    let turret: Turret | null = null;
    for (const radius of RING_RADII) {
      const probe = defaultTurret(id, parent, 0, radius);
      const spot = findRing(d, probe);
      if (spot && spot.ringRadius === radius) {
        turret = { ...probe, ringZ: spot.ringZ };
        break;
      }
    }
    if (!turret) return null;
    const draft = cloneDesign(d);
    draft.turrets.push(turret);
    this.addSight(draft, 'turret', id);
    this.commit(draft);
    this.selected = id;
    return id;
  }

  /**
   * Removes a turret. Turrets standing on it move to its parent (and are clamped to fit, or removed
   * with what they carry if nothing fits); its ammo racks go into the hull if there is room, else go;
   * its cupola and foliage move to its parent or the hull; its gun sight goes with it. Returns a
   * sentence saying what happened, or null (and no change) for an unknown id.
   */
  removeTurret(id: string): string | null {
    const d = this.current;
    if (!turretById(d, id)) return null;
    if (d.turrets.length === 1) {
      const carried = d.internals.filter((i) => i.mount !== 'hull').length + d.foliage.filter((f) => isTurretBody(f.mount.body)).length;
      this.setTurret(false);
      return `Removed turret "${id}"${carried ? ` with the ${carried} thing${carried === 1 ? '' : 's'} in and on it` : ''}.`;
    }
    const draft = cloneDesign(d);
    const notes: string[] = [];
    takeOutTurret(draft, id, notes);
    this.commit(draft);
    return [`Removed turret "${id}".`, ...notes].join(' ');
  }

  /**
   * Stands a turret on the hull (null) or on another turret, keeping its ring radius and moving it along the roof if it must. False, and no change, for
   * an unknown id, itself, one of its own descendants (a cycle), or a roof the ring does not fit.
   */
  setTurretParent(id: string, parent: string | null): boolean {
    const d = this.current;
    const t = turretById(d, id);
    if (!t || (parent !== null && !turretById(d, parent))) return false;
    if (parent !== null && parentChain(d, parent).some((a) => a.id === id)) return false;
    const draft = cloneDesign(d);
    const moved = turretById(draft, id)!;
    moved.parent = parent;
    const spot = ringOk(draft, moved) ? null : findRing(draft, moved, false);
    if (spot) Object.assign(moved, spot);
    else if (!ringOk(draft, moved)) return false;
    this.commit(draft);
    return true;
  }

  /**
   * Moves and/or turns a turret (default: the selected one): `x`, `z` are the ring centre in its parent's
   * frame (metres), `yaw` its heading in radians. Values are clamped to the limits. Returns null when
   * applied, else a sentence saying why not; the design is then unchanged. Parts, foliage and racks refit
   * as for any edit; turrets standing on it keep their own offsets and so move with it.
   */
  placeTurret(change: { x?: number; z?: number; yaw?: number }, id: string | null = this.selectedTurretId): string | null {
    const t = id === null ? undefined : turretById(this.current, id);
    if (!t) return 'There is no such turret.';
    const draft = cloneDesign(this.current);
    const moved = turretById(draft, t.id)!;
    const set = (key: 'ringX' | 'ringZ' | 'mountYaw', limits: [number, number], v: number | undefined): void => {
      if (v !== undefined && Number.isFinite(v)) moved[key] = Math.min(Math.max(v, limits[0]), limits[1]);
    };
    set('ringX', LIMITS.turretX, change.x);
    set('ringZ', LIMITS.turretZ, change.z);
    set('mountYaw', LIMITS.mountYaw, change.yaw);
    if (!ringOk(draft, moved)) {
      const roof = t.parent === null ? 'the hull deck' : `the roof of turret "${t.parent}"`;
      const clash = draft.turrets.some((o) => o.id !== t.id && o.parent === t.parent && Math.hypot(o.ringX - moved.ringX, o.ringZ - moved.ringZ) < o.ringRadius + moved.ringRadius - 1e-6);
      return clash ? `Turret ${t.id}'s ring would overlap another turret's ring there.` : `Turret ${t.id}'s ring does not fit on ${roof} there.`;
    }
    this.commit(draft);
    return null;
  }

  /**
   * Adds a default sponson on `side`: a 57 mm gun in a 1.0 m bulge (a smaller one, down to 0.3 m, where that is what fits) at the middle of the hull's length and
   * height, moved to the nearest spot where `validate` finds nothing wrong with it. False, and no change,
   * when that side already has one or no spot fits.
   */
  addSponson(side: Sponson['side']): boolean {
    const d = this.current;
    if (sponsonsOf(d).some((s) => s.side === side)) return false;
    const box = boundsOf(hullSolids(d));
    if (!box) return false;
    const mid = (box.min[1] + box.max[1]) / 2;
    const near = (to: number) => (a: number, b: number) => Math.abs(a - to) - Math.abs(b - to);
    const ys = Array.from({ length: 41 }, (_, k) => Math.round(k * 5) / 100).filter((y) => y >= LIMITS.sponsonY[0] && y <= Math.min(LIMITS.sponsonY[1], box.max[1])).sort(near(mid));
    const zs = Array.from({ length: 41 }, (_, k) => (k - 20) / 10).sort(near(0));
    // Position, hull length and side errors do not depend on the bulge and a thicker bulge can only add a
    // track overlap, so a spot that fails at the thinnest bulge fails at all of them. Of a spot that passes,
    // the widest valid bulge is taken.
    const valid = (z: number, y: number, bulge: number): boolean => {
      const sponson: Sponson = { side, z, y, bulge, gun: { type: 'cannon', caliber: 57, length: 23, mantlet: 30 }, armor: 12 };
      return sponsonErrors({ ...d, sponsons: [...sponsonsOf(d), sponson] }).length === 0;
    };
    const BULGES = [1.0, 0.8, 0.6, 0.45, 0.3];
    for (const y of ys) {
      if (y < box.min[1] || y > box.max[1]) continue;
      for (const z of zs) {
        if (z - SPONSON_HALF_LENGTH < box.min[2] || z + SPONSON_HALF_LENGTH > box.max[2]) continue;
        if (!valid(z, y, BULGES[BULGES.length - 1])) continue;
        const bulge = BULGES.find((b) => valid(z, y, b)) ?? BULGES[BULGES.length - 1];
        const draft = cloneDesign(d);
        draft.sponsons = [...sponsonsOf(d), { side, z, y, bulge, gun: { type: 'cannon', caliber: 57, length: 23, mantlet: 30 }, armor: 12 }];
        this.commit(draft);
        return true;
      }
    }
    return false;
  }

  /** Takes the sponson on `side` off. False, and no change, when there is none. */
  removeSponson(side: Sponson['side']): boolean {
    if (!sponsonsOf(this.current).some((s) => s.side === side)) return false;
    this.update((d) => {
      const rest = sponsonsOf(d).filter((s) => s.side !== side);
      if (rest.length) d.sponsons = rest;
      else delete d.sponsons;
    });
    return true;
  }

  /**
   * Changes values of the sponson on `side` (never its side), clamped to the limits. False, and no change,
   * when there is none or a value is not finite (a gun's `type` is ignored). It may leave the design invalid: `validate` says so.
   */
  setSponson(side: Sponson['side'], patch: Partial<Omit<Sponson, 'gun'>> & { gun?: Partial<Gun> }): boolean {
    if (!sponsonsOf(this.current).some((s) => s.side === side)) return false;
    const { gun: given, side: _side, ...own } = patch;
    // A sponson gun is a cannon for now: a `type` in the patch (a spread gun carries one) changes nothing.
    const { type: _type, ...gun } = given ?? {};
    if (![...Object.values(own), ...Object.values(gun)].every((v) => Number.isFinite(v))) return false;
    this.update((d) => {
      const s = sponsonsOf(d).find((x) => x.side === side)!;
      const limits = { z: 'sponsonZ', y: 'sponsonY', bulge: 'sponsonBulge', armor: 'armor' } as const;
      for (const [key, value] of Object.entries(own) as [keyof typeof limits, number][]) if (key in limits) s[key] = clampTo(value, limits[key]);
      for (const [key, value] of Object.entries(gun) as [Exclude<keyof Gun, 'kind' | 'type'>, number][]) {
        s.gun[key] = clampTo(value, key === 'length' ? 'gunLength' : key === 'caliber' && s.gun.kind === 'mg' ? 'mgCaliber' : key);
      }
    });
    return true;
  }

  /** The gun in a slot for class changes: 'sponson-left', 'sponson-right', 'casemate' or a turret id. */
  private gunIn(d: Design, key: string): Gun | undefined {
    if (key === 'casemate') return d.casemate?.gun;
    if (key === 'sponson-left' || key === 'sponson-right') return sponsonsOf(d).find((s) => `sponson-${s.side}` === key)?.gun;
    return turretById(d, key)?.gun;
  }

  /** Makes the gun in `key` a machine gun or a cannon again. False, and no change, for no such gun, no change of class or a bad class. */
  private setClass(key: string, cls: 'cannon' | 'mg', fallback: Gun): boolean {
    if (cls !== 'cannon' && cls !== 'mg') return false;
    const old = this.gunIn(this.current, key);
    if (!old || isMg(old) === (cls === 'mg')) return false;
    const draft = cloneDesign(this.current);
    const gun = this.gunIn(draft, key)!;
    if (cls === 'mg') {
      this.cannons[key] = { ...old };
      const inRange = old.caliber >= LIMITS.mgCaliber[0] && old.caliber <= LIMITS.mgCaliber[1];
      delete gun.type; // a machine gun has no cannon type
      Object.assign(gun, { kind: 'mg', caliber: inRange ? old.caliber : 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet });
    } else {
      delete gun.kind;
      Object.assign(gun, this.cannons[key] ?? fallback);
    }
    this.commit(draft);
    return true;
  }

  /** Switches the sponson on `side` between a cannon (back to 57 mm, or what it was) and a machine gun. */
  setSponsonClass(side: Sponson['side'], cls: 'cannon' | 'mg'): boolean {
    return this.setClass(`sponson-${side}`, cls, { type: 'cannon', caliber: 57, length: 23, mantlet: 30 });
  }

  /** The same for the hull gun. */
  setCasemateClass(cls: 'cannon' | 'mg'): boolean {
    return this.setClass('casemate', cls, { type: 'cannon', caliber: 75, length: 32, mantlet: 60 });
  }

  /** The same for a turret's main gun: an MG there makes a heavy-MG turret. */
  setTurretClass(turretId: string, cls: 'cannon' | 'mg'): boolean {
    return this.setClass(turretId, cls, { type: 'cannon', caliber: 50, length: 45, mantlet: 45 });
  }

  /**
   * Fits a 7.7 mm machine gun in the hull front, at the spot that validates nearest the middle of the
   * front plate and away from the hull gun. False, and no change, when there already is one or none fits.
   */
  addBowGun(): boolean {
    const d = this.current;
    if (d.bowGun) return false;
    const solids = hullSolids(d);
    const box = boundsOf(solids);
    if (!box) return false;
    const fits: number[] = [];
    for (let k = 0; k * 0.05 <= Math.min(box.max[1], LIMITS.hullY[1]); k++) {
      const y = Math.round(k * 5) / 100;
      const plate = raySolids(solids, [0, y, 100], [0, y, -100])?.face.cls;
      if (plate === 'front' || plate === 'cheek') fits.push(y);
    }
    if (!fits.length) return false;
    const middle = fits[Math.floor(fits.length / 2)];
    const apart = d.casemate ? fits.filter((y) => Math.abs(y - d.casemate!.y) >= 0.15) : fits;
    const y = d.casemate && Math.abs(middle - d.casemate.y) < 0.15 && apart.length ? apart.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a)) : middle;
    const draft = cloneDesign(d);
    draft.bowGun = { gun: { kind: 'mg', caliber: 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet }, y };
    this.commit(draft);
    return true;
  }

  removeBowGun(): boolean {
    if (!this.current.bowGun) return false;
    this.update((d) => void delete d.bowGun);
    return true;
  }

  /** Changes the bow gun's height or MG caliber, clamped. False, and no change, with none fitted or a value not finite. */
  setBowGun(patch: { y?: number; gun?: { caliber?: number } }): boolean {
    if (!this.current.bowGun || !Object.values({ ...patch, ...patch.gun }).every((v) => typeof v === 'number' ? Number.isFinite(v) : v === undefined || typeof v === 'object')) return false;
    this.update((d) => {
      if (patch.y !== undefined) d.bowGun!.y = clampTo(patch.y, 'hullY');
      if (patch.gun?.caliber !== undefined) d.bowGun!.gun.caliber = clampTo(patch.gun.caliber, 'mgCaliber');
    });
    return true;
  }

  private cupolaIn(d: Design, id: string): Extract<Part, { kind: 'cupola' }> | undefined {
    const p = d.parts.find((x) => x.id === id);
    return p?.kind === 'cupola' ? p : undefined;
  }

  /** Mounts a 7.7 mm pintle machine gun on a cupola. False, and no change, for no such cupola or one that has a gun. */
  addCupolaMg(partId: string): boolean {
    const c = this.cupolaIn(this.current, partId);
    if (!c || c.mg) return false;
    const draft = cloneDesign(this.current);
    this.cupolaIn(draft, partId)!.mg = { kind: 'mg', caliber: 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet };
    this.commit(draft);
    return true;
  }

  removeCupolaMg(partId: string): boolean {
    if (!this.cupolaIn(this.current, partId)?.mg) return false;
    const draft = cloneDesign(this.current);
    delete this.cupolaIn(draft, partId)!.mg;
    this.commit(draft);
    return true;
  }

  /** The cupola gun's caliber, clamped. False, and no change, with no such gun or a value not finite. */
  setCupolaMg(partId: string, patch: { caliber?: number }): boolean {
    if (!this.cupolaIn(this.current, partId)?.mg || (patch.caliber !== undefined && !Number.isFinite(patch.caliber))) return false;
    const draft = cloneDesign(this.current);
    if (patch.caliber !== undefined) this.cupolaIn(draft, partId)!.mg!.caliber = clampTo(patch.caliber, 'mgCaliber');
    this.commit(draft);
    return true;
  }

  /** Fits or takes off a coaxial 7.7 mm machine gun on a turret. False, and no change, for no such turret or no change. */
  setCoax(turretId: string, on: boolean): boolean {
    const t = turretById(this.current, turretId);
    if (!t || typeof on !== 'boolean' || on === (t.coax !== undefined)) return false;
    const draft = cloneDesign(this.current);
    const mine = turretById(draft, turretId)!;
    if (on) mine.coax = { kind: 'mg', caliber: 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet };
    else delete mine.coax;
    this.commit(draft);
    return true;
  }

  /** The coax caliber, clamped. False, and no change, with no such coax or a value not finite. */
  setCoaxCaliber(turretId: string, caliber: number): boolean {
    if (!turretById(this.current, turretId)?.coax || !Number.isFinite(caliber)) return false;
    const draft = cloneDesign(this.current);
    turretById(draft, turretId)!.coax!.caliber = clampTo(caliber, 'mgCaliber');
    this.commit(draft);
    return true;
  }

  /** Adds an MG ammo box (default 500 rounds) in the first free spot in the hull, else in a turret. Its id, or null for no room. */
  addMgBox(rounds = 500): string | null {
    if (!Number.isFinite(rounds)) return null;
    const n = Math.round(clampTo(rounds, 'mgRounds'));
    return this.addInternal('mgbox', 'hull', n) ?? this.current.turrets.map((t) => this.addInternal('mgbox', t.id, n)).find((id) => id !== null) ?? null;
  }

  /** Sets the rounds of an MG box, clamped. False, and no change, for no such box or a value not finite. */
  setMgBoxRounds(id: string, rounds: number): boolean {
    if (!Number.isFinite(rounds) || this.current.internals.find((i) => i.id === id)?.kind !== 'mgbox') return false;
    this.editInternal(id, (i) => void ((i as Extract<Internal, { kind: 'mgbox' }>).rounds = Math.round(clampTo(rounds, 'mgRounds'))));
    return true;
  }

  /** Switches between road wheels and a wrap-around track; other running values are kept. */
  setRunningStyle(style: 'wheels' | 'wrap'): void {
    this.update((d) => {
      if (style === 'wrap') d.running.style = 'wrap';
      else delete d.running.style; // absent means wheels
    });
  }

  /** Adds a default turret on a level part of the deck, or removes it with what is in and on it. */
  setTurret(on: boolean): void {
    const d = this.current;
    if (on === (turretsOf(d)[0] !== undefined)) return;
    const draft = cloneDesign(d);
    if (!on) {
      const cupola = partIn(d, 'cupola');
      this.stash[stashKey(d, 'turret', FIRST_TURRET_ID)] = partIn(d, 'turret', FIRST_TURRET_ID) ?? null;
      draft.turrets = [];
      draft.internals = draft.internals.filter((i) => i.mount === 'hull');
      this.turretFoliage = draft.foliage.filter((f) => isTurretBody(f.mount.body));
      draft.foliage = draft.foliage.filter((f) => !isTurretBody(f.mount.body));
      const nets = NETS_WITHOUT_TURRET[d.nets];
      this.netsMoved = nets === d.nets ? null : { from: d.nets, to: nets };
      draft.nets = nets;
      this.commit(draft);
      const moved = partIn(this.current, 'cupola');
      this.cupolaMoved = cupola && isTurretBody(cupola.mount.body) && moved ? { from: cupola.mount, to: moved.mount } : null;
      return;
    }
    const solids = hullSolids(d);
    const ringRadius = 0.6;
    const zs = Array.from({ length: 41 }, (_, k) => (k - 20) / 10).sort((a, b) => Math.abs(a) - Math.abs(b));
    const ringZ = zs.find((z) => ringFits(solids, z, ringRadius)) ?? 0;
    draft.turrets = [defaultTurret(FIRST_TURRET_ID, null, ringZ, ringRadius)];
    this.selected = FIRST_TURRET_ID;
    this.addSight(draft, 'turret', FIRST_TURRET_ID);
    // Back onto the turret, unless it has been moved since.
    const cupola = partIn(draft, 'cupola');
    if (cupola && this.cupolaMoved && JSON.stringify(cupola.mount) === JSON.stringify(this.cupolaMoved.to)) {
      cupola.mount = structuredClone(this.cupolaMoved.from);
    }
    for (const f of this.turretFoliage.slice(0, MAX_FOLIAGE - draft.foliage.length)) draft.foliage.push(withFreeId(draft, f));
    if (this.netsMoved && draft.nets === this.netsMoved.to) draft.nets = this.netsMoved.from;
    this.commit(draft);
  }

  /** Adds a default gun in the front plate, at mid height of the plate, or removes it. */
  setCasemate(on: boolean): void {
    const d = this.current;
    if (on === (d.casemate !== null)) return;
    const draft = cloneDesign(d);
    if (!on) {
      this.stash.casemate = partIn(d, 'casemate') ?? null;
      draft.casemate = null;
      return this.commit(draft);
    }
    const solids = hullSolids(d);
    const top = boundsOf(solids)?.max[1] ?? 1;
    const ys: number[] = [];
    for (let k = 0; k * 0.05 <= top; k++) {
      const y = Math.round(k * 5) / 100;
      const plate = raySolids(solids, [0, y, 100], [0, y, -100])?.face.cls;
      if (plate === 'front' || plate === 'cheek') ys.push(y);
    }
    draft.casemate = { gun: { type: 'cannon', caliber: 75, length: 32, mantlet: 60 }, y: ys.length ? ys[Math.floor(ys.length / 2)] : 0.5 };
    this.addSight(draft, 'casemate');
    this.commit(draft);
  }

  /** A new gun gets the sight it had before, none if it had none, else the usual one. */
  private addSight(draft: Design, slot: UiGun, turretId: string | null = this.selected): void {
    const before = this.stash[stashKey(draft, slot, turretId)];
    if (before === null || partIn(draft, slot, turretId)) return;
    const sight = before ?? newPart(draft, slot, undefined, turretId);
    if (sight) draft.parts.push(withFreeId(draft, sight));
  }

  /**
   * Chooses the type in a slot, or null to leave it empty (not the driver's). A part keeps its place
   * and settings when its type changes, and gets them back if it is taken off and fitted again.
   */
  setPart(slot: PartSlot, type: Part['type'] | null): boolean {
    const d = this.current;
    const old = partIn(d, slot, this.selected);
    if (type === null) {
      if (slot === 'driver' || !old) return false;
      this.stash[stashKey(d, slot, this.selected)] = old;
      const draft = cloneDesign(d);
      draft.parts = draft.parts.filter((p) => p.id !== old.id);
      this.commit(draft);
      return true;
    }
    if ((slot === 'turret' || slot === 'casemate') && !hasGun(d, slotOf(d, slot, this.selected))) return false;
    const draft = cloneDesign(d);
    const fitted = partIn(draft, slot, this.selected);
    if (fitted) {
      // A sight nobody has moved goes where its new type usually sits.
      const home = fitted.kind === 'sight' ? newPart(d, slot, fitted.type, this.selected) : undefined;
      const untouched = home && JSON.stringify(home.mount) === JSON.stringify(fitted.mount);
      fitted.type = type;
      if (untouched) fitted.mount = newPart(d, slot, type, this.selected)?.mount ?? fitted.mount;
    } else {
      const before = this.stash[stashKey(d, slot, this.selected)];
      const part = before ? { ...before, type } as Part : newPart(d, slot, type, this.selected);
      if (!part) return false;
      draft.parts.push(withFreeId(draft, part));
    }
    this.commit(draft);
    return true;
  }

  setPartScale(slot: PartSlot, scale: number): boolean {
    if (!Number.isFinite(scale)) return false;
    return this.editPart(partIn(this.current, slot, this.selected)?.id, (p) => void (p.scale = clampTo(scale, 'partScale')));
  }

  setMagnification(slot: UiGun, magnification: number): boolean {
    if (!Number.isFinite(magnification)) return false;
    return this.editPart(partIn(this.current, slot, this.selected)?.id, (p) => {
      if (p.kind === 'sight') p.magnification = clampTo(magnification, 'magnification');
    });
  }

  /**
   * Drags a part or bunch to the armor nearest `point` (hull coordinates, turret facing forward),
   * preferring plates facing like `normal`. False if there is no such thing or nowhere for it to go.
   */
  movePart(id: string, point: V3, normal?: V3): boolean {
    const item = mountable(this.current, id);
    if (!item || ![...point, ...(normal ?? [])].every(Number.isFinite)) return false;
    const mount = snapToSurface(this.current, item, point, normal);
    return mount ? this.setPartMount(id, mount) : false;
  }

  /** Puts a part or bunch at a mount; one that is not on the armor is snapped back to it. */
  setPartMount(id: string, mount: Mount): boolean {
    const draft = cloneDesign(this.current);
    const item = mountable(draft, id);
    if (!item) return false;
    item.mount = structuredClone(mount);
    this.commit(draft);
    return true;
  }

  /** A pattern other than solid gets a second colour if it has only one. */
  setPattern(pattern: PaintPattern): boolean {
    if (!PAINT_PATTERNS.includes(pattern)) return false;
    const draft = cloneDesign(this.current);
    const { paint } = draft;
    paint.pattern = pattern;
    if (pattern !== 'solid' && paint.colors.length < 2) paint.colors.push(SECOND_COLORS[0]);
    this.commit(draft);
    return true;
  }

  /** Sets a colour, or adds one after the last; 0 is the base. */
  setPaintColor(index: number, color: number): boolean {
    const { colors } = this.current.paint;
    if (!Number.isInteger(index) || index < 0 || index > Math.min(colors.length, MAX_PAINT_COLORS - 1)) return false;
    if (!Number.isInteger(color) || color < 0 || color > 0xffffff) return false;
    const draft = cloneDesign(this.current);
    draft.paint.colors[index] = color;
    this.commit(draft);
    return true;
  }

  /** Drops the third colour. */
  removePaintColor(): boolean {
    if (this.current.paint.colors.length < MAX_PAINT_COLORS) return false;
    this.update((d) => void d.paint.colors.pop());
    return true;
  }

  /** A ready set of colours. */
  setPaintColors(colors: number[]): boolean {
    if (colors.length < 1 || colors.length > MAX_PAINT_COLORS) return false;
    this.update((d) => void (d.paint.colors = [...colors]));
    return true;
  }

  setPaintScale(scale: number): boolean {
    if (!Number.isFinite(scale)) return false;
    this.update((d) => void (d.paint.scale = clampTo(scale, 'paintScale')));
    return true;
  }

  /** Ties a new bunch to a free spot and returns its id; null if the tank holds all it can. */
  addFoliage(): string | null {
    const d = this.current;
    if (d.foliage.length >= MAX_FOLIAGE) return null;
    const blank: Mount = { body: 'hull', pos: [0, 0, 0], normal: [0, 1, 0] };
    const bunch = withFreeId(d, { id: 'bunch', kind: 'foliage', scale: 1, mount: blank } as Foliage);
    const mount = freeSpot(d, bunch);
    if (!mount) return null;
    const draft = cloneDesign(d);
    draft.foliage.push({ ...bunch, mount });
    this.commit(draft);
    return bunch.id;
  }

  removeFoliage(id: string): boolean {
    if (!this.current.foliage.some((f) => f.id === id)) return false;
    this.update((d) => void (d.foliage = d.foliage.filter((f) => f.id !== id)));
    return true;
  }

  setFoliageScale(id: string, scale: number): boolean {
    if (!Number.isFinite(scale) || !this.current.foliage.some((f) => f.id === id)) return false;
    this.update((d) => void (d.foliage.find((f) => f.id === id)!.scale = clampTo(scale, 'foliageScale')));
    return true;
  }

  /** False, and no change, for a turret net on a tank without a turret. */
  setNets(nets: NetCover): boolean {
    if (!turretsOf(this.current)[0] && netParts(nets).includes('turret')) return false;
    this.update((d) => void (d.nets = nets));
    return true;
  }

  setBeam(on: boolean): boolean {
    this.update((d) => void (d.beam = on));
    return true;
  }

  setSmoke(smoke: SmokeType): boolean {
    if (!(smoke in SMOKE_SPECS)) return false;
    this.update((d) => void (d.smoke = smoke));
    return true;
  }

  /** Stealth gear: each setter is one undo step; false and no change for a no-op or an unknown value. */
  setMud(on: boolean): boolean {
    return this.setFlag('mud', on);
  }

  setSkirts(on: boolean): boolean {
    return this.setFlag('skirts', on);
  }

  /** A camouflage blanket to throw over the tank in a fight (B). */
  setBlanket(on: boolean): boolean {
    return this.setFlag('blanket', on);
  }

  /** Tank-wide: affects every gun. */
  setFlashHider(on: boolean): boolean {
    return this.setFlag('flashHider', on);
  }

  /** Tank-wide: affects every gun. */
  setSilencer(on: boolean): boolean {
    return this.setFlag('silencer', on);
  }

  setMuffler(muffler: Muffler): boolean {
    return this.setChoice('muffler', muffler, MUFFLER_SPECS);
  }

  setDecoy(decoy: DecoyType): boolean {
    return this.setChoice('decoy', decoy, DECOY_SPECS);
  }

  /** A gear flag; off deletes the field so a plain design stays plain. */
  private setFlag(key: 'mud' | 'skirts' | 'flashHider' | 'silencer' | 'blanket', on: boolean): boolean {
    if (typeof on !== 'boolean' || !!this.current[key] === on) return false;
    this.update((d) => {
      if (on) d[key] = true;
      else delete d[key];
    });
    return true;
  }

  /** A gear choice; 'none' deletes the field. */
  private setChoice<K extends 'muffler' | 'decoy'>(key: K, value: NonNullable<Design[K]>, specs: Record<string, unknown>): boolean {
    if (typeof value !== 'string' || !Object.hasOwn(specs, value) || (this.current[key] ?? 'none') === value) return false;
    this.update((d) => {
      if (value === 'none') delete d[key];
      else d[key] = value;
    });
    return true;
  }

  private editPart(id: string | undefined, change: (p: Part) => void): boolean {
    const draft = cloneDesign(this.current);
    const part = draft.parts.find((p) => p.id === id);
    if (!part) return false;
    change(part);
    this.commit(draft);
    return true;
  }

  private editInternal(id: string, change: (i: Internal) => void): void {
    if (!this.current.internals.some((i) => i.id === id)) return;
    const draft = cloneDesign(this.current);
    change(draft.internals.find((i) => i.id === id)!);
    this.commit(draft);
  }

  /** For sliders and other fields. An edit that would break a shape is ignored. */
  update(mutate: (draft: Design) => void): void {
    const draft = cloneDesign(this.current);
    mutate(draft);
    for (const target of ['hull', 'upper', 'turret'] as const) {
      const shape = shapeOf(draft, target, this.selected);
      const before = shapeOf(this.current, target, this.selected);
      if (shape && !buildSolid(shape) && before && buildSolid(before)) return;
    }
    this.commit(draft);
  }

  load(d: Design): void {
    this.endDrag();
    this.stash = {};
    this.selected = null;
    this.cupolaMoved = null;
    this.cannons = {};
    this.turretFoliage = [];
    this.netsMoved = null;
    this.commit(cloneDesign(d));
  }

  undo(): void {
    this.endDrag();
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(this.current);
    this.current = previous;
  }

  redo(): void {
    this.endDrag();
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.current);
    this.current = next;
  }

  /** Edits up to endDrag() form a single undo step. */
  beginDrag(): void {
    this.dragStart ??= this.current;
  }

  endDrag(): void {
    const start = this.dragStart;
    this.dragStart = null;
    if (start && JSON.stringify(start) !== JSON.stringify(this.current)) this.remember(start);
  }

  private reshape(target: ShapeTarget, change: (shape: Shape) => Shape): boolean {
    const before = shapeOf(this.current, target, this.selected);
    if (!before) return false;
    const shape = change(before);
    if (!buildSolid(shape)) return false;
    const draft = cloneDesign(this.current);
    if (target === 'hull') draft.hull.shape = shape;
    else if (target === 'upper') draft.hull.upper = shape;
    else this.turretIn(draft)!.shape = shape;
    this.commit(draft);
    return true;
  }

  private commit(edited: Design): void {
    // Viewports, cupolas and sights follow the armor, whatever changed it.
    const next = resnapParts(edited);
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    if (!this.dragStart) this.remember(this.current);
    this.current = next;
  }

  private remember(d: Design): void {
    this.past.push(d);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
  }
}

/** Indices of the corners of the points' convex outline, counter-clockwise. */
export function hullOutline(points: [number, number][]): number[] {
  const order = points.map((_, i) => i).sort((a, b) => points[a][0] - points[b][0] || points[a][1] - points[b][1]);
  const chain = (list: number[]): number[] => {
    const out: number[] = [];
    for (const i of list) {
      while (out.length >= 2) {
        const [o, m, c] = [points[out[out.length - 2]], points[out[out.length - 1]], points[i]];
        if ((m[0] - o[0]) * (c[1] - o[1]) - (m[1] - o[1]) * (c[0] - o[0]) > 1e-9) break;
        out.pop();
      }
      out.push(i);
    }
    out.pop();
    return out;
  };
  return [...chain(order), ...chain([...order].reverse())];
}

/**
 * Points to try when splitting the edge between shape points `a` and `b` at fraction `t`.
 * A point exactly on an edge is not a corner, so each is pushed outward a little.
 */
export function edgeInsertCandidates(
  shape: Shape,
  a: number,
  b: number,
  t: number,
  view: 'side' | 'top',
): ShapePoint[] {
  const [p, q] = [shape[a], shape[b]];
  const mix = (key: keyof ShapePoint): number => p[key] + (q[key] - p[key]) * t;
  const at = { z: mix('z'), y: mix('y'), w: mix('w') };
  const nudges = [0.08, 0.04, 0.15, 0.02];
  if (view === 'top') return nudges.map((n) => ({ ...at, w: at.w + n }));

  const centre = (key: 'z' | 'y'): number => shape.reduce((sum, s) => sum + s[key], 0) / shape.length;
  const length = Math.hypot(q.z - p.z, q.y - p.y) || 1;
  let nz = (q.y - p.y) / length;
  let ny = -(q.z - p.z) / length;
  if (nz * (at.z - centre('z')) + ny * (at.y - centre('y')) < 0) {
    nz = -nz;
    ny = -ny;
  }
  return nudges.map((n) => ({ ...at, z: at.z + nz * n, y: at.y + ny * n }));
}

/** A block on the flat top of the lower hull, a little narrower, reaching just into it. */
export function defaultUpper(lower: Shape): Shape | null {
  const topY = Math.max(...lower.map((p) => p.y));
  const top = lower.filter((p) => p.y > topY - 1e-6);
  let zMax = Math.max(...top.map((p) => p.z));
  let zMin = Math.min(...top.map((p) => p.z));
  if (zMax - zMin < 0.8) {
    const mid = (zMax + zMin) / 2;
    [zMin, zMax] = [mid - 0.4, mid + 0.4];
  }
  const w = clampTo(0.8 * Math.min(...top.map((p) => p.w)), 'hullW');
  const bottom = Math.max(topY - 0.15, 0);
  const roof = Math.min(topY + 0.5, LIMITS.hullY[1]);
  const [front, rear] = [zMax - 0.15, zMin + 0.15];
  const shape: Shape = [
    { z: front, y: bottom, w },
    { z: front - 0.3, y: roof, w },
    { z: rear + 0.3, y: roof, w },
    { z: rear, y: bottom, w },
  ];
  return buildSolid(shape) ? shape : null;
}
