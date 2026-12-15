import * as THREE from 'three';
import type { SceneryHit } from '../sim/world';
import type { Terrain } from '../tank/terrain';
import { mulberry32 } from '../tank/scenery';

// Only airborne pieces need simulation. Settled pieces use the same bounded
// batch and stay low so the cleared footprint is easy to read.
export function rubble(scene: THREE.Scene, terrain: Terrain) {
  const capacity = 1800;
  const mesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1),
    new THREE.MeshLambertMaterial({ flatShading: true }),
    capacity,
  );
  mesh.name = 'rubble';
  mesh.count = 0;
  mesh.frustumCulled = false;
  scene.add(mesh);
  const dummy = new THREE.Object3D();
  const airborne = new Map<number, (dt: number) => boolean>();
  let cursor = 0;
  return {
    scatter({ prop, kind, restored, remaining }: SceneryHit) {
      if (remaining || kind === 'bush') return;
      const large = 'center' in prop;
      const [x, z, w, d] = large ? [prop.center[0], prop.center[2], prop.half[0], prop.half[2]] : [prop.x, prop.z, prop.r, prop.r];
      const rng = mulberry32(Math.floor(x * 1317 + z * 771));
      const n = large ? 76 : 16;
      for (let i = 0; i < n; i++) {
        const index = cursor;
        cursor = (cursor + 1) % capacity;
        mesh.count = Math.min(capacity, mesh.count + 1);
        const dx = (rng() * 2 - 1) * w * 1.22,
          dz = (rng() * 2 - 1) * d * 1.22;
        const scale = (0.22 + rng() * 0.74) * (large ? 1.1 : w * 0.44);
        const angle = rng() * Math.PI * 2,
          duration = 0.5 + rng() * 0.7;
        const height = (large ? 3.3 : 1.4) * rng();
        mesh.setColorAt(index, new THREE.Color(large && i % 4 === 0 ? 0x9b5138 : 0x807467).multiplyScalar(0.44 + rng() * 0.8));
        let age = restored ? duration : 0;
        const move = (dt: number) => {
          age += dt;
          const p = Math.min(1, age / duration);
          const px = x + dx * (0.66 + 0.34 * p),
            pz = z + dz * (0.66 + 0.34 * p);
          dummy.position.set(px, terrain.heightAt(px, pz) + scale * 0.12 + 4 * p * (1 - p) * height, pz);
          dummy.rotation.set(0.22 * Math.cos(angle) + (1 - p) * 4, angle, 0);
          dummy.scale.set(scale, scale * 0.39, scale * 0.72);
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
          return p < 1;
        };
        if (move(0)) airborne.set(index, move);
        else airborne.delete(index);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    },
    update(dt: number) {
      if (!airborne.size || !dt) return;
      for (const [i, move] of airborne) if (!move(dt)) airborne.delete(i);
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}
