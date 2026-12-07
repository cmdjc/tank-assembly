import { describe, it, expect } from 'vitest';
import { CATALOG, getPart } from '../src/parts/catalog';
import type { PlacedPart, TankDesign } from '../src/parts/types';
import {
  cellsOf,
  computeStats,
  makeStarterDesign,
  validateDesign,
} from '../src/logic/design';

const P = (uid: string, defId: string, pos: [number, number, number], rot: 0 | 1 | 2 | 3 = 0): PlacedPart => ({
  uid,
  defId,
  pos,
  rot,
});

// hull-light is 4x2x6 at origin: x 0..3, y 0..1, z 0..5; x-center = 2.
const hull = () => P('h', 'hull-light', [0, 0, 0]);
const trackL = () => P('tl', 'track-light', [-1, 0, 0]);
const trackR = () => P('tr', 'track-light', [4, 0, 0]);
const engine = () => P('e', 'engine-small', [1, 2, 0]);
const ring = () => P('r', 'turret-ring', [1, 2, 2]);
const gun = () => P('g', 'gun-light', [1, 2, 4]);
const design = (parts: PlacedPart[]): TankDesign => ({ name: 't', parts });
const minimal = () => [hull(), trackL(), trackR(), engine(), ring(), gun()];
const without = (uid: string) => minimal().filter((p) => p.uid !== uid);
const errs = (parts: PlacedPart[]) => validateDesign(design(parts)).errors;

describe('catalog', () => {
  it('has 10 unique ids and getPart works', () => {
    expect(CATALOG).toHaveLength(10);
    expect(new Set(CATALOG.map((p) => p.id)).size).toBe(10);
    for (const p of CATALOG) expect(getPart(p.id)).toBe(p);
    expect(getPart('nope')).toBeUndefined();
  });
});

describe('cellsOf', () => {
  it('lists size cells at rot 0', () => {
    const cells = cellsOf(P('a', 'track-light', [0, 0, 0]));
    expect(cells).toHaveLength(12);
    expect(Math.max(...cells.map((c) => c[2]))).toBe(5);
    expect(Math.max(...cells.map((c) => c[0]))).toBe(0);
  });
  it('respects rotation', () => {
    const cells = cellsOf(P('a', 'track-light', [0, 0, 0], 1));
    expect(cells).toHaveLength(12);
    expect(Math.max(...cells.map((c) => c[0]))).toBe(5);
    expect(Math.max(...cells.map((c) => c[2]))).toBe(0);
  });
  it('returns [] for unknown part', () => {
    expect(cellsOf(P('a', 'zzz', [0, 0, 0]))).toEqual([]);
  });
});

describe('validateDesign', () => {
  it('accepts a minimal tank', () => {
    expect(validateDesign(design(minimal()))).toEqual({ valid: true, errors: [] });
  });
  it('rejects missing hull', () => {
    expect(errs(without('h')).join('|')).toMatch(/exactly one hull/i);
  });
  it('rejects two hulls', () => {
    const e = errs([...minimal(), P('h2', 'hull-light', [20, 0, 0])]);
    expect(e.join('|')).toMatch(/exactly one hull/i);
  });
  it('rejects missing left track', () => {
    expect(errs(without('tl')).join('|')).toMatch(/track.*left/i);
  });
  it('rejects missing right track', () => {
    expect(errs(without('tr')).join('|')).toMatch(/track.*right/i);
  });
  it('rejects missing engine', () => {
    expect(errs(without('e')).join('|')).toMatch(/engine/i);
  });
  it('rejects missing turret ring', () => {
    expect(errs(without('r')).join('|')).toMatch(/exactly one turret ring/i);
  });
  it('rejects turret ring not on top of hull', () => {
    const parts = minimal().map((p) => (p.uid === 'r' ? { ...p, pos: [1, 5, 2] as [number, number, number] } : p));
    expect(errs(parts).join('|')).toMatch(/on top of the hull/i);
  });
  it('rejects missing gun', () => {
    expect(errs(without('g')).join('|')).toMatch(/gun.*attached/i);
  });
  it('rejects gun not touching the turret ring', () => {
    const parts = minimal().map((p) => (p.uid === 'g' ? { ...p, pos: [1, 2, 9] as [number, number, number] } : p));
    expect(errs(parts).join('|')).toMatch(/gun.*attached/i);
  });
  it('rejects overlapping parts', () => {
    const e = errs([...minimal(), P('a', 'armor-plate', [0, 0, 0])]);
    expect(e.join('|')).toMatch(/overlap/i);
  });
  it('rejects a disconnected part', () => {
    const e = errs([...minimal(), P('a', 'armor-plate', [30, 0, 30])]);
    expect(e.join('|')).toMatch(/not connected/i);
    expect(e.join('|')).not.toMatch(/overlap/i);
  });
  it('rejects unknown id without throwing', () => {
    let e: string[] = [];
    expect(() => {
      e = errs([...minimal(), P('x', 'laser-9000', [0, 0, 0])]);
    }).not.toThrow();
    expect(e.join('|')).toMatch(/unknown part/i);
    expect(e.join('|')).not.toMatch(/exactly one hull/i);
  });
  it('handles an empty design', () => {
    const r = validateDesign(design([]));
    expect(r.valid).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });
  it('gives distinct messages per failing rule', () => {
    const msgs = [
      errs(without('h')),
      errs(without('tl')),
      errs(without('tr')),
      errs(without('e')),
      errs(without('r')),
      errs(without('g')),
    ].map((e) => e[0]);
    expect(new Set(msgs).size).toBe(msgs.length);
  });
});

