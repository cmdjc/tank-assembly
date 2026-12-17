// What a crew can see: each working viewport, cupola and sight is an eye with a view cone. Pure.
import { highestRoof, isTurretBody, turretFrameChain, turretsOf } from './turrets';
import { boundsOf, hullSolids } from './geometry';
import { BLANKET } from './camo';
import { obscured, obstruction } from './obstruction';
import { partSpec, partView, type View } from './optics';
import type { Cover, Design, GunSlot, Part, V3 } from './types';

export const SPOTTING = {
  /** A tank this close (between design origins, m) is always noticed: no parts or clear line needed. */
  NOTICE_RANGE: 8,
  /** How long a shot gives its tank away (s). */
  REVEAL_SECONDS: 3,
  /**
   * A muzzle flash carries far beyond what the optics pick out: the parts' ranges and arcs do not
   * apply to it, only this distance (m), a clear line and a crew with something to look through.
   */
  FLASH_RANGE: 1000,
  /** How often each tank looks round (s). */
  INTERVAL: 0.2,
} as const;

/** One working part, in world coordinates. */
export interface Eye {
  partId: string;
  pos: V3;
  /** Unit vector along the middle of the view. */
  forward: V3;
  /** Unit "up" of what carries the part; azimuth and elevation are measured against it. */
  up: V3;
  view: View;
}

/** What eyesOf needs to know about a tank. */
export interface Looker {
  design: Design;
  /** hp by part id; 0 or less is destroyed. */
  parts: Readonly<Record<string, number>>;
  open: boolean;
  /** The first turret's traverse yaw (rad), from its own heading. */
  turretYaw: number;
  /**
   * Each turret's TRAVERSE yaw (rad) from its own heading, by id (what the sim keeps in
   * `turretYaws`); the mountYaw of each turret is added from the design here. A turret not listed
   * turns as `turretYaw` (the first) or not at all.
   */
  turretYaws?: Readonly<Record<string, number>>;
  /** Where the first turret frame's origin sits on the hull. */
  turretOrigin: V3;
  /** Gun angles relative to the hull (rad). */
  guns: readonly { slot: GunSlot; yaw: number; pitch: number }[];
  /** Hull-local point to world point. */
  toWorld: (p: V3) => V3;
  /** Foliage and nets still on the tank, which narrow the views they cover (obstruction.ts). */
  cover?: Cover;
  /** Extra loss of every view (a blanket over the tank), up to BLANKET.MAX_LOSS. */
  blanketLoss?: number;
}

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: V3): number => Math.hypot(a[0], a[1], a[2]);

/** Turret-frame vector to hull-frame vector. */
function turned(p: V3, yaw: number): V3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}

const yawOf = (l: Looker, id: string): number => l.turretYaws?.[id] ?? (id === l.design.turrets[0]?.id ? l.turretYaw : 0);

/** The bearing of a turret relative to the hull: the headings and traverses of it and of the turrets under it. */
const hullYaw = (l: Looker, id: string): number =>
  turretFrameChain(l.design, id).reduce((sum, f) => sum + (Number.isFinite(f.turret.mountYaw) ? f.turret.mountYaw : 0) + yawOf(l, f.turret.id), 0);

/**
 * A point in the frame of body `body` in the hull frame. Each turret frame is turned by its mountYaw
 * plus its traverse and stands at its offset in the frame of what it stands on, so a child follows
 * its parent's heading and live traverse.
 */
function toHull(l: Looker, body: string, local: V3): V3 {
  const chain = turretFrameChain(l.design, body);
  let p = local;
  for (let i = chain.length - 1; i >= 0; i--) {
    const { turret, origin, offset } = chain[i];
    const root = i === 0 && turret.id === l.design.turrets[0]?.id ? l.turretOrigin : origin;
    p = add(turned(p, (Number.isFinite(turret.mountYaw) ? turret.mountYaw : 0) + yawOf(l, turret.id)), i === 0 ? root : offset);
  }
  return p;
}

/**
 * The way a part looks, hull-local: a sight along its gun (null without that gun), a driver's
 * viewport the way its plate faces (forward on a roof), a cupola all round.
 */
