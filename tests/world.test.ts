import { describe, it, expect } from 'vitest';
import { createWorld, SimWorld, SimTank } from '../src/sim/world';
import { makeStarterDesign, computeStats, validateDesign } from '../src/logic/design';
import type { TankDesign } from '../src/parts/types';

const DT = 1 / 60;

function run(w: SimWorld, secs: number, each?: (t: number) => void): void {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    each?.(i * DT);
    w.step(DT);
  }
}

function finite(t: SimTank): boolean {
  const p = t.pose();
  return [...p.pos, ...p.quat].every((v) => Number.isFinite(v));
}

async function settled(d: TankDesign = makeStarterDesign()): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 1, 0], 'player');
  run(w, 3);
  return { w, t };
}

function heavyDesign(): TankDesign {
  const d = makeStarterDesign();
  const extra: [number, number, number][] = [
    [1, 0, 6], [1, 0, 7], [1, 0, 8], [1, 0, 9], [1, 2, -1], [1, 2, -2], [1, 0, -2], [1, 0, -3],
  ];
  extra.forEach((pos, i) => d.parts.push({ uid: `x${i}`, defId: 'armor-plate', pos, rot: 0 }));
  return d;
}

describe('SimWorld', () => {
  it('starter tank settles at rest on the ground', async () => {
    const { t } = await settled();
    expect(finite(t)).toBe(true);
    expect(Math.abs(t.speed())).toBeLessThan(0.1);
    const p = t.pose();
    expect(p.pos[1]).toBeGreaterThan(0);
    expect(p.pos[1]).toBeLessThan(0.6);
    expect(Math.abs(p.quat[0])).toBeLessThan(0.05);
    expect(Math.abs(p.quat[2])).toBeLessThan(0.05);
  });

  it('mass equals computeStats mass', async () => {
    const { t } = await settled();
    expect(t.mass()).toBeCloseTo(computeStats(t.design).mass, 3);
  });

  it('full throttle moves forward (+z) without exceeding topSpeed', async () => {
    const { w, t } = await settled();
    const top = computeStats(t.design).topSpeed;
    const z0 = t.pose().pos[2];
    let max = 0;
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 5, () => (max = Math.max(max, t.speed())));
    expect(t.pose().pos[2] - z0).toBeGreaterThan(5);
    expect(max).toBeLessThanOrEqual(top * 1.05);
    expect(t.speed()).toBeGreaterThan(top * 0.6);
    expect(Math.abs(t.pose().pos[0])).toBeLessThan(1.5);
  });

  it('reverse throttle moves backward', async () => {
    const { w, t } = await settled();
    const z0 = t.pose().pos[2];
    t.setInput({ throttle: -1, steer: 0 });
    run(w, 3);
    expect(t.pose().pos[2]).toBeLessThan(z0 - 2);
    expect(t.speed()).toBeLessThan(0);
  });

  it('steer-only rotates yaw, positive steer toward -x', async () => {
    const { w, t } = await settled();
    const y0 = t.headingYaw();
    t.setInput({ throttle: 0, steer: 1 });
    run(w, 1);
    const dy = t.headingYaw() - y0;
    expect(Math.abs(dy)).toBeGreaterThan(0.5);
    expect(dy).toBeLessThan(0); // forward vector swings toward -x
    expect(finite(t)).toBe(true);
  });

  it('heavier design accelerates slower', async () => {
    const hd = heavyDesign();
    expect(validateDesign(hd).errors).toEqual([]);
    const a = await settled();
    const b = await settled(hd);
    a.t.setInput({ throttle: 1, steer: 0 });
    b.t.setInput({ throttle: 1, steer: 0 });
    run(a.w, 3);
    run(b.w, 3);
    expect(b.t.speed()).toBeLessThan(a.t.speed());
  });

  it('removing the +x tracks makes the tank veer', async () => {
    const { w, t } = await settled();
    t.removePart('track-r');
    t.setInput({ throttle: 1, steer: 0 });
    const y0 = t.headingYaw();
    run(w, 1.5);
    expect(finite(t)).toBe(true);
    expect(t.headingYaw() - y0).toBeGreaterThan(0.3);
  });

  it('removePart lowers mass without moving the pose', async () => {
    const { w, t } = await settled();
    const m0 = t.mass();
    const p0 = t.pose().pos;
    t.removePart('armor');
    t.removePart('armor'); // idempotent
    t.removePart('nope');
    expect(t.mass()).toBeCloseTo(m0 - 300, 3);
    w.step(DT);
    const p1 = t.pose().pos;
    expect(Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])).toBeLessThan(0.05);
  });

  it('rights an upside-down tank, no NaN', async () => {
    const w = await createWorld();
    const t = w.spawnTank(makeStarterDesign(), [0, 3, 0], 'player');
    t.setPose([0, 3, 0], [1, 0, 0, 0]); // upside down (180 deg about x)
    let bad = false;
    run(w, 5, () => {
      if (!finite(t)) bad = true;
    });
    expect(bad).toBe(false);
    const q = t.pose().quat;
    const upY = 1 - 2 * (q[0] * q[0] + q[2] * q[2]);
    expect(upY).toBeGreaterThan(0.8);
    expect(Math.abs(t.speed())).toBeLessThan(1);
  });

  it('two tanks coexist', async () => {
    const w = await createWorld();
    const a = w.spawnTank(makeStarterDesign(), [-5, 1, 0], 'player');
    const b = w.spawnTank(makeStarterDesign(), [5, 1, 0], 'enemy');
    expect(w.tanks.length).toBe(2);
    a.setInput({ throttle: 1, steer: 0 });
    run(w, 3);
    expect(a.pose().pos[2]).toBeGreaterThan(2);
    expect(Math.abs(b.pose().pos[2])).toBeLessThan(0.5);
    w.removeTank(b);
    expect(w.tanks.length).toBe(1);
  });
});
