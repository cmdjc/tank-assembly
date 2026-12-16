import { describe, expect, it } from 'vitest';
import { validate } from '../../src/tank/design';
import { leePreset } from '../../src/tank/presets';
import type { Design, Shape, Sponson } from '../../src/tank/types';

const rhomboid: Shape = [
  { z: 2.4, y: 1.6, w: 0.6 },
  { z: 1.2, y: 2.6, w: 0.8 },
  { z: -1.2, y: 2.6, w: 0.8 },
  { z: -2.4, y: 1.6, w: 0.6 },
  { z: -1.2, y: 0.4, w: 0.8 },
  { z: 1.2, y: 0.4, w: 0.8 },
];
const sponson = (patch: Partial<Sponson> = {}): Sponson => ({
  side: 'left', z: 0, y: 1.5, bulge: 0.5, gun: { type: 'cannon', caliber: 57, length: 30, mantlet: 20 }, armor: 12, ...patch,
});
const wrapTank = (s: Sponson): Design => {
  const d = leePreset();
  return { ...d, hull: { ...d.hull, shape: rhomboid, upper: null }, running: { ...d.running, style: 'wrap' }, sponsons: [s] };
};
const trackErrors = (d: Design) => validate(d).filter((e) => e.includes('overlaps the track'));

describe('sponsons on a wrap track', () => {
  it('allows a sponson inside the loop and clear of the track band', () => {
    expect(trackErrors(wrapTank(sponson()))).toEqual([]);
  });

  it('flags a sponson crossing the belly run of the track', () => {
    expect(trackErrors(wrapTank(sponson({ y: 0.45 })))).toHaveLength(1);
  });

  it('lets a Mark V style sponson sit mid-hull inside the rhomboid', () => {
    const d = leePreset();
    const shape: Shape = [
      { z: 4, y: 0.2, w: 1 }, { z: 3, y: 1.9, w: 1 }, { z: -3, y: 1.9, w: 1 },
      { z: -4, y: 0.2, w: 1 }, { z: -2.5, y: 0, w: 1 }, { z: 2.5, y: 0, w: 1 },
    ];
    const mk = (side: 'left' | 'right', y: number, z = 0): Sponson =>
      ({ side, z, y, bulge: 0.7, gun: { type: 'cannon', caliber: 57, length: 23, mantlet: 15 }, armor: 12 });
    const build = (y: number, z = 0): Design => ({
      ...d, turrets: [], hull: { ...d.hull, shape, upper: null }, running: { ...d.running, style: 'wrap' },
      sponsons: [mk('left', y, z), mk('right', y, z)],
    });
    expect(trackErrors(build(1.0))).toEqual([]);
    expect(trackErrors(build(1.85)).length).toBeGreaterThan(0);
    expect(() => validate(build(1.0, 3.6))).not.toThrow();
    const nose = validate(build(1.0, 3.6));
    expect(nose.some((e) => e.includes('overlaps the track') || e.includes('within the hull length') || e.includes('length position'))).toBe(true);
    const bad = { ...build(1.0), hull: { ...d.hull, shape: [{ z: NaN, y: Infinity, w: 1 }, { z: 0, y: 0, w: 1 }] as Shape, upper: null } };
    expect(() => validate(bad)).not.toThrow();
  });

  it('still lets the wheels style judge by its wheel loop', () => {
    const d = { ...wrapTank(sponson()), running: { ...leePreset().running } };
    // The rhomboid has no road wheel loop near y 1.5 where the wrap loop would be.
    expect(trackErrors(d)).toEqual([]);
  });
});
