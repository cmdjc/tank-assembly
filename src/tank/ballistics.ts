// Shell flight: a constant muzzle velocity and a little gravity, no drag.

import type { V3 } from './types';

/** m/s^2; far below real gravity, so shells stay nearly flat. */
export const SHELL_GRAVITY = 1.0;

/** How far below its line of departure a shell of this speed is after `distance` metres of near-level flight. */
export function shellDrop(distance: number, speed: number): number {
  return speed > 0 ? 0.5 * SHELL_GRAVITY * (distance / speed) ** 2 : 0;
}

/** Where a shell fired from `pos` with velocity `vel` is after `t` seconds. */
export function shellPosition(pos: V3, vel: V3, t: number): V3 {
  return [pos[0] + vel[0] * t, pos[1] + vel[1] * t - 0.5 * SHELL_GRAVITY * t * t, pos[2] + vel[2] * t];
}
