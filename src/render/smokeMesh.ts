// Smoke clouds: soft puffs filling the space in which each cloud blocks sight (tank/smoke.ts).
import * as THREE from 'three';
import { mulberry32 } from '../tank/scenery';
import { SMOKE, type SmokeCloud } from '../tank/smoke';

/** Puffs per cloud: enough, at this size and thickness, to leave no window through the middle. */
const PUFFS = 70;
/** A puff's width, in cloud radii. */
const PUFF = 0.75;
const OPACITY = 0.95;
/** A puff's middle stays this many of its widths above the ground, so that only its soft rim is cut off. */
const CLEARANCE = 0.44;
const SHADES = [0xd9d9d4, 0xc6c7c2, 0xb4b6b2];
const TEXELS = 64;

/** A ragged round blot, solid in the middle and soft at the rim. Made without a canvas. */
function puffTexture(): THREE.Texture {
  const data = new Uint8Array(4 * TEXELS * TEXELS);
  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      const [u, v] = [(2 * x) / (TEXELS - 1) - 1, (2 * y) / (TEXELS - 1) - 1];
      const a = Math.atan2(v, u);
      const rim = 0.9 + 0.06 * Math.sin(5 * a) + 0.04 * Math.sin(11 * a + 1);
      const alpha = Math.max(0, Math.min(1, (rim - Math.hypot(u, v)) / 0.35));
      // Lighter above than below, so that the cloud has a shape.
      const light = Math.round(220 + 35 * Math.max(-1, Math.min(1, v * 1.4)));
      data.set([light, light, light, Math.round(255 * alpha)], 4 * (y * TEXELS + x));
    }
  }
  const t = new THREE.DataTexture(data, TEXELS, TEXELS);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A cloud may carry its own full size and life (m, s); the default is the standard smoke. */
type SizedCloud = SmokeCloud & { radius?: number; life?: number };
const sizeOf = (c: SmokeCloud): { radius: number; life: number } => ({ radius: (c as SizedCloud).radius ?? SMOKE.RADIUS, life: (c as SizedCloud).life ?? SMOKE.LIFE });

/** Radius on the ground at this age for a cloud of full size `radius` that lasts `life`; 0 once gone. */
function radiusAt(age: number, radius: number, life: number): number {
  if (!(age >= 0) || age >= life) return 0;
  return age >= SMOKE.GROW ? radius : radius * (SMOKE.START + ((1 - SMOKE.START) * age) / SMOKE.GROW);
}

export interface SmokeView {
  /** Add this to the scene: one child group per cloud. */
  group: THREE.Group;
  /** Brings the drawn clouds in step with the world's. */
  update(clouds: readonly SmokeCloud[]): void;
  dispose(): void;
}

export function createSmokeView(): SmokeView {
  const texture = puffTexture();
  const group = new THREE.Group();
  group.name = 'smoke';
  const drawn = new Map<number, { puffs: THREE.Group; materials: THREE.SpriteMaterial[] }>();
  /** Where each puff belongs in the ball, before the ground pushes it up. */
  const heights = new WeakMap<THREE.Object3D, number>();

  /** A cloud of radius 1. */
  const build = (id: number): { puffs: THREE.Group; materials: THREE.SpriteMaterial[] } => {
    const random = mulberry32(id);
    const materials = SHADES.map((color) => new THREE.SpriteMaterial({ map: texture, color, transparent: true, depthWrite: false }));
    const puffs = new THREE.Group();
    for (let i = 0; i < PUFFS; i++) {
      // Spread evenly round a ball, the first ones deepest inside it.
      const y = 1 - (2 * (i + 0.5)) / PUFFS;
      const a = i * 2.39996;
      const flat = Math.sqrt(1 - y * y);
      const depth = i % 3 === 0 ? 0.3 * random() : 0.55 + 0.2 * random();
      const sprite = new THREE.Sprite(materials[i % materials.length]);
      sprite.position.set(Math.cos(a) * flat * depth, y * depth * SMOKE.SQUASH, Math.sin(a) * flat * depth);
      sprite.scale.setScalar(PUFF * (0.85 + 0.3 * random()));
      heights.set(sprite, sprite.position.y);
      puffs.add(sprite);
    }
    return { puffs, materials };
  };

  const remove = (id: number): void => {
    const c = drawn.get(id)!;
    group.remove(c.puffs);
    for (const m of c.materials) m.dispose();
    drawn.delete(id);
  };

  return {
    group,
    update(clouds) {
      for (const id of [...drawn.keys()]) if (!clouds.some((c) => c.id === id)) remove(id);
      for (const c of clouds) {
        let v = drawn.get(c.id);
        if (!v) {
          v = build(c.id);
          drawn.set(c.id, v);
          group.add(v.puffs);
        }
        v.puffs.position.set(...c.pos);
        const { radius: full, life } = sizeOf(c);
        const radius = Math.max(radiusAt(c.age, full, life), 1e-3);
        v.puffs.scale.setScalar(radius);
        // In cloud radii; the cloud's middle is RISE above the ground.
        for (const p of v.puffs.children) p.position.y = Math.max(heights.get(p)!, CLEARANCE * p.scale.y - SMOKE.RISE / radius);
        for (const m of v.materials) m.opacity = OPACITY * Math.max(0, Math.min(1, (life - c.age) / SMOKE.FADE));
        // It rolls slowly while it hangs there.
        v.puffs.rotation.y = c.age * 0.06 * (c.id % 2 ? 1 : -1);
      }
    },
    dispose() {
      for (const id of [...drawn.keys()]) remove(id);
      texture.dispose();
    },
  };
}
