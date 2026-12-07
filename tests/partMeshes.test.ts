import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildPartMesh, buildTankMesh, disposeObject } from '../src/render/partMeshes';
import { cellsOf, makeStarterDesign } from '../src/logic/design';
import type { PlacedPart, TankDesign } from '../src/parts/types';

function cellBox(p: PlacedPart): THREE.Box3 {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const c of cellsOf(p))
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], c[i]);
      max[i] = Math.max(max[i], c[i] + 1);
    }
  return new THREE.Box3(
    new THREE.Vector3(min[0], min[1], min[2]).multiplyScalar(0.5),
    new THREE.Vector3(max[0], max[1], max[2]).multiplyScalar(0.5),
  );
}

function expectBoxEqual(a: THREE.Box3, b: THREE.Box3): void {
  for (const k of ['x', 'y', 'z'] as const) {
    expect(Math.abs(a.min[k] - b.min[k])).toBeLessThan(1e-6);
    expect(Math.abs(a.max[k] - b.max[k])).toBeLessThan(1e-6);
  }
}

function isDescendant(o: THREE.Object3D, anc: THREE.Object3D): boolean {
  for (let n: THREE.Object3D | null = o.parent; n; n = n.parent) if (n === anc) return true;
  return false;
}

describe('buildTankMesh', () => {
  const d = makeStarterDesign();

  it('makes one mesh per part uid', () => {
    const { parts } = buildTankMesh(d);
    expect([...parts.keys()].sort()).toEqual(d.parts.map((p) => p.uid).sort());
    for (const p of d.parts) {
      expect(parts.get(p.uid)!.userData.uid).toBe(p.uid);
      expect(parts.get(p.uid)!.userData.kind).toBeTypeOf('string');
    }
  });

  it('skips unknown defIds without throwing', () => {
    const bad: TankDesign = {
      name: 'x',
      parts: [...d.parts, { uid: 'zzz', defId: 'nope', pos: [0, 0, 0], rot: 0 }],
    };
    const { parts } = buildTankMesh(bad);
    expect(parts.has('zzz')).toBe(false);
    expect(parts.size).toBe(d.parts.length);
  });

  it('puts ring and guns in the turret group and nothing else', () => {
    const { parts, turret, root } = buildTankMesh(d);
    for (const uid of ['ring', 'gun']) expect(isDescendant(parts.get(uid)!, turret)).toBe(true);
    for (const uid of ['hull', 'track-l', 'track-r', 'engine', 'armor'])
      expect(isDescendant(parts.get(uid)!, turret)).toBe(false);
    expect(isDescendant(turret, root)).toBe(true);
  });

  it('puts hull and tracks under root', () => {
    const { parts, root } = buildTankMesh(d);
    for (const uid of ['hull', 'track-l', 'track-r']) expect(isDescendant(parts.get(uid)!, root)).toBe(true);
  });

  it('pivots the turret at the ring center and base', () => {
    const { turret } = buildTankMesh(d);
    expect(turret.position.x).toBeCloseTo(1.0, 6);
    expect(turret.position.y).toBeCloseTo(1.0, 6);
    expect(turret.position.z).toBeCloseTo(1.5, 6);
  });

  it('world bounding boxes equal cell extents for the starter design', () => {
    const { root, parts } = buildTankMesh(d);
    root.updateMatrixWorld(true);
    for (const p of d.parts)
      expectBoxEqual(new THREE.Box3().setFromObject(parts.get(p.uid)!), cellBox(p));
  });

  it('handles rotated parts', () => {
    const rd: TankDesign = {
      name: 'r',
      parts: [
        { uid: 'h', defId: 'hull-light', pos: [0, 0, 0], rot: 1 },
        { uid: 'g', defId: 'gun-heavy', pos: [1, 2, 1], rot: 1 },
        { uid: 'r', defId: 'turret-ring', pos: [3, 2, 1], rot: 1 },
        { uid: 't', defId: 'track-heavy', pos: [0, 0, 6], rot: 1 },
      ],
    };
    const { root, parts } = buildTankMesh(rd);
    root.updateMatrixWorld(true);
    for (const p of rd.parts)
      expectBoxEqual(new THREE.Box3().setFromObject(parts.get(p.uid)!), cellBox(p));
  });
});

describe('buildPartMesh', () => {
  it('uses different colors for different kinds', () => {
    const color = (defId: string): number => {
      const m = buildPartMesh({ uid: 'u', defId, pos: [0, 0, 0], rot: 0 });
      let c = -1;
      m.traverse((o) => {
        if (c < 0 && o instanceof THREE.Mesh) c = (o.material as THREE.MeshStandardMaterial).color.getHex();
      });
      return c;
    };
    const ids = ['hull-light', 'track-light', 'turret-ring', 'gun-light', 'armor-plate', 'engine-small'];
    expect(new Set(ids.map(color)).size).toBe(ids.length);
  });

  it('is positioned in meters (cell * 0.5)', () => {
    const m = buildPartMesh({ uid: 'u', defId: 'armor-plate', pos: [2, 4, 6], rot: 0 });
    const box = new THREE.Box3().setFromObject(m);
    expect(box.min.x).toBeCloseTo(1, 6);
    expect(box.min.y).toBeCloseTo(2, 6);
    expect(box.min.z).toBeCloseTo(3, 6);
  });
});

describe('disposeObject', () => {
  it('runs without error', () => {
    const { root } = buildTankMesh(makeStarterDesign());
    expect(() => disposeObject(root)).not.toThrow();
  });
});
