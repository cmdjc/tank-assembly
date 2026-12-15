import { SHELL_GRAVITY, shellDrop } from '../tank/ballistics';
import { isTurretBody, isTurretSlot, gunKey, slotGun, turretSlot, turretsOf } from '../tank/turrets';
import { coverLeft, foliageSphere, netId, netParts, type NetPart } from '../tank/camo';
import { applyShell, enterTank, HP, hitGun, hitPart, hitTrack, penetrate, type Entry } from '../tank/damage';
import { raySolid, raySolids, type Face, type Solid } from '../tank/geometry';
import { partArmor } from '../tank/optics';
import { isOpening, openingAt, openingBelow, partLabel, rayPart } from '../tank/partHit';
import { gunSpec } from '../tank/parts';
import type { GunSlot } from '../tank/design';
import type { Stone } from '../tank/scenery';
import { GROUND_HALF, type Terrain } from '../tank/terrain';
import type { FaceClass, Part, V3 } from '../tank/types';
import type { SimTank, SimTree, StaticBoxInfo } from './world';

export type { GunSlot };

const RAD = Math.PI / 180;

export const GUN = {
  ELEV_MIN: -8 * RAD,
  ELEV_MAX: 20 * RAD,
  /** Casemate traverse each side of hull forward. */
  CASEMATE_ARC: 10 * RAD,
  GRAVITY: SHELL_GRAVITY,
  /** rad/s */
  ELEV_RATE: 0.35,
  /** rad/s, casemate traverse. */
  CASEMATE_RATE: 0.5,
  FIXED_DT: 1 / 60,
  SHELL_LIFE: 5,
  /** Shells are gone once they leave the ground. */
  ARENA_LIMIT: GROUND_HALF,
  /** Shell origin is pushed this far past the muzzle (m). */
  MUZZLE_OFFSET: 0.05,
} as const;

/** Stones reach this far below the ground at their centre. */
export const STONE_DEPTH = 1;
/** A tree's crown, as far as shells are concerned: a cylinder from this fraction of its height to the top. */
const CANOPY = { radius: 1.2, from: 0.3 } as const;

/** What stops shells and sight lines. */
export interface Cover {
  terrain: Terrain;
  stones: readonly Stone[];
  obstacles: readonly StaticBoxInfo[];
}

export interface Shell {
  pos: V3;
  vel: V3;
  /** uid of the shooting tank. */
  owner: string;
  team: 'player' | 'enemy';
  penetration: number;
  damage: number;
  caliber: number;
  age: number;
}

export interface HitEvent {
  /** uid */
  shooter: string;
  /** uid */
  target: string;
  /** 'clipped': the shell met only foliage and flies on. */
  result: 'penetrated' | 'bounced' | 'ricochet' | 'track' | 'gun' | 'clipped';
  damaged: string[];
  killed: boolean;
  /** World coordinates. */
  point: V3;
  /** Class of the armor plate struck; unset for tracks and barrels. */
  plate?: FaceClass;
  /** The viewport, cupola or sight struck, if any (see partLabel). */
  part?: string;
  /** Foliage (by id) and nets (camo.ts netId) this shell knocked off, if any. */
  knocked?: string[];
}

export interface GunState {
  slot: GunSlot;
  /** Radians relative to the hull; includes turretYaw for the turret gun. */
  yaw: number;
  /** Radians above the hull's horizontal. */
  pitch: number;
  /** Seconds until it can fire again. */
  reload: number;
  disabled: boolean;
  /** Barrel base: turret-local for the turret gun, hull-local for the casemate. */
  mount: V3;
}

const MANTLET_RADIUS = 0.35;
/** How far past a part a shell is followed to the armor behind it (m). */
const PART_REACH = 8;

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Distance from p to the infinite line through o along unit d. */
function lineDistance(p: V3, o: V3, d: V3): number {
  const v = sub3(p, o);
  const along = dot3(v, d);
  return Math.hypot(v[0] - d[0] * along, v[1] - d[1] * along, v[2] - d[2] * along);
}

