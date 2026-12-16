import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, setTurretYaw } from '../../src/render/tankMesh';
import { gunSpec } from '../../src/tank/parts';
import { leePreset } from '../../src/tank/presets';
import type { Design, GunType } from '../../src/tank/types';

const EXTRA = ['muzzle-brake', 'bore-evacuator', 'sleeve', 'flash-hider'];
const WANT: Record<GunType, string[]> = {
  cannon: [],
  highVelocity: ['muzzle-brake'],
  howitzer: ['bore-evacuator', 'muzzle-collar'],
  autocannon: ['sleeve', 'flash-hider'],
};
function design(type: GunType): Design {
  const d = leePreset();
  d.turrets[0].gun.type = type;
  return d;
}
const gunOf = (type: GunType): THREE.Group => buildDesignMesh(design(type)).turretGun!;
const find = (g: THREE.Object3D, name: string): THREE.Mesh | undefined => g.getObjectByName(name) as THREE.Mesh | undefined;
const barrelRadius = (g: THREE.Object3D): number => {
  const geo = find(g, 'barrel')!.geometry as THREE.CylinderGeometry;
  return geo.parameters.radiusBottom;
};

describe('gun type looks', () => {
  for (const type of Object.keys(WANT) as GunType[]) {
    it(`${type} has exactly its own extra meshes`, () => {
      const g = gunOf(type);
      for (const n of [...EXTRA, 'muzzle-collar']) {
        expect(!!find(g, n), `${type} ${n}`).toBe(WANT[type].includes(n));
      }
    });
  }

  it('a cannon gun group has the unchanged children', () => {
    expect(gunOf('cannon').children.map((c) => c.name)).toEqual(['barrel', 'muzzleBrake', 'mantlet']);
  });

  it('muzzle parts stay within the barrel length along z', () => {
    for (const type of ['highVelocity', 'howitzer', 'autocannon'] as GunType[]) {
      const d = design(type);
      const g = buildDesignMesh(d).turretGun!;
      const len = gunSpec(d.turrets[0].gun).barrel;
      for (const n of WANT[type]) {
        const box = new THREE.Box3().setFromObject(find(g, n)!);
        expect(box.max.z, `${type} ${n}`).toBeLessThanOrEqual(len + 1e-6);
        expect(box.min.z).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('howitzer barrel is thicker and autocannon thinner than a cannon of the same caliber', () => {
    const cal = (t: GunType): THREE.Group => {
      const d = design(t);
      d.turrets[0].gun.caliber = 60;
      return buildDesignMesh(d).turretGun!;
    };
    const c = barrelRadius(cal('cannon'));
    expect(barrelRadius(cal('howitzer'))).toBeCloseTo(c * 1.25, 6);
    expect(barrelRadius(cal('autocannon'))).toBeCloseTo(c * 0.7, 6);
  });

  it('added meshes are in the gun group and turn with the turret', () => {
    const v = buildDesignMesh(design('howitzer'));
    v.root.updateMatrixWorld(true);
    const ev = find(v.turretGun!, 'bore-evacuator')!;
    expect(ev.parent).toBe(v.turretGun);
    const before = ev.getWorldPosition(new THREE.Vector3());
    setTurretYaw(v, 't1', Math.PI / 2);
    v.root.updateMatrixWorld(true);
    const after = ev.getWorldPosition(new THREE.Vector3());
    expect(after.distanceTo(before)).toBeGreaterThan(0.1);
  });
});
