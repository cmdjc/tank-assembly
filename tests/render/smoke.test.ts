import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createSmokeView } from '../../src/render/smokeMesh';
import { SMOKE, smokeRadius, type SmokeCloud } from '../../src/tank/smoke';

const puffs = (o: THREE.Object3D): THREE.Sprite[] => o.children as THREE.Sprite[];

describe('smoke clouds drawn', () => {
  const cloud: SmokeCloud = { id: 1, pos: [5, 2, 40], age: 3, radius: 10, life: 15 };

  it('one group of puffs per cloud, gone with it', () => {
    const v = createSmokeView();
    v.update([cloud, { ...cloud, id: 2 }]);
    expect(v.group.children).toHaveLength(2);
    v.update([cloud]);
    expect(v.group.children).toHaveLength(1);
    v.update([]);
    expect(v.group.children).toHaveLength(0);
    v.dispose();
  });

  it('fills about the space that blocks sight', () => {
    const v = createSmokeView();
    v.update([cloud]);
    const g = v.group.children[0];
    g.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const p of puffs(g)) {
      const at = p.getWorldPosition(new THREE.Vector3());
      const r = p.getWorldScale(new THREE.Vector3()).x / 2;
      box.expandByPoint(at.clone().addScalar(r)).expandByPoint(at.clone().addScalar(-r));
    }
    const R = smokeRadius(cloud.age);
    expect(box.max.x - 5).toBeGreaterThan(R * 0.9);
    expect(box.max.x - 5).toBeLessThan(R * 1.3);
    expect(box.max.y - 2).toBeGreaterThan(R * SMOKE.SQUASH * 0.8);
    expect(puffs(g).length).toBeLessThanOrEqual(90);
    v.dispose();
  });

  // A puff cut off deep by the ground would draw a straight line across the cloud's foot.
  it('lets only the soft rim of a puff reach into level ground, young or full grown', () => {
    const v = createSmokeView();
    for (const age of [0, 0.5, 3]) {
      v.update([{ ...cloud, age }]);
      const g = v.group.children[0];
      g.updateMatrixWorld(true);
      const ground = cloud.pos[1] - SMOKE.RISE;
      for (const p of puffs(g)) {
        const y = p.getWorldPosition(new THREE.Vector3()).y;
        expect(y - 0.44 * p.getWorldScale(new THREE.Vector3()).y).toBeGreaterThanOrEqual(ground - 1e-6);
      }
    }
    v.dispose();
  });

  it('grows, then thins at the end', () => {
    const v = createSmokeView();
    v.update([{ ...cloud, age: 0 }]);
    const g = v.group.children[0];
    const small = g.scale.x;
    v.update([cloud]);
    expect(g.scale.x).toBeGreaterThan(small);
    const full = puffs(g)[0].material.opacity;
    v.update([{ ...cloud, age: SMOKE.LIFE - 0.5 }]);
    expect(puffs(g)[0].material.opacity).toBeLessThan(full / 2);
    v.dispose();
  });
});
