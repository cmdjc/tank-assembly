import { describe, expect, it } from 'vitest';
import { resolveHit, type Shell } from '../../src/sim/combat';
import { EnemyController } from '../../src/sim/enemyController';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { BLANKET, BLANKET_ID } from '../../src/tank/camo';
import { AI } from '../../src/tank/ai';
import { CONCEALMENT } from '../../src/tank/concealment';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Gun, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const run = (w: SimWorld, secs: number): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
};
const blanketed = (): Design => ({ ...scoutPreset(), blanket: true });

async function setup(d: Design = blanketed(), enemyAt = 3000): Promise<{ w: SimWorld; t: SimTank; e: SimTank }> {
  const w = await createWorld();
  const t = w.spawnOnGround(d, [0, 0, 0], 'player');
  const e = w.spawnOnGround(scoutPreset(), [0, 0, enemyAt], 'enemy', Math.PI);
  run(w, 1);
  return { w, t, e };
}
/** Throws the blanket and waits it out. */
async function covered(d: Design = blanketed(), enemyAt = 3000) {
  const s = await setup(d, enemyAt);
  expect(s.t.throwBlanket()).toBe(true);
  run(s.w, BLANKET.DEPLOY + 0.2);
  expect(s.t.blanketState()).toBe('on');
  return s;
}
const fire = (t: SimTank): boolean => {
  const g = t.guns[0];
  g.reload = 0;
  t.ammo = 10;
  return t.fire(g.slot);
};
const shell = (): Shell => ({ pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'enemy', penetration: 500, damage: 30, caliber: 40, age: 0 });

describe('blanket sim', () => {
  it('a tank without one cannot throw, and starts off', async () => {
    const { t } = await setup(scoutPreset());
    expect(t.blanketState()).toBe('off');
    expect(t.throwBlanket()).toBe(false);
    expect(t.blanketState()).toBe('off');
  });

  it('deploying takes 3 s standing still, then it is on', async () => {
    const { w, t } = await setup();
    expect(t.throwBlanket()).toBe(true);
    expect(t.blanketState()).toBe('deploying');
    expect(t.throwBlanket()).toBe(false);
    run(w, BLANKET.DEPLOY - 0.2);
    expect(t.blanketState()).toBe('deploying');
    run(w, 0.4);
    expect(t.blanketState()).toBe('on');
    expect(t.throwBlanket()).toBe(false);
  });

  it('deploy fails while moving', async () => {
    const { w, t } = await setup();
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 3);
    expect(t.motion()).toBeGreaterThanOrEqual(CONCEALMENT.STILL_SPEED);
    expect(t.throwBlanket()).toBe(false);
    expect(t.blanketState()).toBe('off');
  });

  it('a drive key during deploying cancels it and the tank moves', async () => {
    const { w, t } = await setup();
    t.throwBlanket();
    run(w, 1);
    expect(t.blanketState()).toBe('deploying');
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 0.1);
    expect(t.blanketState()).toBe('off');
    run(w, 3);
    expect(t.motion()).toBeGreaterThan(1);
    expect(t.blanketState()).toBe('off');
  });

  it('while deploying and untouched the tank does not drive on tiny input', async () => {
    const { w, t } = await setup();
    t.throwBlanket();
    t.setInput({ throttle: 0.04, steer: 0 });
    run(w, 2);
    expect(t.blanketState()).toBe('deploying');
    expect(t.motion()).toBeLessThan(CONCEALMENT.STILL_SPEED);
  });

  it('driving takes it off and it can be thrown again', async () => {
    const { w, t } = await covered();
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 0.1);
    expect(t.blanketState()).toBe('off');
    run(w, 2);
    t.setInput({ throttle: 0, steer: 0 });
    run(w, 6);
    expect(t.throwBlanket()).toBe(true);
    run(w, BLANKET.DEPLOY + 0.2);
    expect(t.blanketState()).toBe('on');
  });

  it('firing the cannon takes it off', async () => {
    const { w, t } = await covered();
    expect(fire(t)).toBe(true);
    expect(t.blanketState()).toBe('off');
    run(w, 1);
    expect(t.blanketState()).toBe('off');
  });

  it('MG fire also removes it', async () => {
    const d = leePreset();
    d.blanket = true;
    d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 2000 });
    const cupola = d.parts.find((p) => p.kind === 'cupola');
    expect(cupola).toBeTruthy();
    if (cupola?.kind === 'cupola') cupola.mg = { kind: 'mg', caliber: 7.62, length: 60, mantlet: 10 } as Gun;
    const { w, t } = await covered(d);
    for (let i = 0; i < 60 && t.blanketState() === 'on'; i++) {
      t.fireMgs(true);
      w.stepCombat(DT);
    }
    expect(w.bullets.length).toBeGreaterThan(0);
    expect(t.blanketState()).toBe('off');
  });

  it('a shell hit loses it for the fight and BLANKET_ID is in knocked', async () => {
    const { w, t } = await covered();
    const ev = resolveHit(t, t.toWorld([0, 1, 20]), t.toWorld([0, 1, -1]), shell(), () => 0.99);
    expect(ev).not.toBeNull();
    expect(t.blanketState()).toBe('lost');
    expect(t.damage.knocked).toContain(BLANKET_ID);
    expect(ev!.knocked).toContain(BLANKET_ID);
    run(w, 10);
    expect(t.blanketState()).toBe('lost');
    expect(t.throwBlanket()).toBe(false);
  });

  it('a hit while deploying or off also loses it', async () => {
    const { t } = await setup();
    resolveHit(t, t.toWorld([0, 1, 20]), t.toWorld([0, 1, -1]), shell(), () => 0.99);
    expect(t.blanketState()).toBe('lost');
  });

  it('own view is narrowed and turret traverse halved while on', async () => {
    const before = await setup();
    const widest = (t: SimTank): number => Math.max(...t.eyes(false).map((e) => e.view.range));
    const bareRange = widest(before.t);
    const bareEyes = before.t.eyes(false).map((e) => e.view.elevation);
    const on = await covered();
    expect(widest(on.t)).toBeLessThan(bareRange);
    expect(on.t.eyes(false).map((e) => e.view.elevation).every((el, i) => el < bareEyes[i])).toBe(true);
    // Turret: same aim, same time, half the traverse.
    const turned = async (throwIt: boolean): Promise<number> => {
      const s = await setup();
      if (throwIt) {
        s.t.throwBlanket();
        run(s.w, BLANKET.DEPLOY + 0.2);
      }
      const at: V3 = s.t.toWorld([-100, 1.5, -10]);
      s.t.aimAt(at);
      const start = s.t.turretYaw;
      for (let i = 0; i < 30; i++) {
        s.w.step(DT);
        s.w.stepCombat(DT);
      }
      return Math.abs(s.t.turretYaw - start);
    };
    const [free, held] = [await turned(false), await turned(true)];
    expect(free).toBeGreaterThan(0.1);
    expect(held).toBeCloseTo(free * BLANKET.TRAVERSE, 2);
  });

  it('an enemy at 0.8 of its all-round range sees an uncovered tank but not a blanketed one', async () => {
    const w = await createWorld();
    const t = w.spawnOnGround(blanketed(), [0, 0, 0], 'player');
    const e = w.spawnOnGround(scoutPreset(), [0, 0, 100], 'enemy', Math.PI);
    const range = Math.max(...e.eyes(true).filter((x) => x.view.azimuth >= 2 * Math.PI - 1e-6).map((x) => x.view.range));
    // Find a bearing with a clear line (the ground rolls) and put the enemy there.
    let found = false;
    for (let k = 0; k < 16 && !found; k++) {
      const a = (k / 16) * Math.PI * 2;
      const at: V3 = [Math.sin(a) * range * 0.8, 0, Math.cos(a) * range * 0.8];
      e.setPose([at[0], w.terrain.heightAt(at[0], at[2]) + 0.6, at[2]], [0, 0, 0, 1]);
      run(w, 1);
      found = e.wouldSee(t, true);
    }
    expect(found).toBe(true);
    t.throwBlanket();
    run(w, BLANKET.DEPLOY + 0.2);
    expect(t.blanketState()).toBe('on');
    expect(e.wouldSee(t, true)).toBe(false);
  });

  it('amount under an on blanket is within 0..1 and enough for ambush', async () => {
    const { w, t } = await covered();
    const c = w.concealment(t);
    expect(c.amount).toBeGreaterThanOrEqual(0.2);
    expect(c.amount).toBeLessThanOrEqual(1);
    expect(c.still).toBe(1);
  });

  it('ambush applies to the first shot from an on blanket and the blanket comes off after it', async () => {
    const { w, t } = await covered();
    expect(fire(t)).toBe(true);
    expect(w.shells[0].ambush).toBe(true);
    expect(t.blanketState()).toBe('off');
  });
});

