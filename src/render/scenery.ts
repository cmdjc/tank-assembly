// The fight's surroundings, low-poly and generated in code from the sim world's ground and props. What
// blocks tanks and shells (ground, stones, walls) is drawn where it blocks; grass and pebbles are
// decoration. All randomness is seeded, so a level looks the same every time.
import * as THREE from 'three';
import { STONE_DEPTH } from '../sim/combat';
import type { SimTree, StaticBoxInfo } from '../sim/world';
import { mulberry32, type Stone } from '../tank/scenery';
import type { Terrain } from '../tank/terrain';

/** The parts of a SimWorld that are drawn here. */
export interface SceneryWorld {
  terrain: Terrain;
  stones: readonly Stone[];
  trees: readonly SimTree[];
  obstacles: readonly StaticBoxInfo[];
}

export interface SceneryView {
  /** Everything, lights and sky included. */
  group: THREE.Group;
  ground: THREE.Mesh;
  /** One per world stone, in the same order. */
  stones: THREE.Mesh[];
  /** Grass tufts, one mesh per square tile of ground; `update` sets how many of each are drawn. */
  grass: THREE.InstancedMesh[];
  pebbles: THREE.InstancedMesh;
  /** The obstacles, as stacked sandbags; null without obstacles. */
  sandbags: THREE.InstancedMesh | null;
  /** Instance i is the trunk of world tree i. */
  trunks: THREE.InstancedMesh;
  /** Every instanced mesh that trees are made of, trunks first. */
  trees: THREE.InstancedMesh[];
  /** Adds the group to the scene and gives the scene its sky colour and fog. */
  apply(scene: THREE.Scene): void;
  /** Animates trees the sim has felled and, given the camera position, thins grass far from it. */
  update(dt: number, eye?: THREE.Vector3): void;
  dispose(): void;
}

const SKY_HORIZON = 0xbdd4e6;
const SKY_ZENITH = 0x5b8fcb;
const FOG_NEAR = 45;
const FOG_FAR = 175;

/** Where the fighting happens: grass is densest here. */
const PLAY = { x: 35, zMin: -15, zMax: 55 };
// Grass is what costs frame time, and mostly by the vertex (on software GL an off-screen tuft costs as
// much as a visible one). So tufts are few and wide, and thin out with distance.
const TUFTS_NEAR = 4200;
const TUFTS_FAR = 1500;
/** Side of a grass tile in metres. */
const TILE = 24;
/** Tiles up to this far from the camera draw every tuft; beyond it fewer, and none past GRASS_RANGE. */
const GRASS_FULL = 14;
const GRASS_RANGE = 55;
/** Fraction of a tile's tufts still drawn at GRASS_RANGE. */
const GRASS_THINNEST = 0.2;
const PEBBLES = 800;
const PEBBLES_PER_STONE = 8;
/** Seconds a felled tree takes to reach the ground. */
const FALL_SECONDS = 1;

