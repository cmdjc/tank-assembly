import { describe, it, expect } from 'vitest';
import {
  applyShell,
  createDamageState,
  penetrate,
  status,
  stepDamage,
  type DamageState,
} from '../../src/tank/damage';
import { buildSolid, raySolid, type Face } from '../../src/tank/geometry';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, V3 } from '../../src/tank/types';

const rad = (d: number): number => (d * Math.PI) / 180;
const shell = (penetration: number, damage = 50, caliber = 75) => ({ penetration, damage, caliber });
const norm = (v: V3): V3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** Hits the hull from `from` towards `to` and returns the face and point. */
function hullHit(d: Design, from: V3, to: V3): { face: Face; point: V3; dir: V3 } {
  const solid = buildSolid(d.hull.shape)!;
  const h = raySolid(solid, from, to)!;
  expect(h).not.toBeNull();
  return { face: h.face, point: h.point, dir: norm([to[0] - from[0], to[1] - from[1], to[2] - from[2]]) };
}

describe('penetrate', () => {
  it('50 mm plate head-on: 49 bounces, 51 penetrates', () => {
    expect(penetrate(50, 1, 49)).toBe('bounced');
    expect(penetrate(50, 1, 51)).toBe('penetrated');
  });
  it('60 degrees doubles the effective thickness', () => {
    const c = Math.cos(rad(60));
    expect(penetrate(50, c, 99)).toBe('bounced');
    expect(penetrate(50, c, 101)).toBe('penetrated');
  });
  it('ricochets beyond 70 degrees whatever the penetration', () => {
    expect(penetrate(50, Math.cos(rad(75)), 1000)).toBe('ricochet');
    expect(penetrate(50, Math.cos(rad(69)), 1000)).toBe('penetrated');
  });
});

describe('applyShell', () => {
  it('rear shot reaches the engine and damages it', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    const hit = hullHit(d, [0, 0.4, -5], [0, 0.4, 0]);
    const r = applyShell(d, s, { solid: 'hull', ...hit }, shell(200), () => 0.99);
    expect(r.result).toBe('penetrated');
    expect(r.damaged[0]).toBe('Engine');
    expect(s.internals.engine).toBeLessThan(100);
  });
  it('a bounce damages nothing', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    const hit = hullHit(d, [0, 0.4, -5], [0, 0.4, 0]);
    const r = applyShell(d, s, { solid: 'hull', ...hit }, shell(5), () => 0);
    expect(r).toEqual({ result: 'bounced', damaged: [] });
    expect(s.internals.engine).toBe(100);
  });
  it('each internal crossed costs 30 mm of leftover penetration', () => {
    const d = scoutPreset();
    const hit = hullHit(d, [0, 0.4, -5], [0, 0.4, 0]);
    // Rear plate 20 mm (square on). Leftover 35: engine (30) then 5 left, the ammo rack is still reached.
    const s = createDamageState(d);
    const r = applyShell(d, s, { solid: 'hull', ...hit }, shell(55), () => 0.99);
    expect(r.damaged).toEqual(['Engine', 'Ammo rack']);
    const s2 = createDamageState(d);
    const r2 = applyShell(d, s2, { solid: 'hull', ...hit }, shell(45), () => 0.99);
    expect(r2.damaged).toEqual(['Engine']);
  });
  it('ammo hit explodes with rng 0 and not with rng 1 or empty ammo', () => {
    const d = scoutPreset();
    const hit = hullHit(d, [0, 0.35, -5], [0, 0.35, 0]);
    const run = (rng: number, ammo?: number): DamageState => {
      const s = createDamageState(d);
      if (ammo !== undefined) s.ammo = ammo;
      applyShell(d, s, { solid: 'hull', ...hit }, shell(300), () => rng);
      return s;
    };
    expect(run(0).exploded).toBe(true);
    expect(run(0.99).exploded).toBe(false);
    expect(run(0, 0).exploded).toBe(false);
  });
  it('fuel hit leaks and may start a fire', () => {
    const d = scoutPreset();
    const hit = hullHit(d, [5, 0.45, 0], [0, 0.45, 0]);
    const s = createDamageState(d);
    const r = applyShell(d, s, { solid: 'hull', ...hit }, shell(300), () => 0);
    expect(r.damaged).toContain('Fuel tank');
    expect(s.fire).toBeGreaterThan(0);
    expect(s.fireAt).toBe('fuel-left');
    const before = s.fuel;
    stepDamage(d, s, 1);
    expect(s.fuel).toBeLessThan(before - 4);
    const s2 = createDamageState(d);
    applyShell(d, s2, { solid: 'hull', ...hit }, shell(300), () => 0.99);
    expect(s2.fire).toBe(0);
  });
  it('mantlet replaces a thinner plate near the gun axis', () => {
    const d = scoutPreset();
    const t = buildSolid(d.turrets[0].shape)!;
    const h = raySolid(t, [0, 0.28, 5], [0, 0.28, 0])!;
    const hit = { solid: 'turret' as const, face: h.face, point: h.point, dir: [0, 0, -1] as V3 };
    // Turret front plate 40 mm sloped (44 effective), mantlet 45 (49 effective).
    expect(h.face.cls).toBe('front');
    const base = createDamageState(d);
    expect(applyShell(d, base, hit, shell(47), () => 1).result).toBe('penetrated');
    const guarded = createDamageState(d);
    expect(applyShell(d, guarded, { ...hit, mantlet: 45 }, shell(47), () => 1).result).toBe('bounced');
  });
});

