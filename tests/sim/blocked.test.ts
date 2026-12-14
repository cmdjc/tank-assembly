import { describe, expect, it } from 'vitest';
import { createWorld } from '../../src/sim/world';
import { Terrain } from '../../src/tank/terrain';

describe('world.blocked', () => {
  it('is false for a clear line, and for trees', async () => {
    const w = await createWorld();
    w.addTree({ x: 0, z: 15, r: 0.3, h: 5 });
    expect(w.blocked([0, 1, 0], [0, 1, 30])).toBe(false);
    expect(w.trees[0].fallen).toBeNull();
  });

  it('sees a crest, but not from above it', async () => {
    const w = await createWorld();
    w.setTerrain(new Terrain((_x, z) => Math.max(0, 4 - Math.abs(z - 15))));
    expect(w.blocked([0, 1.5, 0], [0, 1.5, 30])).toBe(true);
    expect(w.blocked([0, 5, 0], [0, 5, 30])).toBe(false);
  });

  it('sees a stone, but not past its side or over it', async () => {
    const w = await createWorld();
    w.addStone({ x: 0, z: 15, r: 1, h: 2 });
    expect(w.blocked([0, 1, 0], [0, 1, 30])).toBe(true);
    expect(w.blocked([1.1, 1, 0], [1.1, 1, 30])).toBe(false);
    expect(w.blocked([0, 2.2, 0], [0, 2.2, 30])).toBe(false);
    expect(w.blocked([0, 1, 0], [0, 1, 13])).toBe(false); // stops short of it
  });

  it('sees an unrotated box obstacle and ignores a rotated one', async () => {
    const w = await createWorld();
    w.addStaticBox([0, 1, 15], [2, 1, 0.4]);
    w.addStaticBox([10, 1, 15], [2, 1, 0.4], 0.5);
    expect(w.blocked([0, 1, 0], [0, 1, 30])).toBe(true);
    expect(w.blocked([10, 1, 0], [10, 1, 30])).toBe(false);
  });
});
