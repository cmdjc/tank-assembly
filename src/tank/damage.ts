// Penetration and internal damage. Pure: no three, no Rapier, no sim.
import { gunKey, turretsOf } from './turrets';
import { computeStats, internalBox, turretPivot } from './design';
import { boundsOf, hullSolids, plateThickness, type Face } from './geometry';
import { fuelSpec } from './parts';
import { runningLayout, trackCircles, TRACK_THICKNESS } from './running';
import type { Design, GunSlot, Internal, V3 } from './types';

export const HP = { engine: 100, fuel: 100, ammo: 80, track: 150, gun: 100 } as const;
/** Internals take this multiple of the shell's damage. */
export const INTERNAL_DAMAGE = 1.2;
/** Leftover penetration each internal absorbs (mm). */
export const INTERNAL_ABSORB = 30;
export const LEAK_RATE = 5; // L/s per holed tank
export const FIRE_RATE = 10; // hp/s
export const FIRE_RADIUS = 1; // m
export const FIRE_TIME = 10; // s
export const FIRE_CHANCE = 0.35;
export const EXPLODE_CHANCE = 0.4;
export const RICOCHET_COS = Math.cos((70 * Math.PI) / 180);
/** Length of the interior path followed after a penetration (m). */
const PATH = 8;

/** A part's starting hp. */
export const PART_HP = 100;

export interface DamageState {
  /** hp by internal id. */
  internals: Record<string, number>;
  tracks: { left: number; right: number };
  guns: { turret: number; casemate: number };
  /** Litres left. */
  fuel: number;
  /** Rounds left. */
  ammo: number;
  /** Seconds of fire left. */
  fire: number;
  /** Id of the burning internal. */
  fireAt: string | null;
  exploded: boolean;
  /** Ids of fuel tanks that are holed; each drains LEAK_RATE L/s. */
  leaks: string[];
  /** hp by part id (viewports, cupola, sights); 0 means destroyed and blind. */
  parts: Record<string, number>;
  /** Hatches, visors and armoured optics are open: wider view, thinner plate. */
  open: boolean;
  /** Foliage (by id) and nets (camo.ts netId) that hits have knocked off. */
  knocked: string[];
}

export interface ShellStats {
  penetration: number;
  damage: number;
  caliber: number;
}

export interface Hit {
  solid: 'hull' | 'turret';
  face: Face;
  /** In the solid's own frame (turret: turret frame, origin at the ring centre). */
  point: V3;
  /** Unit direction of travel, in the same frame. */
  dir: V3;
  /** Plate thickness override for a mantlet in the way (mm); the thicker one counts. */
  mantlet?: number;
  /** Turret frame (needed for turret hits to continue into the hull): yaw of the turret. */
  turretYaw?: number;
  /** Thickness of a slit or visor the shell strikes (mm): it replaces the plate and any mantlet. */
  opening?: number;
}

/** Where a shell gets into the tank; the fields are those of Hit. */
export type Entry = Pick<Hit, 'solid' | 'point' | 'dir' | 'turretYaw'>;

export type HitResult = 'penetrated' | 'bounced' | 'ricochet';

export function createDamageState(d: Design): DamageState {
  const stats = computeStats(d);
  const internals: Record<string, number> = {};
  for (const i of d.internals) internals[i.id] = HP[i.kind];
  return {
    internals,
    tracks: { left: HP.track, right: HP.track },
    guns: { turret: turretsOf(d)[0] ? HP.gun : 0, casemate: d.casemate ? HP.gun : 0 },
    fuel: stats.fuel,
    ammo: stats.ammo,
    fire: 0,
    fireAt: null,
    exploded: false,
    leaks: [],
    parts: Object.fromEntries(d.parts.map((p) => [p.id, PART_HP])),
    open: false,
    knocked: [],
  };
}

export function penetrate(thickness: number, cosAngle: number, pen: number): HitResult {
  const c = Math.abs(cosAngle);
  if (!(c >= RICOCHET_COS)) return 'ricochet';
  return pen > thickness / c ? 'penetrated' : 'bounced';
}

export function internalName(i: Internal): string {
  return i.kind === 'engine' ? 'Engine' : i.kind === 'fuel' ? 'Fuel tank' : 'Ammo rack';
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Parameter in [0,1] where the segment first enters the box, or null. */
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

/** Turret frame vector -> hull frame vector (rotation only). */
function turretToHullVec(p: V3, yaw: number): V3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}

/** The contents of a destroyed internal are lost. */
function destroyed(d: Design, s: DamageState, id: string): void {
  const i = d.internals.find((x) => x.id === id);
  if (!i) return;
  if (i.kind === 'fuel') s.fuel = Math.max(0, s.fuel - fuelSpec(i).litres);
  if (i.kind === 'ammo') s.ammo = Math.max(0, s.ammo - Math.round(i.rounds));
}

