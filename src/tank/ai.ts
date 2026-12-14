/**
 * Pure enemy decision logic. Conventions: forward +z, heading = atan2(fwd.x, fwd.z), steer > 0 decreases heading.
 * No Three, no Rapier: the controller in sim builds an AiView from a SimTank.
 */
import { shellDrop } from './ballistics';
import type { GunSlot } from './design';
import { GROUND_HALF } from './terrain';
import type { V3 } from './types';

export interface AiGunView {
  slot: GunSlot;
  /** World position of the barrel tip and unit direction the gun points in. */
  pos: V3;
  dir: V3;
  /** Muzzle velocity (m/s); without it the shell is taken to fly straight. */
  shellSpeed?: number;
  /** Gun intact, loaded and still able to move (aim) toward the target. */
  ready: boolean;
  /** Ground, a stone or an obstacle cuts the line from this muzzle to the target. */
  blocked?: boolean;
  /** Destroyed: its line of fire does not matter. */
  disabled?: boolean;
}

export interface AiView {
  self: {
    pos: V3;
    /** Hull heading (rad). */
    heading: number;
    canDrive: boolean;
    /** Rounds left (shared pool). */
    ammo: number;
    guns: AiGunView[];
  };
  /** Centre of the target's hull (world), or null when nothing is alive. */
  target: V3 | null;
  preferredRange: number;
}

export interface AiAction {
  throttle: number;
  steer: number;
  aimAt: V3 | null;
  fire: { turret: boolean; casemate: boolean };
}

const RAD = Math.PI / 180;

export const AI = {
  /** Heading error (rad) below which no steering is applied. */
  DEAD_ZONE: 3 * RAD,
  /** Steer per radian of heading error (saturates at 1/STEER_GAIN rad). */
  STEER_GAIN: 2.5,
  /** Above this heading error the tank pivots in place. */
  PIVOT_ERROR: 60 * RAD,
  /** A tank whose only gun is in the hull stops until the hull is this close to the target. */
  CASEMATE_ONLY_STOP_ERROR: 8 * RAD,
  FAR_FACTOR: 1.1,
  NEAR_FACTOR: 0.9,
  BACKOFF_FACTOR: 0.5,
  BACKOFF_THROTTLE: -0.3,
  /** Without a line of fire the tank closes in down to this many preferred ranges (above BACKOFF_FACTOR). */
  BLOCKED_FACTOR: 0.6,
  /** No retreating further out than this in |x| or |z|. */
  EDGE_LIMIT: GROUND_HALF - 40,
  /** Stuck: trying to drive, yet within this distance and heading change for STUCK_SECONDS. */
  STUCK_DISTANCE: 0.5,
  STUCK_TURN: 15 * RAD,
  STUCK_SECONDS: 2,
  ESCAPE_SECONDS: 1.5,
  /** Gentle, because at full throttle both tracks are at their force limit and the tank cannot turn. */
  ESCAPE_THROTTLE: 0.35,
  /** After the turn: drive on straight for this long, to get past whatever it was. */
  DETOUR_SECONDS: 1.5,
  /** Steering at least this hard counts as trying to drive (pivoting against a stone). */
  STUCK_STEER: 0.5,
  /** An out-of-ammo tank backs away until this many preferred ranges from the target, then idles. */
  RETREAT_FACTOR: 2,
  /** The range (m) a tank tries to fight at. */
  PREFERRED_RANGE: 300,
  /** Effective max firing range (m). */
  MAX_FIRE_RANGE: 550,
  /** Max yaw error (rad) between a gun and its aim point to fire. */
  FIRE_ANGLE: 2 * RAD,
  /** Max pitch error (rad) to fire. */
  FIRE_PITCH: 3 * RAD,
  /** At range the two limits above shrink, so that the gun points within this many metres of the aim point. */
  FIRE_WITHIN: 0.6,
  /** Vertical aim error is this fraction of the horizontal inaccuracy. */
  VERTICAL_ERROR: 0.25,
} as const;

/** Shortest signed angle a - b in (-pi, pi]. */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** True if the tank has working guns and none of them has a clear line to the target. */
export function hasNoLine(guns: AiGunView[]): boolean {
  const working = guns.filter((g) => !g.disabled);
  return working.length > 0 && working.every((g) => g.blocked);
}

