import { describe, expect, it } from 'vitest';
import { alignGuns, GUN } from '../../src/sim/combat';
import { stepBullets, type Bullet } from '../../src/sim/bullets';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { createDamageState } from '../../src/tank/damage';
import { mgSpec } from '../../src/tank/parts';
import { leePreset } from '../../src/tank/presets';
import { coaxSlot, cupolaSlot } from '../../src/tank/turrets';
import type { Design, Gun, Internal, V3 } from '../../src/tank/types';

const H = 1 / 60;
const RAD = Math.PI / 180;
const mg = (caliber: number): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });
const box = (rounds = 2000): Internal => ({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds });

/** Lee with a box and the given MG mounts; the cannons stay. */
function lee(patch: (d: Design) => void = () => {}, rounds = 2000): Design {
  const d = leePreset();
  d.internals.push(box(rounds));
  patch(d);
  return d;
}
const cupolaOf = (d: Design) => d.parts.find((p) => p.kind === 'cupola')!;
const withCupolaMg = (d: Design, gun: Gun): void => {
  const c = cupolaOf(d);
  if (c.kind === 'cupola') c.mg = gun;
};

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
/** Holds the key for `steps` fixed steps; returns the bullets spawned. */
function hold(w: SimWorld, t: SimTank, steps: number, held = true): Bullet[] {
  const out: Bullet[] = [];
  for (let i = 0; i < steps; i++) {
    t.fireMgs(held, (b) => out.push(b));
    w.stepCombat(H);
  }
  return out;
}

describe('machine gun fire', () => {
  it('holding F for one second fires about rate bullets from each MG', async () => {
    const d = lee((x) => {
      x.casemate = { gun: mg(7.7), y: x.casemate!.y };
      x.sponsons = [{ side: 'left', z: 0, y: 0.9, bulge: 0.5, gun: mg(7.7), armor: 12 }];
    });
    const { w, t } = await spawn(d);
    const rate = mgSpec(mg(7.7)).rate;
    const out = hold(w, t, 60);
    expect(out.length).toBeGreaterThanOrEqual(2 * (rate - 2));
    expect(out.length).toBeLessThanOrEqual(2 * (rate + 2));
  });

  it('no mgbox or empty mgAmmo fires nothing', async () => {
    const noBox = lee((x) => {
      x.casemate = { gun: mg(7.7), y: x.casemate!.y };
      x.internals = x.internals.filter((i) => i.kind !== 'mgbox');
    });
    const a = await spawn(noBox);
    expect(a.t.damage.mgAmmo).toBe(0);
    expect(hold(a.w, a.t, 30)).toHaveLength(0);
    const b = await spawn(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y })));
    b.t.damage.mgAmmo = 0;
    expect(hold(b.w, b.t, 30)).toHaveLength(0);
    expect(b.t.fireMgs(true, () => {})).toBe(false);
  });

  it('a destroyed MG stops firing', async () => {
    const { w, t } = await spawn(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y })));
    expect(hold(w, t, 30).length).toBeGreaterThan(0);
    t.damage.guns.casemate = 0;
    expect(hold(w, t, 30)).toHaveLength(0);
  });

  it('releasing F stops fire at once', async () => {
    const { w, t } = await spawn(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y })));
    expect(hold(w, t, 20).length).toBeGreaterThan(0);
    expect(t.fireMgs(false, () => { throw new Error('fired'); })).toBe(false);
    expect(hold(w, t, 30, false)).toHaveLength(0);
  });

  it('a heavy-MG turret does not fire on fireTurrets or fire(slot) but does on fireMgs', async () => {
    const { w, t } = await spawn(lee((x) => (x.turrets[0].gun = { ...mg(12.7), mantlet: 20 })));
    const shells = w.shells.length;
    expect(t.fireTurrets()).toBe(false);
    expect(t.fire('t1')).toBe(false);
    expect(t.fireHull()).toBe(true); // the Lee's cannon casemate still fires
    expect(w.shells.length).toBe(shells + 1);
    expect(hold(w, t, 30).length).toBeGreaterThan(0);
  });

  it('an MG casemate or sponson never fires a shell', async () => {
    const { w, t } = await spawn(lee((x) => {
      x.casemate = { gun: mg(7.7), y: x.casemate!.y };
      x.sponsons = [{ side: 'right', z: 0, y: 0.9, bulge: 0.5, gun: mg(7.7), armor: 12 }];
    }));
    expect(t.fireHull()).toBe(false);
    expect(t.fire('casemate')).toBe(false);
    expect(w.shells).toHaveLength(0);
  });

  it('a cannon tank is unchanged: no MG state, no bullets, same guns', async () => {
    const d = leePreset();
    const { w, t } = await spawn(d);
    expect(t.damage.mgAmmo).toBe(0);
    expect(t.guns.map((g) => g.slot)).toEqual(['t1', 'casemate']);
    expect(t.fireMgs(true, () => { throw new Error('fired'); })).toBe(false);
    expect(Object.keys(t.damage.guns).sort()).toEqual(Object.keys(createDamageState(d).guns).sort());
    expect(Object.keys(t.damage.guns).sort()).toEqual(['casemate', 't1']);
    expect(w.bullets).toHaveLength(0);
  });

  it('ammo pool decrements exactly per bullet and starts at the sum of the boxes', async () => {
    const d = lee((x) => {
      x.casemate = { gun: mg(7.7), y: x.casemate!.y };
      x.internals.push({ ...box(300), id: 'mgb2' });
    }, 100);
    const { w, t } = await spawn(d);
    expect(t.damage.mgAmmo).toBe(400);
    const out = hold(w, t, 45);
    expect(out.length).toBeGreaterThan(0);
    expect(t.damage.mgAmmo).toBe(400 - out.length);
  });

  it('the pool runs dry and fire stops', async () => {
    const { w, t } = await spawn(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y }), 100));
    t.damage.mgAmmo = 3;
    expect(hold(w, t, 120)).toHaveLength(3);
    expect(t.damage.mgAmmo).toBe(0);
  });

  it('two MGs fire independently at their own rates', async () => {
    const d = lee((x) => {
      x.casemate = { gun: mg(7), y: x.casemate!.y };
      x.sponsons = [{ side: 'left', z: 0, y: 0.9, bulge: 0.5, gun: mg(15), armor: 12 }];
    });
    const { w, t } = await spawn(d);
    const out = hold(w, t, 120);
    // The bullets of the two guns have different speeds; count them by spec.
    const fast = out.filter((b) => b.spec.rate === mgSpec(mg(7)).rate).length;
    const slow = out.filter((b) => b.spec.rate === mgSpec(mg(15)).rate).length;
    expect(Math.abs(fast - 2 * mgSpec(mg(7)).rate)).toBeLessThanOrEqual(3);
    expect(Math.abs(slow - 2 * mgSpec(mg(15)).rate)).toBeLessThanOrEqual(3);
    expect(fast).toBeGreaterThan(slow);
  });

  it('spawn is deterministic with the seed', async () => {
    const make = async () => {
      const { w, t } = await spawn(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y })));
      return hold(w, t, 30).map((b) => [...b.vel]);
    };
    const [a, b] = [await make(), await make()];
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
  });

  it('bullets leave the muzzle within the spread', async () => {
    const { w, t } = await spawn(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y })));
    const spec = mgSpec(mg(7.7));
    const out = hold(w, t, 60);
    const m = t.muzzle('casemate')!;
    for (const b of out) {
      const speed = Math.hypot(...b.vel);
      expect(speed).toBeCloseTo(spec.bulletSpeed, 3);
      const cos = (b.vel[0] * m.dir[0] + b.vel[1] * m.dir[1] + b.vel[2] * m.dir[2]) / (speed * Math.hypot(...m.dir));
      expect(Math.acos(Math.min(1, cos))).toBeLessThanOrEqual(spec.spread * RAD * 1.01);
    }
    expect(out.some((b) => b.vel[0] !== out[0].vel[0])).toBe(true);
  });
});

