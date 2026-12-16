import { describe, expect, it } from 'vitest';
import { alignGuns, fromTurretChain, resolveHit, type Shell } from '../../src/sim/combat';
import { centreOfMass, createWorld, SimTank, SimWorld } from '../../src/sim/world';
import { boundsOf, hullSolids, turretSolidById } from '../../src/tank/geometry';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { computeStats } from '../../src/tank/design';
import { createDamageState, enterTank } from '../../src/tank/damage';
import { eyesOf, type Looker } from '../../src/tank/spotting';
import { turretFrameChain, turretOriginOf } from '../../src/tank/turrets';
import type { Design, Internal, V3 } from '../../src/tank/types';

const H = 1 / 60;
const shell: Shell = { pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'enemy', penetration: 400, damage: 100, caliber: 75, age: 0 };

function placed(over: { ringX?: number; mountYaw?: number }): Design {
  const d = scoutPreset();
  Object.assign(d.turrets[0], over);
  return d;
}
/** The lee with t2 on t1's roof; t1 faces right. */
function stackedTurned(): Design {
  const d = leePreset();
  d.turrets = [
    { ...d.turrets[0], mountYaw: Math.PI / 2 },
    { ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringX: 0.3, ringZ: 0.3, ringRadius: 0.4, mountYaw: 0.2 },
  ];
  return d;
}
async function spawn(d: Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], 'player');
  for (let i = 0; i < 120; i++) w.step(H);
  return { w, t };
}
const yawOfDir = (v: V3): number => Math.atan2(v[0], v[2]);
const localDir = (t: SimTank, slot: string): V3 => {
  const m = t.muzzle(slot)!;
  const a = t.toLocal(m.pos);
  const b = t.toLocal([m.pos[0] + m.dir[0], m.pos[1] + m.dir[1], m.pos[2] + m.dir[2]]);
  return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
};

describe('mount heading', () => {
  it('a rear-facing turret has its muzzle behind the tank at the start', async () => {
    const { t } = await spawn(placed({ mountYaw: Math.PI }));
    const m = t.muzzle('t1')!;
    const local = t.toLocal(m.pos);
    expect(local[2]).toBeLessThan(turretOriginOf(t.design, 't1')[2]);
    expect(Math.abs(Math.abs(yawOfDir(localDir(t, 't1'))) - Math.PI)).toBeLessThan(1e-3);
    expect(t.guns.find((g) => g.slot === 't1')!.yaw).toBeCloseTo(Math.PI, 6);
    expect(t.turretYaws.t1).toBe(0);
  });

  it('a shell fired at yaw 0 flies backwards', async () => {
    const { w, t } = await spawn(placed({ mountYaw: Math.PI }));
    const fwd = t.toWorld([0, 0, 1]);
    const o = t.toWorld([0, 0, 0]);
    expect(t.fire('t1')).toBe(true);
    const v = w.shells[0].vel;
    expect(v[0] * (fwd[0] - o[0]) + v[2] * (fwd[2] - o[2])).toBeLessThan(0);
  });

  it('aiming is measured from the heading', async () => {
    const { t } = await spawn(placed({ mountYaw: Math.PI / 2 }));
    t.aimAt(t.toWorld([0, 1, 40])); // dead ahead of the hull: -90 degrees from the heading
    alignGuns(t, null);
    expect(t.turretYaws.t1).toBeCloseTo(-Math.PI / 2, 4);
    expect(t.guns[0].yaw).toBeCloseTo(0, 4);
    t.aimAt(t.toWorld([40, 1, 0])); // to the right: along the heading
    alignGuns(t, null);
    expect(t.turretYaws.t1).toBeCloseTo(0, 4);
    expect(t.turretWorldYaw('t1')).toBeCloseTo(Math.PI / 2, 4);
  });

  it('smoke goes where the turret points', async () => {
    const { t } = await spawn(placed({ mountYaw: Math.PI }));
    expect(Math.abs(Math.abs(t.smokeHeading()) - Math.PI)).toBeLessThan(1e-3);
  });
});

