import { describe, expect, it } from 'vitest';
import { AMBUSH_BONUS, AMBUSH_MIN_AMOUNT, AMBUSH_REARM, resolveHit } from '../../src/sim/combat';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { MUD_ID, SKIRTS_ID } from '../../src/tank/camo';
import { groundColor, hexOfLinear } from '../../src/tank/groundColor';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { Terrain } from '../../src/tank/terrain';
import type { Design } from '../../src/tank/types';

const DT = 1 / 60;
const run = (w: SimWorld, secs: number): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
};

function hidden(): Design {
  const d = casematePreset();
  const ground = hexOfLinear(groundColor(new Terrain(), 0, 0));
  d.paint = { pattern: 'blotches', colors: [ground, ground + 0x020202], scale: 1 };
  d.nets = 'hull';
  d.foliage = Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } }));
  return d;
}

/** A shooter at the origin, an enemy far off that cannot see it. */
async function setup(d: Design, enemyAt = 3000): Promise<{ w: SimWorld; a: SimTank; b: SimTank }> {
  const w = await createWorld();
  const a = w.spawnOnGround(d, [0, 0, 0], 'player');
  const b = w.spawnOnGround(scoutPreset(), [0, 0, enemyAt], 'enemy', Math.PI);
  run(w, 1);
  return { w, a, b };
}
const fire = (t: SimTank): boolean => {
  const g = t.guns[0];
  g.reload = 0;
  t.ammo = 10;
  return t.fire(g.slot);
};

describe('ambush', () => {
  it('constants', () => {
    expect([AMBUSH_BONUS, AMBUSH_MIN_AMOUNT, AMBUSH_REARM]).toEqual([1.5, 0.2, 6]);
  });

  it("a camouflaged unseen tank's first shell does x1.5 damage and the same penetration", async () => {
    const { w, a } = await setup(hidden());
    expect(w.concealment(a).amount).toBeGreaterThanOrEqual(AMBUSH_MIN_AMOUNT);
    expect(fire(a)).toBe(true);
    // Same gun, no ambush: a shell fired by a tank that is not hidden.
    const ref = await setup(casematePreset());
    expect(fire(ref.a)).toBe(true);
    expect(w.shells[0].damage).toBeCloseTo(ref.w.shells[0].damage * AMBUSH_BONUS, 6);
    expect(w.shells[0].penetration).toBe(ref.w.shells[0].penetration);
  });

  it('a plain tank never gets it', async () => {
    const { w, a } = await setup(casematePreset());
    expect(w.concealment(a).amount).toBeLessThan(AMBUSH_MIN_AMOUNT);
    fire(a);
    expect(w.shells[0].ambush).toBeFalsy();
  });

  it('a second shot within the reveal time does not', async () => {
    const { w, a } = await setup(hidden());
    fire(a);
    expect(w.shells[0].ambush).toBe(true);
    run(w, 1);
    fire(a);
    expect(w.shells[w.shells.length - 1].ambush).toBeFalsy();
  });

  it('re-arms after 6 s unseen', async () => {
    const { w, a } = await setup(hidden());
    fire(a);
    run(w, AMBUSH_REARM - 1);
    fire(a);
    expect(w.shells[w.shells.length - 1].ambush).toBeFalsy();
    run(w, AMBUSH_REARM + 0.5);
    fire(a);
    expect(w.shells[w.shells.length - 1].ambush).toBe(true);
  });

  it('a visible shooter does not get it', async () => {
    const { w, a } = await setup(hidden(), 60);
    run(w, 1);
    expect(w.sees(w.tanks.find((t) => t.team === 'enemy')!, a)).toBe(true);
    fire(a);
    expect(w.shells[0].ambush).toBeFalsy();
  });

  it('MG bullets carry no bonus', async () => {
    const d = leePreset();
    d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 2000 });
    const cupola = d.parts.find((p) => p.kind === 'cupola')!;
    if (cupola.kind === 'cupola') cupola.mg = { kind: 'mg', caliber: 8, length: 60, mantlet: 10 };
    const { w, a } = await setup(d);
    expect(a.fireMgs(true)).toBe(true);
    expect(w.bullets.length).toBeGreaterThan(0);
    for (const b of w.bullets) expect('ambush' in b).toBe(false);
    expect(a.unseenFor).toBe(0);
  });

  it('the hit event carries ambush: true', async () => {
    const w = await createWorld();
    const t = w.spawnTank(scoutPreset(), [0, 2, 0], 'enemy');
    const s = { pos: [0, 0, 0] as [number, number, number], vel: [0, 0, 0] as [number, number, number], owner: 'x', team: 'player' as const, penetration: 500, damage: 30, caliber: 40, age: 0 };
    expect(resolveHit(t, t.toWorld([0, 1, 20]), t.toWorld([0, 1, -1]), s, () => 0.99)!.ambush).toBeUndefined();
    const e = resolveHit(t, t.toWorld([0, 1, 20]), t.toWorld([0, 1, -1]), { ...s, ambush: true }, () => 0.99)!;
    expect(e.ambush).toBe(true);
  });
});

describe('mud and skirts knock-off', () => {
  const shellOf = () => ({ pos: [0, 0, 0] as [number, number, number], vel: [0, 0, 0] as [number, number, number], owner: 'x', team: 'player' as const, penetration: 500, damage: 30, caliber: 40, age: 0 });
  it('a shell hit knocks mud off', async () => {
    const w = await createWorld();
    const t = w.spawnTank({ ...scoutPreset(), mud: true }, [0, 2, 0], 'enemy');
    const e = resolveHit(t, t.toWorld([0, 1, 20]), t.toWorld([0, 1, -1]), shellOf(), () => 0.99)!;
    expect(t.damage.knocked).toContain(MUD_ID);
    expect(e.knocked).toContain(MUD_ID);
  });
  it('a track hit knocks skirts off, an ungeared tank gets nothing new', async () => {
    const w = await createWorld();
    const t = w.spawnTank({ ...scoutPreset(), skirts: true }, [0, 2, 0], 'enemy');
    const box = t.trackBoxes[0];
    const mid = (i: number): number => (box.min[i] + box.max[i]) / 2;
    const e = resolveHit(t, t.toWorld([mid(0), mid(1), 20]), t.toWorld([mid(0), mid(1), 0]), shellOf(), () => 0.99)!;
    expect(e.result).toBe('track');
    expect(t.damage.knocked).toContain(SKIRTS_ID);
    const plain = w.spawnTank(scoutPreset(), [30, 2, 0], 'enemy');
    resolveHit(plain, plain.toWorld([0, 1, 20]), plain.toWorld([0, 1, -1]), shellOf(), () => 0.99);
    expect(plain.damage.knocked).not.toContain(MUD_ID);
    expect(plain.damage.knocked).not.toContain(SKIRTS_ID);
  });
});

describe('SimTank stealth fields', () => {
  it('sneaking defaults to false', async () => {
    const { a } = await setup(scoutPreset());
    expect(a.sneak).toBe(false);
    expect(a.sneaking()).toBe(false);
  });
  it('stillFor grows while still and decays twice as fast moving', async () => {
    const { w, a } = await setup(scoutPreset());
    run(w, 2);
    expect(a.stillFor).toBeGreaterThan(2.5);
    const before = a.stillFor;
    a.stillFor = 10;
    (a as any).motion = () => 5;
    run(w, 1);
    expect(a.stillFor).toBeCloseTo(10 - 2, 1);
    void before;
  });
});