type Rng = () => number;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (lo: number, hi: number, v: number): number => {
  const t = clamp01((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

/** Smooth 0..1 value noise with features about one unit across. */
function noise(x: number, z: number): number {
  const hash = (i: number, j: number): number => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const u = smooth(0, 1, x - ix);
  const v = smooth(0, 1, z - iz);
  return lerp(lerp(hash(ix, iz), hash(ix + 1, iz), u), lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), u), v);
}

const C = {
  grassDeep: new THREE.Color(0x557f31),
  grass: new THREE.Color(0x78a03f),
  grassDry: new THREE.Color(0xa3a84e),
  crest: new THREE.Color(0xb5a562),
  earth: new THREE.Color(0x8d744b),
};

/** How steep the ground is at (x, z), and its rise along x and z. */
function slope(t: Terrain, x: number, z: number): { dx: number; dz: number; steep: number } {
  const dx = (t.heightAt(x + 1, z) - t.heightAt(x - 1, z)) / 2;
  const dz = (t.heightAt(x, z + 1) - t.heightAt(x, z - 1)) / 2;
  return { dx, dz, steep: Math.hypot(dx, dz) };
}

/** Bare earth 0..1: slopes and a few patches. */
function bareness(t: Terrain, x: number, z: number): number {
  return clamp01(smooth(0.1, 0.27, slope(t, x, z).steep) * 0.75 + smooth(0.68, 0.86, noise(x / 7 + 31, z / 7 + 17)) * 0.8);
}

/**
 * The ground colour at (x, z). Hills are only a few metres high and gentle, so relief is exaggerated
 * here: slopes facing the sun are lighter, those facing away darker, and hill tops dry out.
 */
function groundColor(t: Terrain, x: number, z: number, out: THREE.Color): THREE.Color {
  const y = t.heightAt(x, z);
  const { dx, dz } = slope(t, x, z);
  out.copy(C.grassDeep).lerp(C.grass, smooth(0.25, 0.75, noise(x / 13, z / 13) * 0.65 + noise(x / 4.5, z / 4.5) * 0.35));
  out.lerp(C.grassDry, smooth(0.52, 0.8, noise(x / 27 + 5, z / 27 + 9)) * 0.75);
  out.lerp(C.crest, smooth(0.7, 2.3, y) * 0.75);
  out.lerp(C.earth, bareness(t, x, z));
  // The sun stands toward +x, -z (see the lights below), so ground rising away from it catches light.
  const lit = 1 + (-dx * 0.85 + dz * 0.5) * 1.8 + (noise(x / 2.2, z / 2.2) - 0.5) * 0.14;
  return out.multiplyScalar(Math.max(0.6, Math.min(1.35, lit)));
}

/** Ground-plane distance from (x, z) to an obstacle's footprint. */
function obstacleDist(x: number, z: number, o: StaticBoxInfo): number {
  const c = Math.cos(o.yaw);
  const s = Math.sin(o.yaw);
  const dx = x - o.center[0];
  const dz = z - o.center[2];
  return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - o.half[0]), Math.max(0, Math.abs(dx * s + dz * c) - o.half[2]));
}

