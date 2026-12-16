// Decoys: a dummy tank with a flickering flare on top, drawn where the world says each one stands.
import * as THREE from 'three';

/** A decoy lasts this long (s) and fades out over the last FADE of it. */
const LIFE = 20;
const FADE = 2;

export interface DecoyDrawn {
  id: number | string;
  pos: readonly [number, number, number];
  /** Seconds since it was dropped. */
  age: number;
}

export interface DecoyView {
  /** Brings the drawn decoys in step with the list: adds new ones, drops those no longer in it. */
  update(decoys: readonly DecoyDrawn[]): void;
  dispose(): void;
}

interface Drawn {
  group: THREE.Group;
  materials: THREE.Material[];
  flare: THREE.Sprite;
}

let flareTexture: THREE.DataTexture | null = null;
/** A soft round glow, made without a canvas. */
function glow(): THREE.DataTexture {
  if (flareTexture) return flareTexture;
  const n = 32;
  const data = new Uint8Array(4 * n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot((2 * x) / (n - 1) - 1, (2 * y) / (n - 1) - 1);
      data.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - d) ** 1.6)], 4 * (y * n + x));
    }
  }
  flareTexture = new THREE.DataTexture(data, n, n);
  flareTexture.needsUpdate = true;
  return flareTexture;
}

function build(): Drawn {
  const group = new THREE.Group();
  group.name = 'decoy';
  const green = new THREE.MeshStandardMaterial({ color: 0x4a5d34, flatShading: true, transparent: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2f3d22, flatShading: true, transparent: true });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.8, 5), green);
  hull.position.y = 0.6;
  const turret = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 1.9), dark);
  turret.position.set(0, 1.25, -0.2);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 8).rotateX(Math.PI / 2), dark);
  barrel.position.set(0, 1.25, 1.9);
  const flareMaterial = new THREE.SpriteMaterial({ map: glow(), color: 0xff7a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const flare = new THREE.Sprite(flareMaterial);
  flare.position.set(0, 1.9, -0.2);
  group.add(hull, turret, barrel, flare);
  return { group, materials: [green, dark, flareMaterial], flare };
}

export function createDecoyView(scene: THREE.Scene): DecoyView {
  const drawn = new Map<number | string, Drawn>();

  const remove = (id: number | string): void => {
    const d = drawn.get(id)!;
    scene.remove(d.group);
    d.group.traverse((n) => n instanceof THREE.Mesh && n.geometry.dispose());
    for (const m of d.materials) m.dispose();
    drawn.delete(id);
  };

  return {
    update(decoys) {
      for (const id of [...drawn.keys()]) if (!decoys.some((c) => c.id === id)) remove(id);
      for (const c of decoys) {
        let d = drawn.get(c.id);
        if (!d) {
          d = build();
          drawn.set(c.id, d);
          scene.add(d.group);
        }
        d.group.position.set(...c.pos);
        const fade = Math.max(0, Math.min(1, (LIFE - c.age) / FADE));
        for (const m of d.materials) m.opacity = fade;
        // The flare flickers: two unrelated waves, so it never settles.
        const flicker = 0.75 + 0.25 * Math.sin(c.age * 37) * Math.sin(c.age * 11 + 1);
        d.flare.scale.setScalar(0.9 * flicker);
        d.flare.material.opacity = fade * flicker;
      }
    },
    dispose() {
      for (const id of [...drawn.keys()]) remove(id);
    },
  };
}
