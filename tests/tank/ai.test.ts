import { describe, it, expect } from 'vitest';
import { AI, angleDiff, decideAction, Seeker, type AiGunView, type AiView } from '../../src/tank/ai';
import type { V3 } from '../../src/tank/types';

const never = () => 0.5;
const deg = (d: number): number => (d * Math.PI) / 180;

/** Gun at (0,1,0) pointing along world `yaw`/`pitch`. */
function gun(slot: 'turret' | 'casemate', yaw = 0, pitch = 0, ready = true): AiGunView {
  const c = Math.cos(pitch);
  return { slot, pos: [0, 1, 0], dir: [Math.sin(yaw) * c, Math.sin(pitch), Math.cos(yaw) * c], ready };
}

const blocked = (g: AiGunView): AiGunView => ({ ...g, blocked: true });

function view(over: Partial<AiView['self']> = {}, target: V3 | null = [0, 1, 30], preferredRange = 15): AiView {
  return {
    self: { pos: [0, 0, 0], heading: 0, canDrive: true, ammo: 10, guns: [gun('turret')], ...over },
    target,
    preferredRange,
  };
}

describe('decideAction', () => {
  it('idles without a target', () => {
    const a = decideAction(view({}, null), never);
    expect(a).toEqual({ throttle: 0, steer: 0, aimAt: null, fire: { turret: false, casemate: false } });
  });

  it('turret tank: drives at a far target, steers toward it, fires when the gun is on target', () => {
    const a = decideAction(view({ heading: deg(-30) }), never);
    expect(a.throttle).toBe(1);
    expect(a.steer).toBeLessThan(0); // target is at heading 0: heading must increase
    expect(a.fire.turret).toBe(true);
    expect(a.fire.casemate).toBe(false);
  });

  it('turret tank: does not fire while the gun points elsewhere or is not ready', () => {
    expect(decideAction(view({ guns: [gun('turret', deg(20))] }), never).fire.turret).toBe(false);
    expect(decideAction(view({ guns: [gun('turret', 0, 0, false)] }), never).fire.turret).toBe(false);
  });

  it('aims at the target hull centre height', () => {
    const a = decideAction(view({}, [3, 1.7, 30]), never);
    expect(a.aimAt![1]).toBeCloseTo(1.7);
  });

  it('inaccuracy is an angle: the aim point scatters wider the farther the target is', () => {
    for (const [distance, radius] of [
      [100, 0.4],
      [400, 1.6],
    ]) {
      let i = 0;
      const seq = [0.25, 1, 0.5];
      const a = decideAction(view({}, [0, 1, distance]), () => seq[i++ % 3], 4); // 4 mrad
      expect(Math.hypot(a.aimAt![0], a.aimAt![2] - distance)).toBeCloseTo(radius);
      expect(Math.abs(a.aimAt![1] - 1)).toBeLessThanOrEqual(radius * AI.VERTICAL_ERROR + 1e-9);
    }
  });

  it('at long range fires only when the gun is within a fraction of a metre of the target', () => {
    const shot = (yaw: number, pitch = 0): boolean =>
      decideAction(view({ guns: [gun('turret', yaw, pitch)] }, [0, 1, 400], 300), never).fire.turret;
    expect(shot(0)).toBe(true);
    expect(shot(deg(0.3))).toBe(false); // 2 m wide
    expect(shot(0, deg(0.3))).toBe(false);
  });

  it('expects the gun to point above the target by the drop of its shell', () => {
    // 0.5 * 1 * (500 / 400)^2 = 0.78 m at 500 m.
    const up = Math.atan2(0.78125, 500);
    const at = (pitch: number): boolean =>
      decideAction(view({ guns: [{ ...gun('turret', 0, pitch), shellSpeed: 400 }] }, [0, 1, 500], 300), never).fire.turret;
    expect(at(up)).toBe(true);
    expect(at(0)).toBe(false);
  });

  it('casemate-only tank: stops and turns the hull until the gun bears, then fires', () => {
    const off = decideAction(view({ guns: [gun('casemate', deg(40))], heading: deg(30) }), never);
    expect(off.throttle).toBe(0);
    expect(off.steer).toBeGreaterThan(0);
    expect(off.fire.casemate).toBe(false);
    const on = decideAction(view({ guns: [gun('casemate', deg(1))], heading: deg(1) }), never);
    expect(on.throttle).toBe(1);
    expect(on.fire.casemate).toBe(true);
  });

  it('tank with both guns fires each when it is on target', () => {
    const both = view({ guns: [gun('turret', deg(30)), gun('casemate')] });
    expect(decideAction(both, never).fire).toEqual({ turret: false, casemate: true });
    both.self.guns = [gun('turret'), gun('casemate')];
    expect(decideAction(both, never).fire).toEqual({ turret: true, casemate: true });
    both.self.guns = [gun('turret'), gun('casemate', 0, 0, false)];
    expect(decideAction(both, never).fire).toEqual({ turret: true, casemate: false });
  });

  it('does not fire at a target above the elevation range or beyond range', () => {
    expect(decideAction(view({}, [0, 40, 30]), never).fire.turret).toBe(false);
    expect(decideAction(view({}, [0, 1, AI.MAX_FIRE_RANGE + 10]), never).fire.turret).toBe(false);
    expect(decideAction(view({}, [0, 1, AI.MAX_FIRE_RANGE - 10]), never).fire.turret).toBe(true);
  });

  it('out of ammo: never fires, backs away when close, idles when far; without fuel it stays put', () => {
    const close = decideAction(view({ ammo: 0 }, [0, 1, 20]), never);
    expect(close.fire.turret).toBe(false);
    expect(close.throttle).toBeLessThan(0);
    expect(decideAction(view({ ammo: 0 }, [0, 1, 40]), never).throttle).toBe(0);
    const dry = decideAction(view({ canDrive: false, heading: deg(40) }), never);
    expect(dry.throttle).toBe(0);
    expect(dry.steer).toBe(0);
  });

  it('backs off when too close and holds position at the preferred range', () => {
    expect(decideAction(view({}, [0, 1, 5]), never).throttle).toBeLessThan(0);
    expect(decideAction(view({}, [0, 1, 15]), never).throttle).toBe(0);
  });

  it('no clear line: holds fire and closes in instead of holding at the preferred range', () => {
    const a = decideAction(view({ guns: [blocked(gun('turret'))] }, [0, 1, 15]), never);
    expect(a.fire.turret).toBe(false);
    expect(a.throttle).toBe(1);
  });

  it('one gun clear: fires that one and holds the range', () => {
    const a = decideAction(view({ guns: [gun('turret'), blocked(gun('casemate'))] }, [0, 1, 15]), never);
    expect(a.fire).toEqual({ turret: true, casemate: false });
    expect(a.throttle).toBe(0);
  });

  it('a destroyed gun with a clear line does not count as a line of fire', () => {
    const dead = { ...gun('turret', 0, 0, false), disabled: true };
    expect(decideAction(view({ guns: [dead, blocked(gun('casemate'))] }, [0, 1, 15]), never).throttle).toBe(1);
  });

  it('no clear line: never closes in to ramming distance', () => {
    const guns = [blocked(gun('turret'))];
    expect(decideAction(view({ guns }, [0, 1, 15 * AI.BLOCKED_FACTOR - 0.1]), never).throttle).toBe(0);
    expect(decideAction(view({ guns }, [0, 1, 5]), never).throttle).toBeLessThan(0);
  });

  it('stops retreating at the arena edge, but may still reverse back inward', () => {
    const e = AI.EDGE_LIMIT;
    const near: V3 = [0, 1, -(e - 4)];
    expect(decideAction(view({ pos: [0, 0, -(e + 1)] }, near), never).throttle).toBe(0);
    expect(decideAction(view({ pos: [0, 0, -(e + 1)], ammo: 0 }, near), never).throttle).toBe(0);
    expect(decideAction(view({ pos: [-(e + 1), 0, 0], heading: deg(90) }, [-(e - 4), 1, 0]), never).throttle).toBe(0);
    expect(decideAction(view({ pos: [0, 0, e + 1] }, [0, 1, e + 6]), never).throttle).toBeLessThan(0);
    expect(decideAction(view({ pos: [0, 0, -(e - 1)] }, [0, 1, -(e - 6)]), never).throttle).toBeLessThan(0);
  });

  it('angleDiff wraps', () => {
    expect(angleDiff(deg(350), deg(10))).toBeCloseTo(deg(-20));
  });
});