function hurt(d: Design, s: DamageState, id: string, amount: number): void {
  const before = s.internals[id];
  if (!(before > 0)) return;
  s.internals[id] = Math.max(0, before - amount);
  if (s.internals[id] <= 0) destroyed(d, s, id);
}

/**
 * Resolves a shell that has entered a plate. Bounced and ricocheted shells do nothing. A
 * penetrating shell carries on into the tank (see enterTank).
 */
export function applyShell(
  d: Design,
  s: DamageState,
  hit: Hit,
  shell: ShellStats,
  rng: () => number,
): { result: HitResult; damaged: string[] } {
  const armor = hit.solid === 'hull' ? d.hull.armor : turretsOf(d)[0]?.armor;
  if (!armor) return { result: 'bounced', damaged: [] };
  let thickness = plateThickness(armor, hit.face.cls);
  const gunPlate = hit.face.cls === 'front' || hit.face.cls === 'cheek';
  if (gunPlate && hit.mantlet !== undefined) thickness = Math.max(thickness, hit.mantlet);
  if (hit.opening !== undefined) thickness = hit.opening;
  const len = Math.hypot(...hit.dir) || 1;
  const cos = Math.abs(dot(hit.face.normal, hit.dir)) / len;
  const result = penetrate(thickness, cos, shell.penetration);
  if (result !== 'penetrated') return { result, damaged: [] };
  return { result, damaged: enterTank(d, s, hit, shell.penetration - thickness / cos, shell, rng) };
}

/**
 * Follows a shell's line on through the solid it has got into. The leftover penetration pays for
 * each internal it crosses, nearest first. Returns the names damaged.
 */
export function enterTank(
  d: Design,
  s: DamageState,
  hit: Entry,
  leftover: number,
  shell: ShellStats,
  rng: () => number,
): string[] {
  const len = Math.hypot(...hit.dir) || 1;
  const dir: V3 = [hit.dir[0] / len, hit.dir[1] / len, hit.dir[2] / len];
  // Candidates: (distance along the path, internal), hull ones in the hull frame, turret ones
  // in the turret frame.
  const cand: { at: number; i: Internal }[] = [];
  const start = (p: V3): V3 => [p[0] + dir[0] * 1e-4, p[1] + dir[1] * 1e-4, p[2] + dir[2] * 1e-4];
  const end = (p: V3, v: V3): V3 => [p[0] + v[0] * PATH, p[1] + v[1] * PATH, p[2] + v[2] * PATH];
  const pivot = turretPivot(d);
  let hullFrom = 0;
  let hullSeg: [V3, V3] | null = null;
  let turretSeg: [V3, V3] | null = null;
  if (hit.solid === 'hull') {
    hullSeg = [start(hit.point), end(start(hit.point), dir)];
  } else {
    turretSeg = [start(hit.point), end(start(hit.point), dir)];
    // A downward path that leaves through the turret base inside the ring continues into the hull.
    const yaw = hit.turretYaw ?? 0;
    if (pivot && turretsOf(d)[0] && dir[1] < -1e-6 && hit.point[1] > 0) {
      const at = -hit.point[1] / dir[1];
      const base: V3 = [hit.point[0] + dir[0] * at, 0, hit.point[2] + dir[2] * at];
      if (Math.hypot(base[0], base[2]) <= turretsOf(d)[0].ringRadius) {
        const hv = turretToHullVec(dir, yaw);
        const hp = turretToHullVec(base, yaw);
        const p: V3 = [pivot[0] + hp[0], pivot[1], pivot[2] + hp[2]];
        hullSeg = [p, end(p, hv)];
        hullFrom = at;
      }
    }
  }
  for (const i of d.internals) {
    const seg = i.mount === 'hull' ? hullSeg : turretSeg;
    if (!seg || !(s.internals[i.id] >= 0)) continue;
    const box = internalBox(i, d);
    const t = segmentBox(seg[0], seg[1], box.min, box.max);
    if (t === null) continue;
    cand.push({ at: (i.mount === 'hull' ? hullFrom : 0) + t * PATH, i });
  }
  cand.sort((a, b) => a.at - b.at);

  const damaged: string[] = [];
  for (const { i } of cand) {
    if (leftover <= 0) break;
    leftover -= INTERNAL_ABSORB;
    hurt(d, s, i.id, shell.damage * INTERNAL_DAMAGE);
    damaged.push(internalName(i));
    if (i.kind === 'fuel') {
      if (!s.leaks.includes(i.id)) s.leaks.push(i.id);
      if (s.fire <= 0 && rng() < FIRE_CHANCE) {
        s.fire = FIRE_TIME;
        s.fireAt = i.id;
      }
    } else if (i.kind === 'ammo' && s.ammo > 0 && !s.exploded && rng() < EXPLODE_CHANCE) {
      s.exploded = true;
    }
  }
  return damaged;
}