describe('sideways offset', () => {
  it('puts the muzzle off the centreline and a ray down that line hits the solid', async () => {
    const d = placed({ ringX: 0.6 });
    d.turrets[0].ringRadius = 0.5;
    const { t } = await spawn(d);
    expect(t.toLocal(t.muzzle('t1')!.pos)[0]).toBeCloseTo(0.6, 3);
    const o = turretOriginOf(d, 't1');
    expect(o[0]).toBeCloseTo(0.6, 6);
    const box = boundsOf([turretSolidById(d, 't1')!])!;
    const down = (x: number) =>
      resolveHit(t, t.toWorld([x, o[1] + box.max[1] + 1, o[2]]), t.toWorld([x, o[1] + box.max[1] - 0.2, o[2]]), shell, () => 0.5);
    expect(down(0.6)?.turret).toBe('t1');
    expect(down(0)?.turret).not.toBe('t1');
  });

  it('shifts the centre of mass sideways with a heavy off-centre turret', () => {
    const heavy = (x: number): Design => {
      const d = placed({ ringX: x });
      d.turrets[0].armor = { front: 300, side: 300, rear: 300, top: 300 };
      return d;
    };
    const com = (d: Design) => centreOfMass(d, hullSolids(d), computeStats(d));
    expect(Math.abs(com(heavy(0))[0])).toBeLessThan(1e-6);
    expect(com(heavy(0.6))[0]).toBeGreaterThan(0.01);
  });

  it('offsets the mass of a rotated turret by its rotated plates', () => {
    const com = (m: number) => {
      const d = placed({ mountYaw: m });
      d.turrets[0].ringZ = 0.3;
      d.turrets[0].armor = { front: 300, side: 300, rear: 300, top: 300 };
      return centreOfMass(d, hullSolids(d), computeStats(d));
    };
    expect(Math.abs(com(0)[0] - com(Math.PI / 2)[0])).toBeLessThan(0.05); // the ring centre fixes the mass, not the heading
  });
});

describe('stacked turret composition', () => {
  it('places the child on its parent by heading and live traverse', async () => {
    const d = stackedTurned();
    const { t } = await spawn(d);
    t.aimAt(t.toWorld([30, 1, 20]));
    alignGuns(t, null);
    const bearing = Math.atan2(30, 20);
    const y1 = t.turretYaws.t1;
    expect(y1 + Math.PI / 2).toBeCloseTo(bearing, 1); // the turret is not at the hull origin, so a little parallax
    const o1 = fromTurretChain(t, 't1', [0, 0, 0]);
    const total1 = Math.PI / 2 + y1;
    const [c, s] = [Math.cos(total1), Math.sin(total1)];
    const o2 = fromTurretChain(t, 't2', [0, 0, 0]);
    expect(o2[0]).toBeCloseTo(o1[0] + 0.3 * c + 0.3 * s, 5);
    expect(o2[2]).toBeCloseTo(o1[2] - 0.3 * s + 0.3 * c, 5);
    const g2 = t.guns.find((g) => g.slot === 't2')!;
    expect(g2.yaw).toBeCloseTo(total1 + 0.2 + t.turretYaws.t2, 6);
    expect(g2.yaw).toBeCloseTo(bearing, 1);
    expect(yawOfDir(localDir(t, 't2'))).toBeCloseTo(g2.yaw, 3);
  });

  it('starts facing along the composed headings', async () => {
    const { t } = await spawn(stackedTurned());
    expect(t.guns.find((g) => g.slot === 't2')!.yaw).toBeCloseTo(Math.PI / 2 + 0.2, 6);
    expect(t.turretWorldYaw('t2')).toBeCloseTo(Math.PI / 2 + 0.2, 6);
  });
});