describe('makeStarterDesign', () => {
  it('is valid, uses only unlockedAfter 0 parts, and can drive and shoot', () => {
    const d = makeStarterDesign();
    expect(validateDesign(d)).toEqual({ valid: true, errors: [] });
    for (const p of d.parts) expect(getPart(p.defId)!.unlockedAfter).toBe(0);
    const s = computeStats(d);
    expect(s.dps).toBeGreaterThan(0);
    expect(s.topSpeed).toBeGreaterThan(0);
  });
  it('returns a fresh object each call', () => {
    expect(makeStarterDesign()).not.toBe(makeStarterDesign());
  });
});

describe('computeStats', () => {
  it('gives zeros, not NaN, for an empty design', () => {
    const s = computeStats(design([]));
    expect(s).toEqual({
      mass: 0, cog: [0, 0, 0], hp: 0, power: 0, powerToWeight: 0,
      topSpeed: 0, dps: 0, reload: 0, turnRate: 0,
    });
  });
  it('has finite values for a design with only unknown parts', () => {
    const s = computeStats(design([P('x', 'nope', [0, 0, 0])]));
    for (const v of [s.mass, ...s.cog, s.hp, s.powerToWeight, s.topSpeed, s.dps]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });
  it('sums mass, hp and power', () => {
    const s = computeStats(design(minimal()));
    const defs = minimal().map((p) => getPart(p.defId)!);
    expect(s.mass).toBeCloseTo(defs.reduce((a, d) => a + d.mass, 0));
    expect(s.hp).toBe(defs.reduce((a, d) => a + d.hp, 0));
    expect(s.power).toBe(getPart('engine-small')!.power);
    expect(s.powerToWeight).toBeCloseTo(s.power / s.mass);
  });
  it('computes dps and reload from guns', () => {
    const g = getPart('gun-light')!;
    const s = computeStats(design(minimal()));
    expect(s.dps).toBeCloseTo(g.damage! / g.reload!);
    expect(s.reload).toBe(g.reload);
    expect(s.turnRate).toBe(getPart('turret-ring')!.turnRate);
  });
  it('uses the slowest reload and summed dps with two guns', () => {
    const s = computeStats(design([...minimal(), P('g2', 'gun-heavy', [0, 2, 2])]));
    const l = getPart('gun-light')!, h = getPart('gun-heavy')!;
    expect(s.dps).toBeCloseTo(l.damage! / l.reload! + h.damage! / h.reload!);
    expect(s.reload).toBe(Math.max(l.reload!, h.reload!));
  });
  it('heavier armor lowers powerToWeight', () => {
    const base = computeStats(design(minimal()));
    const armored = computeStats(design([...minimal(), P('a', 'armor-plate', [1, 0, -1])]));
    expect(armored.powerToWeight).toBeLessThan(base.powerToWeight);
  });
  it('cog shifts toward added mass', () => {
    const base = computeStats(design(minimal()));
    const front = computeStats(design([...minimal(), P('a', 'armor-plate', [1, 0, -1])]));
    const back = computeStats(design([...minimal(), P('a', 'armor-plate', [1, 0, 6])]));
    expect(front.cog[2]).toBeLessThan(base.cog[2]);
    expect(back.cog[2]).toBeGreaterThan(base.cog[2]);
  });
  it('cog is in meters (cell * 0.5, cell centers)', () => {
    const s = computeStats(design([P('h', 'hull-light', [0, 0, 0])]));
    expect(s.cog).toEqual([1, 0.5, 1.5]);
  });
  it('a bigger engine raises topSpeed', () => {
    const small = computeStats(design(minimal()));
    const big = computeStats(
      design(minimal().map((p) => (p.uid === 'e' ? { ...p, defId: 'engine-large' } : p))),
    );
    expect(big.topSpeed).toBeGreaterThan(small.topSpeed);
  });
  it('topSpeed is capped by track grip (12 m/s per unit grip)', () => {
    const s = computeStats(
      design(minimal().map((p) => (p.uid === 'e' ? { ...p, defId: 'engine-large' } : p))),
    );
    expect(s.topSpeed).toBeLessThanOrEqual(getPart('track-light')!.grip! * 12 + 1e-9);
  });
});