/** Entry parameter of segment a->b into the barrel of gun g (a box round the tube), or null. */
function segmentBarrel(t: SimTank, g: GunState, a: V3, b: V3): number | null {
  const gun = slotGun(t.design, g.slot);
  if (!gun) return null;
  const o = originLocal(t, g);
  const f = dirLocal(g);
  const right: V3 = [Math.cos(g.yaw), 0, -Math.sin(g.yaw)];
  const up: V3 = [f[1] * right[2] - f[2] * right[1], f[2] * right[0] - f[0] * right[2], f[0] * right[1] - f[1] * right[0]];
  const to = (p: V3): V3 => {
    const v = sub3(p, o);
    return [dot3(v, right), dot3(v, up), dot3(v, f)];
  };
  const r = (gun.caliber / 1000) * 0.8 * 1.35 + 0.013;
  return segmentBox(to(a), to(b), [-r, -r, 0], [r, r, gunSpec(gun).barrel]);
}

/**
 * Resolves shell segment a->b (world coordinates) against `target`. What the shell crosses is taken in
 * order (see tank/damage.ts for plates, tank/partHit.ts for viewports, cupolas and sights):
 *
 * A standing part is met with its own thickness. If the shell bounces, that is the end of it. If it
 * gets through, the part is damaged; a shell that goes on down through a cupola's opening enters the
 * tank there without meeting the roof, and otherwise it flies on with what penetration is left, to
 * the plate the part stands on or whatever else is next. It is spent either way.
 *
 * Tracks and barrels take the hit when they are crossed before any armor; otherwise the first plate
 * crossed decides between penetration, bounce and ricochet.
 *
 * Foliage and nets are no armor and do not slow a shell, but are knocked off: every bunch it passes
 * through, and the net of the hull or turret it strikes.
 */
