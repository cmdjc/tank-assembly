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
  side: 'left', z: 0, y: 1.5, bulge: 0.5, gun: { caliber: 57, length: 30, mantlet: 20 }, armor: 12, ...patch,
});
const wrapTank = (s: Sponson): Design => {
  const d = leePreset();
  return { ...d, hull: { ...d.hull, shape: rhomboid, upper: null }, running: { ...d.running, style: 'wrap' }, sponsons: [s] };
};
const trackErrors = (d: Design) => validate(d).filter((e) => e.includes('overlaps the track'));

describe('sponsons on a wrap track', () => {
  it('flags a sponson whose height lies inside the loop', () => {
    expect(trackErrors(wrapTank(sponson()))).toHaveLength(1);
  });

  it('allows a sponson that does not reach out to the track', () => {
    expect(trackErrors(wrapTank(sponson({ bulge: 0.01 })))).toEqual([]);
  });

  it('still lets the wheels style judge by its wheel loop', () => {
    const d = { ...wrapTank(sponson()), running: { ...leePreset().running } };
    // The rhomboid has no road wheel loop near y 1.5 where the wrap loop would be.
    expect(trackErrors(d)).toEqual([]);
  });
});
