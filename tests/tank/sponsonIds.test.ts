import { describe, expect, it } from 'vitest';
import { validate } from '../../src/tank/design';
import { leePreset } from '../../src/tank/presets';
import { loadDesign } from '../../src/tank/storage';

// A second turret with the given id, so nothing else in the design refers to a missing turret.
const renamed = (id: string) => {
  const d = leePreset();
  d.turrets.push({ ...structuredClone(d.turrets[0]), id, parent: null, ringZ: -1 });
  return d;
};

describe('turret ids that collide with sponson gun slots', () => {
  it('validate rejects a turret id starting with sponson-, naming the id', () => {
    expect(validate(renamed('sponson-left')).some((e) => e.includes('sponson-left'))).toBe(true);
    expect(validate(renamed('sponson-x')).some((e) => e.includes('sponson-x'))).toBe(true);
    expect(validate(renamed('t2')).some((e) => e.includes('reserved'))).toBe(false);
  });

  it('the storage reader rejects such a save like a duplicate id', () => {
    const store = (id: string) => {
      const m = new Map<string, string>([['tank-assembly:v2:design:0', JSON.stringify(renamed(id))]]);
      return { getItem: (k: string) => m.get(k) ?? null } as unknown as Storage;
    };
    expect(loadDesign(0, store('sponson-right'))).toBeNull();
    expect(loadDesign(0, store('t2'))).not.toBeNull();
  });
});