export function resolveHit(target: SimTank, a: V3, b: V3, shell: Shell, rng: () => number): HitEvent | null {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (!(length > 0)) return null;
  // Looked at further than this step, for the plate behind a part struck at the very end of it.
  const stretch = 1 + PART_REACH / length;
  const la = target.toLocal(a);
  const lb = lerp3(la, target.toLocal(b), stretch);
  const d = target.design;
  const state = target.damage;
  const wasAlive = target.status().alive;

  type Pick =
    | { t: number; kind: 'hull'; face: Face; index: number }
    | { t: number; kind: 'turret'; face: Face }
    | { t: number; kind: 'track'; side: 'left' | 'right' }
    | { t: number; kind: 'gun'; slot: GunSlot }
    | { t: number; kind: 'part'; part: Part; normal: V3 };
  const picks: Pick[] = [];

  const hull = raySolids(target.hullSolids, la, lb);
  if (hull) picks.push({ t: hull.t, kind: 'hull', face: hull.face, index: hull.index });
  const pivot = target.turretPivotLocal();
  const yaw = target.turretYaw;
  let ta: V3 | null = null;
  let tb: V3 | null = null;
  if (target.turretSolid && pivot) {
    ta = toTurretFrame(la, pivot, yaw);
    tb = toTurretFrame(lb, pivot, yaw);
    const hit = raySolid(target.turretSolid, ta, tb);
    if (hit) picks.push({ t: hit.t, kind: 'turret', face: hit.face });
  }
  for (const box of target.trackBoxes) {
    const u = segmentBox(la, lb, box.min, box.max);
    if (u !== null) picks.push({ t: u, kind: 'track', side: box.side });
  }
  for (const g of target.guns) {
    const u = segmentBarrel(target, g, la, lb);
    if (u !== null) picks.push({ t: u, kind: 'gun', slot: g.slot });
  }
  for (const part of d.parts) {
    if (isOpening(part)) continue;
    const turret = isTurretBody(part.mount.body);
    const from = turret ? ta : la;
    const to = turret ? tb : lb;
    const hit = from && to && rayPart(part, from, to);
    if (hit) picks.push({ t: hit.t, kind: 'part', part, normal: hit.normal });
  }
  picks.sort((p, q) => p.t - q.t);

  const struckTank = picks.length > 0 && picks[0].t * stretch <= 1;
  // Bunches the shell goes through on this step, short of whatever stops it.
  const reach = struckTank ? picks[0].t : 1 / stretch;
  const knocked: string[] = [];
  /** Where the first bunch taken off hung. */
  let leavesAt: V3 | undefined;
  for (const f of d.foliage) {
    if (state.knocked.includes(f.id)) continue;
    const turret = isTurretBody(f.mount.body);
    const from = turret ? ta : la;
    const to = turret ? tb : lb;
    if (!from || !to) continue;
    const { center, radius } = foliageSphere(f);
    const u = segmentSphere(from, to, center, radius);
    if (u === null || u > reach) continue;
    state.knocked.push(f.id);
    knocked.push(f.id);
    leavesAt ??= target.toWorld(turret ? fromTurretFrame(center, pivot!, yaw) : center);
  }
  if (!struckTank) {
    if (!leavesAt) return null;
    return { shooter: shell.owner, target: target.uid, result: 'clipped', damaged: [], killed: false, point: leavesAt, knocked };
  }
  const netted = netParts(coverLeft(d, state.knocked).nets);
  const strikeNet = (part: NetPart): void => {
    if (!netted.includes(part)) return;
    state.knocked.push(netId(part));
    knocked.push(netId(part));
  };

  const point = target.toWorld(lerp3(la, lb, picks[0].t));
  const damaged: string[] = [];
  let struck: string | undefined;
  const event = (result: HitEvent['result'], plate?: FaceClass): HitEvent => ({
    shooter: shell.owner,
    target: target.uid,
    result,
    damaged,
    killed: wasAlive && !target.status().alive,
    point,
    ...(plate && { plate }),
    ...(struck && { part: struck }),
    ...(knocked.length && { knocked }),
  });
  /** A part has been got through: from here on the hit is a penetration, whatever follows. */
  let through = false;
  let penetration = shell.penetration;

  for (const pick of picks) {
    const local = lerp3(la, lb, pick.t);
    if (pick.kind === 'track') {
      damaged.push(...hitTrack(state, pick.side, shell));
      return event(through ? 'penetrated' : 'track');
    }
    if (pick.kind === 'gun') {
      damaged.push(...hitGun(state, pick.slot, shell));
      return event(through ? 'penetrated' : 'gun');
    }

    const onTurret = pick.kind === 'turret' || (pick.kind === 'part' && isTurretBody(pick.part.mount.body));
    strikeNet(onTurret ? 'turret' : 'hull');
    const at = onTurret ? lerp3(ta!, tb!, pick.t) : local;
    const dir = onTurret ? sub3(tb!, ta!) : sub3(lb, la);
    const entry: Entry = { solid: onTurret ? 'turret' : 'hull', point: at, dir, turretYaw: yaw };

    if (pick.kind === 'part') {
      const name = partLabel(d, pick.part);
      struck ??= name;
      const thickness = partArmor(pick.part, state.open);
      const cos = Math.abs(dot3(pick.normal, dir)) / Math.hypot(...dir);
      const result = penetrate(thickness, cos, penetration);
      if (result !== 'penetrated') return event(through ? 'penetrated' : result);
      through = true;
      penetration -= thickness / cos;
      hitPart(state, pick.part.id, shell);
      damaged.push(name);
      const hole = openingBelow(pick.part, at, dir);
      if (hole) {
        damaged.push(...enterTank(d, state, { ...entry, point: hole }, penetration, shell, rng));
        return event('penetrated');
      }
      continue;
    }

    // Mantlet: a front plate near the gun axis counts as the thicker of plate and mantlet.
    const gun = target.guns.find((g) => (onTurret ? isTurretSlot(g.slot) : g.slot === 'casemate'));
    let mantlet: number | undefined;
    if (gun && (pick.face.cls === 'front' || pick.face.cls === 'cheek')) {
      const cfg = onTurret ? turretsOf(d)[0]?.gun : d.casemate?.gun;
      if (cfg && lineDistance(local, originLocal(target, gun), dirLocal(gun)) <= MANTLET_RADIUS) mantlet = cfg.mantlet;
    }
    const opening = openingAt(d.parts.filter((p) => isTurretBody(p.mount.body) === onTurret), at, pick.face.normal);
    const res = applyShell(
      d,
      state,
      { ...entry, face: pick.face, mantlet, opening: opening && partArmor(opening, state.open) },
      { ...shell, penetration },
      rng,
    );
    if (opening) {
      const name = partLabel(d, opening);
      struck ??= name;
      if (res.result === 'penetrated') {
        hitPart(state, opening.id, shell);
        damaged.push(name);
      }
    }
    damaged.push(...res.damaged);
    // Through a part but not the plate behind it: that plate was not penetrated, so it is not named.
    if (through && res.result !== 'penetrated') return event('penetrated');
    return event(res.result, pick.face.cls);
  }
  // Through a part and past everything else.
  return event('penetrated');
}

