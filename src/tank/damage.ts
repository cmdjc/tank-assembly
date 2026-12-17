// Penetration and internal damage. Pure: no three, no Rapier, no sim.
import { bowSlot, coaxSlot, cupolaSlot, isSponsonSlot, parseCoaxSlot, parseCupolaSlot, parentChain, sponsonSlot, sponsonsOf, turretById, turretFrameChain, turretHeadingOf, turretOriginOf, turretsOf } from './turrets';
import { computeStats, internalBox } from './design';
import { boundsOf, hullSolids, plateThickness, type Face } from './geometry';
import { fuelSpec, isMg, size } from './parts';
import { runningLayout, trackCircles, TRACK_THICKNESS, wrapLoop } from './running';
import type { Design, Gun, GunSlot, Internal, V3 } from './types';

export const HP = { engine: 100, fuel: 100, ammo: 80, mgbox: 80, track: 150, gun: 100 } as const;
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
  /**
   * hp by gun slot: each turret's id, 'casemate', and 'sponson-left' / 'sponson-right' when fitted.
   */
  guns: Record<string, number>;
  /** Litres left. */
  fuel: number;
  /** Rounds left. */
  ammo: number;
  /** Machine gun rounds left, one pool for every MG; starts at the rounds of every ammunition box. */
  mgAmmo: number;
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
  /** 'hull', the id of the turret struck, or a sponson's gun slot ('sponson-left' / 'sponson-right'). */
  solid: string;
  face: Face;
  /** In the solid's own frame (turret: turret frame, origin at the ring centre). */
  point: V3;
  /** Unit direction of travel, in the same frame. */
  dir: V3;
  /** Plate thickness override for a mantlet in the way (mm); the thicker one counts. */
  mantlet?: number;
  /**
   * Each turret's traverse yaw from its own heading (id -> radians; missing is 0; its mountYaw is
   * added from the design). Needed for a
   * turret hit to continue through the rings into the parent turret or the hull.
   */
  turretYaws?: Record<string, number>;
  /** Legacy: the struck turret's own yaw, used when `turretYaws` is absent. */
  turretYaw?: number;
  /** Thickness of a slit or visor the shell strikes (mm): it replaces the plate and any mantlet. */
  opening?: number;
}

/** Where a shell gets into the tank; the fields are those of Hit. */
export type Entry = Pick<Hit, 'solid' | 'point' | 'dir' | 'turretYaw' | 'turretYaws'>;

export type HitResult = 'penetrated' | 'bounced' | 'ricochet';

function gunHpRecord(d: Design): Record<string, number> {
  const guns: Record<string, number> = {};
  for (const t of turretsOf(d)) guns[t.id] = HP.gun;
  guns.casemate = d.casemate ? HP.gun : 0;
  for (const s of sponsonsOf(d)) guns[sponsonSlot(s.side)] = HP.gun;
  // The machine guns that have a slot of their own.
  if (d.bowGun) guns[bowSlot] = HP.gun;
  for (const t of turretsOf(d)) if (t.coax) guns[coaxSlot(t.id)] = HP.gun;
  for (const p of d.parts) if (p.kind === 'cupola' && p.mg) guns[cupolaSlot(p.id)] = HP.gun;
  return guns;
}

