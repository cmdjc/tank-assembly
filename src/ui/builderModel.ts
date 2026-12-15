// The builder's state and edit rules; no DOM.
import { FIRST_TURRET_ID, firstTurretId, isTurretBody, turretSlot, turretsOf } from '../tank/turrets';
import { MAX_FOLIAGE, MAX_PAINT_COLORS, netParts } from '../tank/camo';
import { cloneDesign, computeStats, internalFits, ringFits, validate, type Stats } from '../tank/design';
import { defaultParts, hasGun, mountPoint, resnapParts, snapToSurface, type PartChoices } from '../tank/mounting';
import { boundsOf, buildSolid, hullSolids, raySolids, turretSolidOf } from '../tank/geometry';
import { endsFit } from '../tank/running';
import {
  LIMITS,
  type Cheek,
  type CupolaType,
  type Design,
  type Foliage,
  type GunSlot,
  type Internal,
  type Mount,
  type Mountable,
  type NetCover,
  type PaintPattern,
  type Part,
  type Shape,
  type ShapePoint,
  type SightType,
  type SmokeType,
  type V3,
  type ViewportType,
} from '../tank/types';

export type ShapeTarget = 'hull' | 'upper' | 'turret';

/** The guns as the builder names them; for now every turret gun is 'turret'. */
export type UiGun = 'turret' | 'casemate';

/** A tank holds at most one part in each: the viewport, the cupola and a sight per gun. */
export type PartSlot = 'driver' | 'cupola' | UiGun;

/** The slot the gun is stored under: the first turret's id, or 'casemate'. */
const slotOf = (d: Design, gun: UiGun): GunSlot => (gun === 'turret' ? turretSlot(firstTurretId(d)) : 'casemate');

export const partIn = (d: Design, slot: PartSlot): Part | undefined =>
  d.parts.find((p) => (slot === 'driver' || slot === 'cupola' ? p.kind === slot : p.kind === 'sight' && p.gun === slotOf(d, slot)));

/** A part for an empty slot, on this design's armor; `type` defaults to the usual one. */
function newPart(d: Design, slot: PartSlot, type?: Part['type']): Part | undefined {
  const choices: PartChoices = {
    driver: slot === 'driver' ? (type as ViewportType | undefined) : undefined,
    cupola: slot === 'cupola' ? (type as CupolaType | undefined) : undefined,
    turretSight: slot === 'turret' ? (type as SightType | undefined) : undefined,
    casemateSight: slot === 'casemate' ? (type as SightType | undefined) : undefined,
  };
  return partIn({ ...d, parts: defaultParts(d, choices) }, slot);
}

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
  const turret = turretSolidOf(d);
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

export const clampTo = (v: number, key: string): number => Math.min(Math.max(v, LIMITS[key][0]), LIMITS[key][1]);

export const shapeOf = (d: Design, target: ShapeTarget): Shape | null =>
  target === 'hull' ? d.hull.shape : target === 'upper' ? d.hull.upper : (turretsOf(d)[0]?.shape ?? null);

/** The stored cheek of a body; zero by zero when it has none. */
export const cheekOf = (d: Design, target: ShapeTarget): Cheek =>
  (target === 'hull' ? d.hull.cheek : target === 'upper' ? d.hull.upperCheek : turretsOf(d)[0]?.cheek) ?? { depth: 0, width: 0 };

function putCheek(d: Design, target: ShapeTarget, cheek: Cheek | undefined): void {
  const [owner, key] =
    target === 'turret' ? [turretsOf(d)[0], 'cheek' as const] : [d.hull, target === 'hull' ? ('cheek' as const) : ('upperCheek' as const)];
  const o = owner as Partial<Record<typeof key, Cheek>>;
  if (cheek) o[key] = cheek;
  else delete o[key];
}

function clampPoint(p: ShapePoint, target: ShapeTarget): ShapePoint {
  const key = target === 'turret' ? 'turret' : 'hull';
  return { z: clampTo(p.z, `${key}Z`), y: clampTo(p.y, `${key}Y`), w: clampTo(p.w, `${key}W`) };
}

const finite = (p: Partial<ShapePoint>): boolean => Object.values(p).every((v) => Number.isFinite(v));