/** A shell hit a track. Returns the names damaged. */
export function hitTrack(s: DamageState, side: 'left' | 'right', shell: ShellStats): string[] {
  s.tracks[side] = Math.max(0, s.tracks[side] - shell.damage * INTERNAL_DAMAGE);
  return [side === 'left' ? 'Left track' : 'Right track'];
}

/** A shell hit a barrel. */
export function hitGun(s: DamageState, slot: GunSlot, shell: ShellStats): string[] {
  const key = gunKey(slot);
  s.guns[key] = Math.max(0, s.guns[key] - shell.damage * INTERNAL_DAMAGE);
  return [key === 'turret' ? 'Turret gun' : 'Hull gun'];
}

/** A shell got through a viewport, cupola or sight; at 0 hp it is destroyed and stays so. */
export function hitPart(s: DamageState, id: string, shell: ShellStats): void {
  s.parts[id] = Math.max(0, (s.parts[id] ?? 0) - shell.damage * INTERNAL_DAMAGE);
}

/** Position of an internal in the hull frame (turret ones with the turret unrotated). */
function hullPos(i: Internal, pivot: V3 | null): V3 {
  return i.mount !== 'hull' && pivot ? [i.pos[0] + pivot[0], i.pos[1] + pivot[1], i.pos[2] + pivot[2]] : i.pos;
}

/** Leaks drain fuel; a fire burns internals near its source. */
export function stepDamage(d: Design, s: DamageState, dt: number): void {
  if (!(dt > 0)) return;
  if (s.leaks.length) s.fuel = Math.max(0, s.fuel - LEAK_RATE * s.leaks.length * dt);
  if (s.fire > 0) {
    const source = d.internals.find((i) => i.id === s.fireAt);
    const pivot = turretPivot(d);
    const burn = Math.min(dt, s.fire);
    if (source) {
      const c = hullPos(source, pivot);
      for (const i of d.internals) {
        if (i === source) continue;
        const p = hullPos(i, pivot);
        if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) <= FIRE_RADIUS) hurt(d, s, i.id, FIRE_RATE * burn);
      }
    }
    s.fire = Math.max(0, s.fire - dt);
    if (s.fire === 0) s.fireAt = null;
  }
}

export interface TankStatus {
  alive: boolean;
  canDrive: boolean;
  leftTrack: boolean;
  rightTrack: boolean;
  canFire: { turret: boolean; casemate: boolean };
  reasons: string[];
}

export function status(d: Design, s: DamageState): TankStatus {
  const reasons: string[] = [];
  const engines = d.internals.filter((i) => i.kind === 'engine');
  const engineOk = engines.length > 0 && engines.every((e) => s.internals[e.id] > 0);
  const leftTrack = s.tracks.left > 0;
  const rightTrack = s.tracks.right > 0;
  const hasFuel = s.fuel > 1e-9;
  if (s.exploded) reasons.push('Ammo exploded');
  if (!engineOk) reasons.push('Engine destroyed');
  if (!hasFuel) reasons.push('Out of fuel');
  if (!leftTrack) reasons.push('Left track destroyed');
  if (!rightTrack) reasons.push('Right track destroyed');
  const canDrive = !s.exploded && engineOk && hasFuel && (leftTrack || rightTrack);
  const hasAmmo = s.ammo >= 1;
  if (!hasAmmo && !s.exploded) reasons.push('Out of ammo');
  const canFire = {
    turret: !s.exploded && hasAmmo && s.guns.turret > 0,
    casemate: !s.exploded && hasAmmo && s.guns.casemate > 0,
  };
  if (turretsOf(d)[0] && s.guns.turret <= 0) reasons.push('Turret gun destroyed');
  if (d.casemate && s.guns.casemate <= 0) reasons.push('Hull gun destroyed');
  return {
    alive: !s.exploded && (canDrive || canFire.turret || canFire.casemate),
    canDrive,
    leftTrack,
    rightTrack,
    canFire,
    reasons,
  };
}

export interface TrackBox {
  side: 'left' | 'right';
  min: V3;
  max: V3;
}

/** Hull-frame boxes round the drawn tracks; left is +x. Empty for an unbuildable hull. */
export function trackBoxes(d: Design): TrackBox[] {
  const b = boundsOf(hullSolids(d));
  if (!b) return [];
  const l = runningLayout(d.running, b.min, b.max);
  const circles = trackCircles(l);
  const pad = TRACK_THICKNESS;
  const zMin = Math.min(...circles.map((c) => c.z - c.r)) - pad;
  const zMax = Math.max(...circles.map((c) => c.z + c.r)) + pad;
  const yMin = Math.min(...circles.map((c) => c.y - c.r)) - pad;
  const yMax = Math.max(...circles.map((c) => c.y + c.r)) + pad;
  const half = l.trackWidth / 2;
  return [
    { side: 'left', min: [l.x - half, yMin, zMin], max: [l.x + half, yMax, zMax] },
    { side: 'right', min: [-l.x - half, yMin, zMin], max: [-l.x + half, yMax, zMax] },
  ];
}