describe('machine gun arcs and mounts', () => {
  it('bow arc clamps to +-25 degrees', async () => {
    const { t } = await spawn(lee((x) => (x.bowGun = { gun: mg(7.7), y: 0.5 })));
    const g = gunOf(t, 'bow');
    expect(g.yaw).toBe(0);
    expect(g.mount[0]).toBeCloseTo(0.45);
    aimLocal(t, [60, 1, 5]);
    expect(g.yaw).toBeCloseTo(25 * RAD, 6);
    aimLocal(t, [-60, 1, 5]);
    expect(g.yaw).toBeCloseTo(-25 * RAD, 6);
    aimLocal(t, [3, 1, 40]);
    expect(Math.abs(g.yaw)).toBeLessThan(25 * RAD);
  });

  it('the cupola turns through 360 degrees at 0.8 rad/s', async () => {
    const d = lee((x) => withCupolaMg(x, mg(7.7)));
    const { t } = await spawn(d);
    const g = gunOf(t, cupolaSlot(cupolaOf(d).id));
    expect(g).toBeDefined();
    t.aimAt(t.toWorld([0, 1, -40]));
    for (let i = 0; i < 60; i++) alignGuns(t, H);
    expect(Math.abs(g.yaw)).toBeCloseTo(0.8, 2);
    for (let i = 0; i < 600; i++) alignGuns(t, H);
    expect(Math.abs(Math.abs(g.yaw) - Math.PI)).toBeLessThan(0.05);
    // and round again to the other side
    aimLocal(t, [40, 1, 0]);
    for (let i = 0; i < 600; i++) alignGuns(t, H);
    expect(g.yaw).toBeCloseTo(Math.PI / 2, 1);
  });

  it('the cupola pitch runs from -10 to +60 degrees', async () => {
    const d = lee((x) => withCupolaMg(x, mg(7.7)));
    const { t } = await spawn(d);
    const g = gunOf(t, cupolaSlot(cupolaOf(d).id));
    aimLocal(t, [0, 200, 10]);
    expect(g.pitch).toBeCloseTo(60 * RAD, 6);
    aimLocal(t, [0, -200, 10]);
    expect(g.pitch).toBeCloseTo(-10 * RAD, 6);
  });

  it('a coax aims as its turret gun', async () => {
    const d = lee((x) => (x.turrets[0].coax = mg(7.7)));
    const { t } = await spawn(d);
    const main = gunOf(t, 't1');
    const coax = gunOf(t, coaxSlot('t1'));
    expect(coax).toBeDefined();
    t.aimAt(t.toWorld([20, 3, 30]));
    for (let i = 0; i < 400; i++) alignGuns(t, H);
    expect(Math.abs(main.yaw)).toBeGreaterThan(0.3);
    expect(coax.yaw).toBeCloseTo(main.yaw, 9);
    expect(coax.pitch).toBeCloseTo(main.pitch, 9);
    expect(coax.mount[1]).toBeCloseTo(main.mount[1], 0);
  });

  it('a coax fires on the turret aim', async () => {
    const d = lee((x) => (x.turrets[0].coax = mg(7.7)));
    const { w, t } = await spawn(d);
    t.aimAt(t.toWorld([20, 2, 30]));
    for (let i = 0; i < 400; i++) alignGuns(t, H);
    const out = hold(w, t, 20);
    expect(out.length).toBeGreaterThan(0);
    const dir = t.muzzle(coaxSlot('t1'))!.dir;
    const b = out[0];
    const cos = (b.vel[0] * dir[0] + b.vel[1] * dir[1] + b.vel[2] * dir[2]) / (Math.hypot(...b.vel) * Math.hypot(...dir));
    expect(Math.acos(Math.min(1, cos))).toBeLessThan(1 * RAD);
  });

  it('a cupola MG on a destroyed cupola part does not fire', async () => {
    const d = lee((x) => withCupolaMg(x, mg(7.7)));
    const { w, t } = await spawn(d);
    expect(hold(w, t, 20).length).toBeGreaterThan(0);
    t.damage.parts[cupolaOf(d).id] = 0;
    expect(hold(w, t, 30)).toHaveLength(0);
  });

  it('sponson, casemate and turret MGs keep their slot arcs', async () => {
    const d = lee((x) => {
      x.casemate = { gun: mg(7.7), y: x.casemate!.y };
      x.sponsons = [{ side: 'left', z: 0, y: 0.9, bulge: 0.5, gun: mg(7.7), armor: 12 }];
    });
    const { t } = await spawn(d);
    aimLocal(t, [80, 1, 0]);
    expect(gunOf(t, 'casemate').yaw).toBeCloseTo(GUN.CASEMATE_ARC, 6);
    expect(gunOf(t, 'sponson-left').yaw).toBeCloseTo(Math.PI / 2, 1);
  });
});

