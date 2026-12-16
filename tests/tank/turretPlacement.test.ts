import { describe, expect, it } from 'vitest';
import { leePreset } from '../../src/tank/presets';
import { deckY, ringFits, turretPivot, validate } from '../../src/tank/design';
import { hullSolids, topAt, topOfSolids, turretSolidById } from '../../src/tank/geometry';
import { turretFrameChain, turretHeadingOf, turretOriginOf } from '../../src/tank/turrets';
import { fromTurretFrame } from '../../src/sim/combat';
import { loadDesign, saveDesign } from '../../src/tank/storage';
import { LIMITS } from '../../src/tank/types';
import type { Design } from '../../src/tank/types';

/** Lee with a small ring on the deck (t1) and a stacked turret t2 on t1. */
function stacked(): Design {
  const d = leePreset();
  d.turrets[0].ringRadius = 0.4;
  d.turrets.push({ ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringZ: 0.1, ringRadius: 0.25 });
  return d;
}

describe('ringX and mountYaw on the frame chain', () => {
  it('existing turrets have ringX 0 and mountYaw 0', () => {
    expect(leePreset().turrets.every((t) => t.ringX === 0 && t.mountYaw === 0)).toBe(true);
  });

  it('a deck turret with ringX stands at that x on the deck height there', () => {
    const d = leePreset();
    d.turrets[0].ringRadius = 0.4;
    d.turrets[0].ringX = 0.3;
    const o = turretOriginOf(d, 't1');
    expect(o[0]).toBeCloseTo(0.3);
    expect(o[2]).toBeCloseTo(d.turrets[0].ringZ);
    expect(o[1]).toBeCloseTo(topOfSolids(hullSolids(d), d.turrets[0].ringZ, 0.3)!.y);
  });

  it('topAt returns the deck height at an x offset and null beyond the side', () => {
    const solid = turretSolidById(leePreset(), 't1')!;
    expect(topAt(solid, 0, 0)!.y).toBeCloseTo(topAt(solid, 0)!.y);
    expect(topAt(solid, 0, 5)).toBeNull();
  });

  it('heading is the sum of mountYaw down the chain', () => {
    const d = stacked();
    d.turrets[0].mountYaw = 0.5;
    d.turrets[1].mountYaw = -0.2;
    expect(turretHeadingOf(d, 't1')).toBeCloseTo(0.5);
    expect(turretHeadingOf(d, 't2')).toBeCloseTo(0.3);
    expect(turretFrameChain(d, 't2').map((f) => f.heading)).toEqual([expect.closeTo(0.5), expect.closeTo(0.3)]);
    expect(turretHeadingOf(d, 'nope')).toBe(0);
  });

  it("a child's offset is rotated by the parent's heading (sim convention)", () => {
    const d = stacked();
    d.turrets[0].mountYaw = Math.PI / 2;
    d.turrets[1].ringX = 0.1;
    d.turrets[1].ringZ = 0.1;
    const parent = turretOriginOf(d, 't1');
    const roof = topAt(turretSolidById(d, 't1')!, 0.1, 0.1)!.y;
    const expected = fromTurretFrame([0.1, roof, 0.1], [0, 0, 0], Math.PI / 2);
    const o = turretOriginOf(d, 't2');
    expect(o[0]).toBeCloseTo(parent[0] + expected[0]);
    expect(o[1]).toBeCloseTo(parent[1] + roof);
    expect(o[2]).toBeCloseTo(parent[2] + expected[2]);
    // a quarter turn sends local +z to hull +x
    expect(o[0] - parent[0]).toBeCloseTo(0.1);
    expect(o[2] - parent[2]).toBeCloseTo(-0.1);
  });

  it('a parent heading of zero leaves the child offset unrotated', () => {
    const d = stacked();
    d.turrets[1].ringX = 0.05;
    const p = turretOriginOf(d, 't1');
    const o = turretOriginOf(d, 't2');
    expect(o[0] - p[0]).toBeCloseTo(0.05);
    expect(o[2] - p[2]).toBeCloseTo(0.1);
  });

  it('deckY and turretPivot use the first turret x', () => {
    const d = leePreset();
    d.turrets[0].ringRadius = 0.4;
    d.turrets[0].ringX = 0.3;
    expect(turretPivot(d)).toEqual([0.3, deckY(d), d.turrets[0].ringZ]);
  });
});

