import { describe, expect, it } from 'vitest';
import { resolveHit, type Shell } from '../../src/sim/combat';
import { createWorld } from '../../src/sim/world';
import { trackBoxes } from '../../src/tank/damage';
import { leePreset } from '../../src/tank/presets';
import type { Design, Shape } from '../../src/tank/types';

const rhomboid: Shape = [
  { z: 2.4, y: 1.6, w: 0.6 },
  { z: 1.2, y: 2.6, w: 0.8 },
  { z: -1.2, y: 2.6, w: 0.8 },
  { z: -2.4, y: 1.6, w: 0.6 },
  { z: -1.2, y: 0.4, w: 0.8 },
  { z: 1.2, y: 0.4, w: 0.8 },
];
const wrapTank = (): Design => {
  const d = leePreset();
  return { ...d, hull: { ...d.hull, shape: rhomboid, upper: undefined }, running: { ...d.running, style: 'wrap' } } as Design;
};
const shell = (): Shell => ({ pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'enemy', penetration: 100, damage: 50, caliber: 50, age: 0 });

describe('wrap tracks in the sim', () => {
  it('ground contacts cover the flat belly only', async () => {
    const w = await createWorld();
    const t = w.spawnTank(wrapTank(), [0, 0.6, 0], 'player');
    const zs = t.trackPoints().map((p) => p[2]);
    expect(Math.min(...zs)).toBeCloseTo(-1.2);
    expect(Math.max(...zs)).toBeCloseTo(1.2);
  });

  it('track hit boxes are finite and cover the whole loop', () => {
    const boxes = trackBoxes(wrapTank());
    expect(boxes).toHaveLength(2);
    for (const b of boxes) {
      expect([...b.min, ...b.max].every(Number.isFinite)).toBe(true);
      expect(b.max[2] - b.min[2]).toBeGreaterThan(4.8);
      expect(b.max[1]).toBeGreaterThan(2.6);
      expect(b.min[1]).toBeLessThan(0.4);
    }
  });

  it('a shell into the belly track damages the track', async () => {
    const w = await createWorld();
    const t = w.spawnTank(wrapTank(), [0, 0.6, 0], 'player');
    const b = t.trackBoxes[0];
    const x = (b.min[0] + b.max[0]) / 2;
    const rng = () => 0.5;
    const hit = resolveHit(t, t.toWorld([x, 0.38, 0]), t.toWorld([x - 10, 0.38, 0]), shell(), rng);
    expect(hit?.result).toBe('track');
  });

  it('a wheels design is unchanged', async () => {
    const d = leePreset();
    const b = trackBoxes(d)[0];
    expect(b.max[1]).toBeLessThan(2);
  });
});
