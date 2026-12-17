// Where viewports, cupolas, sights and foliage may sit on the armor, and how they stay there. Pure.
import { isMgSlot, isSponsonSlot, mgGunsOf, isTurretSlot, isTurretBody, sponsonSlot, sponsonsOf, turretById, turretOriginOf, turretSlot, turretsOf } from './turrets';
import { boundsOf, contains, hullSolids, lowerSolid, turretSolidById, upperSolid, type Face, type Solid } from './geometry';
import type { CupolaType, Design, GunSlot, Mount, Mountable, Part, PartBody, SightType, V3, ViewportType } from './types';

/** How far off a plate a part may be and still count as on it (m). */
export const MOUNT_TOLERANCE = 0.02;
/** A face this far round from the part's old plate costs this many metres of distance. */
const NORMAL_WEIGHT = 1;
/** Plates facing further down than this hold nothing. */
const MIN_UP = -0.3;
/** A deck plate tilted at least this far forward (its normal's z) is a glacis: a front plate too. */
const GLACIS = 0.25;
/** Grid steps across a face when its nearest point is taken. */
const SAMPLES = 8;

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: V3): number => Math.hypot(...a);
const round = (a: V3): V3 => a.map((v) => Math.round(v * 1e4) / 1e4 + 0) as V3;

const KIND_NAME: Record<Mountable['kind'], string> = { driver: 'Driver viewport', cupola: 'Cupola', sight: 'Gun sight', foliage: 'Foliage' };
export const partName = (p: Mountable): string => `${KIND_NAME[p.kind]} "${p.id}"`;

export const hasGun = (d: Design, slot: GunSlot): boolean =>
  slot === 'casemate'
    ? d.casemate !== null
    : isSponsonSlot(slot)
      ? sponsonsOf(d).some((s) => sponsonSlot(s.side) === slot)
      : isMgSlot(slot)
        ? mgGunsOf(d).some((g) => g.slot === slot)
        : turretById(d, slot) !== undefined;

/** The bodies this part may be bolted to, among those the design has. */
export function allowedBodies(d: Design, p: Mountable): PartBody[] {
  const bodies: PartBody[] =
    p.kind === 'driver'
      ? ['hull', 'upper']
      : p.kind === 'cupola' || p.kind === 'foliage'
        ? [...turretsOf(d).map((t) => t.id), 'upper', 'hull']
        : isTurretSlot(p.gun)
          ? [p.gun]
          : ['hull', 'upper'];
  return bodies.filter((b) => (isTurretBody(b) ? turretById(d, b) !== undefined : b !== 'upper' || d.hull.upper !== null));
}

/** Whether this part can be fitted to a plate of this class and slope. */
function takes(p: Mountable, f: Face): boolean {
  if (f.normal[1] < MIN_UP) return false;
  if (p.kind === 'foliage') return true;
  const front = f.cls === 'front' || f.cls === 'cheek' || (f.cls === 'top' && f.normal[2] >= GLACIS);
  const top = f.cls === 'top';
  if (p.kind === 'driver') return front || (top && p.type === 'periscope');
  if (p.kind === 'cupola') return top;
  if (p.type === 'telescopic') return front;
  if (p.type === 'rangefinder') return front || top || f.cls === 'side';
  return front || top;
}

/** Where a body's frame origin sits on the hull (turret yaw 0): a turret's ring centre, else the hull's. */
const originOf = (d: Design, body: PartBody): V3 => (isTurretBody(body) ? turretOriginOf(d, body) : [0, 0, 0]);

/** The mount's point in hull coordinates, with the turret facing forward. */
export const mountPoint = (d: Design, m: Mount): V3 => add(m.pos, originOf(d, m.body));

const solidOf = (d: Design, body: PartBody): Solid | null =>
  isTurretBody(body) ? turretSolidById(d, body) : body === 'upper' ? upperSolid(d) : lowerSolid(d);

/** Distance of p, projected onto the face's plane, outside the face's outline. */
function outside(f: Face, p: V3): number {
  return Math.max(
    ...f.verts.map((a, i) => {
      const edge = sub(f.verts[(i + 1) % f.verts.length], a);
      const out = cross(edge, f.normal);
      return dot(out, sub(p, a)) / (length(out) || 1);
    }),
  );
}

