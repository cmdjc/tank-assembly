/** Pure enemy decision logic. Conventions: forward +z, heading = atan2(fwd.x, fwd.z), steer > 0 decreases heading. */

export interface AiView {
  self: {
    pos: [number, number, number];
    heading: number;
    turretYaw: number;
    canDrive: boolean;
    canFire: boolean;
    reloading: boolean;
  };
  target: { pos: [number, number, number] } | null;
  preferredRange: number;
}

export interface AiAction {
  throttle: number;
  steer: number;
  aimAt: [number, number, number] | null;
  fire: boolean;
}

export const AI = {
  /** Heading error (rad) below which no steering is applied. */
  DEAD_ZONE: (3 * Math.PI) / 180,
  /** Steer per radian of heading error (saturates at 1/STEER_GAIN rad). */
  STEER_GAIN: 2.5,
  /** Above this heading error the tank pivots in place. */
  PIVOT_ERROR: (60 * Math.PI) / 180,
  FAR_FACTOR: 1.1,
  NEAR_FACTOR: 0.9,
  BACKOFF_FACTOR: 0.5,
  BACKOFF_THROTTLE: -0.3,
  /** Effective max firing range (m). */
  MAX_FIRE_RANGE: 40,
  /** Max turret-to-bearing error (rad) to fire. */
  FIRE_ANGLE: (4 * Math.PI) / 180,
} as const;

/** Shortest signed angle a - b in (-pi, pi]. */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

export function decideAction(v: AiView, rng: () => number, inaccuracy = 0): AiAction {
  if (!v.target) return { throttle: 0, steer: 0, aimAt: null, fire: false };
  const { self, target } = v;
  const dx = target.pos[0] - self.pos[0];
  const dz = target.pos[2] - self.pos[2];
  const dist = Math.hypot(dx, dz);
  const bearing = Math.atan2(dx, dz);

  // Hull: face the target (positive error = heading must increase = steer negative).
  const err = angleDiff(bearing, self.heading);
  let steer = 0;
  if (Math.abs(err) > AI.DEAD_ZONE) steer = Math.max(-1, Math.min(1, -err * AI.STEER_GAIN));
  let throttle = 0;
  if (dist > v.preferredRange * AI.FAR_FACTOR) {
    throttle = Math.abs(err) > AI.PIVOT_ERROR ? 0 : 1;
  } else if (dist < v.preferredRange * AI.BACKOFF_FACTOR) {
    throttle = AI.BACKOFF_THROTTLE;
  }
  if (!self.canDrive) {
    throttle = 0;
    steer = 0;
  }

  // Turret: aim at a point within `inaccuracy` metres of the target (uniform in a disc).
  const ang = rng() * 2 * Math.PI;
  const rad = Math.sqrt(rng()) * Math.max(0, inaccuracy);
  const aimAt: [number, number, number] = [
    target.pos[0] + Math.cos(ang) * rad,
    target.pos[1],
    target.pos[2] + Math.sin(ang) * rad,
  ];

  const turretErr = Math.abs(angleDiff(bearing, self.heading + self.turretYaw));
  const fire = self.canFire && !self.reloading && dist <= AI.MAX_FIRE_RANGE && turretErr < AI.FIRE_ANGLE;

  return { throttle, steer, aimAt, fire };
}
