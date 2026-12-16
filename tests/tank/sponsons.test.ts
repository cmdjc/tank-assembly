import { describe, expect, it } from 'vitest';
import { leePreset, scoutPreset, casematePreset } from '../../src/tank/presets';
import { computeStats, validate } from '../../src/tank/design';
import { boundsOf, hullSolids, sponsonSolid } from '../../src/tank/geometry';
import { sponsonSlot, sponsonsOf } from '../../src/tank/turrets';
import { loadDesign, parseDesign, saveDesign } from '../../src/tank/storage';
import type { Design, Sponson } from '../../src/tank/types';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

const sponson = (side: 'left' | 'right', patch: Partial<Sponson> = {}): Sponson => ({
  side,
  z: 0,
  y: 0.9,
  bulge: 0.5,
  gun: { type: 'cannon', caliber: 57, length: 30, mantlet: 20 },
  armor: 12,
  ...patch,
});

const withSponsons = (...s: Sponson[]): Design => ({ ...leePreset(), sponsons: s });

describe('sponson data', () => {
  it('sponsonSlot names are sponson-left and sponson-right', () => {
    expect(sponsonSlot('left')).toBe('sponson-left');
    expect(sponsonSlot('right')).toBe('sponson-right');
  });

  it('sponsonsOf lists the sponsons, none when the field is absent', () => {
    expect(sponsonsOf(leePreset())).toEqual([]);
    expect(sponsonsOf(withSponsons(sponson('left'))).map((s) => s.side)).toEqual(['left']);
  });

  it('a valid sponson pair passes validation', () => {
    expect(validate(withSponsons(sponson('left'), sponson('right')))).toEqual([]);
  });

  it('two sponsons on one side are invalid', () => {
    const errors = validate(withSponsons(sponson('left'), sponson('left', { z: 1 })));
    expect(errors.some((e) => /one sponson per side|two sponsons/i.test(e))).toBe(true);
  });

  it('a bulge overlapping the track is invalid', () => {
    const errors = validate(withSponsons(sponson('left', { y: 0.4 })));
    expect(errors.some((e) => /track/i.test(e) && /sponson/i.test(e))).toBe(true);
  });

  it('a sponson outside the hull length is invalid', () => {
    const d = withSponsons(sponson('right', { z: 1.9 }));
    d.hull.shape = d.hull.shape.map((p) => ({ ...p, z: p.z * 0.5 }));
    d.hull.upper = d.hull.upper && d.hull.upper.map((p) => ({ ...p, z: p.z * 0.5 }));
    const errors = validate(d);
    expect(errors.some((e) => /sponson/i.test(e) && /hull length/i.test(e))).toBe(true);
  });

  it('non-finite and out-of-range values are invalid and keep stats finite', () => {
    const d = withSponsons(sponson('left', { z: NaN, bulge: Infinity, armor: NaN, gun: { type: 'cannon', caliber: NaN, length: 30, mantlet: 20 } }));
    expect(validate(d).length).toBeGreaterThan(0);
    const stats = computeStats(d);
    expect(Number.isFinite(stats.mass)).toBe(true);
    expect(Number.isFinite(stats.cost)).toBe(true);
    expect(validate(withSponsons(sponson('left', { bulge: 5 }))).some((e) => /bulge/i.test(e))).toBe(true);
  });

  it('a sponson adds mass and cost, and none leaves stats unchanged', () => {
    const base = computeStats(leePreset());
    expect(computeStats({ ...leePreset(), sponsons: [] })).toEqual(base);
    const one = computeStats(withSponsons(sponson('left')));
    expect(one.mass).toBeGreaterThan(base.mass);
    expect(one.cost).toBeGreaterThan(base.cost);
    const two = computeStats(withSponsons(sponson('left'), sponson('right')));
    expect(two.mass).toBeGreaterThan(one.mass);
    expect(one.guns.some((g) => g.slot === 'sponson-left')).toBe(true);
  });

  it('sponsonSolid is a box on its own side, outside the hull half width', () => {
    const d = withSponsons(sponson('left'), sponson('right'));
    const [l, r] = [sponsonSolid(d, d.sponsons![0]), sponsonSolid(d, d.sponsons![1])];
    const hull = boundsOf(hullSolids(d))!;
    const lb = boundsOf([l])!;
    const rb = boundsOf([r])!;
    expect(lb.min[0]).toBeGreaterThan(0.9);
    expect(lb.max[0]).toBeGreaterThan(lb.min[0] + 0.45);
    expect(lb.max[0]).toBeLessThan(hull.max[0] + 1);
    expect(rb.max[0]).toBeCloseTo(-lb.min[0], 6);
    expect(rb.min[0]).toBeCloseTo(-lb.max[0], 6);
    expect(l.volume).toBeGreaterThan(0);
  });

  it('sponsonSolid stays finite for non-finite input', () => {
    const d = withSponsons(sponson('left', { z: NaN, y: NaN, bulge: NaN }));
    const b = boundsOf([sponsonSolid(d, d.sponsons![0])])!;
    expect([...b.min, ...b.max].every(Number.isFinite)).toBe(true);
  });

  it('works on tanks without turrets or hull gun', () => {
    for (const base of [scoutPreset(), casematePreset()]) {
      expect(Number.isFinite(computeStats({ ...base, sponsons: [sponson('right', { y: 0.6 })] }).mass)).toBe(true);
    }
  });
});

describe('sponson storage', () => {
  it('round-trips sponsons and loads old saves as none', () => {
    const store = new MemoryStorage();
    const d = withSponsons(sponson('left'), sponson('right', { bulge: 0.7 }));
    expect(saveDesign(0, d, store)).toBe(true);
    expect(loadDesign(0, store)?.sponsons).toEqual(d.sponsons);
    const old = JSON.parse(JSON.stringify(leePreset()));
    delete old.sponsons;
    const loaded = parseDesign(old)!;
    expect(loaded.version).toBe(3);
    expect(sponsonsOf(loaded)).toEqual([]);
  });

  it('clamps values to LIMITS and drops unknown sides and malformed entries', () => {
    const j = JSON.parse(JSON.stringify(leePreset()));
    j.sponsons = [
      { ...sponson('left'), bulge: 9, armor: 1000, z: -50 },
      { ...sponson('right'), side: 'top' },
      { ...sponson('right'), bulge: 'x' },
      'junk',
    ];
    const s = parseDesign(j)!.sponsons!;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ side: 'left', bulge: 1.6, armor: 200, z: -2 });
  });

  it('a non-array sponsons field loads as none', () => {
    const j = JSON.parse(JSON.stringify(leePreset()));
    j.sponsons = 5;
    expect(sponsonsOf(parseDesign(j)!)).toEqual([]);
  });
});