/** True if driving with this throttle takes a tank past the edge limit, or further past it. */
export function headsOffArena(pos: V3, heading: number, throttle: number): boolean {
  const dx = Math.sign(throttle) * Math.sin(heading);
  const dz = Math.sign(throttle) * Math.cos(heading);
  return (Math.abs(pos[0]) > AI.EDGE_LIMIT && dx * pos[0] > 0) || (Math.abs(pos[2]) > AI.EDGE_LIMIT && dz * pos[2] > 0);
}

const NO_FIRE = { turret: false, casemate: false };

/**
 * One decision. `rng` perturbs the aim point: `inaccuracy` is an angle in milliradians, so the error is a
 * horizontal disc of that many metres per kilometre of range, plus a smaller vertical error, around the
 * target's hull centre. Guns fire when they point at that aim point and have a
 * clear line; with no clear line at all the tank closes in.
 */
export function decideAction(v: AiView, rng: () => number, inaccuracy = 0): AiAction {
  if (!v.target) return { throttle: 0, steer: 0, aimAt: null, fire: { ...NO_FIRE } };
  const { self, target } = v;
  const dx = target[0] - self.pos[0];
  const dz = target[2] - self.pos[2];
  const dist = Math.hypot(dx, dz);
  const bearing = Math.atan2(dx, dz);
  const hasAmmo = self.ammo >= 1;
  const turretGun = self.guns.some((g) => g.slot === 'turret');
  const casemateOnly = !turretGun && self.guns.some((g) => g.slot === 'casemate');

  // Hull: face the target. Positive error = heading must increase = steer negative.
  const err = angleDiff(bearing, self.heading);
  let steer = 0;
  if (Math.abs(err) > AI.DEAD_ZONE) steer = Math.max(-1, Math.min(1, -err * AI.STEER_GAIN));
  let throttle = 0;
  if (!hasAmmo) {
    // Nothing left to shoot: back away (front armor toward the enemy), then idle.
    if (dist < v.preferredRange * AI.RETREAT_FACTOR) throttle = AI.BACKOFF_THROTTLE;
  } else if (dist > v.preferredRange * (hasNoLine(self.guns) ? AI.BLOCKED_FACTOR : AI.FAR_FACTOR)) {
    const limit = casemateOnly ? AI.CASEMATE_ONLY_STOP_ERROR : AI.PIVOT_ERROR;
    throttle = Math.abs(err) > limit ? 0 : 1;
  } else if (dist < v.preferredRange * AI.BACKOFF_FACTOR) {
    throttle = AI.BACKOFF_THROTTLE;
  }
  if (throttle < 0 && headsOffArena(self.pos, self.heading, throttle)) throttle = 0;
  if (!self.canDrive) {
    throttle = 0;
    steer = 0;
  }

  const ang = rng() * 2 * Math.PI;
  const spread = (Math.max(0, inaccuracy) / 1000) * dist;
  const rad = Math.sqrt(rng()) * spread;
  const aimAt: V3 = [
    target[0] + Math.cos(ang) * rad,
    target[1] + (rng() * 2 - 1) * spread * AI.VERTICAL_ERROR,
    target[2] + Math.sin(ang) * rad,
  ];

  const fire = { ...NO_FIRE };
  if (hasAmmo && dist <= AI.MAX_FIRE_RANGE) {
    for (const g of self.guns) {
      if (!g.ready || g.blocked) continue;
      const gx = aimAt[0] - g.pos[0];
      const gz = aimAt[2] - g.pos[2];
      const hd = Math.hypot(gx, gz);
      const yawErr = Math.abs(angleDiff(Math.atan2(gx, gz), Math.atan2(g.dir[0], g.dir[2])));
      // The gun is laid above the aim point by the shell's drop (see stepGuns).
      const height = aimAt[1] - g.pos[1] + (g.shellSpeed ? shellDrop(hd, g.shellSpeed) : 0);
      const pitchErr = Math.abs(Math.atan2(height, hd) - Math.asin(Math.max(-1, Math.min(1, g.dir[1]))));
      const within = AI.FIRE_WITHIN / hd;
      if (yawErr < Math.min(AI.FIRE_ANGLE, within) && pitchErr < Math.min(AI.FIRE_PITCH, within)) fire[g.slot] = true;
    }
  }
  return { throttle, steer, aimAt, fire };
}