describe('ring fit and overlap with x', () => {
  it('ringFits takes an x and rejects a ring hanging off the side', () => {
    const solids = hullSolids(leePreset());
    expect(ringFits(solids, 0, 0.4, 0)).toBe(true);
    expect(ringFits(solids, 0, 0.4, 5)).toBe(false);
  });

  it('a ring pushed sideways off the deck is invalid and names the turret', () => {
    const d = leePreset();
    d.turrets[0].ringRadius = 0.4;
    d.turrets[0].ringX = 1.4;
    expect(validate(d).join('\n')).toMatch(/turret ring does not fit/i);
  });

  it('a small ring at a modest x is valid', () => {
    const d = leePreset();
    d.turrets[0].ringRadius = 0.4;
    d.turrets[0].ringX = 0.2;
    expect(validate(d)).toEqual([]);
  });

  it('a stacked ring off the side of its parent roof does not fit', () => {
    const d = stacked();
    d.turrets[1].ringX = 0.45;
    expect(validate(d).join('\n')).toMatch(/Turret "t2" ring does not fit on the roof of turret "t1"/);
  });

  it('siblings side by side overlap by 2D distance, not by z alone', () => {
    const d = leePreset();
    d.turrets[0].ringRadius = 0.4;
    d.turrets[0].ringX = -0.45;
    d.turrets.push({ ...structuredClone(d.turrets[0]), id: 't2', ringX: 0.45 });
    expect(validate(d).join('\n')).not.toMatch(/overlap/);
    d.turrets[1].ringX = -0.1;
    expect(validate(d).join('\n')).toMatch(/rings of turrets "t1" and "t2" overlap/);
  });
});

describe('storage of ringX and mountYaw', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return {
      length: 0, clear: () => m.clear(), getItem: (k: string) => m.get(k) ?? null, key: () => null,
      removeItem: (k: string) => void m.delete(k), setItem: (k: string, v: string) => void m.set(k, v),
    } as Storage;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reload = (mutate: (j: any) => void, base: Design = leePreset()): Design | null => {
    const s = mem();
    saveDesign(0, base, s);
    const key = 'tank-assembly:v2:design:0';
    const j = JSON.parse(s.getItem(key)!);
    mutate(j);
    s.setItem(key, JSON.stringify(j));
    return loadDesign(0, s);
  };

  it('always writes both fields', () => {
    const s = mem();
    saveDesign(0, leePreset(), s);
    const j = JSON.parse(s.getItem('tank-assembly:v2:design:0')!);
    expect(j.turrets[0]).toMatchObject({ ringX: 0, mountYaw: 0 });
  });

  it('missing fields load as 0', () => {
    const d = reload((j) => {
      delete j.turrets[0].ringX;
      delete j.turrets[0].mountYaw;
    })!;
    expect(d.turrets[0].ringX).toBe(0);
    expect(d.turrets[0].mountYaw).toBe(0);
  });

  it('round trips values', () => {
    const base = leePreset();
    base.turrets[0].ringRadius = 0.4;
    base.turrets[0].ringX = 0.25;
    base.turrets[0].mountYaw = 2.5;
    const d = reload(() => {}, base)!;
    expect(d.turrets[0].ringX).toBe(0.25);
    expect(d.turrets[0].mountYaw).toBe(2.5);
  });

  it('rejects out-of-range and non-finite values', () => {
    expect(reload((j) => (j.turrets[0].ringX = LIMITS.turretX[1] + 0.1))).toBeNull();
    expect(reload((j) => (j.turrets[0].ringX = null))).toBeNull();
    expect(reload((j) => (j.turrets[0].ringX = '0'))).toBeNull();
    expect(reload((j) => (j.turrets[0].mountYaw = 4))).toBeNull();
    expect(reload((j) => (j.turrets[0].mountYaw = null))).toBeNull();
  });
});
