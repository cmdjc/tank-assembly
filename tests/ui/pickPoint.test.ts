import { describe, expect, it } from 'vitest';
import { cameraFloor, chasePosition, pickPoint } from '../../src/ui/fight';
import type { Cover } from '../../src/sim/combat';
import { Terrain } from '../../src/tank/terrain';
import type { V3 } from '../../src/tank/types';

const cover = (c: Partial<Cover> = {}): Cover => ({ terrain: new Terrain(), stones: [], obstacles: [], ...c });
/** A round hill at (0, 20), 3 m high. */
const hill = new Terrain((x, z) => Math.max(0, 3 - Math.hypot(x, z - 20) / 4));
const unit = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

describe('pickPoint', () => {
  it('lands on a hill, not on the y = 0 plane behind it', () => {
    const p = pickPoint([0, 6, 0], unit(0, -4, 20), [], cover({ terrain: hill }));
    expect(p[1]).toBeGreaterThan(1);
    expect(p[1]).toBeCloseTo(hill.heightAt(p[0], p[2]), 5);
    expect(p[2]).toBeLessThan(20);
  });

  it('stops on a stone', () => {
    const p = pickPoint([0, 1, 0], [0, 0, 1], [], cover({ stones: [{ x: 0, z: 10, r: 1.5, h: 2 }] }));
    expect(p[2]).toBeCloseTo(8.5);
    expect(p[1]).toBeCloseTo(1);
  });

  it('stops on a box obstacle', () => {
    const wall = { center: [0, 1, 12] as V3, half: [2, 1, 0.5] as V3, yaw: 0, pitch: 0 };
    expect(pickPoint([0, 1, 0], [0, 0, 1], [], cover({ obstacles: [wall] }))[2]).toBeCloseTo(11.5);
  });

  it('gives a far point when nothing is in the way', () => {
    expect(pickPoint([0, 3, 0], [0, 0, 1], [], cover(), 50)).toEqual([0, 3, 50]);
  });
});

describe('chase camera', () => {
  it('sits behind and above the tank on flat ground', () => {
    const p = chasePosition([0, 1, 0], 0, cover());
    expect(p[0]).toBeCloseTo(0);
    expect(p[1]).toBeCloseTo(1 + 1.3 + 4.5);
    expect(p[2]).toBeCloseTo(-10);
  });

  it('rises until the ground behind the tank no longer hides it', () => {
    const ridge = new Terrain((_x, z) => Math.max(0, 7 - Math.abs(z + 6) * 1.5));
    const p = chasePosition([0, 1, 0], 0, cover({ terrain: ridge }));
    expect(p[1]).toBeGreaterThanOrEqual(ridge.heightAt(p[0], p[2]) + 1);
    expect(ridge.raycastGround([0, 2.3, 0], p)).toBeNull();
  });

  it('keeps at least a metre above the ground, stones and walls', () => {
    const high = new Terrain(() => 4);
    expect(cameraFloor(cover({ terrain: high }), 3, 3)).toBeCloseTo(5);
    const stones = [{ x: 0, z: 0, r: 1.5, h: 2 }];
    expect(cameraFloor(cover({ stones }), 0.5, 0)).toBeGreaterThan(2);
    expect(cameraFloor(cover({ stones }), 5, 0)).toBeCloseTo(1);
    const obstacles = [{ center: [0, 1, 0] as V3, half: [2, 1, 0.5] as V3, yaw: 0, pitch: 0 }];
    expect(cameraFloor(cover({ obstacles }), 1, 0)).toBeGreaterThan(2);
  });
});