/** Shortest signed angle difference a - b in (-pi, pi]. */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const step = (cur: number, diff: number, max: number): number => cur + clamp(diff, -max, max);

/** Hull-local point -> turret frame (origin at the pivot, rotating with yaw). */
export function toTurretFrame(p: V3, pivot: V3, yaw: number): V3 {
  const x = p[0] - pivot[0];
  const z = p[2] - pivot[2];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x * c - z * s, p[1] - pivot[1], x * s + z * c];
}

/** Turret-frame point -> hull-local point. */
export function fromTurretFrame(p: V3, pivot: V3, yaw: number): V3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [pivot[0] + p[0] * c + p[2] * s, pivot[1] + p[1], pivot[2] - p[0] * s + p[2] * c];
}

/** z of the front plate on the centreline at height y; falls back to the nose. */
function frontZ(solids: Solid[], y: number): number {
  const hit = raySolids(solids, [0, y, 100], [0, y, -100]);
  if (hit) return hit.point[2];
  return Math.max(...solids.flatMap((s) => s.faces.flatMap((f) => f.verts.map((v) => v[2]))), 0);
}

/** `disabled` reads from the tank's damage (barrel destroyed, or the tank exploded). */
function gunState(t: SimTank, slot: GunSlot, mount: V3): GunState {
  return {
    slot,
    yaw: 0,
    pitch: 0,
    reload: 0,
    mount,
    get disabled() {
      return t.damage.exploded || t.damage.guns[gunKey(slot)] <= 0;
    },
    set disabled(v: boolean) {
      t.damage.guns[gunKey(slot)] = v ? 0 : HP.gun;
    },
  };
}

/** Builds the gun list of a freshly spawned tank. */
export function createGuns(t: SimTank): GunState[] {
  const out: GunState[] = [];
  const d = t.design;
  const pivot = t.turretPivotLocal();
  const turret = turretsOf(d)[0];
  if (turret && pivot && t.turretSolid) {
    const y = Number.isFinite(turret.gunY) ? turret.gunY : 0;
    out.push(gunState(t, turretSlot(turret.id), [0, y, frontZ([t.turretSolid], y)]));
  }
  if (d.casemate && t.hullSolids.length) {
    const y = Number.isFinite(d.casemate.y) ? d.casemate.y : 0;
    out.push(gunState(t, 'casemate', [0, y, frontZ(t.hullSolids, y)]));
  }
  return out;
}

/** Barrel base in hull-local coordinates. */
function originLocal(t: SimTank, g: GunState): V3 {
  if (isTurretSlot(g.slot)) return fromTurretFrame(g.mount, t.turretPivotLocal()!, t.turretYaw);
  return g.mount;
}

function dirLocal(g: GunState): V3 {
  const c = Math.cos(g.pitch);
  return [Math.sin(g.yaw) * c, Math.sin(g.pitch), Math.cos(g.yaw) * c];
}

function gunOf(t: SimTank, slot: GunSlot): GunState | undefined {
  return t.guns.find((g) => g.slot === slot);
}

