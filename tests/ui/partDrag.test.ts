import { describe, expect, it } from 'vitest';
import { turretPivot } from '../../src/tank/design';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { armorHit, plateName } from '../../src/ui/partDrag';
import { partIn } from '../../src/ui/builderModel';

describe('armorHit', () => {
  it('finds the nearest armor among the bodies asked for, in hull coordinates', () => {
    const d = scoutPreset();
    const pivot = turretPivot(d)!;
    const all = armorHit(d, ['hull', 'turret'], [0, 10, pivot[2]], [0, -1, 0])!;
    expect(all.point[1]).toBeCloseTo(pivot[1] + 0.55);
    expect(all.normal).toEqual([0, 1, 0]);
    const hull = armorHit(d, ['hull'], [0, 10, pivot[2]], [0, -1, 0])!;
    expect(hull.point[1]).toBeCloseTo(1);
  });

  it('is null when the ray misses', () => {
    expect(armorHit(scoutPreset(), ['hull'], [0, 10, 0], [0, 1, 0])).toBeNull();
  });
});

describe('plateName', () => {
  it('names the body and plate a part sits on', () => {
    const d = casematePreset();
    expect(plateName(partIn(d, 'cupola')!.mount)).toBe('hull roof');
    expect(plateName({ body: 'upper', pos: [0, 0, 0], normal: [0.7, 0, 0.71] })).toBe('superstructure cheek');
    expect(plateName({ body: 'turret', pos: [0, 0, 0], normal: [0, 0.5, 0.86] })).toBe('turret front');
    expect(plateName({ body: 'turret', pos: [0, 0, 0], normal: [1, 0, 0] })).toBe('turret side');
    expect(plateName(partIn(leePreset(), 'driver')!.mount)).toMatch(/front/);
  });
});
