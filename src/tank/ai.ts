/**
 * Pure enemy decision logic. Conventions: forward +z, heading = atan2(fwd.x, fwd.z), steer > 0 decreases heading.
 * No Three, no Rapier: the controller in sim builds an AiView from a SimTank.
 */
import { gunKey, isTurretSlot } from './turrets';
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
  STUCK_SECONDS: 1.2,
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
  /** Hatches and visors are opened after this long with no enemy in sight (s). */
  OPEN_AFTER: 1,
  /** A tank with a blanket that has seen nothing for this long (s) stands still and throws it. */
  BLANKET_AFTER: 8,
  /** A contact this close (m), seen or not, takes the blanket off. */
  SENTRY_UNCOVER: 150,
  /** How many inexact fixes the running mean averages over before it starts forgetting the oldest. */
  FIX_MEMORY: 8,
  /** A last-seen point this close (m) has been reached: inside SPOTTING.NOTICE_RANGE. */
  PURSUE_ARRIVE: 5,
  /** A patrol waypoint this close (m) has been reached. */
  ARRIVE: 20,
  /** A last-seen point that cannot be reached in this long is searched from where the tank is (s). */
  PURSUE_SECONDS: 60,
  /** How long to look around at the last-seen point (s). */
  SEARCH_SECONDS: 10,
  /** A hit this long ago (s) still makes a tank want smoke. */
  SMOKE_HIT_MEMORY: 4,
  /** Smoke is only worth firing with the launchers within this (rad) of the way to the enemy. */
  SMOKE_ARC: 25 * RAD,
  /** How long a tank backs off behind the smoke it has just laid (s). */
  SMOKE_HOLD: 8,
  /** Turn rate (rad/s) of the gun while looking around. */
  SEARCH_TURN: 0.8,
  /** First patrol leg: this far (m) the way the tank faced at the start. */
  PATROL_LEG: 350,
  /** Later waypoints lie within this distance of the map centre in x and z (m). */
  PATROL_AREA: 250,
  /** and, if it can be had in a few draws, at least this far from the tank (m). */
  PATROL_MIN_LEG: 150,
  /** A waypoint not reached in this long is dropped (s). */
  PATROL_SECONDS: 45,
  /** On patrol the gun swings this far (rad) either side of the way ahead, once per SWEEP_SECONDS. */
  SWEEP: 70 * RAD,
  SWEEP_SECONDS: 12,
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
  const turretGun = self.guns.some((g) => isTurretSlot(g.slot));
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
      if (yawErr < Math.min(AI.FIRE_ANGLE, within) && pitchErr < Math.min(AI.FIRE_PITCH, within)) fire[gunKey(g.slot)] = true;
    }
  }
  return { throttle, steer, aimAt, fire };
}

/** What a tank goes by when deciding about smoke. */
export interface SmokeView {
  salvos: number;
  cooldown: number;
  /** Seconds since a shell struck it. */
  sinceHit: number;
  reaction: number;
  /** A working gun is ready to fire. */
  loaded: boolean;
  /** Angle from the launchers' heading to the enemy, seen or last seen; null without either. */
  offThreat: number | null;
}

/** Smoke goes out when the tank has been hit and has nothing to answer with just yet. */
export function wantsSmoke(v: SmokeView): boolean {
  if (v.salvos < 1 || v.cooldown > 0 || v.loaded) return false;
  if (!(v.sinceHit >= v.reaction && v.sinceHit <= AI.SMOKE_HIT_MEMORY)) return false;
  return v.offThreat !== null && Math.abs(v.offThreat) <= AI.SMOKE_ARC;
}

/** Where an enemy was last seen, and when (any clock that only goes forward). */
export interface Sighting {
  pos: V3;
  time: number;
  /** A heard or lured fix, off by design (10 m or more): getting near it is not arriving. */
  inexact?: boolean;
}

export interface SeekAction {
  throttle: number;
  steer: number;
  /** Where to point the guns (and with them the gun sights) while looking. */
  aimAt: V3;
}

/**
 * What a tank does with no enemy in sight: drive to where it last saw one and look around there, and
 * failing that patrol, first the way it was facing and then between random points. Knows nothing of
 * where the enemies really are.
 */
export class Seeker {
  /** Sightings up to this time have been searched. */
  private searched = -Infinity;
  /** The sighting being followed up, and how long for. */
  private following = -Infinity;
  private followTime = 0;
  /** Seconds spent looking around, or null while not. */
  private looking: number | null = null;
  private waypoint: { x: number; z: number } | null = null;
  private legTime = 0;
  private sweepTime = 0;
  private firstLeg = true;
  /** Running mean of the inexact (heard or lured) fixes being followed: each is off by design, the mean settles. */
  private meanFix: V3 | null = null;
  private fixCount = 0;

  constructor(
    private home: number,
    private rng: () => number,
    private preferredRange: number = AI.PREFERRED_RANGE,
  ) {}

  step(dt: number, self: Omit<AiView['self'], 'guns'>, last: Sighting | null): SeekAction {
    this.sweepTime += dt;
    const action = this.plan(dt, self, last);
    if (!self.canDrive) return { ...action, throttle: 0, steer: 0 };
    if (action.throttle !== 0 && headsOffArena(self.pos, self.heading, action.throttle)) action.throttle = 0;
    return action;
  }