function facing(p: Part, l: Looker): V3 | null {
  if (p.kind === 'sight') {
    const gun = l.guns.find((g) => g.slot === p.gun);
    if (!gun) return null;
    const yaw = p.gun === 'casemate' ? gun.yaw : hullYaw(l, p.gun);
    const flat = Math.cos(gun.pitch);
    return [Math.sin(yaw) * flat, Math.sin(gun.pitch), Math.cos(yaw) * flat];
  }
  const [x, , z] = p.mount.normal;
  const across = Math.hypot(x, z);
  if (p.kind === 'cupola' || across < 0.1 || z < -0.05) return [0, 0, 1];
  return [x / across, 0, z / across];
}

/** The places this tank can look from: its intact parts that show anything in their present state. */
export function eyesOf(l: Looker): Eye[] {
  const eyes: Eye[] = [];
  for (const p of l.design.parts) {
    if (!(l.parts[p.id] > 0)) continue;
    const fitted = partView(p, l.open);
    const covered = l.cover ? obstruction(p, l.cover) : 0;
    const loss = l.blanketLoss ? Math.min(BLANKET.MAX_LOSS, covered + l.blanketLoss) : covered;
    const view = loss > 0 ? obscured(fitted, loss) : fitted;
    if (!(view.range > 0)) continue;
    const forward = facing(p, l);
    if (!forward) continue;
    // The part stands out of its plate; it looks from its outer end.
    let local = add(p.mount.pos, scale(p.mount.normal, partSpec(p).size.height));
    if (isTurretBody(p.mount.body)) local = toHull(l, p.mount.body, local);
    const pos = l.toWorld(local);
    const direction = (v: V3): V3 => sub(l.toWorld(add(local, v)), pos);
    eyes.push({ partId: p.id, pos, forward: direction(forward), up: direction([0, 1, 0]), view });
  }
  return eyes;
}

/**
 * Whether the point is inside the eye's arc and range (cover is not considered). `factor` is the share
 * of the range left by the target's concealment (concealment.ts).
 */
export function inView(eye: Eye, point: V3, factor = 1): boolean {
  const { azimuth, elevation, range } = eye.view;
  const d = sub(point, eye.pos);
  if (length(d) > range * factor) return false;
  // Split both directions into their height and their part level with the carrier.
  const up = dot(d, eye.up);
  const level = sub(d, scale(eye.up, up));
  const facingUp = dot(eye.forward, eye.up);
  const facingLevel = sub(eye.forward, scale(eye.up, facingUp));
  const pitch = Math.atan2(up, length(level)) - Math.atan2(facingUp, length(facingLevel));
  if (Math.abs(pitch) > elevation / 2) return false;
  if (azimuth >= 2 * Math.PI - 1e-6) return true;
  return Math.atan2(length(cross(level, facingLevel)), dot(level, facingLevel)) <= azimuth / 2;
}

/** `blocked(from, to)`: whether something solid cuts the line. */
export type Blocked = (from: V3, to: V3) => boolean;

/** True if any eye has any of the points in view with a clear line to it. */
export function canSee(eyes: readonly Eye[], points: readonly V3[], blocked: Blocked, factor = 1): boolean {
  return eyes.some((e) => points.some((p) => inView(e, p, factor) && !blocked(e.pos, p)));
}

/** True if a muzzle flash at the points would be noticed: any direction, see SPOTTING.FLASH_RANGE. */
export function flashSeen(eyes: readonly Eye[], points: readonly V3[], blocked: Blocked, range: number = SPOTTING.FLASH_RANGE): boolean {
  return eyes.some((e) => points.some((p) => length(sub(p, e.pos)) <= range && !blocked(e.pos, p)));
}

/**
 * Hull-local points of a tank that may be caught sight of: the roof of the turret (or hull), the
 * middle, nose, tail and both sides. The roof comes first, being the likeliest to show over cover.
 */
export function samplePoints(d: Design, turretOrigin: V3): V3[] {
  const b = boundsOf(hullSolids(d));
  if (!b) return [[0, 0, 0]];
  const { min, max } = b;
  const y = (min[1] + max[1]) / 2;
  const z = (min[2] + max[2]) / 2;
  const top = highestRoof(d);
  // The first turret keeps the origin the caller gives; others are placed from the design.
  const first = turretsOf(d)[0];
  const roof: V3 = top ? (top.id === first?.id ? [turretOrigin[0], top.y - top.origin[1] + turretOrigin[1], turretOrigin[2]] : [top.origin[0], top.y, top.origin[2]]) : [0, max[1], z];
  return [roof, [0, y, z], [0, y, max[2]], [0, y, min[2]], [max[0], y, z], [min[0], y, z]];
}