export function muzzleOf(t: SimTank, slot: GunSlot): { pos: V3; dir: V3 } | null {
  const g = gunOf(t, slot);
  if (!g) return null;
  const gun = slotGun(t.design, slot)!;
  const reach = gunSpec(gun).barrel + GUN.MUZZLE_OFFSET;
  const o = originLocal(t, g);
  const d = dirLocal(g);
  const pos = t.toWorld([o[0] + d[0] * reach, o[1] + d[1] * reach, o[2] + d[2] * reach]);
  const tip = t.toWorld([o[0] + d[0] * reach + d[0], o[1] + d[1] * reach + d[1], o[2] + d[2] * reach + d[2]]);
  return { pos, dir: [tip[0] - pos[0], tip[1] - pos[1], tip[2] - pos[2]] };
}

/** Rotates and elevates every gun toward the tank's aim point; all maths is in hull-local space. */
export function stepGuns(t: SimTank, h: number): void {
  for (const g of t.guns) g.reload = Math.max(0, g.reload - h);
  alignGuns(t, h);
}

/** Direct player control skips turn time without advancing reloads or bypassing movement limits. */
export function alignGuns(t: SimTank, h: number | null): void {
  if (!t.aimTarget) return;
  const target = t.aimTarget;
  const at = t.pose().pos;
  const distance = Math.hypot(target[0] - at[0], target[1] - at[1], target[2] - at[2]);
  for (const g of t.guns) {
    if (g.disabled) continue;
    // The gun points above the aim point by as much as its shell drops on the way there.
    const cfg = slotGun(t.design, g.slot)!;
    const aim = t.toLocal([target[0], target[1] + shellDrop(distance, gunSpec(cfg).shellSpeed), target[2]]);
    let wantYaw: number;
    let wantPitch: number;
    let origin: V3;
    if (isTurretSlot(g.slot)) {
      const pivot = t.turretPivotLocal()!;
      const dx = aim[0] - pivot[0];
      const dz = aim[2] - pivot[2];
      if (Math.hypot(dx, dz) < 1e-4) continue; // aim point on the turret axis: hold
      wantYaw = Math.atan2(dx, dz);
      origin = fromTurretFrame(g.mount, pivot, wantYaw);
      t.turretYaw = h === null ? wantYaw : step(t.turretYaw, angleDiff(wantYaw, t.turretYaw), t.turretTurnRate * h);
      g.yaw = t.turretYaw;
    } else {
      const dx = aim[0] - g.mount[0];
      const dz = aim[2] - g.mount[2];
      if (Math.hypot(dx, dz) < 1e-4) continue;
      wantYaw = clamp(angleDiff(Math.atan2(dx, dz), 0), -GUN.CASEMATE_ARC, GUN.CASEMATE_ARC);
      origin = g.mount;
      g.yaw = h === null ? wantYaw : step(g.yaw, wantYaw - g.yaw, GUN.CASEMATE_RATE * h);
    }
    wantPitch = clamp(Math.atan2(aim[1] - origin[1], Math.hypot(aim[0] - origin[0], aim[2] - origin[2])), GUN.ELEV_MIN, GUN.ELEV_MAX);
    g.pitch = h === null ? wantPitch : step(g.pitch, wantPitch - g.pitch, GUN.ELEV_RATE * h);
  }
}

export function fireGun(t: SimTank, slot: GunSlot, spawn: (s: Shell) => void): boolean {
  const g = gunOf(t, slot);
  if (!g || g.disabled || g.reload > 0 || t.ammo < 1) return false;
  const m = muzzleOf(t, slot);
  if (!m) return false;
  const gun = slotGun(t.design, slot)!;
  const spec = gunSpec(gun);
  spawn({
    pos: [...m.pos],
    vel: [m.dir[0] * spec.shellSpeed, m.dir[1] * spec.shellSpeed, m.dir[2] * spec.shellSpeed],
    owner: t.uid,
    team: t.team,
    penetration: spec.penetration,
    damage: spec.damage,
    caliber: gun.caliber,
    age: 0,
  });
  t.ammo -= 1;
  g.reload = spec.reload;
  return true;
}