describe('bullets', () => {
  it('500 bullets in flight create no Rapier bodies and finish quickly', async () => {
    const { w, t } = await spawn(lee());
    const before = w.rapier.bodies.len();
    for (let i = 0; i < 500; i++) {
      w.bullets.push({ pos: [i * 0.1, 3, 20], vel: [0, 5, 700], owner: t.uid, team: 'player', spec: mgSpec(mg(7.7)), age: 0 });
    }
    const start = performance.now();
    stepBullets(w, H);
    for (let i = 0; i < 10; i++) w.stepCombat(H);
    expect(performance.now() - start).toBeLessThan(5000);
    expect(w.rapier.bodies.len()).toBe(before);
  });

  it('bullets expire after 2 s and on a ground hit', async () => {
    const { w, t } = await spawn(lee());
    const spec = mgSpec(mg(7.7));
    w.bullets.push({ pos: [0, 50, 0], vel: [0, 0, 1], owner: t.uid, team: 'player', spec, age: 0 });
    w.bullets.push({ pos: [0, 5, 0], vel: [0, -200, 0], owner: t.uid, team: 'player', spec, age: 0 });
    for (let i = 0; i < 5; i++) w.stepCombat(H);
    expect(w.bullets).toHaveLength(1);
    for (let i = 0; i < 130; i++) w.stepCombat(H);
    expect(w.bullets).toHaveLength(0);
  });

  it('a bullet that meets an enemy hull bounces and is recorded', async () => {
    const w = await createWorld();
    const shooter = w.spawnTank(lee((x) => (x.casemate = { gun: mg(7.7), y: x.casemate!.y })), [0, 0.6, 0], 'player');
    const enemy = w.spawnTank(leePreset(), [0, 0.6, 15], 'enemy');
    for (let i = 0; i < 120; i++) w.step(H);
    const p = enemy.pose().pos;
    const z0 = p[2] - 12;
    w.bullets.push({ pos: [p[0], p[1] + 0.5, z0], vel: [0, 0, 700], owner: shooter.uid, team: 'player', spec: mgSpec(mg(7.7)), age: 0 });
    for (let i = 0; i < 10; i++) w.stepCombat(H);
    expect(w.bullets).toHaveLength(0);
    expect(w.mgHits.length).toBe(1);
    expect(w.mgHits[0]).toMatchObject({ shooter: shooter.uid, target: enemy.uid, mg: true });
    expect(enemy.damage.fuel).toBeGreaterThan(0);
  });
});