describe('Seeker', () => {
  const self = (over: Partial<Omit<AiView['self'], 'guns'>> = {}) => ({ pos: [0, 0, 0] as V3, heading: 0, canDrive: true, ammo: 10, ...over });
  const sighting = (pos: V3, time = 1) => ({ pos, time });

  it('drives at a last-seen point, the guns on it', () => {
    const a = new Seeker(0, never).step(0.1, self(), sighting([0, 0, 100]));
    expect(a.throttle).toBe(1);
    expect(a.steer).toBe(0);
    expect(a.aimAt[2]).toBeCloseTo(100);
  });

  it('gives up on a point it cannot reach and looks around from where it is', () => {
    const s = new Seeker(0, never);
    const seen = sighting([0, 0, 100]);
    for (let t = 0; t < AI.PURSUE_SECONDS + 1; t++) s.step(1, self(), seen);
    expect(s.step(0.1, self(), seen)).toMatchObject({ throttle: 0, steer: 1 });
  });

  it('follows a newer sighting after finishing a search', () => {
    const s = new Seeker(0, never);
    for (let t = 0; t <= AI.SEARCH_SECONDS; t++) s.step(1, self(), sighting([0, 0, 2]));
    expect(s.step(0.1, self(), sighting([0, 0, 2])).steer).not.toBe(1); // on patrol again
    expect(s.step(0.1, self(), sighting([0, 0, 100], 2))).toMatchObject({ throttle: 1, steer: 0 });
  });

  it('out of ammo it goes looking for nobody, and backs away from where one was', () => {
    expect(new Seeker(0, never).step(0.1, self({ ammo: 0 }), null)).toMatchObject({ throttle: 0, steer: 0 });
    expect(new Seeker(0, never).step(0.1, self({ ammo: 0 }), sighting([0, 0, 50])).throttle).toBeLessThan(0);
  });

  it('a tank that cannot drive stays put and still swings its guns round', () => {
    const s = new Seeker(0, never);
    const first = s.step(1, self({ canDrive: false }), null);
    const later = s.step(3, self({ canDrive: false }), null);
    expect(first).toMatchObject({ throttle: 0, steer: 0 });
    expect(later.aimAt).not.toEqual(first.aimAt);
  });

  it('picks a next waypoint well away from where it is', () => {
    // The first two draws name the spot the tank is standing on.
    const draws = [0.5, 0.5, 1, 1];
    let i = 0;
    const s = new Seeker(0, () => draws[i++ % draws.length]);
    for (let t = 0; t < AI.SEARCH_SECONDS; t++) s.step(1, self(), sighting([0, 0, 2]));
    const a = s.step(0.1, self(), sighting([0, 0, 2]));
    expect(a.steer).not.toBe(0); // heading for the far corner, off to the side
  });

  it('does not patrol off the edge of the arena', () => {
    const a = new Seeker(0, never).step(0.1, self({ pos: [0, 0, AI.EDGE_LIMIT + 1] }), null);
    expect(a.throttle).toBe(0);
  });
});
