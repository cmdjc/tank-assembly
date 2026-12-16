import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, setTurretYaw } from '../../src/render/tankMesh';
import { leePreset } from '../../src/tank/presets';
import { turretFrameChain, turretOriginOf } from '../../src/tank/turrets';
import type { Design } from '../../src/tank/types';

function rear(): Design {
  const d = leePreset();
  Object.assign(d.turrets[0], { ringX: 0.3, mountYaw: Math.PI });
  return d;
}
/** t1 faces right with an offset; t2 stands on t1 with its own offset and heading. */
function stacked(): Design {
  const d = leePreset();
  d.turrets = [
    { ...d.turrets[0], ringX: 0.2, mountYaw: Math.PI / 2 },
    { ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringX: 0.3, ringZ: 0.3, ringRadius: 0.4, mountYaw: 0.2 },
  ];
  return d;
}
const world = (o: THREE.Object3D): THREE.Vector3 => o.getWorldPosition(new THREE.Vector3());
/** The way a group's local +z points in the world (the barrel direction). */
const forward = (o: THREE.Object3D): THREE.Vector3 => new THREE.Vector3(0, 0, 1).transformDirection(o.matrixWorld);
const prep = (v: { root: THREE.Object3D }): void => void v.root.updateMatrixWorld(true);

describe('turret placement in the mesh', () => {
  it('puts the turret group at its ring centre including ringX', () => {
    const d = rear();
    const v = buildDesignMesh(d);
    prep(v);
    expect(v.turret!.position.x).toBeCloseTo(0.3, 6);
    const o = turretOriginOf(d, 't1');
    const w = world(v.turret!);
    expect(w.x).toBeCloseTo(0.3, 6);
    expect(w.z).toBeCloseTo(o[2], 6);
  });

  it('rotates the group by mountYaw plus the traverse', () => {
    const v = buildDesignMesh(rear());
    expect(v.turret!.rotation.y).toBeCloseTo(Math.PI, 6);
    setTurretYaw(v, 't1', 0.5);
    expect(v.turret!.rotation.y).toBeCloseTo(Math.PI + 0.5, 6);
    setTurretYaw(v, 't1', 0);
    expect(v.turret!.rotation.y).toBeCloseTo(Math.PI, 6);
  });

  it('draws the gun of a rear-facing, off-centre turret pointing backwards', () => {
    const v = buildDesignMesh(rear());
    prep(v);
    const f = forward(v.turretGun!);
    expect(f.z).toBeCloseTo(-1, 6);
    expect(f.x).toBeCloseTo(0, 6);
    // a traverse of +90 degrees from the rear heading looks towards hull -x
    setTurretYaw(v, 't1', Math.PI / 2);
    prep(v);
    expect(forward(v.turretGun!).x).toBeCloseTo(-1, 6);
  });

  it('a stacked child inherits the parent heading and offset in world space', () => {
    const d = stacked();
    const v = buildDesignMesh(d);
    setTurretYaw(v, 't1', 0.4);
    prep(v);
    const total = Math.PI / 2 + 0.4;
    const t1 = turretFrameChain(d, 't2')[0].origin;
    const w = world(v.turrets.get('t2')!);
    // the child's raw offset (0.3, y, 0.3) turned by the parent's heading and traverse
    expect(w.x).toBeCloseTo(t1[0] + 0.3 * Math.cos(total) + 0.3 * Math.sin(total), 5);
    expect(w.z).toBeCloseTo(t1[2] - 0.3 * Math.sin(total) + 0.3 * Math.cos(total), 5);
    const f = forward(v.turretGuns.get('t2')!);
    expect(Math.atan2(f.x, f.z)).toBeCloseTo(total + 0.2, 5);
  });

  it('carries a part mounted on the turret round with it', () => {
    const d = rear();
    d.parts.push({ id: 'cup', kind: 'cupola', type: 'periscope', mount: { body: 't1', pos: [0, 0, 0.4], normal: [0, 1, 0] } } as never);
    const v = buildDesignMesh(d);
    const cup = v.parts.get('cup')!;
    expect(cup.parent).toBe(v.turret);
    prep(v);
    const o = turretOriginOf(d, 't1');
    // heading 180 degrees: local +z 0.4 lands behind the ring centre
    expect(world(cup).z).toBeCloseTo(o[2] - 0.4, 5);
    expect(world(cup).x).toBeCloseTo(o[0], 5);
  });

  it('leaves an unplaced design as it was', () => {
    const v = buildDesignMesh(leePreset());
    prep(v);
    expect(v.turret!.position.x).toBe(0);
    expect(v.turret!.rotation.y).toBe(0);
    expect(forward(v.turretGun!).z).toBeCloseTo(1, 6);
  });
});
