import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { hideCamo, setBlanket } from '../../src/render/camoMesh';
import { PaintMaterial } from '../../src/render/paint';
import { buildDesignMesh } from '../../src/render/tankMesh';
import { BLANKET_ID } from '../../src/tank/camo';
import { casematePreset, scoutPreset } from '../../src/tank/presets';

const structure = (o: THREE.Object3D): string[] => {
  const out: string[] = [];
  o.traverse((n) => out.push(`${n.type}:${n.name}`));
  return out;
};
const named = (o: THREE.Object3D, name: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  o.traverse((n) => void (n.name === name && out.push(n)));
  return out;
};

describe('blanket mesh', () => {
  it('exists only when the design carries one, and a plain tank is unchanged', () => {
    const plain = buildDesignMesh(scoutPreset());
    expect(plain.blanket).toBeUndefined();
    expect(structure(plain.root).some((s) => s.includes('blanket'))).toBe(false);
    const fitted = buildDesignMesh({ ...scoutPreset(), blanket: true });
    expect(fitted.blanket).toBeDefined();
    expect(fitted.blanket!.name).toBe('blanket');
    expect(structure(fitted.root).filter((n) => !n.includes('blanket'))).toEqual(structure(plain.root));
  });

  it('covers the hull and each turret, in the paint material', () => {
    const v = buildDesignMesh({ ...scoutPreset(), blanket: true });
    expect(v.blanket!.children.length).toBeGreaterThan(0);
    let paint = false;
    v.blanket!.traverse((n) => {
      if (n instanceof THREE.Mesh && n.material instanceof PaintMaterial) paint = true;
    });
    expect(paint).toBe(true);
    if (v.turret) {
      let onTurret = false;
      v.turret.traverse((n) => void (n.name === 'blanket' && (onTurret = true)));
      expect(onTurret || v.blanket!.children.length > 1).toBe(true);
    }
  });

  it('works on a casemate tank with no turret', () => {
    const v = buildDesignMesh({ ...casematePreset(), blanket: true });
    expect(v.blanket).toBeDefined();
  });

  it('setBlanket shows and scales the cloth by state and progress', () => {
    const v = buildDesignMesh({ ...scoutPreset(), blanket: true });
    const cloth = named(v.root, 'blanket');
    expect(cloth.length).toBeGreaterThan(0);
    setBlanket(v, 'off', 0);
    expect(cloth.every((c) => !c.visible)).toBe(true);
    setBlanket(v, 'deploying', 0.5);
    expect(cloth.every((c) => c.visible)).toBe(true);
    const half = v.blanket!.scale.y;
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    setBlanket(v, 'deploying', 0.9);
    expect(v.blanket!.scale.y).toBeGreaterThan(half);
    setBlanket(v, 'on', 1);
    expect(v.blanket!.visible).toBe(true);
    expect(v.blanket!.scale.y).toBe(1);
    setBlanket(v, 'lost', 1);
    expect(v.blanket!.visible).toBe(false);
    setBlanket(v, 'on', 1);
    setBlanket(v, 'off', 0);
    expect(v.blanket!.visible).toBe(false);
  });

  it('setBlanket does nothing on a tank without one', () => {
    const v = buildDesignMesh(scoutPreset());
    expect(() => setBlanket(v, 'on', 1)).not.toThrow();
  });

  it('hideCamo hides it by id', () => {
    const v = buildDesignMesh({ ...scoutPreset(), blanket: true });
    setBlanket(v, 'on', 1);
    hideCamo(v, BLANKET_ID);
    expect(v.blanket!.visible).toBe(false);
  });
});
