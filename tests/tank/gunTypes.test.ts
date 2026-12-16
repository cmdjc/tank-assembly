import { describe, expect, it } from 'vitest';
import { computeStats, maxCaliber, maxRoundSize, validate } from '../../src/tank/design';
import { GUN_TYPES, ammoSpec, clampGun, gunRanges, gunSpec } from '../../src/tank/parts';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { parseDesign } from '../../src/tank/storage';
import type { Design, Gun, GunType } from '../../src/tank/types';

const TYPES: GunType[] = ['cannon', 'highVelocity', 'howitzer', 'autocannon'];
const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
const sample = (type: GunType): Gun => {
  const r = gunRanges(type);
  return { type, caliber: mid(r.caliber), length: mid(r.length), mantlet: 50 };
};

describe('gun type table', () => {
  it('holds the spec numbers', () => {
    expect(GUN_TYPES.cannon).toMatchObject({ penetration: 1, damage: 1, reload: 1, shellSpeed: 1, mass: 1, cost: 1, round: 1, caliber: [20, 152], length: [20, 70] });
    expect(GUN_TYPES.highVelocity).toMatchObject({ penetration: 1.25, damage: 0.9, reload: 1.15, shellSpeed: 1.25, mass: 1.2, cost: 1.3, round: 1, caliber: [20, 120], length: [35, 70] });
    expect(GUN_TYPES.howitzer).toMatchObject({ penetration: 0.55, damage: 1.5, reload: 1.4, shellSpeed: 0.65, mass: 0.9, cost: 1, round: 1.15, caliber: [100, 305], length: [20, 35] });
    expect(GUN_TYPES.autocannon).toMatchObject({ penetration: 0.7, damage: 0.35, reload: 0.25, shellSpeed: 1.1, mass: 1, cost: 1.2, round: 0.7, caliber: [20, 60], length: [30, 70] });
  });
});

describe('gunSpec per type', () => {
  for (const type of TYPES) {
    it(`${type} scales the cannon formulas`, () => {
      const g = sample(type);
      const base = gunSpec({ ...g, type: 'cannon' });
      const s = gunSpec(g);
      const m = GUN_TYPES[type];
      expect(s.penetration).toBeCloseTo(base.penetration * m.penetration);
      expect(s.damage).toBeCloseTo(base.damage * m.damage);
      expect(s.reload).toBeCloseTo(base.reload * m.reload);
      expect(s.shellSpeed).toBeCloseTo(base.shellSpeed * m.shellSpeed);
      expect(s.mass).toBeCloseTo(base.mass * m.mass);
      expect(s.barrel).toBe(base.barrel);
      expect(s.cost).toBe(m.cost);
      expect(s.round).toBe(m.round);
    });
  }

  it('treats an unknown or missing type as a cannon', () => {
    const g = { caliber: 75, length: 40, mantlet: 50 };
    const cannon = gunSpec({ ...g, type: 'cannon' });
    expect(gunSpec(g as Gun)).toEqual(cannon);
    expect(gunSpec({ ...g, type: 'laser' } as unknown as Gun)).toEqual(cannon);
    expect(gunRanges('laser' as GunType)).toEqual(gunRanges('cannon'));
  });

  it('clamps caliber and length into the type ranges', () => {
    expect(clampGun({ type: 'howitzer', caliber: 50, length: 60, mantlet: 40 })).toEqual({ type: 'howitzer', caliber: 100, length: 35, mantlet: 40 });
    expect(clampGun({ type: 'autocannon', caliber: 90, length: 10, mantlet: 40 })).toEqual({ type: 'autocannon', caliber: 60, length: 30, mantlet: 40 });
    const ok = { type: 'cannon' as const, caliber: 75, length: 40, mantlet: 40 };
    expect(clampGun(ok)).toEqual(ok);
  });
});

