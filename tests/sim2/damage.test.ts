import { describe, it, expect } from 'vitest';
import type { HitEvent, Shell } from '../../src/sim2/combat';
import { createWorld, SimTank, SimWorld } from '../../src/sim2/world';
import { runningLayout } from '../../src/tank/running';
import { boundsOf } from '../../src/tank/geometry';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, V3 } from '../../src/tank/types';

const DT = 1 / 60;

async function setup(d: Design = scoutPreset()): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], 'enemy');
  for (let i = 0; i < 180; i++) w.step(DT);
  return { w, t };
}

/** Fires a shell along `dir` (hull-local) from `from` (hull-local) and returns the hits. */
function shoot(
  w: SimWorld,
  t: SimTank,
  from: V3,
  dir: V3,
  extra: Partial<Shell> = {},
): HitEvent[] {
  const p = t.toWorld(from);
  const q = t.toWorld([from[0] + dir[0], from[1] + dir[1], from[2] + dir[2]]);
  const speed = 100;
  w.shells.push({
    pos: p,
    vel: [(q[0] - p[0]) * speed, (q[1] - p[1]) * speed, (q[2] - p[2]) * speed],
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

describe('hit resolution', () => {
  it('a shell into a track hits the track before the armor', async () => {
    const { w, t } = await setup();
    const b = boundsOf(t.hullSolids)!;
    const l = runningLayout(t.design.running, b.min, b.max);
    const hits = shoot(w, t, [l.x + 5, b.min[1] + 0.2, l.roadZ[1]], [-1, 0, 0], { damage: 80 });
    expect(hits).toHaveLength(1);
    expect(hits[0].result).toBe('track');
    expect(hits[0].damaged).toEqual(['Left track']);
    expect(t.mobility.leftTrack).toBe(true);
    shoot(w, t, [l.x + 5, b.min[1] + 0.2, l.roadZ[1]], [-1, 0, 0], { damage: 80 });
    expect(t.mobility.leftTrack).toBe(false);
    expect(t.mobility.rightTrack).toBe(true);
    expect(t.status().reasons).toContain('Left track destroyed');
  });

  it('the right track is a target too', async () => {
    const { w, t } = await setup();
    const b = boundsOf(t.hullSolids)!;
    const l = runningLayout(t.design.running, b.min, b.max);
    const hits = shoot(w, t, [-l.x - 5, b.min[1] + 0.2, l.roadZ[1]], [1, 0, 0]);
    expect(hits[0].damaged).toEqual(['Right track']);
  });

  it('a barrel hit disables the gun before the armor is touched', async () => {
    const { w, t } = await setup();
    const m = t.muzzle('turret')!;
    // Shoot down the barrel from the front: the muzzle end is crossed first.
    const start = t.toLocal([m.pos[0] + m.dir[0] * 5, m.pos[1] + m.dir[1] * 5, m.pos[2] + m.dir[2] * 5]);
    const local = t.toLocal([m.pos[0] + m.dir[0] * 4, m.pos[1] + m.dir[1] * 4, m.pos[2] + m.dir[2] * 4]);
    const dir: V3 = [local[0] - start[0], local[1] - start[1], local[2] - start[2]];
    const hits = shoot(w, t, start, dir, { damage: 50 });
    expect(hits[0].result).toBe('gun');
    expect(hits[0].damaged).toEqual(['Turret gun']);
    expect(t.guns[0].disabled).toBe(false);
    shoot(w, t, start, dir, { damage: 50 });
    expect(t.guns[0].disabled).toBe(true);
    expect(t.fire('turret')).toBe(false);
    expect(t.status().canFire.turret).toBe(false);
  });

  it('a rear shot through the engine immobilises the tank', async () => {
    const { w, t } = await setup();
    const hits = shoot(w, t, [0, 0.4, -6], [0, 0, 1], { damage: 90 });
    expect(hits[0].result).toBe('penetrated');
    expect(hits[0].damaged[0]).toBe('Engine');
    shoot(w, t, [0, 0.4, -6], [0, 0, 1], { damage: 90 });
    expect(t.mobility.engine).toBe(false);
    expect(t.status().reasons).toContain('Engine destroyed');
    t.setInput({ throttle: 1, steer: 0 });
    for (let i = 0; i < 120; i++) w.step(DT);
    expect(t.speed()).toBeLessThan(0.5);
  });

  it('a bounce reports no damage', async () => {
    const { w, t } = await setup();
    const hits = shoot(w, t, [0, 0.4, -6], [0, 0, 1], { penetration: 5 });
    expect(hits[0]).toMatchObject({ result: 'bounced', damaged: [], killed: false });
    expect(t.damage.internals.engine).toBe(100);
  });

  it('an ammo explosion kills the tank and the event says so', async () => {
    const { w, t } = await setup();
    w.rng = () => 0;
    expect(t.dead).toBe(false);
    const hits = shoot(w, t, [0, 0.35, -6], [0, 0, 1]);
    expect(hits[0].damaged).toContain('Ammo rack');
    expect(hits[0].killed).toBe(true);
    expect(t.dead).toBe(true);
    expect(t.fire('turret')).toBe(false);
  });

  it('no explosion when the roll is high', async () => {
    const { w, t } = await setup();
    w.rng = () => 0.99;
    const hits = shoot(w, t, [0, 0.35, -6], [0, 0, 1]);
    expect(hits[0].killed).toBe(false);
    expect(t.dead).toBe(false);
  });

  it('a holed fuel tank leaks until the tank stops, and the fight can still end', async () => {
    const { w, t } = await setup(casematePreset());
    w.rng = () => 0.99;
    shoot(w, t, [0.75, 0.45, -6], [0, 0, 1], { penetration: 400 });
    expect(t.damage.leaks.length).toBeGreaterThan(0);
    const before = t.fuel;
    for (let i = 0; i < 60; i++) w.stepCombat(DT);
    expect(t.fuel).toBeLessThan(before - 3);
    for (let i = 0; i < 60 * 120; i++) w.stepCombat(DT);
    expect(t.fuel).toBe(0);
    expect(t.status().canDrive).toBe(false);
    expect(t.status().reasons).toContain('Out of fuel');
    expect(t.dead).toBe(false); // can still shoot
    t.ammo = 0;
    expect(t.dead).toBe(true);
  });

  it('fire spreads damage to neighbours during stepCombat', async () => {
    const { w, t } = await setup();
    t.damage.fire = 3;
    t.damage.fireAt = 'fuel-left';
    for (let i = 0; i < 60 * 4; i++) w.stepCombat(DT);
    expect(t.damage.internals.ammo).toBeLessThan(100);
    expect(t.damage.fire).toBe(0);
  });

  it('fuel, ammo and guns read from the damage state', async () => {
    const { t } = await setup(casematePreset());
    t.damage.ammo = 7;
    expect(t.ammo).toBe(7);
    t.damage.guns.casemate = 0;
    expect(t.guns[0].disabled).toBe(true);
    t.damage.tracks.right = 0;
    expect(t.mobility.rightTrack).toBe(false);
  });
});
