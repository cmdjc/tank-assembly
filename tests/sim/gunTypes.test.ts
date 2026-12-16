import { describe, it, expect } from 'vitest';
import type { HitEvent, Shell } from '../../src/sim/combat';
import { createWorld, SimTank, SimWorld } from '../../src/sim/world';
import { boundsOf } from '../../src/tank/geometry';
import { runningLayout } from '../../src/tank/running';
import { GUN_TYPES, gunSpec } from '../../src/tank/parts';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Gun, GunType, V3 } from '../../src/tank/types';

const DT = 1 / 60;

/** A scout whose turret gun has the given type; caliber and length are valid for every type used below. */
function withGun(type: GunType, caliber: number, length: number, rear?: number): Design {
  const d = structuredClone(scoutPreset());
  d.turrets[0].gun = { type, caliber, length, mantlet: 45 };
  if (rear !== undefined) d.hull.armor.rear = rear;
  return d;
}

async function spawn(d: Design, team: 'player' | 'enemy' = 'player'): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], team);
  for (let i = 0; i < 180; i++) w.step(DT);
  return { w, t };
}

/** The shell a real tank of this design fires (through fireGun). */
async function fired(d: Design): Promise<Shell> {
  const { w, t } = await spawn(d);
  expect(t.fire('t1')).toBe(true);
  return w.shells[0];
}

function shoot(w: SimWorld, t: SimTank, from: V3, dir: V3, extra: Partial<Shell>): HitEvent[] {
  const p = t.toWorld(from);
  const q = t.toWorld([from[0] + dir[0], from[1] + dir[1], from[2] + dir[2]]);
  w.shells.push({
    pos: p,
    vel: [(q[0] - p[0]) * 100, (q[1] - p[1]) * 100, (q[2] - p[2]) * 100],
    owner: 'shooter',
    team: 'player',
    penetration: 300,
    damage: 40,
    caliber: 75,
    age: 0,
    ...extra,
  });
  const hits: HitEvent[] = [];
  for (let i = 0; i < 60; i++) hits.push(...w.stepCombat(DT));
  return hits;
}

describe('gun types in the real sim', () => {
  it('a howitzer shell leaves slower than a cannon shell, a high-velocity faster', async () => {
    const speed = (s: Shell): number => Math.hypot(...s.vel);
    const cannon = speed(await fired(withGun('cannon', 100, 30)));
    const howitzer = speed(await fired(withGun('howitzer', 100, 30)));
    const cannon2 = speed(await fired(withGun('cannon', 60, 50)));
    const hv = speed(await fired(withGun('highVelocity', 60, 50)));
    expect(howitzer).toBeCloseTo(cannon * GUN_TYPES.howitzer.shellSpeed, 3);
    expect(howitzer).toBeLessThan(cannon);
    expect(hv).toBeGreaterThan(cannon2);
  });

  it('the autocannon is ready again sooner after firing, the howitzer later', async () => {
    const left = async (d: Design): Promise<number> => {
      const { t } = await spawn(d);
      t.fire('t1');
      return t.guns.find((g) => g.slot === 't1')!.reload;
    };
    const cannon = await left(withGun('cannon', 40, 30));
    const auto = await left(withGun('autocannon', 40, 30));
    const how = await left(withGun('howitzer', 100, 30));
    const cannon100 = await left(withGun('cannon', 100, 30));
    expect(auto).toBeLessThan(cannon);
    expect(how).toBeGreaterThan(cannon100);
  });

  it('a howitzer hit takes more track hp than the same cannon, the autocannon less', async () => {
    const lost = async (shooter: Design): Promise<number> => {
      const shell = await fired(shooter);
      const { w, t } = await spawn(scoutPreset(), 'enemy');
      const b = boundsOf(t.hullSolids)!;
      const l = runningLayout(t.design.running, b.min, b.max);
      const hits = shoot(w, t, [l.x + 5, b.min[1] + 0.2, l.roadZ[1]], [-1, 0, 0], { penetration: shell.penetration, damage: shell.damage, caliber: shell.caliber });
      expect(hits[0].result).toBe('track');
      return 100 - t.damage.tracks.left;
    };
    const cannon = await lost(withGun('cannon', 100, 30));
    const how = await lost(withGun('howitzer', 100, 30));
    const cannon40 = await lost(withGun('cannon', 40, 40));
    const auto = await lost(withGun('autocannon', 40, 40));
    expect(how).toBeGreaterThan(cannon);
    expect(auto).toBeLessThan(cannon40);
  });

  it('a shell a cannon pushes through the rear plate bounces off with the autocannon of the same caliber', async () => {
    const through = async (type: GunType): Promise<string> => {
      const shell = await fired(withGun(type, 40, 40));
      const { w, t } = await spawn(withGun('cannon', 40, 40, 40), 'enemy');
      return shoot(w, t, [0, 0.4, -6], [0, 0, 1], { penetration: shell.penetration, damage: shell.damage, caliber: shell.caliber })[0].result;
    };
    expect(await through('cannon')).toBe('penetrated');
    expect(await through('autocannon')).toBe('bounced');
  });

  it('a howitzer turret and an autocannon casemate reload independently', async () => {
    const d = structuredClone(casematePreset());
    const turret = structuredClone(scoutPreset().turrets[0]);
    d.turrets = [turret];
    turret.gun = { type: 'howitzer', caliber: 100, length: 30, mantlet: 45 } satisfies Gun;
    d.casemate!.gun = { type: 'autocannon', caliber: 40, length: 40, mantlet: 45 };
    const { t } = await spawn(d);
    const reload = (slot: string): number => t.guns.find((g) => g.slot === slot)!.reload;
    expect(t.fire('casemate')).toBe(true);
    expect(reload('casemate')).toBeCloseTo(gunSpec(d.casemate!.gun).reload, 6);
    expect(reload(turret.id)).toBe(0);
    expect(t.fire(turret.id)).toBe(true);
    expect(reload(turret.id)).toBeCloseTo(gunSpec(turret.gun).reload, 6);
  });
});
