import { describe, expect, it } from 'vitest';
import { alignGuns, GUN, resolveHit, type Shell } from '../../src/sim/combat';
import { centreOfMass, createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { computeStats, validate } from '../../src/tank/design';
import { boundsOf, hullSolids } from '../../src/tank/geometry';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { sponsonSlot } from '../../src/tank/turrets';
import type { Design, Sponson, V3 } from '../../src/tank/types';

const H = 1 / 60;
const ARC = 90 * (Math.PI / 180);

const sponson = (side: 'left' | 'right', patch: Partial<Sponson> = {}): Sponson => ({
  side,
  z: 0,
  y: 0.9,
  bulge: 0.5,
  gun: { type: 'cannon', caliber: 57, length: 30, mantlet: 20 },
  armor: 12,
  ...patch,
});
const withSponsons = (...s: Sponson[]): Design => ({ ...leePreset(), sponsons: s });

async function spawn(d: Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], 'player');
  for (let i = 0; i < 120; i++) w.step(H);
  return { w, t };
}
const gunOf = (t: SimTank, slot: string) => t.guns.find((g) => g.slot === slot)!;
const aimLocal = (t: SimTank, p: V3, h: number | null = null): void => {
  t.aimAt(t.toWorld(p));
  alignGuns(t, h);
};
const shell = (): Shell => ({ pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'enemy', penetration: 100, damage: 50, caliber: 50, age: 0 });

describe('sponson guns in the sim', () => {
  it('creates one gun per sponson at the outer face, resting sideways', async () => {
    const d = withSponsons(sponson('left'), sponson('right'));
    const { t } = await spawn(d);
    const [l, r] = [gunOf(t, sponsonSlot('left')), gunOf(t, sponsonSlot('right'))];
    const hullHalf = boundsOf(hullSolids(d))!.max[0];
    expect(l.mount[0]).toBeGreaterThan(hullHalf - 0.3 + 0.5);
    expect(r.mount[0]).toBeCloseTo(-l.mount[0], 6);
    expect(l.mount[1]).toBeCloseTo(0.9);
    expect(l.yaw).toBeCloseTo(Math.PI / 2);
    expect(r.yaw).toBeCloseTo(-Math.PI / 2);
  });

  it('a left sponson aims at a target to the left within its arc', async () => {
    const { t } = await spawn(withSponsons(sponson('left'), sponson('right')));
    const g = gunOf(t, 'sponson-left');
    aimLocal(t, [30, 1, 6]);
    const want = Math.atan2(30 - g.mount[0], 6 - g.mount[2]);
    expect(Math.abs(want - Math.PI / 2)).toBeLessThan(ARC);
    expect(g.yaw).toBeCloseTo(want, 6);
  });

  it('traverses at the casemate rate', async () => {
    const { t } = await spawn(withSponsons(sponson('left')));
    const g = gunOf(t, 'sponson-left');
    aimLocal(t, [30, 1, 12], H);
    expect(Math.PI / 2 - g.yaw).toBeCloseTo(GUN.CASEMATE_RATE * H, 6); // turns toward the bow
  });

  it('target outside the arc: yaw clamps to the arc edge and the other guns still fire', async () => {
    const { t, w } = await spawn(withSponsons(sponson('left'), sponson('right')));
    expect(() => aimLocal(t, [0, 1, 40])).not.toThrow();
    expect(gunOf(t, 'sponson-left').yaw).toBeCloseTo(Math.PI / 2 - ARC, 6);
    expect(gunOf(t, 'sponson-right').yaw).toBeCloseTo(-Math.PI / 2 + ARC, 6);
    expect(gunOf(t, 't1').yaw).toBeCloseTo(0, 3);
    expect(t.fireTurrets()).toBe(true);
    expect(w.shells.length).toBeGreaterThan(0);
  });

  it('nothing throws for a target directly ahead or behind and the yaw stays in the arc', async () => {
    const { t } = await spawn(withSponsons(sponson('left'), sponson('right')));
    for (const p of [[0, 1, 40], [0, 1, -40], [0.001, 1, 0.001]] as V3[]) {
      expect(() => aimLocal(t, p)).not.toThrow();
      for (const [slot, rest] of [['sponson-left', Math.PI / 2], ['sponson-right', -Math.PI / 2]] as const) {
        const y = gunOf(t, slot).yaw;
        expect(Number.isFinite(y)).toBe(true);
        expect(Math.abs(y - rest)).toBeLessThanOrEqual(ARC + 1e-9);
      }
    }
  });

  it('swings 180 degrees in total: dead ahead and dead astern are both reachable', async () => {
    expect(GUN.SPONSON_ARC).toBeCloseTo(Math.PI / 2, 9);
    const { t } = await spawn(withSponsons(sponson('left'), sponson('right')));
    aimLocal(t, [0, 1, 60]);
    expect(gunOf(t, 'sponson-left').yaw).toBeCloseTo(0, 2);
    expect(gunOf(t, 'sponson-right').yaw).toBeCloseTo(0, 2);
    aimLocal(t, [0, 1, -60]);
    expect(Math.abs(gunOf(t, 'sponson-left').yaw)).toBeCloseTo(Math.PI, 2);
    expect(Math.abs(gunOf(t, 'sponson-right').yaw)).toBeCloseTo(Math.PI, 2);
    expect(gunOf(t, 'sponson-left').yaw).toBeGreaterThan(0);
    expect(gunOf(t, 'sponson-right').yaw).toBeLessThan(0);
  });

  it('a target astern on the near side is not clamped short of straight astern', async () => {
    const { t } = await spawn(withSponsons(sponson('left'), sponson('right')));
    const g = gunOf(t, 'sponson-left');
    aimLocal(t, [20, 1, -20]); // 135 degrees: inside the arc
    expect(g.yaw).toBeCloseTo(Math.atan2(20 - g.mount[0], -20 - g.mount[2]), 6);
    expect(g.yaw).toBeGreaterThan(Math.PI / 2 + 0.5);
  });

  it('yaw never leaves rest +- 90 degrees and never flips sides, sweeping a full circle of targets', async () => {
    const { t } = await spawn(withSponsons(sponson('left'), sponson('right')));
    for (let a = 0; a < 360; a += 5) {
      const r = (a * Math.PI) / 180;
      aimLocal(t, [60 * Math.sin(r), 1, 60 * Math.cos(r)]);
      const [l, rt] = [gunOf(t, 'sponson-left').yaw, gunOf(t, 'sponson-right').yaw];
      expect(l).toBeGreaterThanOrEqual(-1e-9);
      expect(l).toBeLessThanOrEqual(Math.PI + 1e-9);
      expect(rt).toBeLessThanOrEqual(1e-9);
      expect(rt).toBeGreaterThanOrEqual(-Math.PI - 1e-9);
    }
  });

  it('the hull gun input fires the hull gun and both sponsons, but left click (turrets) does not', async () => {
    const { t, w } = await spawn(withSponsons(sponson('left'), sponson('right')));
    const ammo = t.ammo;
    expect(t.fireTurrets()).toBe(true);
    expect(w.shells).toHaveLength(1);
    expect(t.fireHull()).toBe(true);
    expect(w.shells).toHaveLength(4);
    expect(t.ammo).toBe(ammo - 4);
    expect(gunOf(t, 'sponson-left').reload).toBeGreaterThan(0);
    expect(gunOf(t, 'sponson-right').reload).toBeGreaterThan(0);
    expect(t.fireHull()).toBe(false); // all reloading
  });

  it('the second sponson still fires when the first is destroyed', async () => {
    const { t, w } = await spawn(withSponsons(sponson('left'), sponson('right')));
    t.damage.guns['sponson-left'] = 0;
    expect(t.fireHull()).toBe(true);
    expect(w.shells).toHaveLength(2); // casemate + right sponson
    expect(t.status().canFire['sponson-left']).toBe(false);
    expect(t.status().canFire['sponson-right']).toBe(true);
  });

  it('works with a single right sponson', async () => {
    const d = withSponsons(sponson('right'));
    expect(validate(d)).toEqual([]);
    const { t, w } = await spawn(d);
    expect(t.guns.map((g) => g.slot).filter((s) => s.startsWith('sponson'))).toEqual(['sponson-right']);
    aimLocal(t, [-30, 1, 5]);
    expect(gunOf(t, 'sponson-right').yaw).toBeLessThan(-Math.PI / 2 + ARC + 1e-9);
    expect(gunOf(t, 'sponson-right').yaw).toBeGreaterThan(-Math.PI / 2 - ARC - 1e-9);
    expect(t.fireHull()).toBe(true);
    expect(w.shells).toHaveLength(2);
  });

  it('a design with a sponson and no hull gun fires the sponson with the hull input', async () => {
    const d = { ...scoutPreset(), sponsons: [sponson('left', { y: 0.7 })] };
    expect(d.casemate).toBeNull();
    const { t, w } = await spawn(d);
    expect(t.fireHull()).toBe(true);
    expect(w.shells).toHaveLength(1);
    expect(t.status().alive).toBe(true);
  });

  it('a design without sponsons has the same guns as before', async () => {
    const { t } = await spawn(leePreset());
    expect(t.guns.map((g) => g.slot)).toEqual(['t1', 'casemate']);
    expect(Object.keys(t.damage.guns).sort()).toEqual(['casemate', 't1']);
  });
});

