import { describe, it, expect } from 'vitest';
import { createWorld, SimWorld, SimTank } from '../src/sim/world';
import type { HitEvent } from '../src/sim/combat';
import { makeStarterDesign } from '../src/logic/design';
import type { TankDesign } from '../src/parts/types';

const DT = 1 / 60;

function tick(w: SimWorld, secs: number, hits: HitEvent[] = []): HitEvent[] {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    w.step(DT);
    hits.push(...w.stepCombat(DT));
  }
  return hits;
}

/** Shooter at the origin and an enemy 15 m ahead (its rear faces the shooter), both settled. */
async function duel(
  enemyDesign: TankDesign = makeStarterDesign(),
  shooterTeam: 'player' | 'enemy' = 'player',
  targetTeam: 'player' | 'enemy' = 'enemy',
): Promise<{ w: SimWorld; a: SimTank; b: SimTank }> {
  const w = await createWorld();
  const a = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], shooterTeam);
  const b = w.spawnTank(enemyDesign, [0, 0.5, 15], targetTeam);
  tick(w, 1);
  return { w, a, b };
}

function armorHighDesign(): TankDesign {
  const d = makeStarterDesign();
  d.parts.find((p) => p.uid === 'armor')!.pos = [1, 1, -1];
  return d;
}

describe('turret aiming', () => {
  it('turns toward a point at about turnRate and stops without overshoot', async () => {
    const { w, a } = await duel();
    const y0 = a.turretYaw;
    const h = a.headingYaw();
    a.aimAt([20, 1, 0]); // 90 degrees to the +x side
    const pv = a.turretPivotLocal();
    const target = Math.atan2(20 - a.pose().pos[0] - pv[0], 0 - a.pose().pos[2] - pv[2]) - h;
    tick(w, 0.5);
    expect(a.turretYaw - y0).toBeGreaterThan(1.5 * 0.5 - 0.05);
    expect(a.turretYaw - y0).toBeLessThan(1.5 * 0.5 + 0.05);
    tick(w, 2);
    expect(Math.abs(a.turretYaw - target)).toBeLessThan(0.02);
    expect(a.turretYaw).toBeLessThanOrEqual(target + 0.02);
  });

  it('takes the shortest way around', async () => {
    const { w, a } = await duel();
    a.aimAt([-20, 1, -1]); // almost straight behind, slightly to -x
    tick(w, 0.3);
    expect(a.turretYaw).toBeLessThan(0);
  });

  it('produces no NaN when aiming at the turret position or straight up', async () => {
    const { w, a } = await duel();
    const p = a.turretPivot();
    a.aimAt([...p]);
    tick(w, 0.2);
    a.aimAt([p[0], p[1] + 10, p[2]]);
    tick(w, 0.2);
    expect(Number.isFinite(a.turretYaw)).toBe(true);
    for (const m of a.muzzlePoses()) expect([...m.pos, ...m.dir].every(Number.isFinite)).toBe(true);
  });

  it('cannot aim or fire when the turret ring is destroyed', async () => {
    const { w, a } = await duel();
    a.state.destroyed.add('ring');
    a.removePart('ring');
    const y0 = a.turretYaw;
    a.aimAt([20, 1, 0]);
    tick(w, 1);
    expect(a.turretYaw).toBe(y0);
    expect(a.fire()).toBe(false);
  });
});

describe('firing', () => {
  it('respects reload', async () => {
    const { w, a } = await duel();
    expect(a.reloadRemaining()).toBe(0);
    expect(a.fire()).toBe(true);
    expect(a.fire()).toBe(false);
    expect(a.reloadRemaining()).toBeGreaterThan(1.1);
    tick(w, 1.0);
    expect(a.fire()).toBe(false);
    tick(w, 0.25);
    expect(a.reloadRemaining()).toBe(0);
    expect(a.fire()).toBe(true);
  });

  it('muzzle poses: one per surviving gun, pointing forward', async () => {
    const { a } = await duel();
    const m = a.muzzlePoses();
    expect(m).toHaveLength(1);
    expect(m[0].dir[2]).toBeGreaterThan(0.99);
  });

  it('a destroyed gun cannot fire', async () => {
    const { a } = await duel();
    a.state.destroyed.add('gun');
    a.removePart('gun');
    expect(a.muzzlePoses()).toHaveLength(0);
    expect(a.fire()).toBe(false);
  });

  it('shells that miss are removed', async () => {
    const { w, a } = await duel();
    a.aimAt([0, 5, -50]);
    tick(w, 3);
    expect(a.fire()).toBe(true);
    expect(w.shells.length).toBe(1);
    tick(w, 6);
    expect(w.shells.length).toBe(0);
  });
});

describe('hits', () => {
  it('a shell hits the enemy, reducing a part hp by the gun damage', async () => {
    const { w, a, b } = await duel();
    const before = { ...b.state.hp };
    expect(a.fire()).toBe(true);
    const hits = tick(w, 1);
    expect(hits).toHaveLength(1);
    const h = hits[0];
    expect(h.shooter).toBe(a.uid);
    expect(h.target).toBe(b.uid);
    expect(h.damage).toBe(20);
    expect(b.state.hp[h.partUid]).toBe(before[h.partUid] - 20);
    expect(w.shells).toHaveLength(0);
  });

  it('a fast shell does not tunnel through the armor plate', async () => {
    const { w, a, b } = await duel(armorHighDesign());
    expect(a.fire()).toBe(true);
    const hits = tick(w, 1);
    expect(hits).toHaveLength(1);
    expect(hits[0].partUid).toBe('armor');
    expect(b.state.hp.armor).toBe(380);
  });

  it('a destroyed part loses its collider and is passed through', async () => {
    const { w, a, b } = await duel(armorHighDesign());
    b.state.hp.armor = 30;
    const colliders = () => w.rapier.colliders.len();
    const n0 = colliders();
    a.fire();
    const first = tick(w, 1);
    expect(first[0].partUid).toBe('armor');
    expect(first[0].destroyed).toBe(false);
    tick(w, 1);
    a.fire();
    const second = tick(w, 1);
    expect(second[0]).toMatchObject({ partUid: 'armor', destroyed: true });
    expect(b.state.destroyed.has('armor')).toBe(true);
    expect(colliders()).toBe(n0 - 1);
    tick(w, 1.5);
    a.fire();
    const third = tick(w, 1);
    expect(third.filter((e) => e.partUid === 'armor')).toHaveLength(0);
    expect(third).toHaveLength(1); // passes through to a part behind
    expect(b.state.hp.armor).toBe(0);
  });

  it('does not damage same-team tanks', async () => {
    const { w, a, b } = await duel(makeStarterDesign(), 'player', 'player');
    const before = JSON.stringify(b.state.hp);
    a.fire();
    const hits = tick(w, 1);
    expect(hits).toHaveLength(0);
    expect(JSON.stringify(b.state.hp)).toBe(before);
  });

  it('never hits the shooter with its own shell', async () => {
    const { w, a } = await duel();
    const before = JSON.stringify(a.state.hp);
    a.aimAt([0, 5, -50]);
    tick(w, 3);
    a.fire();
    const hits = tick(w, 7);
    expect(hits).toHaveLength(0);
    expect(JSON.stringify(a.state.hp)).toBe(before);
  });
});