export function createDamageState(d: Design): DamageState {
  const stats = computeStats(d);
  const internals: Record<string, number> = {};
  for (const i of d.internals) internals[i.id] = HP[i.kind];
  return {
    internals,
    tracks: { left: HP.track, right: HP.track },
    guns: gunHpRecord(d),
    fuel: stats.fuel,
    ammo: stats.ammo,
    mgAmmo: stats.mgRounds,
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

/** The turret a hit names; the legacy 'turret' means the first one. Undefined if there is none. */
function struckTurret(d: Design, solid: string) {
  return turretById(d, solid) ?? (solid === 'turret' ? turretsOf(d)[0] : undefined);
}

export function internalName(i: Internal): string {
  return i.kind === 'engine' ? 'Engine' : i.kind === 'fuel' ? 'Fuel tank' : 'Ammo rack';
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Parameter in [0,1] where the segment first enters the box, or null. */
export function segmentBox(a: V3, b: V3, min: V3, max: V3): number | null {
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

/** Turret frame vector -> parent frame vector (rotation only). */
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
  if (isSponsonSlot(hit.solid)) return applySponsonShell(d, s, hit, shell, rng);
  const armor = hit.solid === 'hull' ? d.hull.armor : struckTurret(d, hit.solid)?.armor;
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
 * A shell on a sponson box: the sponson's plate is `armor` mm on every face. A shell that gets
 * through damages the sponson gun first, then carries on into the hull from that point.
 */
function applySponsonShell(d: Design, s: DamageState, hit: Hit, shell: ShellStats, rng: () => number): { result: HitResult; damaged: string[] } {
  const sponson = sponsonsOf(d).find((x) => sponsonSlot(x.side) === hit.solid);
  if (!sponson || !(sponson.armor > 0)) return { result: 'bounced', damaged: [] };
  const len = Math.hypot(...hit.dir) || 1;
  const cos = Math.abs(dot(hit.face.normal, hit.dir)) / len;
  const result = penetrate(sponson.armor, cos, shell.penetration);
  if (result !== 'penetrated') return { result, damaged: [] };
  const damaged = hitGun(s, hit.solid, shell);
  damaged.push(...enterTank(d, s, hit, shell.penetration - sponson.armor / cos, shell, rng));
  return { result, damaged };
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
  // Candidates: (distance along the path, internal). A shell is followed in the frame of the solid
  // it is in; a downward path that leaves a turret through its base inside the ring carries on in
  // the frame of what the turret stands on (parent turret, else the hull).
  const cand: { at: number; i: Internal }[] = [];
  const nudge = (p: V3): V3 => [p[0] + dir[0] * 1e-4, p[1] + dir[1] * 1e-4, p[2] + dir[2] * 1e-4];
  const end = (p: V3, v: V3): V3 => [p[0] + v[0] * PATH, p[1] + v[1] * PATH, p[2] + v[2] * PATH];
  let at = 0;
  let from: V3 = nudge(hit.point);
  let v: V3 = dir;
  let cur: string | null = null; // null: the hull
  if (hit.solid !== 'hull' && !isSponsonSlot(hit.solid)) {
    const t = struckTurret(d, hit.solid);
    if (!t) return [];
    cur = t.id;
  }
  const frames = cur === null ? [] : turretFrameChain(d, cur);
  for (let depth = cur === null ? -1 : frames.length - 1; ; depth--) {
    const mount = depth < 0 ? 'hull' : frames[depth].turret.id;
    const seg: [V3, V3] = [from, end(from, v)];
    for (const i of d.internals) {
      if (i.mount !== mount || !(s.internals[i.id] >= 0)) continue;
      const box = internalBox(i, d);
      const u = segmentBox(seg[0], seg[1], box.min, box.max);
      if (u !== null) cand.push({ at: at + u * PATH, i });
    }
    if (depth < 0) break;
    const frame = frames[depth];
    if (!(v[1] < -1e-6 && from[1] > 0)) break;
    const down = -from[1] / v[1];
    const base: V3 = [from[0] + v[0] * down, 0, from[2] + v[2] * down];
    if (Math.hypot(base[0], base[2]) > frame.turret.ringRadius) break;
    // The frame is turned by its heading (mountYaw) and its traverse; it stands at its offset in the parent's frame.
    const yaw = (frame.turret.mountYaw ?? 0) + (hit.turretYaws?.[frame.turret.id] ?? (depth === frames.length - 1 ? hit.turretYaw ?? 0 : 0));
    const rb = turretToHullVec(base, yaw);
    from = [rb[0] + frame.offset[0], frame.offset[1], rb[2] + frame.offset[2]];
    v = turretToHullVec(v, yaw);
    at += down;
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

/** A shell hit a barrel. An unknown slot damages nothing. */
export function hitGun(s: DamageState, slot: GunSlot, shell: ShellStats): string[] {
  if (!(slot in s.guns)) return [];
  s.guns[slot] = Math.max(0, s.guns[slot] - shell.damage * INTERNAL_DAMAGE);
  if (isSponsonSlot(slot)) return [slot === 'sponson-left' ? 'Left sponson gun' : 'Right sponson gun'];
  return [slot === 'casemate' ? 'Hull gun' : slot === 't1' ? 'Turret gun' : `Turret gun (${slot})`];
}

/** A gun's hp; 0 for an unknown slot. */
export const gunHp = (s: DamageState, slot: GunSlot): number => s.guns[slot] ?? 0;

/**
 * Ammo reaches a gun from the hull racks and from racks mounted on its turret or on any turret it
 * stands on (a rack on a turret feeds that turret and the turrets it carries). A design with no
 * turret-mounted rack shares one pool, as before.
 */
function hasAmmoFor(d: Design, s: DamageState, slot: GunSlot): boolean {
  if (!(s.ammo >= 1)) return false;
  const racks = d.internals.filter((i) => i.kind === 'ammo');
  if (racks.every((r) => r.mount === 'hull')) return true;
  const feeds = new Set(['hull', ...parentChain(d, slot).map((t) => t.id)]);
  return racks.some((r) => feeds.has(r.mount) && s.internals[r.id] > 0);
}

/** The gun fitted in a slot, if any (turret, casemate, sponson, bow, cupola or coax). */
function slotGun(d: Design, slot: GunSlot): Gun | undefined {
  if (slot === 'casemate') return d.casemate?.gun;
  if (slot === bowSlot) return d.bowGun?.gun;
  const cupola = parseCupolaSlot(slot);
  if (cupola !== null) {
    const part = d.parts.find((p) => p.id === cupola);
    return part?.kind === 'cupola' ? part.mg : undefined;
  }
  const coax = parseCoaxSlot(slot);
  if (coax !== null) return d.turrets.find((x) => x.id === coax)?.coax;
  if (isSponsonSlot(slot)) return sponsonsOf(d).find((x) => sponsonSlot(x.side) === slot)?.gun;
  return d.turrets.find((x) => x.id === slot)?.gun;
}

/**
 * True when the gun in `slot` is intact, has ammo that reaches it, and the ammo has not exploded. A machine
 * gun draws on the MG pool, a cannon on the shells.
 */
export const canFire = (d: Design, s: DamageState, slot: GunSlot): boolean => {
  if (s.exploded || !(gunHp(s, slot) > 0)) return false;
  const gun = slotGun(d, slot);
  return gun && isMg(gun) ? s.mgAmmo >= 1 : hasAmmoFor(d, s, slot);
};

/** A shell got through a viewport, cupola or sight; at 0 hp it is destroyed and stays so. */
export function hitPart(s: DamageState, id: string, shell: ShellStats): void {
  s.parts[id] = Math.max(0, (s.parts[id] ?? 0) - shell.damage * INTERNAL_DAMAGE);
}

/** Position of an internal in the hull frame (turret ones at their heading, traverse yaw 0). */
function hullPos(d: Design, i: Internal): V3 {
  if (i.mount === 'hull') return i.pos;
  const o = turretOriginOf(d, i.mount);
  const r = turretToHullVec(i.pos, turretHeadingOf(d, i.mount));
  return [r[0] + o[0], r[1] + o[1], r[2] + o[2]];
}

/** Leaks drain fuel; a fire burns internals near its source. */
export function stepDamage(d: Design, s: DamageState, dt: number): void {
  if (!(dt > 0)) return;
  // A destroyed box takes its rounds with it.
  if (s.mgAmmo > 0) {
    const rounds = d.internals.reduce((n, i) => (i.kind === 'mgbox' && s.internals[i.id] > 0 ? n + size(i.rounds) : n), 0);
    if (s.mgAmmo > rounds) s.mgAmmo = rounds;
  }
  if (s.leaks.length) s.fuel = Math.max(0, s.fuel - LEAK_RATE * s.leaks.length * dt);
  if (s.fire > 0) {
    const source = d.internals.find((i) => i.id === s.fireAt);
    const burn = Math.min(dt, s.fire);
    if (source) {
      const c = hullPos(d, source);
      for (const i of d.internals) {
        if (i === source) continue;
        const p = hullPos(d, i);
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
  /** By gun slot (each turret id, 'casemate' and each sponson slot); `turret` is true when any turret gun can fire. */
  canFire: Record<string, boolean>;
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
  // An all-MG tank has no ammo rack and fires no shells (validate demands a rack for any cannon).
  const usesShells = d.internals.some((i) => i.kind === 'ammo');
  if (usesShells && !hasAmmo && !s.exploded) reasons.push('Out of ammo');
  const fire: Record<string, boolean> = {};
  const turrets = turretsOf(d);
  for (const t of turrets) fire[t.id] = canFire(d, s, t.id);
  fire.casemate = canFire(d, s, 'casemate');
  for (const sp of sponsonsOf(d)) fire[sponsonSlot(sp.side)] = canFire(d, s, sponsonSlot(sp.side));
  fire.turret = turrets.some((t) => fire[t.id]);
  // The machine guns with a slot of their own; sponson, casemate and turret MGs are in the keys above.
  const mgSlots = [...(d.bowGun ? [bowSlot] : []), ...d.parts.flatMap((p) => (p.kind === 'cupola' && p.mg ? [cupolaSlot(p.id)] : [])), ...turrets.flatMap((t) => (t.coax ? [coaxSlot(t.id)] : []))];
  for (const slot of mgSlots) fire[slot] = canFire(d, s, slot);
  for (const t of turrets) if (s.guns[t.id] <= 0) reasons.push(turrets.length > 1 ? `Turret ${t.id} gun destroyed` : 'Turret gun destroyed');
  if (d.casemate && s.guns.casemate <= 0) reasons.push('Hull gun destroyed');
  for (const sp of sponsonsOf(d)) if (s.guns[sponsonSlot(sp.side)] <= 0) reasons.push(`${sp.side === 'left' ? 'Left' : 'Right'} sponson gun destroyed`);
  if (d.bowGun && s.guns[bowSlot] <= 0) reasons.push('Bow machine gun destroyed');
  for (const p of d.parts) if (p.kind === 'cupola' && p.mg && s.guns[cupolaSlot(p.id)] <= 0) reasons.push('Cupola machine gun destroyed');
  for (const t of turrets) if (t.coax && s.guns[coaxSlot(t.id)] <= 0) reasons.push('Coaxial machine gun destroyed');
  const anyGun = Object.values(fire).some(Boolean);
  return {
    alive: !s.exploded && (canDrive || anyGun),
    canDrive,
    leftTrack,
    rightTrack,
    canFire: fire,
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
  const l = runningLayout(d.running, b.min, b.max, d.hull.shape);
  const pad = TRACK_THICKNESS;
  // A wrap track follows the hull profile; a wheeled one runs round its wheels.
  const pts = d.running.style === 'wrap' ? wrapLoop(d.hull.shape, TRACK_THICKNESS) : trackCircles(l).flatMap((c) => [
    { z: c.z - c.r, y: c.y - c.r }, { z: c.z + c.r, y: c.y + c.r },
  ]);
  const zMin = Math.min(...pts.map((p) => p.z)) - pad;
  const zMax = Math.max(...pts.map((p) => p.z)) + pad;
  const yMin = Math.min(...pts.map((p) => p.y)) - pad;
  const yMax = Math.max(...pts.map((p) => p.y)) + pad;
  const half = l.trackWidth / 2;
  return [
    { side: 'left', min: [l.x - half, yMin, zMin], max: [l.x + half, yMax, zMax] },
    { side: 'right', min: [-l.x - half, yMin, zMin], max: [-l.x + half, yMax, zMax] },
  ];
}

