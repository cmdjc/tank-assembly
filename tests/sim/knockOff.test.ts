import { describe, expect, it } from 'vitest';
import { resolveHit, type HitEvent, type Shell } from '../../src/sim/combat';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { coverLeft, foliageSphere } from '../../src/tank/camo';
import { hullSolids, raySolids } from '../../src/tank/geometry';
import { scoutPreset } from '../../src/tank/presets';
import type { Design, Foliage, V3 } from '../../src/tank/types';

const rng = (): number => 0.99;
const shell = (penetration = 500): Shell => ({ pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'player', penetration, damage: 30, caliber: 40, age: 0 });

/** A scout with a bunch on its front plate, at the height `y` found on the hull. */
function bushy(): { d: Design; bunch: Foliage; y: number } {
  const d = scoutPreset();
  const probe = d.hull.shape.map((p) => p.y);
  const y = (Math.min(...probe) + Math.max(...probe)) / 2;
  return { d, y, bunch: bunchAt(d, 'front', 0.4, y) };
}

async function setup(d: Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  return { w, t: w.spawnTank(d, [0, 2, 0], 'enemy') };
}

function bunchAt(d: Design, id: string, x: number, y: number): Foliage {
  const hit = raySolids(hullSolids(d), [x, y, 50], [x, y, -50])!;
  return { id, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: hit.point, normal: hit.face.normal } };
}

/** A shell from straight ahead through hull-local (x, y). */
const fromAhead = (t: SimTank, x: number, y: number, s = shell()): HitEvent | null =>
  resolveHit(t, t.toWorld([x, y, 20]), t.toWorld([x, y, -1]), s, rng);

describe('foliage and nets knocked off by hits', () => {
  it('a shell through a bunch takes it off, neither slowed nor stopped', async () => {
    const { d, bunch, y } = bushy();
    d.foliage = [bunch];
    const plain = await setup(scoutPreset());
    const fitted = await setup(d);
    // Penetration just enough for the bare plate.
    for (const pen of [20, 45, 60, 80, 120]) {
      const a = fromAhead(plain.t, 0.4, y, shell(pen))!;
      fitted.t.damage.knocked = [];
      const b = fromAhead(fitted.t, 0.4, y, shell(pen))!;
      expect(b.result).toBe(a.result);
      expect(b.knocked).toEqual(['front']);
      expect(a.knocked).toBeUndefined();
    }
    expect(fitted.t.damage.knocked).toEqual(['front']);
  });

  it('only once, and only bunches the shell goes through', async () => {
    const { d, bunch, y } = bushy();
    d.foliage = [bunch, bunchAt(d, 'other', -0.6, y)];
    const { t } = await setup(d);
    expect(fromAhead(t, 0.4, y, shell(1))!.knocked).toEqual(['front']);
    expect(fromAhead(t, 0.4, y, shell(1))!.knocked).toBeUndefined();
    expect(t.damage.knocked).toEqual(['front']);
    expect(coverLeft(t.design, t.damage.knocked).foliage.map((f) => f.id)).toEqual(['other']);
  });

  it('a shell that clips a bunch and misses the tank flies on', async () => {
    const d = scoutPreset();
    d.foliage = [{ id: 'high', kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 4, 0], normal: [0, 1, 0] } }];
    const { w, t } = await setup(d);
    const at = t.toWorld(foliageSphere(d.foliage[0]).center);
    w.shells = [{ ...shell(), pos: [at[0], at[1], at[2] + 8], vel: [0, 0, -600], team: 'player' }];
    const hits: HitEvent[] = [];
    for (let i = 0; i < 2; i++) hits.push(...w.stepCombat(1 / 60));
    expect(hits).toEqual([expect.objectContaining({ result: 'clipped', knocked: ['high'], damaged: [], killed: false, target: t.uid })]);
    expect(w.shells).toHaveLength(1);
    // Reported where the bunch hangs.
    for (let i = 0; i < 3; i++) expect(hits[0].point[i]).toBeCloseTo(at[i], 1);
  });

  it('turret bunches turn with the turret', async () => {
    const d = scoutPreset();
    d.foliage = [{ id: 'side', kind: 'foliage', scale: 1, mount: { body: 'turret', pos: [1.5, 0.3, 0], normal: [1, 0, 0] } }];
    const { t } = await setup(d);
    const pivot = t.turretPivotLocal()!;
    const where = (): V3 => foliageSphere(d.foliage[0]).center;
    // With the turret turned a quarter, the bunch on its +x side is now behind the pivot.
    t.turretYaw = Math.PI / 2;
    const [x, y] = [pivot[0] + where()[2], pivot[1] + where()[1]];
    const z = pivot[2] - where()[0];
    resolveHit(t, t.toWorld([x + 10, y, z]), t.toWorld([x - 10, y, z]), shell(), rng);
    expect(t.damage.knocked).toEqual(['side']);
    t.damage.knocked = [];
    t.turretYaw = 0;
    resolveHit(t, t.toWorld([x + 10, y, z]), t.toWorld([x - 10, y, z]), shell(), rng);
    expect(t.damage.knocked).toEqual([]);
  });

  it('a hit on a netted hull takes its net, not the turret net; tracks leave both', async () => {
    const d = scoutPreset();
    d.nets = 'both';
    const { t } = await setup(d);
    const y = bushy().y;
    const track = t.trackBoxes[0];
    const mid = (i: number): number => (track.min[i] + track.max[i]) / 2;
    const t0 = resolveHit(t, t.toWorld([mid(0), mid(1), 20]), t.toWorld([mid(0), mid(1), 0]), shell(), rng)!;
    expect(t0.result).toBe('track');
    expect(t0.knocked).toBeUndefined();
    const e = fromAhead(t, 0, y, shell(1))!;
    expect(e.result).not.toBe('penetrated');
    expect(e.knocked).toEqual(['net-hull']);
    expect(coverLeft(t.design, t.damage.knocked).nets).toBe('turret');
    const pivot = t.turretPivotLocal()!;
    const top = pivot[1] + 0.3;
    const turret = resolveHit(t, t.toWorld([10, top, pivot[2]]), t.toWorld([-1, top, pivot[2]]), shell(), rng)!;
    expect(turret.knocked).toEqual(['net-turret']);
  });

  it('leaves the tank easier to spot and with its view back', async () => {
    const d = scoutPreset();
    const driver = d.parts.find((p) => p.kind === 'driver')!;
    d.nets = 'both';
    d.foliage = [{ id: 'blind', kind: 'foliage', scale: 1, mount: { ...driver.mount } }];
    const { w, t } = await setup(d);
    const range = (): number => t.eyes().find((e) => e.partId === driver.id)!.view.range;
    const covered = [w.concealment(t).cover, range()];
    t.damage.knocked = ['blind', 'net-hull', 'net-turret'];
    expect(w.concealment(t).cover).toBeLessThan(covered[0]);
    expect(w.concealment(t).cover).toBe(0);
    expect(range()).toBeGreaterThan(covered[1]);
  });
});