export function buildScenery(world: SceneryWorld, seed = 7): SceneryView {
  const { terrain } = world;
  const rng = mulberry32(seed);
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();

  const group = new THREE.Group();
  group.name = 'scenery';
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const instanced: THREE.InstancedMesh[] = [];
  const geo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const lambert = (p: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial => {
    const m = new THREE.MeshLambertMaterial(p);
    materials.push(m);
    return m;
  };
  const instances = (g: THREE.BufferGeometry, m: THREE.Material, count: number): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(g, m, count);
    instanced.push(mesh);
    group.add(mesh);
    return mesh;
  };

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const place = (
    mesh: THREE.InstancedMesh,
    i: number,
    pos: [number, number, number],
    scale: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
  ): void => {
    dummy.position.set(...pos);
    dummy.scale.set(...scale);
    dummy.rotation.set(...rot);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  };

  // Sky and light.
  const skyGeo = geo(new THREE.SphereGeometry(320, 24, 12));
  {
    const pos = skyGeo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const horizon = new THREE.Color(SKY_HORIZON);
    const zenith = new THREE.Color(SKY_ZENITH);
    for (let i = 0; i < pos.count; i++) color.copy(horizon).lerp(zenith, smooth(0, 0.45, pos.getY(i) / 320)).toArray(colors, i * 3);
    skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  const skyMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  materials.push(skyMat);
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -1;
  group.add(sky);
  group.add(new THREE.HemisphereLight(0xdcebff, 0x66673f, 1.5));
  const sun = new THREE.DirectionalLight(0xffedca, 2.1);
  sun.position.set(34, 32, -20);
  group.add(sun);

  // Ground: exactly the terrain's triangles.
  const groundGeo = geo(new THREE.BufferGeometry());
  groundGeo.setAttribute('position', new THREE.BufferAttribute(terrain.vertices.slice(), 3));
  groundGeo.setIndex(new THREE.BufferAttribute(terrain.indices.slice(), 1));
  const groundColors = new Float32Array(terrain.vertices.length);
  for (let i = 0; i < terrain.vertices.length; i += 3) {
    groundColor(terrain, terrain.vertices[i], terrain.vertices[i + 2], color).toArray(groundColors, i);
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(groundColors, 3));
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeo, lambert({ vertexColors: true, flatShading: true }));
  group.add(ground);

  // Stones: jagged rocks just inside their collision cylinders, open underneath and sunk into the ground.
  const rockMat = lambert({ vertexColors: true, flatShading: true });
  const stones = world.stones.map((s) => {
    const rock = new THREE.Mesh(geo(rockGeometry(terrain, s, rng)), rockMat);
    rock.position.set(s.x, terrain.heightAt(s.x, s.z), s.z);
    group.add(rock);
    return rock;
  });

  const covered = (x: number, z: number): boolean =>
    world.stones.some((s) => Math.hypot(x - s.x, z - s.z) < s.r + 0.05) || world.obstacles.some((o) => obstacleDist(x, z, o) < 0.15);
  const inPlay = (x: number, z: number): boolean => Math.abs(x) < PLAY.x && z > PLAY.zMin && z < PLAY.zMax;

  // Grass tufts, in clumps.
  const tufts: [number, number][] = [];
  const clumps = (count: number, pick: () => [number, number] | null): void => {
    const target = tufts.length + count;
    while (tufts.length < target) {
      const c = pick();
      if (!c) continue;
      for (let k = Math.floor(between(2, 6)); k > 0 && tufts.length < target; k--) {
        const x = c[0] + between(-0.55, 0.55);
        const z = c[1] + between(-0.55, 0.55);
        if (!covered(x, z) && rng() >= bareness(terrain, x, z) * 0.85) tufts.push([x, z]);
      }
    }
  };
  clumps(TUFTS_NEAR, () => [between(-PLAY.x, PLAY.x), between(PLAY.zMin, PLAY.zMax)]);
  clumps(TUFTS_FAR, () => {
    const p: [number, number] = [between(-92, 92), between(-92, 92)];
    return inPlay(...p) ? null : p;
  });
  // Blades take the ground's light (normals straight up), so a tuft reads as part of the field.
  const tuftGeo = geo(tuftGeometry());
  const tuftMat = lambert({ vertexColors: true, side: THREE.DoubleSide });
  // Seen from behind, three would turn the normal downward; keep it up so both sides are lit alike.
  tuftMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize( vNormal );',
    );
  };
  const tiles = new Map<string, [number, number][]>();
  for (const [x, z] of tufts) {
    const key = `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
    const tile = tiles.get(key);
    if (tile) tile.push([x, z]);
    else tiles.set(key, [[x, z]]);
  }
  // Clumps were placed at random, so the first n tufts of a tile are spread over all of it.
  const grass = [...tiles.values()].map((tile) => {
    const mesh = instances(tuftGeo, tuftMat, tile.length);
    mesh.name = 'grass';
    tile.forEach(([x, z], i) => {
      const size = between(0.33, 0.52) * (1 + smooth(0.55, 0.8, noise(x / 9 + 3, z / 9)) * 0.45);
      place(mesh, i, [x, terrain.heightAt(x, z) - 0.02, z], [size, size * between(0.75, 1.2), size], [0, between(0, Math.PI * 2), 0]);
      groundColor(terrain, x, z, color).multiplyScalar(between(0.85, 1.2));
      mesh.setColorAt(i, color);
    });
    mesh.computeBoundingSphere();
    return mesh;
  });
  const tileTufts = grass.map((mesh) => mesh.count);

  // Pebbles: scattered, and rubble round the foot of every stone.
  const bits: [number, number, number][] = [];
  for (let n = 0; n < PEBBLES; ) {
    const near = rng() < 0.6;
    const x = near ? between(-PLAY.x, PLAY.x) : between(-90, 90);
    const z = near ? between(PLAY.zMin, PLAY.zMax) : between(-90, 90);
    if (covered(x, z)) continue;
    bits.push([x, z, between(0.04, 0.09) + (rng() < 0.08 ? between(0.05, 0.12) : 0)]);
    n++;
  }
  for (const s of world.stones) {
    for (let k = 0; k < PEBBLES_PER_STONE; k++) {
      const a = between(0, Math.PI * 2);
      const d = s.r + between(0.08, 0.7);
      const x = s.x + Math.cos(a) * d;
      const z = s.z + Math.sin(a) * d;
      if (!covered(x, z)) bits.push([x, z, between(0.07, 0.19)]);
    }
  }
  const pebbles = instances(geo(new THREE.TetrahedronGeometry(1.2, 0)), lambert({ flatShading: true }), bits.length);
  pebbles.name = 'pebbles';
  bits.forEach(([x, z, size], i) => {
    place(
      pebbles,
      i,
      [x, terrain.heightAt(x, z) + size * 0.2, z],
      [size * between(0.8, 1.4), size * between(0.45, 0.8), size * between(0.8, 1.2)],
      [between(-0.3, 0.3), between(0, Math.PI), between(-0.3, 0.3)],
    );
    pebbles.setColorAt(i, color.set(0x8f8b80).lerp(new THREE.Color(0xa68f6a), rng()).multiplyScalar(between(0.7, 1.15)));
  });

  // Obstacles.
  const sandbags = world.obstacles.length ? addSandbags(world.obstacles) : null;

  function addSandbags(obstacles: readonly StaticBoxInfo[]): THREE.InstancedMesh {
    const bags: { matrix: THREE.Matrix4; shade: number }[] = [];
    const coreGeo = geo(new THREE.BoxGeometry(1, 1, 1));
    const coreMat = lambert({ color: 0x6d5c3c });
    for (const o of obstacles) {
      const frame = new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler(-o.pitch, o.yaw, 0, 'YXZ'))
        .setPosition(...o.center);
      const alongX = o.half[0] >= o.half[2];
      const length = 2 * (alongX ? o.half[0] : o.half[2]);
      const depth = 2 * (alongX ? o.half[2] : o.half[0]);
      const height = 2 * o.half[1];
      const rows = Math.max(1, Math.round(height / 0.3));
      const layers = Math.max(1, Math.round(depth / 0.4));
      const n = Math.max(1, Math.round(length / 0.7));
      for (let row = 0; row < rows; row++) {
        for (let layer = 0; layer < layers; layer++) {
          // Every other course is shifted half a bag, with a half bag at each end.
          const shift = (row + layer) % 2 ? 0.5 : 0;
          for (let i = 0; i < n + (shift ? 1 : 0); i++) {
            const from = Math.max(0, (i - shift) / n) * length;
            const to = Math.min(1, (i + 1 - shift) / n) * length;
            const along = (from + to) / 2 - length / 2;
            const across = ((layer + 0.5) / layers) * depth - depth / 2;
            const size = [to - from, height / rows, depth / layers];
            dummy.position.set(alongX ? along : across, ((row + 0.5) / rows) * height - o.half[1], alongX ? across : along);
            dummy.rotation.set(0, alongX ? 0 : Math.PI / 2, 0);
            dummy.scale.set(size[0], size[1] * between(0.97, 1), size[2] * between(0.93, 1));
            dummy.updateMatrix();
            bags.push({ matrix: frame.clone().multiply(dummy.matrix), shade: between(0.82, 1.12) });
          }
        }
      }
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.scale.set(o.half[0] * 1.7, o.half[1] * 1.8, o.half[2] * 1.7);
      frame.decompose(core.position, core.quaternion, new THREE.Vector3());
      group.add(core);
    }
    const mesh = instances(geo(bagGeometry()), lambert({ flatShading: true }), bags.length);
    mesh.name = 'sandbags';
    bags.forEach((b, i) => {
      mesh.setMatrixAt(i, b.matrix);
      mesh.setColorAt(i, color.set(0xbda573).multiplyScalar(b.shade));
    });
    return mesh;
  }

  // Trees: conifers (stacked cones) and broadleaves (blobs). Crowns stay within the radius and height
  // range that shells fell them in (see combat.ts).
  const conifer = world.trees.map(() => rng() < 0.55);
  const conifers = conifer.filter(Boolean).length;
  const trunkGeo = geo(new THREE.CylinderGeometry(0.55, 1, 1, 6).translate(0, 0.5, 0));
  const coneGeo = geo(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0));
  const blobGeo = geo(new THREE.IcosahedronGeometry(1, 0));
  const leafMat = lambert({ flatShading: true });
  const trunks = instances(trunkGeo, lambert({ color: 0x6b4a30, flatShading: true }), world.trees.length);
  const cones = instances(coneGeo, leafMat, conifers * 3);
  const blobs = instances(blobGeo, leafMat, (world.trees.length - conifers) * 3);
  const trees = [trunks, cones, blobs];
  for (const m of trees) m.frustumCulled = false; // instances move when a tree falls

  interface Part {
    mesh: THREE.InstancedMesh;
    index: number;
    /** Relative to the tree's base, standing. */
    local: THREE.Matrix4;
  }
  let cone = 0;
  let blob = 0;
  const standing = world.trees.map((t, i) => {
    const parts: Part[] = [];
    const add = (
      mesh: THREE.InstancedMesh,
      index: number,
      pos: [number, number, number],
      scale: [number, number, number],
      yaw: number,
    ): void => {
      dummy.position.set(...pos);
      dummy.scale.set(...scale);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      parts.push({ mesh, index, local: dummy.matrix.clone() });
    };
    const h = t.h;
    add(trunks, i, [0, 0, 0], [t.r, h * (conifer[i] ? 0.6 : 0.62), t.r], between(0, 6));
    if (conifer[i]) {
      color.set(0x2f5d34).lerp(new THREE.Color(0x4f7a35), rng()).multiplyScalar(between(0.85, 1.1));
      for (const [y, radius, height, light] of [
        [0.22, 1.2, 0.44, 0.9],
        [0.44, 0.95, 0.38, 1],
        [0.64, 0.68, 0.36, 1.14],
      ]) {
        cones.setColorAt(cone, color.clone().multiplyScalar(light));
        add(cones, cone++, [0, y * h, 0], [radius, height * h, radius], between(0, 6));
      }
    } else {
      color.set(0x55862f).lerp(new THREE.Color(0x8c9c36), rng()).multiplyScalar(between(0.85, 1.1));
      const a = between(0, 6);
      for (const [off, y, radius, tall, light] of [
        [0, 0.63, 1.2, 0.29, 1],
        [0.42, 0.77, 0.78, 0.22, 1.15],
        [-0.42, 0.52, 0.78, 0.2, 0.85],
      ]) {
        blobs.setColorAt(blob, color.clone().multiplyScalar(light));
        add(blobs, blob++, [Math.cos(a) * off, y * h, Math.sin(a) * off], [radius, tall * h, radius], between(0, 6));
      }
    }
    const base = new THREE.Vector3(t.x, terrain.heightAt(t.x, t.z) - 0.05, t.z);
    return { parts, base, time: 0 };
  });

  const toBase = new THREE.Matrix4();
  const world4 = new THREE.Matrix4();
  const axis = new THREE.Vector3();
  const pose = (i: number, angle: number): void => {
    const { parts, base } = standing[i];
    const f = world.trees[i].fallen;
    // Turning about up x direction tips the top toward the direction.
    if (f) toBase.makeRotationAxis(axis.set(f.z, 0, -f.x).normalize(), angle);
    else toBase.identity();
    toBase.setPosition(base);
    for (const p of parts) {
      p.mesh.setMatrixAt(p.index, world4.multiplyMatrices(toBase, p.local));
      p.mesh.instanceMatrix.needsUpdate = true;
    }
  };
  for (let i = 0; i < standing.length; i++) pose(i, 0);

  const update = (dt: number, eye?: THREE.Vector3): void => {
    if (eye) {
      grass.forEach((tile, i) => {
        const { center, radius } = tile.boundingSphere!;
        const near = Math.hypot(center.x - eye.x, center.z - eye.z) - radius;
        const thin = clamp01((near - GRASS_FULL) / (GRASS_RANGE - GRASS_FULL));
        tile.visible = near < GRASS_RANGE;
        tile.count = Math.round(tileTufts[i] * lerp(1, GRASS_THINNEST, thin));
      });
    }
    world.trees.forEach((t, i) => {
      const s = standing[i];
      if (!t.fallen || s.time >= FALL_SECONDS || dt <= 0) return;
      s.time = Math.min(FALL_SECONDS, s.time + dt);
      // Come to rest with the crown on the ground, which may rise or drop along the fall.
      const reach = 0.7 * t.h;
      const rise = terrain.heightAt(t.x + t.fallen.x * reach, t.z + t.fallen.z * reach) - terrain.heightAt(t.x, t.z);
      pose(i, Math.atan2(reach, rise + 0.55) * (s.time / FALL_SECONDS) ** 2);
    });
  };

  return {
    group,
    ground,
    stones,
    grass,
    pebbles,
    sandbags,
    trunks,
    trees,
    apply(scene) {
      scene.add(group);
      scene.background = new THREE.Color(SKY_HORIZON);
      scene.fog = new THREE.Fog(SKY_HORIZON, FOG_NEAR, FOG_FAR);
    },
    update,
    dispose() {
      for (const m of instanced) m.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      group.removeFromParent();
    },
  };
}

/** Three blades fanning out from the origin, about 1 tall; vertex colours run dark to light. */
function tuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + (i % 2) * 0.4;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const lean = i === 0 ? 0.1 : 0.45;
    const tall = i === 0 ? 1.15 : 0.75 + i * 0.15;
    const base = (side: number): number[] => [c * 0.1 - s * side * 0.17, 0, s * 0.1 + c * side * 0.17];
    const tip = [c * (0.1 + lean), tall, s * (0.1 + lean)];
    positions.push(...base(-1), ...base(1), ...tip);
    colors.push(0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 1.5, 1.5, 1.2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

/** A unit box with rounded edges and corners. */
function bagGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 4, 2, 2);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const k = Math.max(1, ((2 * x) ** 4 + (2 * y) ** 4 + (2 * z) ** 4) ** 0.25);
    pos.setXYZ(i, x / k, y / k, z / k);
  }
  return g;
}

/**
 * Rings of jittered points from below the ground up to a lumpy top, relative to the ground at the
 * stone's centre. Every point is within radius r, and none is above h.
 */
function rockGeometry(terrain: Terrain, s: Stone, rng: Rng): THREE.BufferGeometry {
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
  const ground = terrain.heightAt(s.x, s.z);
  const sides = 9;
  const step = (Math.PI * 2) / sides;
  const start = rng() * step;
  const angles = Array.from({ length: sides }, (_, i) => start + i * step + between(-0.22, 0.22) * step);
  /** [radius range, height range as fractions of h] per ring above the buried one. */
  const profile: [number, number, number, number][] = [
    [0.93, 1, 0.2, 0.42],
    [0.82, 0.99, 0.58, 0.82],
    [0.45, 0.75, 0.84, 0.97],
  ];
  const buried = angles.map((a) => {
    const r = s.r * between(0.94, 1);
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    return new THREE.Vector3(x, Math.max(-STONE_DEPTH, terrain.heightAt(s.x + x, s.z + z) - ground - 0.3), z);
  });
  const rings = [
    buried,
    ...profile.map(([rLo, rHi, yLo, yHi]) =>
      angles.map((a) => {
        const r = s.r * between(rLo, rHi);
        const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
        // The lower rings follow the ground, so a rock on a slope still shows its foot on both sides.
        const follow = Math.max(0, 1 - yLo * 1.6) * (terrain.heightAt(s.x + x, s.z + z) - ground);
        return new THREE.Vector3(x, Math.min(s.h, s.h * between(yLo, yHi) + follow), z);
      }),
    ),
  ];
  const apex = new THREE.Vector3(between(-0.2, 0.2) * s.r, s.h * between(0.95, 1), between(-0.2, 0.2) * s.r);

  const positions: number[] = [];
  const colors: number[] = [];
  const stone = new THREE.Color(0x8b8a85).lerp(new THREE.Color(0x9a8d78), rng()).multiplyScalar(between(0.85, 1.1));
  const moss = new THREE.Color(0x6f7f45);
  const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    const up = b.clone().sub(a).cross(c.clone().sub(a)).normalize().y;
    const tint = stone.clone().multiplyScalar(between(0.82, 1.15));
    if (up > 0.6 && rng() < 0.4) tint.lerp(moss, 0.65);
    for (const v of [a, b, c]) {
      positions.push(v.x, v.y, v.z);
      colors.push(tint.r, tint.g, tint.b);
    }
  };
  for (let k = 0; k + 1 < rings.length; k++) {
    const [lo, hi] = [rings[k], rings[k + 1]];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if ((i + k) % 2) {
        face(lo[i], hi[i], lo[j]);
        face(lo[j], hi[i], hi[j]);
      } else {
        face(lo[i], hi[i], hi[j]);
        face(lo[i], hi[j], lo[j]);
      }
    }
  }
  const top = rings[rings.length - 1];
  for (let i = 0; i < sides; i++) face(top[i], apex, top[(i + 1) % sides]);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}