export class BuilderModel {
  private current: Design;
  private past: Design[] = [];
  private future: Design[] = [];
  private dragStart: Design | null = null;
  /** Parts last taken off, to be put back as they were; null: that slot was left empty. */
  private stash: Partial<Record<PartSlot, Part | null>> = {};
  /** Where the cupola was on a removed turret, and where on the hull it went. */
  private cupolaMoved: { from: Mount; to: Mount } | null = null;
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
    const point = shapeOf(this.current, target)?.[index];
    if (!point || !finite(patch)) return false;
    const next = clampPoint({ ...point, ...patch }, target);
    return this.reshape(target, (shape) => shape.map((p, i) => (i === index ? next : p)));
  }

  /** Sets the half widths of several points at once (a dragged side edge); all or nothing. */
  setWidths(target: ShapeTarget, indices: number[], widths: number[]): boolean {
    const shape = shapeOf(this.current, target);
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
    if (!shapeOf(this.current, target)?.[index]) return false;
    return this.reshape(target, (shape) => shape.filter((_, i) => i !== index));
  }

  cheek(target: ShapeTarget): Cheek {
    return cheekOf(this.current, target);
  }

  /**
   * Sets a cheek's depth, width or both, clamped so the plates stop at the centreline and the rear.
   * The first value given to a body without a cheek sets the other to match (a 45 degree plate), for
   * as long as that gesture lasts. False if there is no such body or a value is not finite.
   */
  setCheek(target: ShapeTarget, patch: Partial<Cheek>): boolean {
    const shape = shapeOf(this.current, target);
    if (!shape || !Object.values(patch).every((v) => Number.isFinite(v))) return false;
    const before = cheekOf(this.dragStart ?? this.current, target);
    const next = { ...cheekOf(this.current, target), ...patch };
    if (patch.depth === undefined && before.depth === 0 && patch.width !== undefined) next.depth = patch.width;
    if (patch.width === undefined && before.width === 0 && patch.depth !== undefined) next.width = patch.depth;
    const zs = shape.map((p) => p.z);
    const limit = (v: number, max: number): number => Math.round(Math.min(Math.max(v, 0), max) * 1000) / 1000;
    const cheek = {
      depth: limit(next.depth, Math.max(...zs) - Math.min(...zs)),
      width: limit(next.width, Math.max(...shape.map((p) => p.w))),
    };
    const draft = cloneDesign(this.current);
    putCheek(draft, target, cheek.depth > 0 || cheek.width > 0 ? cheek : undefined);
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
    const gun = slot === 'turret' ? turretsOf(this.current)[0]?.gun : this.current.casemate?.gun;
    if (!gun) return false;
    const length = clampTo(calibers, 'gunLength');
    const draft = cloneDesign(this.current);
    (slot === 'turret' ? turretsOf(draft)[0].gun : draft.casemate!.gun).length = length;
    this.commit(draft);
    return true;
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
  addInternal(kind: Internal['kind'], mount: 'hull' | 'turret' = 'hull'): string | null {
    const d = this.current;
    if (mount === 'turret' && (!turretsOf(d)[0] || kind !== 'ammo')) return null;
    const solids = mount === 'turret' ? [turretSolidOf(d)].filter((x) => x !== null) : hullSolids(d);
    const box = boundsOf(solids);
    if (!box) return null;
    let n = 1;
    while (d.internals.some((i) => i.id === `${kind}-${n}`)) n++;
    const base = { id: `${kind}-${n}`, pos: [0, 0, 0] as V3, axis: 'z' as const, mount: mount === 'turret' ? firstTurretId(d) : ('hull' as const) };
    const proto: Internal =
      kind === 'engine'
        ? { ...base, kind, cylinders: 6, bore: 100, stroke: 110 }
        : kind === 'fuel'
          ? { ...base, kind, length: 0.8, radius: 0.2 }
          : { ...base, kind, rounds: 10 };

    const tenth = (v: number): number => Math.round(v * 10);
    const range = (a: number, b: number): number[] => Array.from({ length: Math.max(0, tenth(b) - tenth(a) + 1) }, (_, k) => (tenth(a) + k) / 10);
    const xs = range(box.min[0], box.max[0]).sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
    for (const y of range(box.min[1], box.max[1])) {
      for (const x of xs) {
        for (const z of range(box.min[2], box.max[2])) {
          for (const axis of ['z', 'x'] as const) {
            const candidate = { ...proto, axis, pos: [x, y, z] as V3 } as Internal;
            if (!internalFits(d, candidate, solids)) continue;
            const draft = cloneDesign(d);
            draft.internals.push(candidate);
            this.commit(draft);
            return candidate.id;
          }
        }
      }
    }
    return null;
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

  /** Adds a default turret on a level part of the deck, or removes it with what is in and on it. */
  setTurret(on: boolean): void {
    const d = this.current;
    if (on === (turretsOf(d)[0] !== undefined)) return;
    const draft = cloneDesign(d);
    if (!on) {
      const cupola = partIn(d, 'cupola');
      this.stash.turret = partIn(d, 'turret') ?? null;
      draft.turrets = [];
      draft.internals = draft.internals.filter((i) => i.mount === 'hull');
      this.turretFoliage = draft.foliage.filter((f) => isTurretBody(f.mount.body));
      draft.foliage = draft.foliage.filter((f) => !isTurretBody(f.mount.body));
      const nets: NetCover = d.nets === 'both' ? 'hull' : d.nets === 'turret' ? 'none' : d.nets;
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
    draft.turrets = [
      {
        id: FIRST_TURRET_ID,
        parent: null,
        shape: [
          { z: 0.75, y: 0, w: 0.65 },
          { z: 0.5, y: 0.55, w: 0.48 },
          { z: -0.65, y: 0.55, w: 0.52 },
          { z: -0.8, y: 0, w: 0.65 },
        ],
        ringZ,
        ringRadius,
        armor: { front: 40, side: 25, rear: 20, top: 12 },
        gun: { caliber: 50, length: 45, mantlet: 45 },
        gunY: 0.28,
      },
    ];
    this.addSight(draft, 'turret');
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
    draft.casemate = { gun: { caliber: 75, length: 32, mantlet: 60 }, y: ys.length ? ys[Math.floor(ys.length / 2)] : 0.5 };
    this.addSight(draft, 'casemate');
    this.commit(draft);
  }

  /** A new gun gets the sight it had before, none if it had none, else the usual one. */
  private addSight(draft: Design, slot: UiGun): void {
    const before = this.stash[slot];
    if (before === null || partIn(draft, slot)) return;
    const sight = before ?? newPart(draft, slot);
    if (sight) draft.parts.push(withFreeId(draft, sight));
  }

  /**
   * Chooses the type in a slot, or null to leave it empty (not the driver's). A part keeps its place
   * and settings when its type changes, and gets them back if it is taken off and fitted again.
   */
  setPart(slot: PartSlot, type: Part['type'] | null): boolean {
    const d = this.current;
    const old = partIn(d, slot);
    if (type === null) {
      if (slot === 'driver' || !old) return false;
      this.stash[slot] = old;
      const draft = cloneDesign(d);
      draft.parts = draft.parts.filter((p) => p.id !== old.id);
      this.commit(draft);
      return true;
    }
    if ((slot === 'turret' || slot === 'casemate') && !hasGun(d, slotOf(d, slot))) return false;
    const draft = cloneDesign(d);
    const fitted = partIn(draft, slot);
    if (fitted) {
      // A sight nobody has moved goes where its new type usually sits.
      const home = fitted.kind === 'sight' ? newPart(d, slot, fitted.type) : undefined;
      const untouched = home && JSON.stringify(home.mount) === JSON.stringify(fitted.mount);
      fitted.type = type;
      if (untouched) fitted.mount = newPart(d, slot, type)?.mount ?? fitted.mount;
    } else {
      const before = this.stash[slot];
      const part = before ? { ...before, type } as Part : newPart(d, slot, type);
      if (!part) return false;
      draft.parts.push(withFreeId(draft, part));
    }
    this.commit(draft);
    return true;
  }

  setPartScale(slot: PartSlot, scale: number): boolean {
    if (!Number.isFinite(scale)) return false;
    return this.editPart(partIn(this.current, slot)?.id, (p) => void (p.scale = clampTo(scale, 'partScale')));
  }

  setMagnification(slot: UiGun, magnification: number): boolean {
    if (!Number.isFinite(magnification)) return false;
    return this.editPart(partIn(this.current, slot)?.id, (p) => {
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

  setSmoke(smoke: SmokeType): boolean {
    this.update((d) => void (d.smoke = smoke));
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
      const shape = shapeOf(draft, target);
      const before = shapeOf(this.current, target);
      if (shape && !buildSolid(shape) && before && buildSolid(before)) return;
    }
    this.commit(draft);
  }

  load(d: Design): void {
    this.endDrag();
    this.stash = {};
    this.cupolaMoved = null;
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
    const before = shapeOf(this.current, target);
    if (!before) return false;
    const shape = change(before);
    if (!buildSolid(shape)) return false;
    const draft = cloneDesign(this.current);
    if (target === 'hull') draft.hull.shape = shape;
    else if (target === 'upper') draft.hull.upper = shape;
    else turretsOf(draft)[0].shape = shape;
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
