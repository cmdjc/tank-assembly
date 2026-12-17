import {
  AI,
  angleDiff,
  decideAction,
  hasNoLine,
  headsOffArena,
  Seeker,
  wantsSmoke,
  type AiAction,
  type AiGunView,
  type AiView,
  type Sighting,
} from '../tank/ai';
import { slotConfig } from './combat';
import { boundsOf } from '../tank/geometry';
import { gunSpec, isMg } from '../tank/parts';
import type { V3 } from '../tank/types';
import { HEARD_STALE, type SimTank, type TankInput } from './world';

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

/**
 * Drives one tank's input, aim, fire and hatches, by the spotting rules: a target in sight is engaged
 * (`decideAction`, refreshed every `reaction` s); otherwise the tank goes looking (`Seeker`). The
 * positions of targets it does not see are never read.
 */
/** True if the gun in `slot` is a machine gun; the AI leaves those alone. */
const isMgSlotOf = (tank: SimTank, slot: string): boolean => {
  const cfg = slotConfig(tank.design, slot);
  return cfg !== undefined && isMg(cfg);
};

export class EnemyController {
  private reaction: number;
  private inaccuracy: number;
  private preferredRange: number;
  private rng: () => number;
  private timer = 0;
  private action: AiAction | null = null;
  /** The target the held decision was made for. */
  private engaged: SimTank | null = null;
  private seeker: Seeker | null = null;
  /** How long no target has been in sight (s). */
  private unseenFor = 0;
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
  /** Seconds left of backing off behind its own smoke. */
  private smokeHold = 0;

  /** `target` gives the enemy tank, or all of them; of those the nearest in sight is engaged. */
  constructor(
    private tank: SimTank,
    private target: () => SimTank | readonly SimTank[] | undefined,
    opts: EnemyControllerOpts = {},
  ) {
    this.reaction = opts.reaction ?? 0.4;
    this.inaccuracy = opts.inaccuracy ?? 0;
    this.preferredRange = opts.preferredRange ?? AI.PREFERRED_RANGE;
    this.rng = opts.rng ?? Math.random;
  }

