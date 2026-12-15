import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { hideCamo } from '../../src/render/camoMesh';
import { buildDesignMesh, setTurretPitch, setTurretYaw } from '../../src/render/tankMesh';
import { leePreset } from '../../src/tank/presets';
import { turretFrameChain } from '../../src/tank/turrets';
import type { Design, Foliage, Part } from '../../src/tank/types';

function twoTurrets(parent: string | null): Design {
  const d = leePreset();
  const base = d.turrets[0];
  d.turrets = [base, { ...structuredClone(base), id: 't2', parent, ringZ: parent ? 0 : -1.2 }];
  return d;
}

const groupsNamed = (o: THREE.Object3D, name: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  o.traverse((n) => void (n.name === name && out.push(n)));
  return out;
};

describe('one group per turret', () => {
  it('a one-turret tank keeps the old structure', () => {
    const v = buildDesignMesh(leePreset());
    expect(groupsNamed(v.root, 'turret')).toHaveLength(1);
    expect(v.turret).toBe(v.turrets.get('t1'));
    expect(v.turretGun).toBe(v.turretGuns.get('t1'));
    expect(v.turret!.parent).toBe(v.root);
    expect(v.turret!.children.map((c) => c.name)).toContain('turretHull');
    expect(v.turretGun!.parent).toBe(v.turret);
  });

  it('a two-turret design yields two named turret groups, each with a gun', () => {
    const v = buildDesignMesh(twoTurrets(null));
    expect(groupsNamed(v.root, 'turret')).toHaveLength(2);
    expect([...v.turrets.keys()]).toEqual(['t1', 't2']);
    expect(v.turrets.get('t2')!.parent).toBe(v.root);
    expect(v.turretGuns.get('t2')!.parent).toBe(v.turrets.get('t2'));
    expect(v.turrets.get('t2')!.userData.turretId).toBe('t2');
  });

  it('a stacked turret hangs under its parent at its ring on the parent roof', () => {
    const d = twoTurrets('t1');
    const v = buildDesignMesh(d);
    expect(v.turrets.get('t2')!.parent).toBe(v.turrets.get('t1'));
    v.root.updateWorldMatrix(true, true);
    const world = v.turrets.get('t2')!.getWorldPosition(new THREE.Vector3());
    const want = turretFrameChain(d, 't2')[1].origin;
    expect(world.toArray().map((n) => +n.toFixed(4))).toEqual(want.map((n) => +n.toFixed(4)));
  });

  it("turning a parent carries the child's position and heading", () => {
    const v = buildDesignMesh(twoTurrets('t1'));
    const child = v.turrets.get('t2')!;
    v.root.updateWorldMatrix(true, true);
    const before = child.getWorldPosition(new THREE.Vector3());
    const pivot = v.turrets.get('t1')!.getWorldPosition(new THREE.Vector3());
    setTurretYaw(v, 't1', Math.PI / 2);
    v.root.updateWorldMatrix(true, true);
    const after = child.getWorldPosition(new THREE.Vector3());
    expect(after.y).toBeCloseTo(before.y);
    const rel = before.clone().sub(pivot);
    expect(after.x - pivot.x).toBeCloseTo(rel.z);
    expect(after.z - pivot.z).toBeCloseTo(-rel.x);
    expect(child.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(1);
  });

  it('yaw and elevation are set per turret id', () => {
    const v = buildDesignMesh(twoTurrets(null));
    setTurretYaw(v, 't2', 0.7);
    setTurretPitch(v, 't2', 0.2);
    expect(v.turrets.get('t2')!.rotation.y).toBe(0.7);
    expect(v.turrets.get('t1')!.rotation.y).toBe(0);
    expect(v.turretGuns.get('t2')!.rotation.x).toBeCloseTo(-0.2);
    expect(v.turretGuns.get('t1')!.rotation.x).toBe(0);
    setTurretYaw(v, 'ghost', 1);
  });
});

describe('things mounted on a turret', () => {
  it('a part, a bunch of foliage and an internal on t2 sit under t2', () => {
    const d = twoTurrets(null);
    const p = d.parts[0];
    const part = { ...structuredClone(p), id: 'p-t2', mount: { ...structuredClone(p.mount), body: 't2' } } as Part;
    const f: Foliage = { id: 'f-t2', kind: 'foliage', scale: 1, mount: { body: 't2', pos: [0, 0.3, 0], normal: [0, 1, 0] } };
    d.parts = [part];
    d.foliage = [f];
    const v = buildDesignMesh(d);
    expect(v.parts.get('p-t2')?.parent).toBe(v.turrets.get('t2'));
    expect(v.foliage.get('f-t2')?.parent).toBe(v.turrets.get('t2'));
    hideCamo(v, 'f-t2');
    expect(v.foliage.get('f-t2')!.visible).toBe(false);
  });

  it('a turret net covers every turret and knocking it off hides them all', () => {
    const d = twoTurrets('t1');
    d.nets = 'turret';
    const v = buildDesignMesh(d);
    expect(v.turretNets.get('t1')?.parent).toBe(v.turrets.get('t1'));
    expect(v.turretNets.get('t2')?.parent).toBe(v.turrets.get('t2'));
    expect(v.nets.turret).toBe(v.turretNets.get('t1'));
    hideCamo(v, 'net-turret');
    expect([...v.turretNets.values()].every((n) => !n.visible)).toBe(true);
  });
});