/** A test for points of a body that are not hidden: inside another hull block or under a turret ring. */
function exposure(d: Design, body: PartBody): (p: V3) => boolean {
  const own = isTurretBody(body) ? turretOriginOf(d, body) : null;
  // The turrets standing on this body: on the hull deck, or on this turret's roof.
  const carried = turretsOf(d)
    .filter((t) => (own ? t.parent === body : t.parent === null))
    .map((t) => ({ t, deck: turretOriginOf(d, t.id)[1] - (own?.[1] ?? 0) }));
  const other = own ? null : body === 'hull' ? upperSolid(d) : lowerSolid(d);
  return (p) => {
    if (other && contains(other, p, -MOUNT_TOLERANCE)) return false;
    return !carried.some(({ t, deck }) => p[1] > deck - 0.05 && Math.hypot(p[0] - t.ringX, p[2] - t.ringZ) < t.ringRadius - MOUNT_TOLERANCE);
  };
}

/** True if the part sits on a plate it may use, facing the way the plate does. */
export function onSurface(d: Design, p: Mountable): boolean {
  const { body, pos, normal } = p.mount;
  if (!allowedBodies(d, p).includes(body)) return false;
  const solid = solidOf(d, body);
  if (!solid) return false;
  const plate = solid.faces.some(
    (f) =>
      takes(p, f) &&
      dot(f.normal, normal) >= 0.99 &&
      Math.abs(dot(f.normal, sub(pos, f.verts[0]))) <= MOUNT_TOLERANCE &&
      outside(f, pos) <= MOUNT_TOLERANCE,
  );
  // A fresh literal: structuredClone'd arrays (every builder design) sent into the geometry helpers
  // make V8 deoptimise them, and the builder's placement search becomes several times slower.
  return plate && exposure(d, body)([pos[0], pos[1], pos[2]]);
}

function nearestOnSegment(p: V3, a: V3, b: V3): V3 {
  const edge = sub(b, a);
  const t = Math.min(Math.max(dot(sub(p, a), edge) / (dot(edge, edge) || 1), 0), 1);
  return add(a, scale(edge, t));
}

/** Points of the face to try: the one nearest p, then a grid across it in case that one is hidden. */
function candidates(f: Face, p: V3): V3[] {
  const flat = sub(p, scale(f.normal, dot(f.normal, sub(p, f.verts[0]))));
  const nearest =
    outside(f, flat) <= 0
      ? flat
      : f.verts
          .map((a, i) => nearestOnSegment(flat, a, f.verts[(i + 1) % f.verts.length]))
          .reduce((best, q) => (length(sub(q, flat)) < length(sub(best, flat)) ? q : best));
  const out = [nearest];
  const a = f.verts[0];
  for (let k = 1; k + 1 < f.verts.length; k++) {
    for (let i = 0; i <= SAMPLES; i++) {
      for (let j = 0; i + j <= SAMPLES; j++) {
        out.push(add(a, add(scale(sub(f.verts[k], a), i / SAMPLES), scale(sub(f.verts[k + 1], a), j / SAMPLES))));
      }
    }
  }
  return out;
}

function snapAmong(d: Design, p: Mountable, bodies: PartBody[], point: V3, normal?: V3): Mount | null {
  let best: Mount | null = null;
  let bestScore = Infinity;
  for (const body of bodies) {
    const solid = solidOf(d, body);
    if (!solid) continue;
    const local = sub(point, originOf(d, body));
    const exposed = exposure(d, body);
    for (const f of solid.faces) {
      if (!takes(p, f)) continue;
      const turned = normal ? NORMAL_WEIGHT * (1 - dot(f.normal, normal)) : 0;
      for (const q of candidates(f, local)) {
        const score = length(sub(q, local)) + turned;
        if (score < bestScore - 1e-9 && exposed(q)) {
          bestScore = score;
          best = { body, pos: round(q), normal: round(f.normal) };
        }
      }
    }
  }
  return best;
}

/**
 * The nearest mount this part may use to `point` (hull coordinates, turret facing forward), preferring
 * plates that face like `normal`. Null if the design has no plate for it.
 */
export function snapToSurface(d: Design, p: Mountable, point: V3, normal?: V3): Mount | null {
  return snapAmong(d, p, allowedBodies(d, p), point, normal);
}

