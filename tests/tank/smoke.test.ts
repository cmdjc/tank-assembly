import { describe, expect, it } from 'vitest';
import { SMOKE, smokeBlocks, smokeFade, smokeRadius, type SmokeCloud } from '../../src/tank/smoke';

const cloud = (age: number): SmokeCloud => ({ id: 1, pos: [0, SMOKE.RISE, 100], age, radius: SMOKE.RADIUS, life: SMOKE.LIFE });

describe('smoke clouds', () => {
  it('grow quickly and are gone after about 15 s', () => {
    expect(smokeRadius(0)).toBeGreaterThan(0);
    expect(smokeRadius(0)).toBeLessThan(SMOKE.RADIUS / 2);
    expect(smokeRadius(SMOKE.GROW)).toBe(SMOKE.RADIUS);
    expect(SMOKE.GROW).toBeLessThanOrEqual(2);
    expect(smokeRadius(SMOKE.LIFE - 0.1)).toBe(SMOKE.RADIUS);
    expect(smokeRadius(SMOKE.LIFE)).toBe(0);
    expect(SMOKE.LIFE).toBe(15);
  });

  it('thin out visibly only at the end', () => {
    expect(smokeFade(SMOKE.GROW)).toBe(1);
    expect(smokeFade(SMOKE.LIFE - SMOKE.FADE)).toBe(1);
    expect(smokeFade(SMOKE.LIFE - SMOKE.FADE / 2)).toBeCloseTo(0.5);
    expect(smokeFade(SMOKE.LIFE)).toBe(0);
  });

  it('cut the lines that go through them', () => {
    const c = [cloud(3)];
    expect(smokeBlocks(c, [0, 2, 0], [0, 2, 300])).toBe(true);
    // From inside the cloud, or into it.
    expect(smokeBlocks(c, [0, 2, 100], [0, 2, 300])).toBe(true);
    expect(smokeBlocks(c, [0, 2, 0], [0, 2, 100])).toBe(true);
    // Beside it, short of it, past it, over it.
    expect(smokeBlocks(c, [20, 2, 0], [20, 2, 300])).toBe(false);
    expect(smokeBlocks(c, [0, 2, 0], [0, 2, 80])).toBe(false);
    expect(smokeBlocks(c, [0, 2, 120], [0, 2, 300])).toBe(false);
    expect(smokeBlocks(c, [0, 12, 0], [0, 12, 300])).toBe(false);
    expect(smokeBlocks([], [0, 2, 0], [0, 2, 300])).toBe(false);
  });

  it('cut nothing once gone, and little while still small', () => {
    expect(smokeBlocks([cloud(SMOKE.LIFE)], [0, 2, 0], [0, 2, 300])).toBe(false);
    expect(smokeBlocks([cloud(0)], [6, 2, 0], [6, 2, 300])).toBe(false);
    expect(smokeBlocks([cloud(2)], [6, 2, 0], [6, 2, 300])).toBe(true);
  });
});