describe('stepDamage', () => {
  it('fire damages neighbours within 1 m, then stops', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    s.fire = 2;
    s.fireAt = 'fuel-left'; // 0.65, 0.45, 0
    stepDamage(d, s, 1);
    expect(s.internals['ammo']).toBeLessThan(100 - 9.9); // 0.9 m away: 10 hp/s
    expect(s.internals['fuel-right']).toBe(100); // 1.3 m away
    stepDamage(d, s, 1);
    expect(s.fire).toBe(0);
    expect(s.fireAt).toBeNull();
    const after = s.internals['ammo'];
    stepDamage(d, s, 1);
    expect(s.internals['ammo']).toBe(after);
  });
  it('leak drains fuel to 0 and the tank stops', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    s.leaks = ['fuel-left'];
    expect(status(d, s).canDrive).toBe(true);
    for (let i = 0; i < 1000; i++) stepDamage(d, s, 0.1);
    expect(s.fuel).toBe(0);
    const st = status(d, s);
    expect(st.canDrive).toBe(false);
    expect(st.reasons).toContain('Out of fuel');
  });
});

describe('status', () => {
  it('fresh tank is alive, can drive and fire', () => {
    const d = scoutPreset();
    const st = status(d, createDamageState(d));
    expect(st).toMatchObject({ alive: true, canDrive: true, canFire: { turret: true, casemate: false } });
  });
  it('dead when cannot move and cannot fire', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    s.internals.engine = 0;
    expect(status(d, s).alive).toBe(true); // can still shoot
    expect(status(d, s).reasons).toContain('Engine destroyed');
    s.guns.turret = 0;
    expect(status(d, s).alive).toBe(false);
  });
  it('out of ammo and immobile is dead; out of ammo but mobile is alive', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    s.ammo = 0;
    expect(status(d, s)).toMatchObject({ alive: true, canFire: { turret: false } });
    expect(status(d, s).reasons).toContain('Out of ammo');
    s.tracks.left = 0;
    expect(status(d, s).canDrive).toBe(true);
    expect(status(d, s).reasons).toContain('Left track destroyed');
    s.tracks.right = 0;
    expect(status(d, s)).toMatchObject({ alive: false, canDrive: false });
  });
  it('explosion kills', () => {
    const d = casematePreset();
    const s = createDamageState(d);
    s.exploded = true;
    expect(status(d, s)).toMatchObject({ alive: false, canDrive: false, canFire: { casemate: false } });
  });
});