/** Parameter t in [0,1] where segment a->b first meets the ball (0 if it starts inside), or null. */
function segmentSphere(a: V3, b: V3, center: V3, radius: number): number | null {
  const d = sub3(b, a);
  const from = sub3(a, center);
  const qa = dot3(d, d);
  const qb = dot3(from, d);
  const qc = dot3(from, from) - radius * radius;
  if (qc <= 0) return 0;
  const disc = qb * qb - qa * qc;
  if (qa < 1e-12 || disc < 0) return null;
  const t = (-qb - Math.sqrt(disc)) / qa;
  return t >= 0 && t <= 1 ? t : null;
}

/** Parameter t in [0,1] where segment a->b first enters the box, or null. */
function segmentBox(a: V3, b: V3, min: V3, max: V3): number | null {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) {
      if (a[i] < min[i] || a[i] > max[i]) return null;
    } else {
      let ta = (min[i] - a[i]) / d;
      let tb = (max[i] - a[i]) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) return null;
    }
  }
  return t0;
}

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Parameter t in [0,1] where segment a->b first enters the upright cylinder from y0 to y1, or null. */
function segmentCylinder(a: V3, b: V3, x: number, z: number, r: number, y0: number, y1: number): number | null {
  let t0 = 0;
  let t1 = 1;
  const dy = b[1] - a[1];
  if (Math.abs(dy) < 1e-12) {
    if (a[1] < y0 || a[1] > y1) return null;
  } else {
    const ta = (y0 - a[1]) / dy;
    const tb = (y1 - a[1]) / dy;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  }
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const ox = a[0] - x;
  const oz = a[2] - z;
  const qa = dx * dx + dz * dz;
  const qb = ox * dx + oz * dz;
  const qc = ox * ox + oz * oz - r * r;
  if (qa < 1e-12) {
    if (qc > 0) return null;
  } else {
    const disc = qb * qb - qa * qc;
    if (disc < 0) return null;
    const root = Math.sqrt(disc);
    t0 = Math.max(t0, (-qb - root) / qa);
    t1 = Math.min(t1, (-qb + root) / qa);
  }
  return t0 <= t1 ? t0 : null;
}

/** Whether the ground-plane bounding box of a->b comes within r of (x, z); cheap, so props are sifted by it first. */
const nearSegment = (a: V3, b: V3, x: number, z: number, r: number): boolean =>
  x >= Math.min(a[0], b[0]) - r && x <= Math.max(a[0], b[0]) + r && z >= Math.min(a[2], b[2]) - r && z <= Math.max(a[2], b[2]) + r;

/**
 * Where segment a->b first meets the ground, a stone or an unrotated box obstacle, as a fraction of its
 * length; null if nothing is in the way.
 */
export function firstCover(cover: Cover, a: V3, b: V3, hit?: { prop?: Stone | StaticBoxInfo }): number | null {
  let stop = cover.terrain.raycastGround(a, b) ?? Infinity;
  for (const s of cover.stones) {
    if (!nearSegment(a, b, s.x, s.z, s.r)) continue;
    const ground = cover.terrain.heightAt(s.x, s.z);
    const u = segmentCylinder(a, b, s.x, s.z, s.r, ground - STONE_DEPTH, ground + s.h);
    if (u !== null && u < stop) {
      stop = u;
      if (hit) hit.prop = s;
    }
  }
  for (const o of cover.obstacles) {
    if (o.yaw !== 0 || o.pitch !== 0) continue;
    let u = segmentBox(
      a,
      b,
      [o.center[0] - o.half[0], o.center[1] - o.half[1], o.center[2] - o.half[2]],
      [o.center[0] + o.half[0], o.center[1] + o.half[1], o.center[2] + o.half[2]],
    );
    // Match the stepped gables drawn by settlement(), including hits above the eaves.
    if (o.roof && Math.max(a[1],b[1]) >= o.center[1]+o.half[1]) {
      const [x,y,z] = o.center;
      const [w,h,d] = o.half;
      for(let row = 0;row<7;row++){
        const hw = o.roof.across ? w : w*(1-row/7);
        const hd = o.roof.across ? d*(1-row/7) : d;
        const r = segmentBox(a,b,[x-hw,y+h,z-hd],[x+hw,y+h+o.roof.rise*(row+1)/7,z+hd]);
        if(r!==null && (u===null || r<u)) u=r;
      }
    }
    if (u !== null && u < stop) {
      stop = u;
      if (hit) hit.prop = o;
    }
  }
  return stop === Infinity ? null : stop;
}

