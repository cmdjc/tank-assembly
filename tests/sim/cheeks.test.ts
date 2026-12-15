import { describe, expect, it } from 'vitest';
import type { HitEvent } from '../../src/sim/combat';
import { createWorld } from '../../src/sim/world';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import type { V3 } from '../../src/tank/types';

const DT = 1 / 60;

describe('cheeks in the simulation', () => {
  it('a shell from ahead strikes the turret cheek and the event says so', async () => {
    const d = scoutPreset();
    d.turrets[0].cheek = { depth: 0.8, width: 0.6 };
    d.turrets[0].armor.cheek = 200;
    const w = await createWorld();
    const t = w.spawnTank(d, [0, 0.6, 0], 'enemy');
    for (let i = 0; i < 180; i++) w.step(DT);
    const pivot = t.turretPivotLocal()!;
    const from: V3 = [0.45, pivot[1] + 0.15, pivot[2] + 6];
    const p = t.toWorld(from);
    const q = t.toWorld([from[0], from[1], from[2] - 1]);
    w.shells.push({
      pos: p,
      vel: [(q[0] - p[0]) * 100, (q[1] - p[1]) * 100, (q[2] - p[2]) * 100],
      owner: 'shooter',
      team: 'player',
      penetration: 150,
      damage: 40,
      caliber: 75,
      age: 0,
    });
    const hits: HitEvent[] = [];
    for (let i = 0; i < 60; i++) hits.push(...w.stepCombat(DT));
    expect(hits).toHaveLength(1);
    expect(hits[0].plate).toBe('cheek');
    expect(hits[0].result).toBe('bounced');
  });

  it('puts the barrel base at the point of a pointed nose', async () => {
    const d = casematePreset();
    d.internals = d.internals.filter((i) => i.id === 'engine');
    const w = await createWorld();
    const flat = w.spawnTank(d, [0, 0.6, 0], 'enemy').guns[0].mount;
    d.hull.cheek = { depth: 1, width: 1.05 };
    const t = w.spawnTank(d, [10, 0.6, 0], 'enemy');
    expect(t.guns[0].mount[2]).toBeCloseTo(flat[2], 5);
    expect(t.hullSolids[0].faces.some((f) => f.cls === 'cheek')).toBe(true);
  });
});
