import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/harness2';
import type { HitEvent, Shell } from '../../src/sim/combat';
import { EnemyController } from '../../src/sim/enemyController';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { SMOKE_SPECS } from '../../src/tank/camo';
import { AI, wantsSmoke } from '../../src/tank/ai';
import { LEVELS } from '../../src/tank/levels';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import { SMOKE } from '../../src/tank/smoke';
import type { Design, SmokeType, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const armed = (smoke: SmokeType, d: Design = scoutPreset()): Design => ({ ...d, smoke });
const run = (w: SimWorld, secs: number, ctls: EnemyController[] = [], each?: () => void): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) {
    for (const c of ctls) c.update(DT);
    w.step(DT);
    w.stepCombat(DT);
    each?.();
  }
};

async function duel(mine: Design = armed('light'), theirs: Design = scoutPreset()) {
  const w = await createWorld();
  w.rng = mulberry32(1);
  const a = w.spawnOnGround(mine, [0, 0, 0], 'player');
  const b = w.spawnOnGround(theirs, [0, 0, 150], 'enemy', Math.PI);
  run(w, 0.5);
  return { w, a, b };
}
const looks = (w: SimWorld, a: SimTank, b: SimTank): boolean => {
  w.look(a);
  return w.sees(a, b);
};

describe('smoke in the sim', () => {
  it('two or three salvos a fight by launcher type, none without launchers', async () => {
    for (const type of ['none', 'light', 'heavy'] as const) {
      const { w, a } = await duel(armed(type));
      let fired = 0;
      for (let i = 0; i < 6; i++) {
        if (a.fireSmoke()) fired++;
        run(w, SMOKE.COOLDOWN + 0.1);
      }
      expect(fired).toBe(SMOKE_SPECS[type].salvos);
      expect(a.smokeLeft).toBe(0);
    }
  });

  it('waits between salvos', async () => {
    const { w, a } = await duel();
    expect(a.fireSmoke()).toBe(true);
    expect(a.fireSmoke()).toBe(false);
    expect(a.smokeCooldown).toBeCloseTo(SMOKE.COOLDOWN);
    run(w, SMOKE.COOLDOWN - 0.5);
    expect(a.fireSmoke()).toBe(false);
    run(w, 0.6);
    expect(a.fireSmoke()).toBe(true);
  });

  it('lays the cloud ahead of the turret, where it stays', async () => {
    const { w, a } = await duel();
    a.turretYaw = Math.PI / 2;
    a.fireSmoke();
    const [x, , z] = w.smoke[0].pos;
    expect(x - a.pose().pos[0]).toBeCloseTo(SMOKE.DISTANCE, 0);
    expect(z - a.pose().pos[2]).toBeCloseTo(0, 0);
    const before = [...w.smoke[0].pos];
    a.turretYaw = 0;
    run(w, 1);
    expect(w.smoke[0].pos).toEqual(before);
  });

  it('uses the hull heading without a turret', async () => {
    const { w, a } = await duel(armed('light', casematePreset()));
    a.fireSmoke();
    expect(w.smoke[0].pos[2] - a.pose().pos[2]).toBeCloseTo(SMOKE.DISTANCE, 0);
  });

  it('is not fired by a destroyed tank', async () => {
    const { w, a } = await duel();
    a.damage.exploded = true;
    expect(a.fireSmoke()).toBe(false);
    expect(w.smoke).toHaveLength(0);
  });

  it('blocks sight both ways for about 15 s, muzzle flashes included', async () => {
    const { w, a, b } = await duel();
    expect(looks(w, a, b)).toBe(true);
    expect(looks(w, b, a)).toBe(true);
    a.fireSmoke();
    run(w, 2);
    expect(w.sees(a, b)).toBe(false);
    expect(w.sees(b, a)).toBe(false);
    expect(a.wouldSee(b, true)).toBe(false);
    b.fire('t1');
    w.shells = [];
    expect(looks(w, a, b)).toBe(false);
    run(w, SMOKE.LIFE - 3);
    expect(looks(w, a, b)).toBe(false);
    run(w, 1.5);
    expect(w.smoke).toHaveLength(0);
    expect(looks(w, a, b)).toBe(true);
  });

  it('does not stop shells', async () => {
    const { w, a, b } = await duel();
    a.aimAt(b.toWorld([0, 0.8, 0]));
    run(w, 2);
    a.fireSmoke();
    run(w, 2);
    expect(w.sees(a, b)).toBe(false);
    const hits: HitEvent[] = [];
    w.onHit = (e) => hits.push(e);
    expect(a.fire('t1')).toBe(true);
    run(w, 1);
    expect(hits.map((e) => e.target)).toContain(b.uid);
  });

  it('notes when a tank was last hit', async () => {
    const { w, a, b } = await duel();
    expect(b.sinceHit()).toBe(Infinity);
    a.aimAt(b.toWorld([0, 0.8, 0]));
    run(w, 2);
    b.ammo = 0;
    a.fire('t1');
    run(w, 1);
    expect(b.sinceHit()).toBeLessThan(1);
    expect(a.sinceHit()).toBe(Infinity);
  });
});