describe('damage through an off-centre ring', () => {
  const rack = (pos: V3): Internal => ({ id: 'a1', kind: 'ammo', mount: 'hull', pos, axis: 'z', radius: 0.15, length: 0.3, rounds: 20 }) as unknown as Internal;
  it('continues into the hull below the ring centre, only inside the ring', () => {
    const d = placed({ ringX: 0.6 });
    d.turrets[0].ringRadius = 0.5;
    const o = turretOriginOf(d, 't1');
    d.internals = [rack([0.6, o[1] - 0.2, o[2]])];
    const run = (x: number): string[] =>
      enterTank(d, createDamageState(d), { solid: 't1', point: [x, 0.8, 0], dir: [0, -1, 0] }, 500, shell as never, () => 0.99);
    expect(run(0)).toEqual(['Ammo rack']);
    expect(run(0.6)).toEqual([]); // outside the ring
  });
  it('turns the offset with the heading', () => {
    const d = placed({ mountYaw: Math.PI / 2, ringX: 0.6 });
    d.turrets[0].ringRadius = 0.5;
    const o = turretOriginOf(d, 't1');
    d.internals = [rack([0.6, o[1] - 0.2, o[2]])];
    const [f] = turretFrameChain(d, 't1');
    expect(f.heading).toBeCloseTo(Math.PI / 2, 6);
    const run = (yaw: number): string[] =>
      enterTank(d, createDamageState(d), { solid: 't1', point: [0, 0.8, 0], dir: [0, -1, 0], turretYaws: { t1: yaw } }, 500, shell as never, () => 0.99);
    expect(run(0)).toEqual(['Ammo rack']);
  });
});

describe('spotting on a rotated, offset turret', () => {
  const looker = (d: Design, over: Partial<Looker> = {}): Looker => ({
    design: d,
    parts: Object.fromEntries(d.parts.map((p) => [p.id, 100])),
    open: false,
    turretYaw: 0,
    turretOrigin: turretOriginOf(d, 't1'),
    guns: [{ slot: 't1', yaw: 0, pitch: 0 }],
    toWorld: (p) => p,
    ...over,
  });
  it('places a part by the heading and the traverse', () => {
    const d = placed({ mountYaw: Math.PI / 2, ringX: 0.5 });
    const cup = d.parts.find((p) => p.kind === 'cupola')!;
    cup.mount = { body: 't1', pos: [0.1, 0, 0], normal: [0, 1, 0] };
    const o = turretOriginOf(d, 't1');
    const at = (traverse: number) => eyesOf(looker(d, { turretYaws: { t1: traverse } })).find((e) => e.partId === cup.id)!.pos;
    // heading +90 degrees sends local +x to hull -z
    expect(at(0)[0]).toBeCloseTo(o[0], 5);
    expect(at(0)[2]).toBeCloseTo(o[2] - 0.1, 5);
    // a further traverse of -90 degrees brings it back to +x
    expect(at(-Math.PI / 2)[0]).toBeCloseTo(o[0] + 0.1, 5);
    expect(at(-Math.PI / 2)[2]).toBeCloseTo(o[2], 5);
  });
  it('places a part on a child by the parent heading and traverse', () => {
    const d = stackedTurned();
    const cup = d.parts.find((p) => p.kind === 'cupola')!;
    cup.mount = { body: 't2', pos: [0, 0, 0], normal: [0, 1, 0] };
    const l = looker(d, { turretYaws: { t1: 0.4, t2: 0 }, guns: [{ slot: 't1', yaw: 0, pitch: 0 }, { slot: 't2', yaw: 0, pitch: 0 }] });
    const pos = eyesOf(l).find((e) => e.partId === cup.id)!.pos;
    const [f1] = turretFrameChain(d, 't2');
    const total = Math.PI / 2 + 0.4;
    expect(pos[0]).toBeCloseTo(f1.origin[0] + 0.3 * Math.cos(total) + 0.3 * Math.sin(total), 5);
    expect(pos[2]).toBeCloseTo(f1.origin[2] - 0.3 * Math.sin(total) + 0.3 * Math.cos(total), 5);
  });
});