/** Fells every standing tree whose trunk or crown the shell's move a->b passes through, along its path. */
function fellTrees(trees: SimTree[], terrain: Terrain, a: V3, b: V3): void {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const flat = Math.hypot(dx, dz);
  if (flat < 1e-9) return;
  for (const t of trees) {
    if (t.fallen || !nearSegment(a, b, t.x, t.z, CANOPY.radius)) continue;
    const ground = terrain.heightAt(t.x, t.z);
    const top = ground + t.h;
    const hit =
      segmentCylinder(a, b, t.x, t.z, t.r, ground - STONE_DEPTH, top) !== null ||
      segmentCylinder(a, b, t.x, t.z, CANOPY.radius, ground + CANOPY.from * t.h, top) !== null;
    if (hit) t.fallen = { x: dx / flat, z: dz / flat };
  }
}

/**
 * Advances every shell by one fixed sub-step h. Each move is an exact segment test against the
 * ground, stones, walls and enemy solids (no tunnelling at any speed). Trees it passes through fall
 * but do not stop it. Returns the surviving shells.
 */
export function stepShells(
  tanks: SimTank[],
  shells: Shell[],
  h: number,
  hits: HitEvent[],
  world: Cover & { trees: SimTree[]; bushes?: readonly Stone[];
    hitScenery?(prop: Stone | StaticBoxInfo, point: V3, player: boolean): void;
    onTrail?: (shell: Shell, from: V3, to: V3, ground: boolean) => void },
  rng: () => number,
): Shell[] {
  const alive: Shell[] = [];
  for (const s of shells) {
    const p0: V3 = [...s.pos];
    s.vel[1] -= GUN.GRAVITY * h;
    const p1: V3 = [p0[0] + s.vel[0] * h, p0[1] + s.vel[1] * h, p0[2] + s.vel[2] * h];
    s.age += h;
    if (!p1.every(Number.isFinite)) continue;

    // Where cover stops the shell. Tanks are only tested up to there: resolving a hit damages them.
    const hit: { prop?: Stone | StaticBoxInfo } = {};
    const stop = firstCover(world, p0, p1, hit);
    const end = stop === null ? p1 : lerp3(p0, p1, stop);

    let best: HitEvent | null = null;
    let bestDist = Infinity;
    for (const t of tanks) {
      if (stop === 0 || t.uid === s.owner || t.team === s.team) continue;
      const e = resolveHit(t, p0, end, s, rng);
      if (!e) continue;
      // Leaves knocked off on the way past do not stop the shell.
      if (e.result === 'clipped') {
        hits.push(e);
        continue;
      }
      const d = dist(p0, e.point);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    world.onTrail?.(s, p0, best ? best.point : end, !best && stop !== null);
    const finish = best ? best.point : end;
    fellTrees(world.trees, world.terrain, p0, finish);
    // Bushes break without stopping flight. Removal shortens the live array.
    if (world.bushes && world.hitScenery) {
      for (let i = world.bushes.length - 1; i >= 0; i--) {
        const b = world.bushes[i];
        if (!nearSegment(p0, finish, b.x, b.z, b.r)) continue;
        const y = world.terrain.heightAt(b.x, b.z);
        const u = segmentCylinder(p0, finish, b.x, b.z, b.r, y, y + b.h);
        if (u !== null) world.hitScenery(b, lerp3(p0, finish, u), s.team === 'player');
      }
    }
    if (!best && hit.prop) world.hitScenery?.(hit.prop, end, s.team === 'player');
    if (best) {
      hits.push(best);
      continue;
    }
    if (stop !== null) continue;
    if (s.age >= GUN.SHELL_LIFE) continue;
    if (Math.abs(p1[0]) > GUN.ARENA_LIMIT || Math.abs(p1[2]) > GUN.ARENA_LIMIT) continue;
    s.pos = p1;
    alive.push(s);
  }
  return alive;
}
