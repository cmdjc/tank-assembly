import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { groundColor, hexOfLinear, linearOfHex } from '../../src/tank/groundColor';
import { Terrain } from '../../src/tank/terrain';

describe('ground colour', () => {
  it('converts colours the way the renderer does', () => {
    for (const hex of [0x000000, 0x5c7a4a, 0x8d744b, 0xffffff, 0x030506]) {
      const c = new THREE.Color(hex);
      linearOfHex(hex).forEach((v, i) => expect(v).toBeCloseTo([c.r, c.g, c.b][i], 6));
      expect(hexOfLinear(linearOfHex(hex))).toBe(hex);
    }
  });

  it('varies across the ground, the same every time', () => {
    const t = new Terrain();
    const at = (x: number, z: number): number => hexOfLinear(groundColor(t, x, z));
    expect(at(10, 20)).toBe(at(10, 20));
    expect(new Set([at(0, 0), at(60, 0), at(0, 90), at(150, 150), at(-90, 40)]).size).toBeGreaterThan(2);
  });
});
