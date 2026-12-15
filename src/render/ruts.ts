import * as THREE from 'three';
import type { Terrain } from '../tank/terrain';
import type { Surface } from '../rivalry';

// Each pair of strips joins two poses. Slots wrap so a long drive cannot
// grow the draw list. UV distance keeps the tread pitch even through turns.
export function tracks(scene: THREE.Scene, terrain: Terrain, offset: number, width: number, ground: Surface = 'Dry') {
  const capacity = 1200;
  const positions = new THREE.BufferAttribute(new Float32Array(capacity * 8 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const uv = new THREE.BufferAttribute(new Float32Array(capacity * 8 * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const indices: number[] = [];
  for (let i = 0; i < capacity * 8; i += 4) indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('uv', uv);
  geometry.setIndex(indices);
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      ink: { value: new THREE.Color(ground === 'Ice' ? 0xe1fcff : ground === 'Mud' ? 0x271810 : 0x32231b) },
      strength: { value: ground === 'Mud' ? 0.88 : 0.65 },
    },
    vertexShader: `
      varying vec2 v;
      void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader: `
      varying vec2 v;
      uniform vec3 ink;
      uniform float strength;
      void main(){
        float edge=abs(v.x-.5);
        float pitch=v.y*5.4-edge*.37;
        float tooth=smoothstep(.25,.34,abs(fract(pitch)-.5));
        tooth=mix(tooth,.38,smoothstep(.24,.87,fwidth(pitch)));
        float side=1.-smoothstep(.4,.5,edge+.019*sin(pitch*24.));
        gl_FragColor=vec4(ink,side*strength*(.56+.44*tooth));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'tread marks';
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  scene.add(mesh);
  const distance = [0, 0];
  let cursor = 0,
    count = 0;
  type Pose = { x: number; z: number; yaw: number };
  let prev: Pose | undefined;
  function pair(p: Pose, base: number, side: number, path: number) {
    for (let j = 0; j < 2; j++) {
      const lateral = side * offset + (j - 0.5) * width * 1.22;
      const x = p.x + Math.cos(p.yaw) * lateral,
        z = p.z - Math.sin(p.yaw) * lateral;
      positions.setXYZ(base + j, x, terrain.heightAt(x, z) + 0.014, z);
      uv.setXY(base + j, j, path);
    }
  }
  return {
    stamp(x: number, z: number, yaw: number) {
      const current = { x, z, yaw };
      if (!prev || Math.hypot(x - prev.x, z - prev.z) > 5) {
        prev = current;
        return;
      }
      const dx = x - prev.x,
        dz = z - prev.z;
      const da = Math.atan2(Math.sin(yaw - prev.yaw), Math.cos(yaw - prev.yaw));
      const travel = Math.hypot(dx, dz) + Math.abs(da) * offset;
      if (travel < 0.16) return;
      const origin = prev,
        steps = Math.ceil(travel / 0.41);
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const next = { x: origin.x + t * dx, z: origin.z + t * dz, yaw: origin.yaw + t * da };
        for (let i = 0; i < 2; i++) {
          const side = i * 2 - 1;
          const base = cursor * 8 + i * 4;
          pair(prev, base, side, distance[i]);
          distance[i] += Math.hypot(
            next.x - prev.x + side * offset * (Math.cos(next.yaw) - Math.cos(prev.yaw)),
            next.z - prev.z - side * offset * (Math.sin(next.yaw) - Math.sin(prev.yaw)),
          );
          pair(next, base + 2, side, distance[i]);
        }
        positions.addUpdateRange(cursor * 24, 24);
        uv.addUpdateRange(cursor * 16, 16);
        prev = next;
        cursor = (cursor + 1) % capacity;
        count = Math.min(count + 1, capacity);
      }
      geometry.setDrawRange(0, count * 12);
      positions.needsUpdate = uv.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
