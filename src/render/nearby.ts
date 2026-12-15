import * as THREE from 'three';
import type { SceneryWorld } from './scenery';
import { sway } from './surfaces';

// Keep the low-detail crowns and rocks in their original chunks. Add smaller
// silhouettes only where the current field of view can resolve them.
export function nearby(group: THREE.Group, world: SceneryWorld, conifer: boolean[], colors: THREE.Color[], time: { value: number }) {
  const dummy = new THREE.Object3D(),
    color = new THREE.Color();
  const leaves = new THREE.MeshLambertMaterial({ flatShading: true });
  sway(leaves, time);
  const crown = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), leaves, 1100);
  const pine = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 5), leaves, 1800);
  const scree = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshLambertMaterial({ flatShading: true }),
    1400,
  );
  const shade = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      depthWrite: false,
      transparent: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      vertexShader: `varying vec2 v;void main(){v=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 v;void main(){gl_FragColor=vec4(.045,.042,.076,.46*(1.-smoothstep(.08,.5,length(v))));}`,
    }),
    480,
  );
  const batches = [crown, pine, scree, shade];
  for (const mesh of batches) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
  }
  crown.name = 'near canopy';
  pine.name = 'near boughs';
  scree.name = 'near rubble';
  shade.name = 'contact shade';
  shade.renderOrder = -3;
  const prev = new THREE.Vector3(Infinity, 0, 0);
  let lastZoom = 0;
  const { terrain } = world;
  function add(mesh: THREE.InstancedMesh, x: number, y: number, z: number, w: number, h: number, d: number, angle: number, tilt = 0) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    dummy.position.set(x, y, z);
    dummy.rotation.set(tilt, angle, 0, 'YXZ');
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    mesh.setMatrixAt(mesh.count, dummy.matrix);
    if (mesh !== shade) mesh.setColorAt(mesh.count, color);
    mesh.count++;
  }
  function shadow(x: number, z: number, r: number) {
    if (shade.count >= shade.instanceMatrix.count) return;
    const y = terrain.heightAt(x, z);
    const slopeX = (terrain.heightAt(x + r, z) - terrain.heightAt(x - r, z)) / (2 * r);
    const slopeZ = (terrain.heightAt(x, z + r) - terrain.heightAt(x, z - r)) / (2 * r);
    dummy.rotation.set(-Math.atan(slopeZ), 0, Math.atan(slopeX));
    dummy.position.set(x, y + 0.026, z);
    dummy.scale.set(r, 1, r);
    dummy.updateMatrix();
    shade.setMatrixAt(shade.count++, dummy.matrix);
  }
  const candidates = [
    ...world.trees.map((t, i) => ({ t, i, tree: true, d: 0 })),
    ...world.stones.map((t, i) => ({ t, i, tree: false, d: 0 })),
  ];
  return {
    removeStone(stone: SceneryWorld['stones'][number]) {
      const at = candidates.findIndex((entry) => !entry.tree && entry.t === stone);
      if (at >= 0) candidates.splice(at, 1);
      prev.setScalar(Infinity);
    },
    update(eye: THREE.Vector3, zoom: number, changed: boolean) {
      if (!changed && prev.distanceToSquared(eye) < 2.25 && Math.abs(zoom - lastZoom) < 0.12) return;
      prev.copy(eye);
      lastZoom = zoom;
      for (const mesh of batches) mesh.count = 0;
      const radius = Math.min(205, 74 * Math.sqrt(Math.max(1, zoom)));
      const close = candidates
        .filter((item) => {
          const { x, z } = item.t;
          item.d = (x - eye.x) ** 2 + (z - eye.z) ** 2;
          return item.d < radius * radius;
        })
        .sort((a, b) => a.d - b.d);
      for (const { t, i, tree, d } of close) {
        const { x, z, r, h } = t;
        const y = terrain.heightAt(x, z);
        const fade = 1 - THREE.MathUtils.smoothstep(Math.sqrt(d) / radius, 0.64, 1);
        if (tree) {
          if (world.trees[i].fallen) continue;
          shadow(x + 0.38, z - 0.36, 2.15 * fade);
          const fir = conifer[i];
          const count = fir ? 17 : 10;
          for (let k = 0; k < count; k++) {
            const angle = i * 1.75 + k * 2.4;
            const u = k / count;
            const size = fade * (fir ? 0.56 - 0.28 * u : 0.46 + 0.12 * Math.sin(k * 7.8));
            const offset = fir ? 0.89 - 0.57 * u : 0.87 - 0.38 * u;
            const level = fir ? 0.305 + 0.55 * u : 0.52 + 0.35 * u;
            color.copy(colors[i]).multiplyScalar(0.68 + 0.46 * u + 0.25 * Math.sin(i + k * 7.3));
            add(
              fir ? pine : crown,
              x + Math.sin(angle) * offset,
              y + h * level,
              z + Math.cos(angle) * offset,
              size,
              size * (fir ? 2 : 1.25),
              size,
              angle,
              fir ? -0.89 : u * 0.8,
            );
          }
        } else {
          shadow(x, z, r * 1.7 * fade);
          for (let k = 0; k < 12; k++) {
            const a = i * 2.57 + k * 2.4,
              dist = r * (0.86 + 0.055 * k);
            const px = x + Math.sin(a) * dist,
              pz = z + Math.cos(a) * dist;
            const s = (0.12 + 0.1 * Math.sin(i + k * 3.65)) * fade * r;
            color.set(0x998b74).multiplyScalar(0.65 + 0.29 * Math.cos(k * 32.4));
            add(scree, px, terrain.heightAt(px, pz) + s * 0.19, pz, s, s * 0.85, s * 1.4, a, k * 0.17);
          }
        }
      }
      for (const mesh of batches) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      for (const mesh of batches) {
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.removeFromParent();
      }
      leaves.dispose();
      scree.material.dispose();
      shade.material.dispose();
    },
  };
}
