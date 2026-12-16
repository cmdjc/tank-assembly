import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, setSponsonAim } from '../../src/render/tankMesh';
import { gunSpec } from '../../src/tank/parts';
import { boundsOf, sponsonSolid } from '../../src/tank/geometry';
import { leePreset } from '../../src/tank/presets';
import { sponsonSlot } from '../../src/tank/turrets';
import type { Design, Sponson } from '../../src/tank/types';

const sponson = (side: 'left' | 'right', gun = { type: 'cannon' as const, caliber: 57, length: 23, mantlet: 30 }): Sponson => ({ side, z: 0, y: 0.8, bulge: 0.6, gun, armor: 12 });
const withSponsons = (sides: ('left' | 'right')[] = ['left', 'right']): Design => ({ ...leePreset(), sponsons: sides.map((s) => sponson(s)) });
const named = (o: THREE.Object3D, name: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  o.traverse((n) => void (n.name === name && out.push(n)));
  return out;
};

describe('sponsons in the mesh', () => {
  it('draws a bulge and a barrel on each side', () => {
    const v = buildDesignMesh(withSponsons());
    expect(named(v.root, 'sponson')).toHaveLength(2);
    expect([...v.sponsonGuns.keys()].sort()).toEqual(['sponson-left', 'sponson-right']);
    for (const g of v.sponsonGuns.values()) {
      expect(named(g, 'barrel')).toHaveLength(1);
      expect(named(g, 'mantlet')).toHaveLength(1);
    }
    expect(named(v.root, 'sponsonHull')).toHaveLength(2);
  });
  it('puts the bulge and the gun outside the hull on the right sides', () => {
    const d = withSponsons();
    const v = buildDesignMesh(d);
    v.root.updateWorldMatrix(true, true);
    const left = v.sponsonGuns.get(sponsonSlot('left'))!;
    const right = v.sponsonGuns.get(sponsonSlot('right'))!;
    const box = boundsOf([sponsonSolid(d, d.sponsons![0])])!;
    expect(left.position.x).toBeCloseTo(box.max[0], 5);
    expect(right.position.x).toBeCloseTo(-box.max[0], 5);
    expect(left.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(right.rotation.y).toBeCloseTo(-Math.PI / 2);
  });
  it('makes the barrel as long as caliber x length says', () => {
    const d = withSponsons(['left']);
    d.sponsons![0].gun = { type: 'cannon', caliber: 75, length: 40, mantlet: 30 };
    const v = buildDesignMesh(d);
    const box = new THREE.Box3().setFromObject(named(v.sponsonGuns.get('sponson-left')!, 'barrel')[0]);
    expect(box.max.z - box.min.z).toBeGreaterThan(gunSpec(d.sponsons![0].gun).barrel * 0.6);
  });
  it('setSponsonAim moves only the named gun', () => {
    const v = buildDesignMesh(withSponsons());
    const right = v.sponsonGuns.get('sponson-right')!;
    const before = right.rotation.y;
    setSponsonAim(v, 'sponson-left', 1.2, 0.1);
    const left = v.sponsonGuns.get('sponson-left')!;
    expect(left.rotation.y).toBe(1.2);
    expect(left.rotation.x).toBeCloseTo(-0.1);
    expect(right.rotation.y).toBe(before);
    expect(() => setSponsonAim(v, 'nope', 1, 1)).not.toThrow();
  });
  it('a single sponson makes a single group', () => {
    const v = buildDesignMesh(withSponsons(['right']));
    expect([...v.sponsonGuns.keys()]).toEqual(['sponson-right']);
  });
  it('a design without sponsons keeps its structure', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    expect(v.sponsonGuns.size).toBe(0);
    expect(named(v.root, 'sponson')).toHaveLength(0);
    const names = v.root.children.map((c) => c.name);
    expect(names).not.toContain('sponson');
    expect(buildDesignMesh({ ...d, sponsons: [] }).root.children).toHaveLength(v.root.children.length);
  });
  it('survives an unbuildable hull', () => {
    const d = withSponsons();
    d.hull.shape = [];
    expect(() => buildDesignMesh(d)).not.toThrow();
  });
});
