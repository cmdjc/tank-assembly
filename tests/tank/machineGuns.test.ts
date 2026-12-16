import { describe, expect, it } from 'vitest';
import { computeStats, internalFits, internalBox, validate } from '../../src/tank/design';
import { isMg, mgBoxSpec, mgSpec } from '../../src/tank/parts';
import { casematePreset, leePreset, markVPreset, scoutPreset } from '../../src/tank/presets';
import { LIMITS, type Design, type Gun, type Internal } from '../../src/tank/types';

const mg = (caliber: number): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });
const box = (rounds: number, id = 'mgb'): Internal & { rounds: number } => ({ id, kind: 'mgbox', pos: [0, 0.3, -1], axis: 'z', mount: 'hull', rounds });

/** The casemate tank with a machine gun as its hull gun. */
function mgScout(caliber = 7.7): Design {
  const d = casematePreset();
  d.casemate = d.casemate ? { ...d.casemate, gun: mg(caliber) } : null;
  return d;
}

describe('machine gun data model', () => {
  it('mgSpec figures follow the Global Constraints (7.7 mm and 14.5 mm)', () => {
    const a = mgSpec(mg(7.7));
    expect(a.rate).toBeCloseTo(12 - 0.4 * 0.7, 9);
    expect(a.damage).toBeCloseTo(2.31, 9);
    expect(a.penetration).toBeCloseTo(3.85, 9);
    expect(a.bulletSpeed).toBe(700);
    expect(a.spread).toBe(0.6);
    expect(a.mass).toBeCloseTo(3.08, 9);
    expect(a.barrel).toBeCloseTo(0.462, 9);
    const b = mgSpec(mg(14.5));
    expect(b.rate).toBeCloseTo(12 - 0.4 * 7.5, 9);
    expect(b.damage).toBeCloseTo(4.35, 9);
    expect(b.penetration).toBeCloseTo(7.25, 9);
    expect(b.mass).toBeCloseTo(5.8, 9);
    expect(LIMITS.mgCaliber).toEqual([7, 15]);
    expect(LIMITS.mgRounds).toEqual([100, 2000]);
  });

  it('penetration is below the thinnest armor for every legal caliber', () => {
    for (let c = LIMITS.mgCaliber[0]; c <= LIMITS.mgCaliber[1]; c += 0.5) {
      expect(mgSpec(mg(c)).penetration).toBeLessThan(LIMITS.armor[0]);
    }
  });

  it('isMg is true only for kind mg', () => {
    expect(isMg(mg(8))).toBe(true);
    expect(isMg({ caliber: 8, length: 30, mantlet: 20 })).toBe(false);
  });

  it('an mgbox adds mass and its rounds to the stats', () => {
    const base = mgScout();
    const withBox = { ...base, internals: [...base.internals, box(500)] };
    const a = computeStats(base);
    const b = computeStats(withBox);
    expect(a.mgRounds).toBe(0);
    expect(b.mgRounds).toBe(500);
    expect(b.mass - a.mass).toBeCloseTo(mgBoxSpec({ rounds: 500 }).mass, 6);
    expect(mgBoxSpec({ rounds: 500 }).mass).toBeCloseTo(5 + 0.03 * 500, 9);
    expect(b.ammo).toBe(a.ammo); // cannon rounds are a separate pool
    expect(b.guns).toHaveLength(a.guns.length);
    expect(b.guns[0].slot).toBe('casemate');
  });

  it('an MG gun counts its mass in the totals', () => {
    const cannon = casematePreset();
    const m = mgScout();
    expect(computeStats(m).mass).toBeLessThan(computeStats(cannon).mass);
    const g = computeStats(m).guns[0];
    expect(g.penetration).toBeCloseTo(mgSpec(mg(7.7)).penetration, 9);
  });

  it('an mgbox has a sensible box extent that the placement code accepts', () => {
    const d = mgScout();
    const i = box(300);
    d.internals.push(i);
    const spec = mgBoxSpec(i);
    expect(spec.length).toBeGreaterThan(0.2);
    expect(spec.radius).toBeGreaterThan(0.05);
    const b = internalBox(i, d);
    expect(b.max[2] - b.min[2]).toBeCloseTo(spec.length, 9);
    expect(typeof internalFits(d, i)).toBe('boolean');
  });

  it('validate flags an MG with no mgbox', () => {
    expect(validate(mgScout()).some((e) => e.includes('has no ammunition box'))).toBe(true);
    const d = mgScout();
    d.internals.push(box(300));
    expect(validate(d).some((e) => e.includes('has no ammunition box'))).toBe(false);
  });

  it('validate flags an MG caliber outside 7..15', () => {
    for (const c of [6, 16, 37]) {
      const d = mgScout(c);
      d.internals.push(box(300));
      expect(validate(d).some((e) => e.includes('caliber'))).toBe(true);
    }
    const ok = mgScout(12.7);
    ok.internals.push(box(300));
    expect(validate(ok).some((e) => e.includes('caliber'))).toBe(false);
  });

  it('validate flags mgbox rounds out of range', () => {
    for (const r of [99, 2001, 150.5]) {
      const d = mgScout();
      d.internals.push(box(r));
      expect(validate(d).some((e) => e.includes('rounds'))).toBe(true);
    }
  });

  it('a cannon with kind absent keeps every old number', () => {
    const lee = leePreset();
    const s = computeStats(lee);
    expect(s.mgRounds).toBe(0);
    for (const g of s.guns) expect(Object.keys(g).sort()).toEqual(['damage', 'penetration', 'reload', 'slot']);
    expect(validate(lee)).toEqual([]);
    expect(validate(casematePreset())).toEqual([]);
    expect(validate(markVPreset())).toEqual([]);
  });
});
