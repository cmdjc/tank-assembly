import { decideAction, type AiAction, type AiGunView, type AiView } from '../tank/ai';
import { boundsOf } from '../tank/geometry';
import type { V3 } from '../tank/types';
import type { SimTank } from './world';

export interface EnemyControllerOpts {
  /** Seconds between decision refreshes. */
  reaction?: number;
  /** Aim error in metres at the target. */
  inaccuracy?: number;
  preferredRange?: number;
  rng?: () => number;
}

/** World position of the middle of a tank's hull (centre of the bounds of its solids). */
export function hullCentre(t: SimTank): V3 {
  const b = boundsOf(t.hullSolids);
  const local: V3 = b ? [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] : [0, 0.6, 0];
  return t.toWorld(local);
}

/** Drives one tank's input, aim and fire from `decideAction`, refreshing the decision every `reaction` s. */
export class EnemyController {
  private reaction: number;
  private inaccuracy: number;
  private preferredRange: number;
  private rng: () => number;
  private timer = 0;
  private action: AiAction | null = null;
  /** Aim perturbation relative to the target centre, held between refreshes. */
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
    return t.status().alive ? t : null;
  }

  private view(target: SimTank | null): AiView {
    const tank = this.tank;
    const st = tank.status();
    const guns: AiGunView[] = [];
    for (const g of tank.guns) {
      const m = tank.muzzle(g.slot);
      if (!m) continue;
      guns.push({ slot: g.slot, pos: m.pos, dir: m.dir, ready: st.canFire[g.slot] && g.reload <= 0 && !g.disabled });
    }
    return {
      self: { pos: tank.pose().pos, heading: tank.headingYaw(), canDrive: st.canDrive, ammo: tank.ammo, guns },
      target: target ? hullCentre(target) : null,
      preferredRange: this.preferredRange,
    };
  }

  update(dt: number): void {
    const tank = this.tank;
    if (!tank.status().alive) {
      tank.setInput({ throttle: 0, steer: 0 });
      return;
    }
    const target = this.liveTarget();
    this.timer -= dt;
    // Losing the target is noticed immediately; otherwise decisions are held for `reaction`.
    if (this.timer <= 0 || !this.action || (!target && this.action.aimAt)) {
      this.timer = this.reaction;
      const view = this.view(target);
      this.action = decideAction(view, this.rng, this.inaccuracy);
      this.offset =
        view.target && this.action.aimAt
          ? [
              this.action.aimAt[0] - view.target[0],
              this.action.aimAt[1] - view.target[1],
              this.action.aimAt[2] - view.target[2],
            ]
          : [0, 0, 0];
    }

    const a = this.action;
    tank.setInput({ throttle: a.throttle, steer: a.steer });
    if (target && a.aimAt) {
      const c = hullCentre(target);
      tank.aimAt([c[0] + this.offset[0], c[1] + this.offset[1], c[2] + this.offset[2]]);
      if (a.fire.turret) tank.fire('turret');
      if (a.fire.casemate) tank.fire('casemate');
    }
  }
}