  /** Whether any target lives, the nearest one in sight, and the latest sighting of one that is not. */
  private lookForTarget(): { any: boolean; visible: SimTank | null; last: Sighting | null } {
    const given = this.target();
    const at = this.tank.pose().pos;
    let any = false;
    let visible: SimTank | null = null;
    let nearest = Infinity;
    let last: Sighting | null = null;
    for (const t of [given ?? []].flat() as SimTank[]) {
      if (t === this.tank || !t.status().alive) continue;
      any = true;
      const contact = this.tank.contactOf(t);
      if (!contact) continue;
      // A heard or lured contact that has gone quiet for HEARD_STALE s is dropped.
      if ((contact.heard || contact.lure) && !contact.visible && this.tank.clock() - contact.lastSeen > HEARD_STALE) continue;
      if (contact.visible) {
        const p = t.pose().pos;
        const d = Math.hypot(p[0] - at[0], p[2] - at[2]);
        if (d < nearest) {
          nearest = d;
          visible = t;
        }
      } else if (!last || contact.lastSeen > last.time) {
        last = { pos: contact.lastPos, time: contact.lastSeen, inexact: !!(contact.heard || contact.lure) };
      }
    }
    return { any, visible, last };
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

  private view(target: SimTank): AiView {
    const tank = this.tank;
    const st = tank.status();
    const guns: AiGunView[] = [];
    const aim = hullCentre(target);
    for (const g of tank.guns) {
      const m = tank.muzzle(g.slot);
      if (!m) continue;
      const cfg = slotConfig(tank.design, g.slot);
      // Enemy tanks do not use machine guns.
      if (!cfg || isMg(cfg)) continue;
      guns.push({
        slot: g.slot,
        shellSpeed: gunSpec(cfg).shellSpeed,
        pos: m.pos,
        dir: m.dir,
        ready: st.canFire[g.slot] && g.reload <= 0 && !g.disabled,
        blocked: tank.lineBlocked(m.pos, aim),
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
    this.seeker ??= new Seeker(tank.headingYaw(), this.rng, this.preferredRange);
    const { any, visible, last } = this.lookForTarget();
    this.timer -= dt;
    this.smokeHold -= dt;
    if (any) this.useSmoke(visible?.pose().pos ?? last?.pos ?? null);
    if (!any) {
      // Nobody left to look for.
      this.action = null;
      tank.setInput({ throttle: 0, steer: 0 });
    } else if (visible) this.engage(dt, visible);
    else if (this.smokeHold > 0 && last) this.fallBack(dt, last.pos);
    else this.seek(dt, this.seeker, last);
  }

  /** Lays smoke between itself and `threat` when that is worth it (see wantsSmoke). */
  private useSmoke(threat: V3 | null): void {
    const tank = this.tank;
    const at = tank.pose().pos;
    const st = tank.status();
    const wanted = wantsSmoke({
      salvos: tank.smokeLeft,
      cooldown: tank.smokeCooldown,
      sinceHit: tank.sinceHit(),
      reaction: this.reaction,
      loaded: tank.guns.some((g) => st.canFire[g.slot] && g.reload <= 0 && !isMgSlotOf(tank, g.slot)),
      // Engine smoke fires behind the hull, so the launch arc does not apply.
      offThreat: tank.design.smoke === 'engine' ? (threat ? 0 : null) : threat && angleDiff(Math.atan2(threat[0] - at[0], threat[2] - at[2]), tank.smokeHeading()),
    });
    if (wanted && tank.fireSmoke()) this.smokeHold = AI.SMOKE_HOLD;
  }

  /** Reverses away behind its smoke, the guns still on where the enemy was. */
  private fallBack(dt: number, threat: V3): void {
    this.action = null;
    this.engaged = null;
    this.noLine = false;
    const off = headsOffArena(this.tank.pose().pos, this.tank.headingYaw(), AI.BACKOFF_THROTTLE);
    this.drive(dt, { throttle: off ? 0 : AI.BACKOFF_THROTTLE, steer: 0, aimAt: null, fire: { turret: false, casemate: false } });
    this.tank.aimAt([threat[0], threat[1] + 1, threat[2]]);
  }

  private drive(dt: number, a: AiAction): void {
    const st = this.tank.status();
    this.tank.setInput(this.unstick(dt, a, st.canDrive && st.leftTrack && st.rightTrack));
  }

  private engage(dt: number, target: SimTank): void {
    const tank = this.tank;
    this.unseenFor = 0;
    // Close up as soon as the closed optics show the target too.
    if (tank.damage.open && tank.wouldSee(target, false)) tank.setOpen(false);

    // A new target is taken up at once; otherwise decisions are held for `reaction`.
    if (this.timer <= 0 || !this.action || this.engaged !== target) {
      this.timer = this.reaction;
      this.engaged = target;
      const view = this.view(target);
      this.action = decideAction(view, this.rng, this.inaccuracy);
      this.noLine = view.self.ammo >= 1 && hasNoLine(view.self.guns);
      const [aim, centre] = [this.action.aimAt!, view.target!];
      this.offset = [aim[0] - centre[0], aim[1] - centre[1], aim[2] - centre[2]];
    }

    const a = this.action;
    this.drive(dt, a);
    const c = hullCentre(target);
    tank.aimAt([c[0] + this.offset[0], c[1] + this.offset[1], c[2] + this.offset[2]]);
    if (a.fire.turret) tank.fireTurrets();
    if (a.fire.casemate) tank.fireHull();
  }

  /**
   * A tank with a blanket that has seen nothing for BLANKET_AFTER s, and has no contact within
   * SENTRY_UNCOVER m, stops, throws it and holds still. Returns whether it is holding.
   */
  private sentry(last: Sighting | null): boolean {
    const tank = this.tank;
    if (!tank.design.blanket || tank.blanketState() === 'lost' || this.unseenFor < AI.BLANKET_AFTER) return false;
    if (last) {
      const at = tank.pose().pos;
      if (Math.hypot(last.pos[0] - at[0], last.pos[2] - at[2]) <= AI.SENTRY_UNCOVER) return false;
    }
    this.anchor = null;
    this.escapeTime = 0;
    this.detourTime = 0;
    tank.setInput({ throttle: 0, steer: 0 });
    if (tank.blanketState() === 'off') tank.throwBlanket();
    return true;
  }

  private seek(dt: number, seeker: Seeker, last: Sighting | null): void {
    const tank = this.tank;
    this.action = null;
    this.engaged = null;
    this.noLine = false;
    this.unseenFor += dt;
    // Open sees further and wider; worth the weaker plates while there is nobody to shoot back.
    if (this.unseenFor >= AI.OPEN_AFTER) tank.setOpen(true);
    if (this.sentry(last)) return;
    const self = { pos: tank.pose().pos, heading: tank.headingYaw(), canDrive: tank.status().canDrive, ammo: tank.ammo };
    const a = seeker.step(dt, self, last);
    this.drive(dt, { ...a, fire: { turret: false, casemate: false } });
    tank.aimAt(a.aimAt);
  }
}