describe('when the AI wants smoke', () => {
  const base = { salvos: 2, cooldown: 0, sinceHit: 1, reaction: 0.5, loaded: false, offThreat: 0 as number | null };
  it('when it has just been hit and has nothing loaded', () => expect(wantsSmoke(base)).toBe(true));
  it.each([
    ['no salvos', { salvos: 0 }],
    ['cooling down', { cooldown: 2 }],
    ['a shot ready to go', { loaded: true }],
    ['not hit', { sinceHit: Infinity }],
    ['hit long ago', { sinceHit: AI.SMOKE_HIT_MEMORY + 1 }],
    ['not yet reacted', { sinceHit: 0.2 }],
    ['no idea where the enemy is', { offThreat: null }],
    ['launchers pointing the wrong way', { offThreat: AI.SMOKE_ARC + 0.1 }],
  ])('not with %s', (_name, over) => expect(wantsSmoke({ ...base, ...over })).toBe(false));
});

describe('enemies and smoke', () => {
  /** An armed enemy facing a player 150 m off who is not shooting back. */
  async function enemy(smoke: SmokeType = 'light') {
    const w = await createWorld();
    w.rng = mulberry32(1);
    const e = w.spawnOnGround(armed(smoke), [0, 0, 150], 'enemy', Math.PI);
    const p = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    p.ammo = 30;
    const ctl = new EnemyController(e, () => p, { reaction: 0.3, rng: mulberry32(2), inaccuracy: 60 });
    /** A shell of the player's that does no harm strikes the enemy. */
    const strike = (): void => {
      const at = e.toWorld([0, 0.6, 0]);
      const s: Shell = { pos: [at[0], at[1], at[2] - 6], vel: [0, 0, 600], owner: p.uid, team: 'player', penetration: 1, damage: 0, caliber: 20, age: 0 };
      w.shells.push(s);
    };
    return { w, e, p, ctl, strike };
  }

  it('lays smoke once hit and reloading, then backs off behind it', async () => {
    const { w, e, p, ctl, strike } = await enemy();
    run(w, 1, [ctl]);
    expect(w.smoke).toHaveLength(0);
    for (const g of e.guns) g.reload = 3;
    strike();
    run(w, 1, [ctl]);
    expect(w.smoke).toHaveLength(1);
    expect(e.smokeLeft).toBe(1);
    run(w, 1, [ctl]);
    expect(w.sees(e, p)).toBe(false);
    const from = e.pose().pos[2];
    run(w, 3, [ctl]);
    expect(e.pose().pos[2]).toBeGreaterThan(from + 2); // away from the player
  });

  it('neither sees, aims at nor fires on a player behind smoke', async () => {
    const { w, e, p, ctl } = await enemy('none');
    for (const g of e.guns) g.reload = 1.5; // nothing to shoot with yet
    run(w, 0.5, [ctl]);
    p.fireSmoke = () => false;
    const at = p.pose().pos;
    w.smoke.push({ id: 99, pos: [at[0], 1.5, at[2] + 20], age: 0, radius: SMOKE.RADIUS, life: SMOKE.LIFE });
    run(w, 0.5, [ctl]);
    const rounds = e.ammo;
    run(w, 6, [ctl]);
    expect(w.sees(e, p)).toBe(false);
    expect(w.blocked(e.muzzle('t1')!.pos, p.toWorld([0, 0.8, 0]))).toBe(true);
    expect(e.ammo).toBe(rounds);
  });

  it('keeps its smoke while untouched', async () => {
    const { w, ctl } = await enemy();
    run(w, 6, [ctl]);
    expect(w.smoke).toHaveLength(0);
  });

  it('without launchers lays none', async () => {
    const { w, e, ctl, strike } = await enemy('none');
    run(w, 1, [ctl]);
    for (const g of e.guns) g.reload = 3;
    strike();
    run(w, 2, [ctl]);
    expect(w.smoke).toHaveLength(0);
  });

  it('are given light launchers in levels 2 and 3, a few of them', () => {
    const fitted = LEVELS.map((l) => l.enemies.map((e) => e.design.smoke));
    expect(fitted).toEqual([['none'], ['none', 'light'], ['light', 'none', 'none']]);
  });
});
