import { capabilities } from '../logic/damage';
import { decideAction, type AiAction, type AiView } from '../logic/ai';
import type { SimTank } from './world';

type V3 = [number, number, number];

export interface EnemyControllerOpts {
  /** Seconds between decision refreshes. */
  reaction?: number;
  /** Max aim error in metres at the target. */
  inaccuracy?: number;
  preferredRange?: number;
  rng?: () => number;
}

export class EnemyController {
  private reaction: number;
  private inaccuracy: number;
  private preferredRange: number;
  private rng: () => number;
  private timer = 0;
  private action: AiAction | null = null;
  /** Aim perturbation relative to the target position, held between refreshes. */
  private offset: V3 = [0, 0, 0];

  constructor(
    private tank: SimTank,
    private target: () => SimTank | undefined,
    opts: EnemyControllerOpts = {},
  ) {
    this.reaction = opts.reaction ?? 0.4;
    this.inaccuracy = opts.inaccuracy ?? 0;
    this.preferredRange = opts.preferredRange ?? 15;
    this.rng = opts.rng ?? Math.random;
  }

  private liveTarget(): SimTank | null {
    const t = this.target();
    if (!t || t === this.tank) return null;
    return capabilities(t.state, t.design).alive ? t : null;
  }

  update(dt: number): void {
    const tank = this.tank;
    const target = this.liveTarget();
    const caps = capabilities(tank.state, tank.design);
    if (!caps.alive) {
      tank.setInput({ throttle: 0, steer: 0 });
      return;
    }

    this.timer -= dt;
    // Losing the target is noticed immediately; otherwise decisions are held for `reaction`.
    if (this.timer <= 0 || !this.action || (!target && this.action.aimAt)) {
      this.timer = this.reaction;
      const view: AiView = {
        self: {
          pos: tank.turretPivot(),
          heading: tank.headingYaw(),
          turretYaw: tank.turretYaw,
          canDrive: caps.canDrive,
          canFire: caps.canFire,
          reloading: tank.reloadRemaining() > 0,
        },
        target: target ? { pos: target.turretPivot() } : null,
        preferredRange: this.preferredRange,
      };
      this.action = decideAction(view, this.rng, this.inaccuracy);
      this.offset =
        target && this.action.aimAt
          ? [
              this.action.aimAt[0] - view.target!.pos[0],
              this.action.aimAt[1] - view.target!.pos[1],
              this.action.aimAt[2] - view.target!.pos[2],
            ]
          : [0, 0, 0];
    }

    const a = this.action;
    tank.setInput({ throttle: a.throttle, steer: a.steer });
    if (target && a.aimAt) {
      const p = target.turretPivot();
      tank.aimAt([p[0] + this.offset[0], p[1] + this.offset[1], p[2] + this.offset[2]]);
    }
    if (target && a.fire) tank.fire();
  }
}