/** A part's place after the armor changed: the nearest on its own body, else on any it may use. */
function resnap<T extends Mountable>(d: Design, p: T): T {
  if (onSurface(d, p)) return p;
  const { body, pos, normal } = p.mount;
  const allowed = allowedBodies(d, p);
  // Turret parts stay with their own turret; hull and superstructure are one surface.
  const same = allowed.filter((b) => b === body);
  const bodies = same.length ? same : allowed.filter((b) => isTurretBody(b) === isTurretBody(body));
  let point = mountPoint(d, p.mount);
  if (isTurretBody(body) && !turretById(d, body)) point = [pos[0], pos[1] + (boundsOf(hullSolids(d))?.max[1] ?? 0), pos[2]];
  const mount = snapAmong(d, p, bodies, point, normal) ?? snapToSurface(d, p, point, normal);
  // With nowhere to go the part stays put, and validation says so.
  return mount ? { ...p, mount } : p;
}

/**
 * Puts every part and bunch of foliage back on the armor after a change of shape, turret or guns,
 * dropping the sights of removed guns. Returns `d` itself if nothing had to change.
 */
export function resnapParts(d: Design): Design {
  const parts = d.parts.filter((p) => p.kind !== 'sight' || hasGun(d, p.gun)).map((p) => resnap(d, p));
  const foliage = d.foliage.map((f) => resnap(d, f));
  const same = parts.length === d.parts.length && parts.every((p, i) => p === d.parts[i]) && foliage.every((f, i) => f === d.foliage[i]);
  return same ? d : { ...d, parts, foliage };
}

export interface PartChoices {
  driver?: ViewportType;
  /** Null: no cupola. */
  cupola?: CupolaType | null;
  turretSight?: SightType;
  casemateSight?: SightType;
  magnification?: number;
}

const FORWARD: V3 = [0, 0, 1];
const UP: V3 = [0, 1, 0];

/**
 * A driver viewport, a cupola and a sight for each gun, placed on the armor of this design. Ignores
 * the parts it already has. A part with no plate to go on is left out.
 */
export function defaultParts(d: Design, choices: PartChoices = {}): Part[] {
  const solids = hullSolids(d);
  const hull = boundsOf(solids);
  if (!hull) return [];
  const [halfWidth, top, front] = [hull.max[0], hull.max[1], hull.max[2]];
  const first = turretsOf(d)[0];
  const origin = first ? turretOriginOf(d, first.id) : turretOriginOf(d, '');
  const turretSolid = first ? turretSolidById(d, first.id) : null;
  const turretBox = turretSolid && boundsOf([turretSolid]);
  const used = new Set(d.internals.map((i) => i.id));
  const freeId = (base: string): string => {
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  const parts: Part[] = [];
  const fit = (part: Part, point: V3, normal: V3): void => {
    const mount = snapToSurface(d, part, point, normal);
    if (mount) parts.push({ ...part, mount });
  };
  const blank: Mount = { body: 'hull', pos: [0, 0, 0], normal: FORWARD };

  fit(
    { id: freeId('driver'), kind: 'driver', type: choices.driver ?? 'visor', scale: 1, mount: blank },
    [-0.35 * halfWidth, top, 0.7 * front],
    FORWARD,
  );
  if (choices.cupola !== null) {
    const point: V3 = turretBox ? add(origin, [-0.2, turretBox.max[1], -0.25]) : [-0.45 * halfWidth, top, 0];
    fit({ id: freeId('cupola'), kind: 'cupola', type: choices.cupola ?? 'slit', scale: 1, mount: blank }, point, UP);
  }
  const sights: { slot: GunSlot; turretId: string | null }[] = [
    ...turretsOf(d).map((t) => ({ slot: turretSlot(t.id), turretId: t.id })),
    { slot: 'casemate' as GunSlot, turretId: null },
  ];
  for (const { slot, turretId } of sights) {
    if (!hasGun(d, slot)) continue;
    const type = (turretId !== null ? choices.turretSight : choices.casemateSight) ?? 'telescopic';
    const onRoof = type === 'periscope' || type === 'rangefinder';
    let point: V3;
    if (turretId !== null) {
      const box = boundsOf([turretSolidById(d, turretId)!]);
      if (!box) continue;
      const o = turretOriginOf(d, turretId);
      point = add(o, onRoof ? [0.22, box.max[1], 0.2] : [0.25, turretById(d, turretId)!.gunY, box.max[2]]);
    } else {
      point = onRoof ? [0.35 * halfWidth, top, 0.4 * front] : [0.35 * halfWidth, d.casemate!.y + 0.2, front];
    }
    const base = turretId === null ? 'sight-casemate' : turretId === first?.id ? 'sight-turret' : `sight-${turretId}`;
    const part: Part = { id: freeId(base), kind: 'sight', type, gun: slot, magnification: choices.magnification ?? 4, scale: 1, mount: blank };
    fit(part, point, onRoof ? UP : FORWARD);
  }
  return parts;
}
