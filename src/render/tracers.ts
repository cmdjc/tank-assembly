import * as THREE from 'three';
import type { V3 } from '../tank/types';
import type { Shell } from '../sim/combat';

// Keep a short exposure of each physics segment, including shots that
// start and end between rendered frames.
export function tracers(scene: THREE.Scene) {
  const tube = new THREE.CylinderGeometry(1, 0.55, 1, 6, 1, true).rotateX(Math.PI / 2);
  const spark = new THREE.SphereGeometry(1, 8, 5);
  const segments: {
    core: THREE.Mesh<typeof tube, THREE.MeshBasicMaterial>;
    halo: THREE.Mesh<typeof tube, THREE.MeshBasicMaterial>;
    head: THREE.Mesh<typeof spark, THREE.MeshBasicMaterial>;
    age: number;
  }[] = [];
  function allocate() {
    const core = new THREE.Mesh(tube, new THREE.MeshBasicMaterial({ color: 0xfff3b9, transparent: true, depthWrite: false }));
    const halo = new THREE.Mesh(
      tube,
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    const head = new THREE.Mesh(spark, new THREE.MeshBasicMaterial({ color: 0xfffada, transparent: true, depthWrite: false }));
    scene.add(core, halo, head);
    const segment = { core, halo, head, age: 0 };
    segments.push(segment);
    return segment;
  }
  const start = new THREE.Vector3(),
    end = new THREE.Vector3();
  const lifetime = 0.21;
  return {
    trace(shell: Shell, from: V3, to: V3) {
      start.set(...from);
      end.set(...to);
      const length = start.distanceTo(end);
      if (length < 0.001) return;
      const part = segments.find((v) => v.age >= lifetime) ?? (segments.length < 160 ? allocate() : null);
      if (!part) return;
      const { core, halo, head } = part;
      part.age = 0;
      core.position.lerpVectors(start, end, 0.5);
      core.lookAt(end);
      core.scale.set(0.063, 0.063, length);
      halo.position.copy(core.position);
      halo.quaternion.copy(core.quaternion);
      halo.scale.set(0.24, 0.24, length);
      halo.material.color.set(shell.team === 'player' ? 0xffb52b : 0xff4820);
      head.position.copy(end);
      head.scale.setScalar(0.16);
    },
    update(dt: number, camera: THREE.PerspectiveCamera) {
      for (const part of segments) {
        const { core, halo, head, age } = part;
        core.visible = halo.visible = age < lifetime;
        head.visible = age < 0.045;
        if (!core.visible) continue;
        const fade = (1 - age / lifetime) ** 2;
        const width = THREE.MathUtils.clamp(
          camera.position.distanceTo(head.position) * Math.tan((camera.fov * Math.PI) / 360) * 0.03,
          1,
          6,
        );
        core.scale.x = core.scale.y = 0.063 * width;
        halo.scale.x = halo.scale.y = 0.24 * width;
        head.scale.setScalar(0.16 * width);
        core.material.opacity = fade;
        halo.material.opacity = fade * 0.46;
        head.material.opacity = fade;
        part.age += dt;
      }
    },
    dispose() {
      for (const { core, halo, head } of segments) {
        for (const mesh of [core, halo, head]) {
          mesh.removeFromParent();
          mesh.material.dispose();
        }
      }
      tube.dispose();
      spark.dispose();
    },
  };
}

export function puffTexture(glow: boolean) {
  const pixels = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4;
      const dx = (x - 31.5) / 32,
        dy = (y - 31.5) / 32;
      const radius = Math.hypot(dx, dy);
      const noise = Math.sin(x * 0.45 + Math.cos(y * 0.3)) * Math.sin(y * 0.4) + 0.5 * Math.sin(x * 0.78 + y * 0.85);
      const alpha = glow ? Math.max(0, 1 - radius) ** 2 : 1 - THREE.MathUtils.smoothstep(radius + noise * 0.08, 0.22, 0.96);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = glow ? 255 : 226 + 18 * noise;
      pixels[i + 3] = 255 * alpha;
    }
  const texture = new THREE.DataTexture(pixels, 64, 64);
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const MG_LIFETIME_MS = 90;
/** Removes `o` from its scene after the short life of an MG effect, freeing what it made. */
function expireLater(o: THREE.Object3D): void {
  setTimeout(() => {
    o.removeFromParent();
    o.traverse((n) => {
      if (n instanceof THREE.Mesh) {
        n.geometry.dispose();
        (n.material as THREE.Material).dispose();
      }
    });
  }, MG_LIFETIME_MS);
}

/** A short bright streak from `from` to `to`; it removes itself after a moment. Returns the added object. */
export function mgTracer(scene: THREE.Scene, from: V3, to: V3): THREE.Object3D {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const length = a.distanceTo(b);
  const streak = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, Math.max(length, 0.001), 5).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.95, depthWrite: false }),
  );
  streak.name = 'mgTracer';
  streak.position.lerpVectors(a, b, 0.5);
  if (length > 0.001) streak.lookAt(b);
  scene.add(streak);
  expireLater(streak);
  return streak;
}

/** A small muzzle flash at `at`; it removes itself after a moment. Returns the added object. */
export function mgFlash(scene: THREE.Scene, at: V3): THREE.Object3D {
  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  flash.name = 'mgFlash';
  flash.position.set(...at);
  scene.add(flash);
  expireLater(flash);
  return flash;
}
