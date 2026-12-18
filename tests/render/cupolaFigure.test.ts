import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, setPartsOpen } from '../../src/render/tankMesh';
import { CUPOLA_SPECS } from '../../src/tank/optics';
import { scoutPreset, withParts } from '../../src/tank/presets';
import { LIMITS, type CupolaType, type V3 } from '../../src/tank/types';

const [MIN, MAX] = LIMITS.partScale;
const TILTED = new THREE.Vector3(0.2, 0.9, 0.4).normalize().toArray() as V3;

/** World boxes of the figure and the metal of a Scout's cupola at one size. */
function measure(type: CupolaType, scale: number, open: boolean, body: 'turret' | 'hull', normal: V3) {
  const { parts: _, ...bare } = scoutPreset();
  const d = withParts(bare, { cupola: type });
  const part = d.parts.find((p) => p.kind === 'cupola')!;
  part.scale = scale;
  part.mount = { ...part.mount, body: body === 'hull' ? 'hull' : part.mount.body, normal };
  const v = buildDesignMesh(d);
  setPartsOpen(v, open);
  v.root.updateWorldMatrix(true, true);
  const group = v.parts.get(part.id)!;
  const box = (name: string) => new THREE.Box3().setFromObject(group.getObjectByName(name)!, true);
  const figure = box('commander');
  const metal = box('body');
  const mount = group.getWorldPosition(new THREE.Vector3());
  return {
    size: figure.getSize(new THREE.Vector3()),
    centre: figure.getCenter(new THREE.Vector3()).sub(mount),
    metal: metal.getSize(new THREE.Vector3()),
    visible: group.getObjectByName('commander')!.visible,
  };
}

describe('the figure in a cupola stays human size', () => {
  for (const type of Object.keys(CUPOLA_SPECS) as CupolaType[]) {
    for (const [body, normal] of [['turret', [0, 1, 0]], ['hull', TILTED]] as const) {
      for (const open of [false, true]) {
        it(`${type}, ${body}, ${open ? 'open' : 'closed'}`, () => {
          const at = (s: number) => measure(type, s, open, body, [...normal]);
          const one = at(1);
          expect(one.visible).toBe(open || type === 'ring');
          const up = new THREE.Vector3(...normal);
          const rises: number[] = [];
          for (const s of [MIN, MAX]) {
            const m = at(s);
            expect(m.size.distanceTo(one.size)).toBeLessThan(0.001);
            expect(m.metal.distanceTo(one.metal.clone().multiplyScalar(s))).toBeLessThan(0.001);
            // It moves straight out of the plate with the cupola's top, and stays centred.
            const moved = m.centre.clone().sub(one.centre);
            const along = moved.dot(up);
            expect(moved.addScaledVector(up, -along).length()).toBeLessThan(0.001);
            rises.push(along / (s - 1));
          }
          expect(rises[0]).toBeCloseTo(rises[1], 3);
          expect(Math.abs(rises[0] - CUPOLA_SPECS[type].size.height)).toBeLessThan(0.06);
        });
      }
    }
  }
});