  private plan(dt: number, self: Omit<AiView['self'], 'guns'>, last: Sighting | null): SeekAction {
    if (self.ammo < 1) {
      // Nothing to shoot with: keep away from where the enemy was.
      const near = last && Math.hypot(last.pos[0] - self.pos[0], last.pos[2] - self.pos[2]) < this.preferredRange * AI.RETREAT_FACTOR;
      return { throttle: near ? AI.BACKOFF_THROTTLE : 0, steer: 0, aimAt: lookAlong(self.pos, self.heading) };
    }
    if (last && last.time > this.searched) return this.followUp(dt, self, last);
    return this.patrol(dt, self);
  }

  private followUp(dt: number, self: Omit<AiView['self'], 'guns'>, last: Sighting): SeekAction {
    if (last.time !== this.following) {
      if (!last.inexact) this.fixCount = 0;
      else {
        const n = Math.min(this.fixCount, AI.FIX_MEMORY);
        this.meanFix = this.meanFix && n > 0 ? ([0, 1, 2].map((i) => (this.meanFix![i]! * n + last.pos[i]!) / (n + 1)) as V3) : last.pos;
        this.fixCount++;
      }
      this.following = last.time;
      this.followTime = 0;
      this.looking = null;
      this.waypoint = null;
      this.firstLeg = false;
    }
    this.followTime += dt;
    // An inexact fix is never searched: it is only a direction. Keep driving at the newest one.
    if (last.inexact) {
      this.looking = null;
      const at = this.meanFix ?? last.pos;
      return { ...driveTo(self.heading, Math.atan2(at[0] - self.pos[0], at[2] - self.pos[2])), aimAt: [at[0], at[1] + 1, at[2]] };
    }
    const dx = last.pos[0] - self.pos[0];
    const dz = last.pos[2] - self.pos[2];
    const dist = Math.hypot(dx, dz);
    if (this.looking === null && (dist < AI.PURSUE_ARRIVE || this.followTime > AI.PURSUE_SECONDS)) this.looking = 0;
    if (this.looking === null) {
      return { ...driveTo(self.heading, Math.atan2(dx, dz)), aimAt: [last.pos[0], last.pos[1] + 1, last.pos[2]] };
    }
    this.looking += dt;
    if (this.looking >= AI.SEARCH_SECONDS) this.searched = last.time;
    // Pivot on the spot, the gun going round with a lead on the hull.
    return { throttle: 0, steer: 1, aimAt: lookAlong(self.pos, this.home + this.looking * AI.SEARCH_TURN) };
  }

  private patrol(dt: number, self: Omit<AiView['self'], 'guns'>): SeekAction {
    this.legTime += dt;
    const w = this.waypoint;
    if (!w || Math.hypot(w.x - self.pos[0], w.z - self.pos[2]) < AI.ARRIVE || this.legTime > AI.PATROL_SECONDS) this.nextLeg(self.pos);
    const bearing = Math.atan2(this.waypoint!.x - self.pos[0], this.waypoint!.z - self.pos[2]);
    const sweep = AI.SWEEP * Math.sin((2 * Math.PI * this.sweepTime) / AI.SWEEP_SECONDS);
    return { ...driveTo(self.heading, bearing), aimAt: lookAlong(self.pos, bearing + sweep) };
  }

  private nextLeg(pos: V3): void {
    const clamp = (v: number): number => Math.max(-AI.EDGE_LIMIT, Math.min(AI.EDGE_LIMIT, v));
    const random = (): number => (this.rng() * 2 - 1) * AI.PATROL_AREA;
    if (this.firstLeg) {
      this.waypoint = { x: clamp(pos[0] + Math.sin(this.home) * AI.PATROL_LEG), z: clamp(pos[2] + Math.cos(this.home) * AI.PATROL_LEG) };
    } else {
      for (let n = 0; n < 8; n++) {
        this.waypoint = { x: random(), z: random() };
        if (Math.hypot(this.waypoint.x - pos[0], this.waypoint.z - pos[2]) >= AI.PATROL_MIN_LEG) break;
      }
    }
    this.firstLeg = false;
    this.legTime = 0;
  }
}

/** A point far out along `yaw`, about level with the tank's guns. */
function lookAlong(pos: V3, yaw: number): V3 {
  return [pos[0] + Math.sin(yaw) * AI.PREFERRED_RANGE, pos[1] + 1.5, pos[2] + Math.cos(yaw) * AI.PREFERRED_RANGE];
}

/** Drive toward a bearing, pivoting first while it is far off the heading. */
function driveTo(heading: number, bearing: number): { throttle: number; steer: number } {
  const err = angleDiff(bearing, heading);
  const steer = Math.abs(err) > AI.DEAD_ZONE ? Math.max(-1, Math.min(1, -err * AI.STEER_GAIN)) : 0;
  return { throttle: Math.abs(err) > AI.PIVOT_ERROR ? 0 : 1, steer };
}