describe('enemy sentry', () => {
  it('constants', () => {
    expect(AI.BLANKET_AFTER).toBe(8);
    expect(AI.SENTRY_UNCOVER).toBe(150);
  });

  async function sentry(playerAt: number) {
    const w = await createWorld();
    const enemy = w.spawnOnGround(blanketed(), [0, 0, 0], 'enemy');
    const player = w.spawnOnGround(scoutPreset(), [0, 0, playerAt], 'player', Math.PI);
    run(w, 1);
    const ctl = new EnemyController(enemy, () => player, { reaction: 0.2, rng: () => 0.5 });
    const go = (secs: number): void => {
      for (let i = 0; i < Math.round(secs / DT); i++) {
        ctl.update(DT);
        w.step(DT);
        w.stepCombat(DT);
      }
    };
    return { w, enemy, player, go };
  }

  it('stays put under a blanket and uncovers when the player comes within 150 m or is seen', async () => {
    const { enemy, player, go } = await sentry(2500);
    go(AI.BLANKET_AFTER - 2);
    expect(enemy.blanketState()).toBe('off');
    go(15);
    expect(enemy.blanketState()).toBe('on');
    const held = enemy.pose().pos;
    go(5);
    expect(enemy.blanketState()).toBe('on');
    const now = enemy.pose().pos;
    expect(Math.hypot(now[0] - held[0], now[2] - held[2])).toBeLessThan(0.5);
    // The player comes within 150 m.
    player.setPose([0, 0.6, 120], [0, 1, 0, 0]);
    go(6);
    expect(enemy.blanketState()).not.toBe('on');
  });

  it('a plain enemy never throws one', async () => {
    const w = await createWorld();
    const enemy = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'enemy');
    const player = w.spawnOnGround(scoutPreset(), [0, 0, 2500], 'player', Math.PI);
    const ctl = new EnemyController(enemy, () => player, { rng: () => 0.5 });
    for (let i = 0; i < 60 * 20; i++) {
      ctl.update(DT);
      w.step(DT);
    }
    expect(enemy.blanketState()).toBe('off');
  });
});
