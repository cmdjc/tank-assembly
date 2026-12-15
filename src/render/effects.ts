import * as THREE from 'three';
import type { Terrain } from '../tank/terrain';
import type { Weather } from '../rivalry';

export function precipitation(scene: THREE.Scene, weather: Weather) {
  const snow = weather === 'Freeze';
  const count = 850;
  const geometry = new THREE.BufferGeometry();
  const coords = new THREE.BufferAttribute(new Float32Array(count * 6), 3);
  for (let i = 0; i < count; i++) {
    coords.setXYZ(i * 2, Math.random() * 44 - 22, Math.random() * 24 - 12, Math.random() * 44 - 22);
  }
  geometry.setAttribute('position', coords);
  const lines = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color: snow ? 0xffffff : 0xb0deff,
      transparent: true,
      opacity: snow ? 0.82 : 0.46,
      depthWrite: false,
    }),
  );
  lines.frustumCulled = false;
  scene.add(lines);
  return {
    update(dt: number, eye: THREE.Vector3) {
      lines.position.copy(eye);
      for (let i = 0; i < count * 2; i += 2) {
        const x = coords.getX(i),
          z = coords.getZ(i);
        let y = coords.getY(i) - dt * (snow ? 2 : 23);
        if (y < -12) y += 24;
        coords.setY(i, y);
        coords.setXYZ(i + 1, x + (snow ? 0.02 : 0.09), y + (snow ? 0.075 : 0.94), z);
      }
      coords.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      lines.material.dispose();
      lines.removeFromParent();
    },
  };
}

// A soft contact shadow conforms to the terrain without a second scene pass.
export function shadow(scene: THREE.Scene, terrain: Terrain) {
  const geometry = new THREE.PlaneGeometry(5.4, 7, 10, 12);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:
      'varying vec2 v;void main(){vec2 p=abs(v-.5);gl_FragColor=vec4(.018,.033,.039,.49*(1.-smoothstep(.15,.41,length(p*p)*2.)));}',
  });
  const mesh = new THREE.Mesh(geometry, material);
  const pos = geometry.getAttribute('position');
  scene.add(mesh);
  return {
    update(x: number, z: number, yaw: number, visible: boolean) {
      mesh.visible = visible;
      if (!visible) return;
      mesh.position.set(x + 0.26, 0, z - 0.17);
      mesh.rotation.y = yaw;
      const c = Math.cos(yaw),
        s = Math.sin(yaw);
      for (let i = 0; i < pos.count; i++) {
        const dx = pos.getX(i),
          dz = pos.getZ(i);
        pos.setY(i, terrain.heightAt(mesh.position.x + c * dx + s * dz, mesh.position.z - s * dx + c * dz) + 0.035);
      }
      pos.needsUpdate = true;
      mesh.frustumCulled = false;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
