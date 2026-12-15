import { describe, expect, it } from 'vitest';
import { fromTurretChain, resolveHit, stepGuns, type Shell } from '../../src/sim/combat';
import { centreOfMass, createWorld, SimTank, SimWorld } from '../../src/sim/world';
import { boundsOf, hullSolids, turretSolidById } from '../../src/tank/geometry';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { computeStats, turretTurnRate } from '../../src/tank/design';
import { turretOriginOf } from '../../src/tank/turrets';
import type { Design, V3 } from '../../src/tank/types';

const H = 1 / 60;

/** Two turrets on the hull deck, the second one heavy and further back. */
function twins(): Design {
  const d = scoutPreset();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: null, ringZ: -1, armor: { front: 300, side: 300, rear: 300, top: 300 } }];
  return d;
}
/** The lee with a second turret standing on the first one's roof, offset forward. */
function stacked(): Design {
  const d = leePreset();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringZ: 0.3, ringRadius: 0.4 }];
  return d;
}
async function spawn(d: Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], 'player');
  for (let i = 0; i < 120; i++) w.step(H);
  return { w, t };
}
const rollOut = (t: SimTank, n: number): void => {
  for (let i = 0; i < n; i++) stepGuns(t, H);
};

describe('turret yaw per turret', () => {
  it('turns each turret toward the target at its own rate', async () => {
    const d = twins();
    const { t } = await spawn(d);
    t.aimAt(t.toWorld([30, 1, 0])); // 90 degrees to the right: neither arrives in one step
    rollOut(t, 1);
    expect(t.turretYaws.t1).toBeCloseTo(turretTurnRate(d, 't1') * H, 6);
    expect(t.turretYaws.t2).toBeCloseTo(turretTurnRate(d, 't2') * H, 6);
  });

  it('turns a heavier turret more slowly', async () => {
    const d = twins();
    expect(turretTurnRate(d, 't2')).toBeLessThan(turretTurnRate(d, 't1'));
    const { t } = await spawn(d);
    t.aimAt(t.toWorld([30, 1, 0]));
    rollOut(t, 20);
    expect(t.turretYaws.t2).toBeLessThan(t.turretYaws.t1);
  });

  it("composes a stacked turret's bearing from its parent's", async () => {
    const { t } = await spawn(stacked());
    t.turretYaws.t1 = 0.5;
    t.turretYaws.t2 = 0.3;
    expect(t.turretWorldYaw('t1')).toBeCloseTo(0.5);
    expect(t.turretWorldYaw('t2')).toBeCloseTo(0.8);
  });

  it('settles a stacked turret on the target with its own yaw relative to the parent', async () => {
    const { t } = await spawn(stacked());
    t.turretYaws.t1 = 0.5;
    t.aimAt(t.toWorld([0, 1, 40]));
    for (let i = 0; i < 400; i++) stepGuns(t, H);
    expect(t.turretWorldYaw('t1')).toBeCloseTo(0, 1);
    expect(t.turretWorldYaw('t2')).toBeCloseTo(0, 1);
    expect(t.turretYaws.t2).toBeCloseTo(t.turretWorldYaw('t2') - t.turretWorldYaw('t1'), 6);
  });

  it('keeps turretYaw as the first turret yaw', async () => {
    const { t } = await spawn(twins());
    t.turretYaw = 0.4;
    expect(t.turretYaws.t1).toBe(0.4);
  });
});

describe('fire all', () => {
  it('fires every loaded turret gun on one call and reloads them separately', async () => {
    const { w, t } = await spawn(twins());
    const ammo = t.ammo;
    expect(t.fireTurrets()).toBe(true);
    expect(w.shells.length).toBe(2);
    expect(t.ammo).toBe(ammo - 2);
    const [g1, g2] = ['t1', 't2'].map((id) => t.guns.find((g) => g.slot === id)!);
    expect(g1.reload).toBeGreaterThan(0);
    g2.reload = 0;
    g1.reload = 5;
    expect(t.fireTurrets()).toBe(true);
    expect(w.shells.length).toBe(3);
    expect(t.fireTurrets()).toBe(false);
  });
});

describe('shells through the turret chain', () => {
  const shell: Shell = { pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'enemy', penetration: 400, damage: 100, caliber: 75, age: 0 };

  it('reports the child turret when its solid is struck', async () => {
    const d = stacked();
    const { t } = await spawn(d);
    t.turretYaws.t1 = Math.PI / 2;
    // The child's ring centre in the hull frame once the parent has turned.
    const origin = fromTurretChain(t, 't2', [0, 0, 0]);
    const top = boundsOf([turretSolidById(d, 't2')!])!.max[1];
    const from = t.toWorld([origin[0], origin[1] + top + 1.5, origin[2]]);
    const to = t.toWorld([origin[0], origin[1] + top - 0.2, origin[2]]);
    const hit = resolveHit(t, from, to, shell, () => 0.5);
    expect(hit).not.toBeNull();
    expect(hit!.turret).toBe('t2');
  });

  it('reports the parent turret when only it is struck', async () => {
    const d = stacked();
    const { t } = await spawn(d);
    const o = turretOriginOf(d, 't1');
    // Side on at ring height: below the child, which stands on the parent's roof.
    const from = t.toWorld([o[0] + 3, o[1] + 0.2, o[2]]);
    const to = t.toWorld([o[0] - 0.2, o[1] + 0.2, o[2]]);
    const hit = resolveHit(t, from, to, shell, () => 0.5);
    expect(hit?.turret).toBe('t1');
  });
});

describe('mass centre', () => {
  it('moves back when a heavy second turret is added behind', () => {
    const one = scoutPreset();
    const two = twins();
    const a = centreOfMass(one, hullSolids(one), computeStats(one));
    const b = centreOfMass(two, hullSolids(two), computeStats(two));
    expect(b[2]).toBeLessThan(a[2]);
  });
});

describe('bad input', () => {
  it('does not throw for an unknown turret id or no turret at all', async () => {
    const d = twins();
    const { t } = await spawn(d);
    expect(t.fire('nope')).toBe(false);
    expect(t.muzzle('nope')).toBeNull();
    expect(t.turretWorldYaw('nope')).toBe(0);
    expect(() => fromTurretChain(t, 'nope', [1, 2, 3])).not.toThrow();
    const bare = scoutPreset();
    bare.turrets = [];
    const { t: u } = await spawn(bare);
    u.aimAt(u.toWorld([5, 1, 20]));
    expect(() => rollOut(u, 5)).not.toThrow();
    expect(u.fireTurrets()).toBe(false);
    expect(u.turretYaw).toBe(0);
  });
});
