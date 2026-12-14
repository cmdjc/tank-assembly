// A simple zoom for long-range shooting: the view narrows about the point under the cursor. Pure maths,
// no Three. A "look" is a camera heading (as for tanks: forward = (sin yaw, 0, cos yaw)) and pitch (up
// positive), without roll.
import type { V3 } from '../tank/types';

export interface Look {
  yaw: number;
  pitch: number;
}

export const ZOOM = {
  /** Vertical field of view (degrees) of the unzoomed view. */
  FOV: 60,
  /** Where the zoom key jumps to. */
  HELD: 6,
  MAX: 8,
  /** One wheel notch multiplies the magnification by this. */
  WHEEL_STEP: 1.3,
  /** A zoomed view pans while the cursor is beyond this part of the way to the screen edge. */
  EDGE: 0.85,
  /** Panning speed at the very edge, in half-views per second. */
  PAN_RATE: 1.2,
  /** How fast the magnification follows what is asked for (1/s). */
  EASE: 10,
} as const;

const HALF_TAN = Math.tan((ZOOM.FOV * Math.PI) / 360);

/** How much larger a view of vertical field of view `fov` (radians) shows things than the unzoomed view. */
export const magnification = (fov: number): number => HALF_TAN / Math.tan(fov / 2);

/** How much bigger than life a hit or a fire `distance` metres off is drawn, or it could not be seen. */
export function particleBoost(distance: number, fov: number): number {
  return Math.max(1, Math.min(3.5, distance / (90 * Math.max(1, magnification(fov)))));
}

/** Unit direction of the ray through screen point (x, y), both -1..1, of a camera with vertical `fov`. */
export function rayThrough(look: Look, fov: number, aspect: number, x: number, y: number): V3 {
  const t = Math.tan(fov / 2);
  const a = x * t * aspect;
  const b = y * t;
  const [sy, cy, sp, cp] = [Math.sin(look.yaw), Math.cos(look.yaw), Math.sin(look.pitch), Math.cos(look.pitch)];
  // forward + a * right + b * up; heading +z has -x on the right.
  const h = cp - b * sp;
  const d: V3 = [sy * h - a * cy, sp + b * cp, cy * h + a * sy];
  const len = Math.hypot(...d);
  return [d[0] / len, d[1] / len, d[2] / len];
}

/** The look for which the ray through screen point (x, y) points along unit `dir`. */
export function lookKeeping(dir: V3, fov: number, aspect: number, x: number, y: number): Look {
  const t = Math.tan(fov / 2);
  const a = x * t * aspect;
  const b = y * t;
  const len = Math.hypot(a, b, 1);
  const pitch = Math.asin(Math.max(-1, Math.min(1, (dir[1] * len) / Math.hypot(1, b)))) - Math.atan(b);
  const yaw = Math.atan2(dir[0], dir[2]) + Math.atan2(a, Math.cos(pitch) - b * Math.sin(pitch));
  return { yaw, pitch };
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The zoom state. The view is the chase camera's look plus an offset that is zero when not zoomed;
 * zooming in turns it so that what is under the cursor stays there.
 */
export class Zoom {
  /** Current magnification, 1 when off. */
  level = 1;
  /** The most the wheel and the zoom key give. */
  max: number = ZOOM.MAX;
  /** Where the zoom key jumps to, unless the wheel is set higher. */
  held: number = ZOOM.HELD;
  /** What the wheel is set to. */
  private dial = 1;
  private offset: Look = { yaw: 0, pitch: 0 };

  /** Vertical field of view in radians. */
  get fov(): number {
    return 2 * Math.atan(HALF_TAN / this.level);
  }

  /** Back to the unzoomed view at once. */
  reset(): void {
    this.level = 1;
    this.dial = 1;
    this.offset = { yaw: 0, pitch: 0 };
  }

  /** Scroll events: negative (away from the user) zooms in. */
  wheel(delta: number): void {
    if (delta) this.dial = Math.max(1, Math.min(this.max, this.dial * ZOOM.WHEEL_STEP ** -Math.sign(delta)));
  }

  /** Advances by dt; `held` is the zoom key, (x, y) the cursor on the screen and `chase` the unzoomed look. */
  update(dt: number, held: boolean, x: number, y: number, chase: Look, aspect: number): void {
    const want = Math.min(this.max, held ? Math.max(this.dial, this.held) : this.dial);
    const before = this.level;
    let level = before * (want / before) ** (1 - Math.exp(-ZOOM.EASE * dt));
    if (Math.abs(level / want - 1) < 0.005) level = want;
    if (level > before) {
      const under = rayThrough(this.look(chase), this.fov, aspect, x, y);
      this.level = level;
      const look = lookKeeping(under, this.fov, aspect, x, y);
      this.offset = { yaw: wrap(look.yaw - chase.yaw), pitch: look.pitch - chase.pitch };
    } else if (level < before) {
      // Back toward the chase view, arriving exactly when the zoom is off.
      const k = (1 - 1 / level) / (1 - 1 / before);
      this.offset = { yaw: this.offset.yaw * k, pitch: this.offset.pitch * k };
      this.level = level;
    } else if (level > 1) {
      const push = (v: number): number => Math.sign(v) * Math.max(0, (Math.abs(v) - ZOOM.EDGE) / (1 - ZOOM.EDGE));
      const half = this.fov / 2;
      this.offset.yaw -= push(x) * half * aspect * ZOOM.PAN_RATE * dt;
      this.offset.pitch += push(y) * half * ZOOM.PAN_RATE * dt;
    }
  }

  /** Where the camera looks, given the unzoomed look. */
  look(chase: Look): Look {
    return { yaw: chase.yaw + this.offset.yaw, pitch: Math.max(-1.2, Math.min(1.2, chase.pitch + this.offset.pitch)) };
  }
}