describe('sponson damage in the sim', () => {
  it('a shell hitting a sponson damages only that gun and reports it', async () => {
    const d = withSponsons(sponson('left'), sponson('right'));
    const { t } = await spawn(d);
    const bx = boundsOf(hullSolids(d))!.max[0];
    const from = t.toWorld([bx + 0.25, 3, 0.1]);
    const to = t.toWorld([bx + 0.25, 0, 0.1]);
    const e = resolveHit(t, from, to, shell(), () => 0.99)!;
    expect(e.solid).toBe('sponson-left');
    expect(e.result).toBe('penetrated');
    expect(t.damage.guns['sponson-left']).toBeCloseTo(100 - 50 * 1.2);
    expect(t.damage.guns['sponson-right']).toBe(100);
    expect(t.damage.guns.casemate).toBe(100);
    expect(t.damage.guns.t1).toBe(100);
  });

  it('a thin shell bounces off sponson armor without damage', async () => {
    const d = withSponsons(sponson('left', { armor: 200 }));
    const { t } = await spawn(d);
    const bx = boundsOf(hullSolids(d))!.max[0];
    const e = resolveHit(t, t.toWorld([bx + 0.25, 3, 0.1]), t.toWorld([bx + 0.25, 0, 0.1]), shell(), () => 0.99)!;
    expect(e.result).toBe('bounced');
    expect(t.damage.guns['sponson-left']).toBe(100);
  });

  it('the mass centre moves toward the sponson', async () => {
    const base = leePreset();
    const cx = (d: Design): number => centreOfMass(d, hullSolids(d), computeStats(d))[0];
    expect(cx(withSponsons(sponson('left')))).toBeGreaterThan(cx(base));
    expect(cx(withSponsons(sponson('right')))).toBeLessThan(cx(base));
    expect(cx(withSponsons(sponson('left'), sponson('right')))).toBeCloseTo(cx(base), 6);
  });
});