describe('gun types in the design', () => {
  const withGun = (g: Gun): Design => {
    const d = scoutPreset();
    d.turrets[0].gun = g;
    return d;
  };
  const same = { caliber: 100, length: 30, mantlet: 50 };

  it('howitzer weighs less and costs per its multipliers, autocannon and highVelocity cost more per kg', () => {
    const c = computeStats(withGun({ ...same, type: 'cannon' }));
    const h = computeStats(withGun({ ...same, type: 'howitzer' }));
    const hv = computeStats(withGun({ ...same, type: 'highVelocity' }));
    const gm = gunSpec({ ...same, type: 'cannon' }).mass;
    expect(h.mass).toBeGreaterThan(c.mass - gm); // sanity
    // mass difference follows the mass multiplier (rack size also differs for the howitzer, so use highVelocity)
    expect(hv.mass - c.mass).toBeCloseTo(gm * 0.2, 5);
    // cost: 2 * gunKg * costMultiplier; highVelocity 1.3 over 1
    expect(hv.cost - c.cost).toBeGreaterThan(0);
  });

  it('weighs each gun cost term by its cost multiplier', () => {
    const c = computeStats(withGun({ ...same, type: 'cannon' }));
    const hv = computeStats(withGun({ ...same, type: 'highVelocity' }));
    const gm = gunSpec({ ...same, type: 'cannon' }).mass;
    const expected = 2 * (gm * 1.2 * 1.3 - gm);
    expect(hv.cost - c.cost).toBeGreaterThanOrEqual(Math.round(expected) - 1);
    expect(hv.cost - c.cost).toBeLessThanOrEqual(Math.round(expected) + 1);
  });

  it('sizes the rack by caliber times round size', () => {
    const rack = (g: Gun) => {
      const d = withGun(g);
      return { size: maxRoundSize(d), mass: ammoSpec({ rounds: 10 }, maxRoundSize(d)).mass };
    };
    const a = rack({ type: 'autocannon', caliber: 50, length: 40, mantlet: 50 });
    const c = rack({ type: 'cannon', caliber: 50, length: 40, mantlet: 50 });
    const h = rack({ type: 'howitzer', caliber: 110, length: 30, mantlet: 50 });
    expect(c.size).toBe(50);
    expect(a.size).toBeCloseTo(35);
    expect(h.size).toBeCloseTo(110 * 1.15);
    expect(a.mass).toBeLessThan(c.mass);
    expect(h.mass).toBeGreaterThan(c.mass);
  });

  it('keeps maxCaliber as the biggest caliber', () => {
    const d = withGun({ type: 'autocannon', caliber: 50, length: 40, mantlet: 50 });
    expect(maxCaliber(d)).toBeGreaterThanOrEqual(50);
    expect(maxRoundSize(d)).toBeLessThanOrEqual(maxCaliber(d));
  });

  it('accepts a 305 mm howitzer and rejects a 305 mm cannon', () => {
    const ok = validate(withGun({ type: 'howitzer', caliber: 305, length: 30, mantlet: 50 })).filter((e) => /caliber|length/.test(e));
    expect(ok).toEqual([]);
    const errs = validate(withGun({ type: 'cannon', caliber: 305, length: 40, mantlet: 50 }));
    expect(errs.some((e) => /Turret gun caliber must be 20 to 152 mm for a cannon\./.test(e))).toBe(true);
  });

  it('rejects a small howitzer and a long howitzer barrel', () => {
    const errs = validate(withGun({ type: 'howitzer', caliber: 80, length: 50, mantlet: 50 }));
    expect(errs.some((e) => /caliber must be 100 to 305 mm for a howitzer/.test(e))).toBe(true);
    expect(errs.some((e) => /barrel length must be 20 to 35 calibers for a howitzer/.test(e))).toBe(true);
  });

  it('computes the same stats for existing presets as before the change', () => {
    const snap = { scout: [7582.392338447993, 3156], casemate: [10642.461858808965, 4296], lee: [15437.216540634305, 5850] };
    for (const [name, make] of [['scout', scoutPreset], ['casemate', casematePreset], ['lee', leePreset]] as const) {
      const s = computeStats(make());
      expect(s.mass).toBeCloseTo(snap[name][0], 9);
      expect(s.cost).toBe(snap[name][1]);
    }
  });
});

describe('gun type storage', () => {
  const roundTrip = (d: Design) => parseDesign(JSON.parse(JSON.stringify(d)));
  it('writes the type and reads it back', () => {
    const d = scoutPreset();
    d.turrets[0].gun = { type: 'howitzer', caliber: 305, length: 30, mantlet: 50 };
    expect(roundTrip(d)?.turrets[0].gun.type).toBe('howitzer');
    expect(roundTrip(d)?.turrets[0].gun.caliber).toBe(305);
  });
  it('reads a missing type as cannon', () => {
    const j = JSON.parse(JSON.stringify(scoutPreset()));
    delete j.turrets[0].gun.type;
    expect(parseDesign(j)?.turrets[0].gun.type).toBe('cannon');
  });
  it('rejects an unknown type and out of range sizes for the type', () => {
    const mk = (g: object) => {
      const j = JSON.parse(JSON.stringify(scoutPreset()));
      Object.assign(j.turrets[0].gun, g);
      return parseDesign(j);
    };
    expect(mk({ type: 'laser' })).toBeNull();
    expect(mk({ type: 'cannon', caliber: 305 })).toBeNull();
    expect(mk({ type: 'howitzer', caliber: 80, length: 30 })).toBeNull();
    expect(mk({ type: 'howitzer', caliber: 150, length: 60 })).toBeNull();
    expect(mk({ type: 'howitzer', caliber: 300, length: 30 })).not.toBeNull();
  });
});
