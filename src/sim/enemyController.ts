import { AI, angleDiff, decideAction, hasNoLine, headsOffArena, type AiAction, type AiGunView, type AiView } from '../tank/ai';
import { boundsOf } from '../tank/geometry';
import { gunSpec } from '../tank/parts';
import type { V3 } from '../tank/types';
import type { SimTank, TankInput } from './world';

export interface EnemyControllerOpts {
  /** Seconds between decision refreshes. */
  reaction?: number;
  /** Aim error as an angle in milliradians (metres at 1 km). */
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
  /** At the last decision there was something to shoot at, but no gun could see it. */
  private noLine = false;
  /** Where the tank was when it last made progress, and how long ago that was. */
  private anchor: { x: number; z: number; heading: number } | null = null;
  private stuckTime = 0;
  /** Seconds left of the current escape manoeuvre, and its input. */
  private escapeTime = 0;
  private escape: TankInput = { throttle: 0, steer: 0 };
  /** Which way the last escape turned; the next one turns the other way. */
  private escapeSide = -1;
  /** The straight run that follows an escape: seconds left and throttle. */
  private detourTime = 0;
  private detour = 0;

  constructor(
    private tank: SimTank,
    private target: () => SimTank | undefined,
    opts: EnemyControllerOpts = {},
  ) {
    this.reaction = opts.reaction ?? 0.4;
    this.inaccuracy = opts.inaccuracy ?? 0;
    this.preferredRange = opts.preferredRange ?? AI.PREFERRED_RANGE;
    this.rng = opts.rng ?? Math.random;
  }

  private liveTarget(): SimTank | null {
    const t = this.target();
    if (!t || t === this.tank) return null;
    return t.status().alive ? t : null;
  }

  /**
   * The decided input, unless the tank is stuck: it wants to move (or has no line of fire) but has gone
   * nowhere for a while. Then it drives the other way while turning, and on straight from there. A tank
   * that cannot drive, or has only one track left and so crawls and swings round it, is never stuck.
   */
  private unstick(dt: number, a: AiAction, fullyMobile: boolean): TankInput {
    const input = { throttle: a.throttle, steer: a.steer };
    if (!fullyMobile) {
      this.anchor = null;
      this.escapeTime = 0;
      this.detourTime = 0;
      return input;
    }
    if (this.escapeTime > 0) {
      this.escapeTime -= dt;
      return this.escape;
    }
    if (this.detourTime > 0) {
      this.detourTime -= dt;
      const forward = headsOffArena(this.tank.pose().pos, this.tank.headingYaw(), this.detour) ? 0 : this.detour;
      return { throttle: forward, steer: 0 };
    }
    if (a.throttle === 0 && Math.abs(a.steer) < AI.STUCK_STEER && !this.noLine) {
      this.anchor = null;
      return input;
    }
    const pos = this.tank.pose().pos;
    const heading = this.tank.headingYaw();
    const k = this.anchor;
    if (!k || Math.hypot(pos[0] - k.x, pos[2] - k.z) > AI.STUCK_DISTANCE || Math.abs(angleDiff(heading, k.heading)) > AI.STUCK_TURN) {
      this.anchor = { x: pos[0], z: pos[2], heading };
      this.stuckTime = 0;
      return input;
    }
    this.stuckTime += dt;
    if (this.stuckTime < AI.STUCK_SECONDS) return input;

    let throttle = a.throttle < 0 ? AI.ESCAPE_THROTTLE : -AI.ESCAPE_THROTTLE;
    if (headsOffArena(pos, heading, throttle)) throttle = -throttle;
    this.escapeSide = -this.escapeSide;
    this.escape = { throttle, steer: this.escapeSide };
    this.detour = -Math.sign(throttle);
    this.detourTime = AI.DETOUR_SECONDS;
    this.escapeTime = AI.ESCAPE_SECONDS;
    this.anchor = null;
    return this.escape;
  }

  private view(target: SimTank | null): AiView {
    const tank = this.tank;
    const st = tank.status();
    const guns: AiGunView[] = [];
    const aim = target ? hullCentre(target) : null;
    for (const g of tank.guns) {
      const m = tank.muzzle(g.slot);
      if (!m) continue;
      const cfg = g.slot === 'turret' ? tank.design.turret!.gun : tank.design.casemate!.gun;
      guns.push({
        slot: g.slot,
        shellSpeed: gunSpec(cfg).shellSpeed,
        pos: m.pos,
        dir: m.dir,
        ready: st.canFire[g.slot] && g.reload <= 0 && !g.disabled,
        blocked: aim !== null && tank.lineBlocked(m.pos, aim),
        disabled: g.disabled,
      });
    }
    return {
      self: { pos: tank.pose().pos, heading: tank.headingYaw(), canDrive: st.canDrive, ammo: tank.ammo, guns },
      target: aim,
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
      this.noLine = view.target !== null && view.self.ammo >= 1 && hasNoLine(view.self.guns);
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
    const st = tank.status();
    tank.setInput(this.unstick(dt, a, st.canDrive && st.leftTrack && st.rightTrack));
    if (target && a.aimAt) {
      const c = hullCentre(target);
      tank.aimAt([c[0] + this.offset[0], c[1] + this.offset[1], c[2] + this.offset[2]]);
      if (a.fire.turret) tank.fire('turret');
      if (a.fire.casemate) tank.fire('casemate');
    }
  }
}
