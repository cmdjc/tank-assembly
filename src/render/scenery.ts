import { nearby } from './nearby';
import { detailMap, surface, sway } from './surfaces';
import { skyMaterial, mountains, settlement, climateGround } from './alpine';
// The fight's surroundings, low-poly and generated in code from the sim world's ground and props. What
// blocks tanks and shells (ground, stones, walls) is drawn where it blocks; grass and pebbles are
// decoration. All randomness is seeded, so a level looks the same every time.
import * as THREE from 'three';
import { STONE_DEPTH } from '../sim/combat';
import type { SceneryHit, SimTree, StaticBoxInfo } from '../sim/world';
import { bareness, groundColor, noise, smooth } from '../tank/groundColor';
import { mulberry32, villageLane, type Bush, type Stone } from '../tank/scenery';
import { GROUND_HALF, type Terrain } from '../tank/terrain';

/** The parts of a SimWorld that are drawn here. */
export interface SceneryWorld {
  terrain: Terrain;
  stones: readonly Stone[];
  trees: readonly SimTree[];
  bushes: readonly Bush[];
  obstacles: readonly StaticBoxInfo[];
}

export interface SceneryView {
  /** Everything, lights and sky included. */
  group: THREE.Group;
  /** The terrain's triangles, in square pieces so that those out of view are not drawn. */
  ground: THREE.Mesh[];
  /** Where each world stone's vertices are, in the same order: stones near each other share a mesh. */
  stones: { mesh: THREE.Mesh; start: number; count: number }[];
  /** Grass tufts near the camera, one mesh per square tile of ground; `update` moves them with it. */
  grass: THREE.InstancedMesh[];
  /** Pebbles on those tiles. */
  pebbles: THREE.InstancedMesh;
  /** The obstacles, as stacked sandbags: one mesh per obstacle, in the same order. */
  sandbags: THREE.InstancedMesh[];
  /** Where world tree i is drawn: instance `index` of `trunks`. */
  tree(i: number): { trunks: THREE.InstancedMesh; index: number };
  /** Every instanced mesh that trees are made of. */
  trees: THREE.InstancedMesh[];
  /** The bushes, one instance each; bushes near each other share a mesh. */
  bushes: THREE.InstancedMesh[];
  sky: THREE.Mesh<THREE.SphereGeometry, THREE.Material>;
  /** Adds the group to the scene and gives the scene its sky colour and fog. */
  apply(scene: THREE.Scene): void;
  damage(hit: SceneryHit): void;
  /**
   * Animates trees the sim has felled and, given the camera position, keeps the sky centred on it and
   * grows grass round it.
   */
  update(dt: number, eye?: THREE.Vector3, zoom?: number): void;
  dispose(): void;
}

/** The camera's far plane: the sky dome and the fog are set up to fit inside it. */
export const VIEW_DISTANCE = 2500;

const SKY_RADIUS = 2200;
// Tanks fight at 300 to 500 m, so the haze there has to stay light.
const FOG_NEAR = 100;
const FOG_FAR = 1700;

/** Terrain cells per side of a piece of ground. */
const GROUND_CHUNK = 20;
/** Side in metres of the squares that stones and trees are gathered in, one set of meshes each. */
const PROP_CHUNK = 250;

// Grass is what costs frame time, and mostly by the vertex (on software GL an off-screen tuft costs as
// much as a visible one). So it only grows round the camera, and thins out with distance.
/** Side of a grass tile in metres. */
const TILE = 24;
/** Tufts on a whole tile (about 0.5 per square metre). */
const TUFTS = 290;
/** Tiles up to this far from the camera draw every tuft; beyond it fewer, and none past GRASS_RANGE. */
const GRASS_FULL = 14;
const GRASS_RANGE = 50;
/** Fraction of a tile's tufts still drawn at GRASS_RANGE. */
const GRASS_THINNEST = 0.15;
const PEBBLES_PER_TILE = 30;
const PEBBLES_PER_STONE = 8;
/** Room for the pebbles of every tile round the camera. */
const MAX_PEBBLES = 3000;
/** Seconds a felled tree takes to reach the ground. */
const FALL_SECONDS = 1;

type Rng = () => number;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** The ground colour at (x, z), as the sim sees it too (tank/groundColor.ts). */
const tint = (t: Terrain, x: number, z: number, out: THREE.Color): THREE.Color => out.setRGB(...groundColor(t, x, z));

/** Ground-plane distance from (x, z) to an obstacle's footprint. */
function obstacleDist(x: number, z: number, o: StaticBoxInfo): number {
  const c = Math.cos(o.yaw);
  const s = Math.sin(o.yaw);
  const dx = x - o.center[0];
  const dz = z - o.center[2];
  return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - o.half[0]), Math.max(0, Math.abs(dx * s + dz * c) - o.half[2]));
}

export function buildScenery(world: SceneryWorld, seed = 7, profile?: import('../rivalry').BattleScene): SceneryView {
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
  const skyGeo = geo(new THREE.SphereGeometry(SKY_RADIUS, 24, 12));
  const storm = !!profile && profile.weather !== 'Clear';
  const SKY_HORIZON = storm ? 0xa4b4c3 : 0xffca8c;
  const time = { value: 0 };
  const map = detailMap();
  const day = profile ? profile.wins + profile.losses + profile.draws : 0;
  const skyMat = skyMaterial(storm, map, time, day * 1.63 - 0.66);
  const peaks = mountains(storm, profile?.region === 'Desert', map);
  group.add(peaks);
  geo(peaks.geometry);
  materials.push(peaks.material);
  materials.push(skyMat);
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = 3;
  peaks.renderOrder = 2;
  group.add(sky);
  group.add(new THREE.HemisphereLight(0xd1eaff, 0x936663, 1.62));
  const sun = new THREE.DirectionalLight(storm ? 0xcadaec : 0xffd09a, storm ? 1.45 : 2.55);
  sun.position.set(-27, 32, 30);
  group.add(sun);

  // Ground: exactly the terrain's triangles, chunk by chunk.
  const groundMat = lambert({ vertexColors: true, flatShading: true });
  surface(groundMat, map, time, profile);
  const side = Math.round(Math.sqrt(terrain.vertices.length / 3));
  const cells = side - 1;
  const ground: THREE.Mesh[] = [];
  const vertexColors = new Float32Array(terrain.vertices.length);
  for (let i = 0; i < terrain.vertices.length; i += 3) {
    tint(terrain, terrain.vertices[i], terrain.vertices[i + 2], color);
    climateGround(profile, color);
    color.toArray(vertexColors, i);
  }
  for (let cz = 0; cz < cells; cz += GROUND_CHUNK) {
    for (let cx = 0; cx < cells; cx += GROUND_CHUNK) {
      const [w, d] = [Math.min(GROUND_CHUNK, cells - cx), Math.min(GROUND_CHUNK, cells - cz)];
      const positions = new Float32Array((w + 1) * (d + 1) * 3);
      const colors = new Float32Array(positions.length);
      for (let iz = 0; iz <= d; iz++) {
        const from = ((cz + iz) * side + cx) * 3;
        positions.set(terrain.vertices.subarray(from, from + (w + 1) * 3), iz * (w + 1) * 3);
        colors.set(vertexColors.subarray(from, from + (w + 1) * 3), iz * (w + 1) * 3);
      }
      const index: number[] = [];
      for (let iz = 0; iz < d; iz++) {
        for (let ix = 0; ix < w; ix++) {
          const at = ((cz + iz) * cells + cx + ix) * 6;
          for (let k = 0; k < 6; k++) {
            const v = terrain.indices[at + k];
            index.push((Math.floor(v / side) - cz) * (w + 1) + (v % side) - cx);
          }
        }
      }
      const g = geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, groundMat);
      mesh.name = 'ground';
      ground.push(mesh);
      group.add(mesh);
    }
  }
  // A plain stretching from the edge of the map to the horizon, so that the ground does not just stop.
  {
    const corners = [GROUND_HALF, VIEW_DISTANCE].map((h) => [
      [-h, -h],
      [h, -h],
      [h, h],
      [-h, h],
    ]);
    const positions: number[] = [];
    const colors: number[] = [];
    const corner = ([x, z]: number[]): void => {
      positions.push(x, -0.02, z);
      tint(terrain, x, z, color);
      climateGround(profile, color);
      color.toArray(colors, colors.length);
    };
    for (let i = 0; i < 4; i++) {
      const [a, b] = [corners[0][i], corners[0][(i + 1) % 4]];
      const [c, d] = [corners[1][i], corners[1][(i + 1) % 4]];
      [a, b, c, b, d, c].forEach(corner);
    }
    const g = geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(
        positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    );
    group.add(new THREE.Mesh(g, lambert({ vertexColors: true, side: THREE.DoubleSide })));
  }

  const chunkKey = (x: number, z: number): string => `${Math.floor(x / PROP_CHUNK)},${Math.floor(z / PROP_CHUNK)}`;
  const byChunk = <T extends { x: number; z: number }>(list: readonly T[]): number[][] => {
    const chunks = new Map<string, number[]>();
    list.forEach((p, i) => {
      const chunk = chunks.get(chunkKey(p.x, p.z));
      if (chunk) chunk.push(i);
      else chunks.set(chunkKey(p.x, p.z), [i]);
    });
    return [...chunks.values()];
  };

  // Stones: jagged rocks just inside their collision cylinders, open underneath and sunk into the ground.
  const rockMat = lambert({ vertexColors: true, flatShading: true });
  surface(rockMat, map, time, profile, true);
  const stoneIndex = new Map(world.stones.map((s, i) => [s, i]));
  const stones: SceneryView['stones'] = new Array(world.stones.length);
  for (const chunk of byChunk(world.stones)) {
    const positions: number[] = [];
    const colors: number[] = [];
    const spans = chunk.map((i) => {
      const s = world.stones[i];
      const rock = rockGeometry(terrain, s, rng);
      rock.translate(s.x, terrain.heightAt(s.x, s.z), s.z);
      const start = positions.length / 3;
      for (const v of rock.getAttribute('position').array) positions.push(v);
      for (const v of rock.getAttribute('color').array) colors.push(v);
      rock.dispose();
      return { i, start, count: positions.length / 3 - start };
    });
    const g = geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, rockMat);
    mesh.name = 'stones';
    group.add(mesh);
    for (const { i, start, count } of spans) stones[i] = { mesh, start, count };
  }

  // Grass tufts and pebbles, grown tile by tile round the camera.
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
  sway(tuftMat, time, true);
  const pebbles = instances(geo(new THREE.TetrahedronGeometry(1.2, 0)), lambert({ flatShading: true }), MAX_PEBBLES);
  pebbles.name = 'pebbles';
  pebbles.frustumCulled = false; // refilled as the camera moves
  pebbles.count = 0;

  interface Pebble {
    matrix: THREE.Matrix4;
    color: THREE.Color;
  }
  interface Tile {
    mesh: THREE.InstancedMesh;
    tufts: number;
    pebbles: Pebble[];
  }
  const grass: THREE.InstancedMesh[] = [];
  const spare: THREE.InstancedMesh[] = [];
  const tiles = new Map<string, Tile>();

  /** Fills `mesh` with the tufts of tile (ix, iz) and picks its pebbles; the same every time. */
  const grow = (ix: number, iz: number, mesh: THREE.InstancedMesh): Tile => {
    const random = mulberry32((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663) ^ seed) >>> 0);
    const pick = (lo: number, hi: number): number => lo + (hi - lo) * random();
    const [x0, z0] = [ix * TILE, iz * TILE];
    const near = (x: number, z: number, reach: number): boolean =>
      x > x0 - reach && x < x0 + TILE + reach && z > z0 - reach && z < z0 + TILE + reach;
    const rocks = world.stones.filter((s) => near(s.x, s.z, s.r + 1));
    const walls = world.obstacles.filter((o) => near(o.center[0], o.center[2], Math.hypot(o.half[0], o.half[2]) + 1));
    const covered = (x: number, z: number): boolean =>
      Math.max(Math.abs(x), Math.abs(z)) > GROUND_HALF ||
      rocks.some((s) => Math.hypot(x - s.x, z - s.z) < s.r + 0.05) ||
      walls.some((o) => obstacleDist(x, z, o) < 0.15);
    const inTile = (v: number, lo: number): number => Math.max(lo, Math.min(lo + TILE, v));

    // Clumps are placed at random, so the first n tufts of a tile are spread over all of it.
    let count = 0;
    for (let tries = 0; count < TUFTS && tries < TUFTS; tries++) {
      const cx = pick(x0, x0 + TILE);
      const cz = pick(z0, z0 + TILE);
      for (let k = Math.floor(pick(2, 6)); k > 0 && count < TUFTS; k--) {
        const x = inTile(cx + pick(-0.55, 0.55), x0);
        const z = inTile(cz + pick(-0.55, 0.55), z0);
        if (profile?.region === 'Village' && Math.abs(x - villageLane(z)) < 2.65) continue;
        if (covered(x, z) || random() < bareness(terrain, x, z) * 0.85) continue;
        const size = pick(0.33, 0.52) * (1 + smooth(0.55, 0.8, noise(x / 9 + 3, z / 9)) * 0.45);
        place(mesh, count, [x, terrain.heightAt(x, z) - 0.02, z], [size, size * pick(0.75, 1.2), size], [0, pick(0, Math.PI * 2), 0]);
        tint(terrain, x, z, color).multiplyScalar(pick(0.85, 1.2));
        mesh.setColorAt(count++, color);
      }
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();

    // Scattered pebbles, and rubble round the foot of every stone.
    const bits: Pebble[] = [];
    const drop = (x: number, z: number, size: number): void => {
      if (covered(x, z)) return;
      dummy.position.set(x, terrain.heightAt(x, z) + size * 0.2, z);
      dummy.scale.set(size * pick(0.8, 1.4), size * pick(0.45, 0.8), size * pick(0.8, 1.2));
      dummy.rotation.set(pick(-0.3, 0.3), pick(0, Math.PI), pick(-0.3, 0.3));
      dummy.updateMatrix();
      const tint = new THREE.Color(0x8f8b80).lerp(new THREE.Color(0xa68f6a), random()).multiplyScalar(pick(0.7, 1.15));
      bits.push({ matrix: dummy.matrix.clone(), color: tint });
    };
    for (let n = 0; n < PEBBLES_PER_TILE; n++) {
      drop(pick(x0, x0 + TILE), pick(z0, z0 + TILE), pick(0.04, 0.09) + (random() < 0.08 ? pick(0.05, 0.12) : 0));
    }
    for (const s of rocks) {
      if (s.x < x0 || s.x >= x0 + TILE || s.z < z0 || s.z >= z0 + TILE) continue;
      for (let k = 0; k < PEBBLES_PER_STONE; k++) {
        const a = pick(0, Math.PI * 2);
        const d = s.r + pick(0.08, 0.7);
        drop(s.x + Math.cos(a) * d, s.z + Math.sin(a) * d, pick(0.07, 0.19));
      }
    }
    return { mesh, tufts: count, pebbles: bits };
  };

  /** Puts grass on the tiles within range of the eye, taking it off those that are no longer. */
  const growRound = (eye: THREE.Vector3): void => {
    const wanted = new Map<string, { ix: number; iz: number; near: number }>();
    const from = (v: number): number => Math.floor((v - GRASS_RANGE) / TILE);
    const to = (v: number): number => Math.floor((v + GRASS_RANGE) / TILE);
    for (let ix = from(eye.x); ix <= to(eye.x); ix++) {
      for (let iz = from(eye.z); iz <= to(eye.z); iz++) {
        const near = Math.hypot(
          Math.max(0, ix * TILE - eye.x, eye.x - (ix + 1) * TILE),
          Math.max(0, iz * TILE - eye.z, eye.z - (iz + 1) * TILE),
        );
        const onMap = Math.abs((ix + 0.5) * TILE) < GROUND_HALF + TILE / 2 && Math.abs((iz + 0.5) * TILE) < GROUND_HALF + TILE / 2;
        if (near < GRASS_RANGE && onMap) wanted.set(`${ix},${iz}`, { ix, iz, near });
      }
    }
    let changed = false;
    for (const [key, tile] of tiles) {
      if (wanted.has(key)) continue;
      tile.mesh.visible = false;
      spare.push(tile.mesh);
      tiles.delete(key);
      changed = true;
    }
    for (const [key, { ix, iz, near }] of wanted) {
      let tile = tiles.get(key);
      if (!tile) {
        let mesh = spare.pop();
        if (!mesh) {
          mesh = instances(tuftGeo, tuftMat, TUFTS);
          mesh.name = 'grass';
          grass.push(mesh);
        }
        mesh.visible = true;
        mesh.count = TUFTS;
        tile = grow(ix, iz, mesh);
        tiles.set(key, tile);
        changed = true;
      }
      const thin = clamp01((near - GRASS_FULL) / (GRASS_RANGE - GRASS_FULL));
      tile.mesh.count = Math.round(tile.tufts * lerp(1, GRASS_THINNEST, thin));
    }
    if (!changed) return;
    let n = 0;
    for (const tile of tiles.values()) {
      for (const p of tile.pebbles) {
        if (n >= MAX_PEBBLES) break;
        pebbles.setMatrixAt(n, p.matrix);
        pebbles.setColorAt(n++, p.color);
      }
    }
    pebbles.count = n;
    pebbles.instanceMatrix.needsUpdate = true;
    if (pebbles.instanceColor) pebbles.instanceColor.needsUpdate = true;
  };

  // Obstacles.
  const buildings = profile?.region === 'Village' || profile?.region === 'Dense urban';
  const town = buildings ? settlement(world.obstacles, profile.region === 'Dense urban') : null;
  if (town) {
    geo(town.mesh.geometry);
    materials.push(town.mesh.material);
    instanced.push(town.mesh);
    group.add(town.mesh);
  }
  const walls = new Map<StaticBoxInfo, THREE.Object3D[]>();
  const sandbags = !buildings && world.obstacles.length ? addSandbags(world.obstacles) : [];

  function addSandbags(obstacles: readonly StaticBoxInfo[]): THREE.InstancedMesh[] {
    const bagGeo = geo(bagGeometry());
    const bagMat = lambert({ flatShading: true });
    const coreGeo = geo(new THREE.BoxGeometry(1, 1, 1));
    const coreMat = lambert({ color: 0x6d5c3c });
    return obstacles.map((o) => {
      const bags: { matrix: THREE.Matrix4; shade: number }[] = [];
      const frame = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-o.pitch, o.yaw, 0, 'YXZ')).setPosition(...o.center);
      const alongX = o.half[0] >= o.half[2];
      const length = 2 * (alongX ? o.half[0] : o.half[2]);
      const depth = 2 * (alongX ? o.half[2] : o.half[0]);
      const height = 2 * o.half[1];
      const rows = Math.max(1, Math.round(height / 0.3));
      const layers = Math.max(1, Math.round(depth / 0.6));
      const n = Math.max(1, Math.round(length / 0.9));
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
      const mesh = instances(bagGeo, bagMat, bags.length);
      mesh.name = 'sandbags';
      walls.set(o, [mesh, core]);
      bags.forEach((b, i) => {
        mesh.setMatrixAt(i, b.matrix);
        mesh.setColorAt(i, color.set(0xbda573).multiplyScalar(b.shade));
      });
      mesh.computeBoundingSphere();
      return mesh;
    });
  }

  // Trees: conifers (stacked cones) and broadleaves (blobs). Crowns stay within the radius and height
  // range that shells fell them in (see combat.ts).
  const conifer = world.trees.map(() => rng() < (profile?.region === 'Wilderness' ? 0.91 : 0.55));
  const conifers = conifer.filter(Boolean).length;
  const trunkGeo = geo(new THREE.CylinderGeometry(0.55, 1, 1, 4, 1, true).translate(0, 0.5, 0));
  const coneGeo = geo(new THREE.ConeGeometry(1, 1, 6, 1, true).translate(0, 0.5, 0));
  const blobGeo = geo(new THREE.IcosahedronGeometry(1, 0));
  const leafMat = lambert({ flatShading: true });
  sway(leafMat, time);
  const barkMat = lambert({ color: 0x6b4a30, flatShading: true });
  const trees: THREE.InstancedMesh[] = [];
  const drawnAt: { trunks: THREE.InstancedMesh; index: number }[] = new Array(world.trees.length);
  /** Each chunk's meshes, and how far each is filled. */
  const groves = byChunk(world.trees).map((chunk) => {
    const conifers = chunk.filter((i) => conifer[i]).length;
    const trunks = instances(trunkGeo, barkMat, chunk.length);
    const cones = instances(coneGeo, leafMat, conifers * 3);
    const blobs = instances(blobGeo, leafMat, (chunk.length - conifers) * 2);
    trees.push(trunks, cones, blobs);
    chunk.forEach((i, index) => (drawnAt[i] = { trunks, index }));
    return { chunk, trunks, cones, blobs, cone: 0, blob: 0 };
  });
  const groveOf = new Map(groves.map((g) => [g.trunks, g]));

  interface Part {
    mesh: THREE.InstancedMesh;
    index: number;
    /** Relative to the tree's base, standing. */
    local: THREE.Matrix4;
  }
  const standing = world.trees.map((t, i) => {
    const grove = groveOf.get(drawnAt[i].trunks)!;
    const { trunks, cones, blobs } = grove;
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
    add(trunks, drawnAt[i].index, [0, 0, 0], [t.r, h * (conifer[i] ? 0.6 : 0.62), t.r], between(0, 6));
    if (conifer[i]) {
      color.set(0x154c49).lerp(new THREE.Color(0x385f47), rng()).multiplyScalar(between(0.85, 1.1));
      for (const [y, radius, height, light] of [
        [0.22, 1.2, 0.44, 0.9],
        [0.44, 0.95, 0.38, 1],
        [0.64, 0.68, 0.36, 1.14],
      ]) {
        cones.setColorAt(grove.cone, color.clone().multiplyScalar(light));
        add(cones, grove.cone++, [0, y * h, 0], [radius, height * h, radius], between(0, 6));
      }
    } else {
      color.set(0xb95322).lerp(new THREE.Color(0xffb837), rng()).multiplyScalar(between(0.85, 1.1));
      const a = between(0, 6);
      for (const [off, y, radius, tall, light] of [
        [-0.12, 0.61, 1.08, 0.31, 0.92],
        [0.4, 0.77, 0.8, 0.22, 1.14],
      ]) {
        blobs.setColorAt(grove.blob, color.clone().multiplyScalar(light));
        add(blobs, grove.blob++, [Math.cos(a) * off, y * h, Math.sin(a) * off], [radius, tall * h, radius], between(0, 6));
      }
    }
    const base = new THREE.Vector3(t.x, terrain.heightAt(t.x, t.z) - 0.05, t.z);
    return { parts, base, time: 0, tint: color.clone() };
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
  for (const m of trees) {
    m.computeBoundingSphere();
    m.boundingSphere!.radius += 7; // room for a felled tree to lie down in
  }

  // Bushes: they hide tanks but block nothing (see tank/concealment.ts). One low-poly shape, sized,
  // turned and tinted per bush, so a whole piece of the map is a single draw call.
  const bushGeo = geo(bushGeometry(mulberry32(seed + 1)));
  const bushMat = lambert({ vertexColors: true, flatShading: true });
  sway(bushMat, time);
  const bushRng = mulberry32(seed + 2);
  const bushIndex = new Map<Bush, { mesh: THREE.InstancedMesh; index: number }>();
  const bushes = byChunk(world.bushes).map((chunk) => {
    const mesh = instances(bushGeo, bushMat, chunk.length);
    mesh.name = 'bushes';
    chunk.forEach((i, index) => {
      const b = world.bushes[i];
      bushIndex.set(b, { mesh, index });
      place(mesh, index, [b.x, terrain.heightAt(b.x, b.z), b.z], [b.r, b.h, b.r], [0, bushRng() * Math.PI * 2, 0]);
      mesh.setColorAt(
        index,
        color
          .set(0x3f6b2c)
          .lerp(new THREE.Color(0x6b7a2e), bushRng())
          .multiplyScalar(0.85 + bushRng() * 0.3),
      );
    });
    mesh.computeBoundingSphere();
    return mesh;
  });

  const local = nearby(
    group,
    world,
    conifer,
    standing.map((s) => s.tint),
    time,
  );
  const update = (dt: number, eye?: THREE.Vector3, zoom = 1): void => {
    let changed = false;
    time.value += dt;
    town?.update(dt);
    if (eye) {
      sky.position.set(eye.x, 0, eye.z);
      peaks.position.copy(sky.position);
      if (profile?.region !== 'Dense urban' && profile?.region !== 'Desert' && profile?.surface !== 'Ice') growRound(eye);
    }
    world.trees.forEach((t, i) => {
      const s = standing[i];
      if (!t.fallen || s.time >= FALL_SECONDS || dt <= 0) return;
      if (s.time === 0) changed = true;
      s.time = Math.min(FALL_SECONDS, s.time + dt);
      // Come to rest with the crown on the ground, which may rise or drop along the fall.
      const reach = 0.7 * t.h;
      const rise = terrain.heightAt(t.x + t.fallen.x * reach, t.z + t.fallen.z * reach) - terrain.heightAt(t.x, t.z);
      pose(i, Math.atan2(reach, rise + 0.55) * (s.time / FALL_SECONDS) ** 2);
    });
    if (eye) local.update(eye, zoom, changed);
  };

  return {
    group,
    ground,
    stones,
    grass,
    pebbles,
    sandbags,
    tree: (i) => drawnAt[i],
    trees,
    bushes,
    sky,
    apply(scene) {
      scene.add(group);
      scene.background = new THREE.Color(SKY_HORIZON);
      scene.fog = new THREE.Fog(SKY_HORIZON, FOG_NEAR, FOG_FAR);
    },
    update,
    damage({ prop, kind, remaining, total, restored }) {
      if ('center' in prop) {
        if (town) town.damage(prop, 1 - remaining / total, restored);
        else if (!remaining) for (const part of walls.get(prop) ?? []) part.visible = false;
      } else if (kind === 'bush') {
        const entry = bushIndex.get(prop);
        if (!entry) return;
        entry.mesh.setMatrixAt(entry.index, new THREE.Matrix4().makeTranslation(0, -500, 0));
        entry.mesh.instanceMatrix.needsUpdate = true;
      } else {
        const i = stoneIndex.get(prop);
        if (i === undefined) return;
        const { mesh, start, count } = stones[i];
        const attribute = mesh.geometry.getAttribute(remaining ? 'color' : 'position');
        for (let j = start; j < start + count; j++) {
          if (remaining) attribute.setXYZ(j, attribute.getX(j) * 0.7, attribute.getY(j) * 0.65, attribute.getZ(j) * 0.61);
          else attribute.setXYZ(j, prop.x, -500, prop.z);
        }
        attribute.needsUpdate = true;
        if (!remaining) local.removeStone(prop);
      }
    },
    dispose() {
      local.dispose();
      map.dispose();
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
  g.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  return g;
}

/**
 * A bush of radius 1 and height 1, a little of it below ground: a middle clump of leaves and three round
 * it, 80 triangles that share their corners. Vertex colours run dark at the foot to light on top.
 */
function bushGeometry(rng: Rng): THREE.BufferGeometry {
  const blob = new THREE.IcosahedronGeometry(1, 0);
  const soup = blob.getAttribute('position');
  // The blob's twelve corners, and which of them each of its triangles takes.
  const corners: THREE.Vector3[] = [];
  const faces = Array.from({ length: soup.count }, (_, i) => {
    const v = new THREE.Vector3().fromBufferAttribute(soup, i);
    const at = corners.findIndex((c) => c.distanceTo(v) < 1e-4);
    return at >= 0 ? at : corners.push(v) - 1;
  });
  blob.dispose();
  const positions: number[] = [];
  const index: number[] = [];
  /** [bearing, distance from the middle, height, radius, half height] */
  for (const [a, off, y, radius, tall] of [
    [0, 0, 0.45, 0.65, 0.6],
    [0.3, 0.55, 0.22, 0.48, 0.42],
    [2.4, 0.55, 0.27, 0.45, 0.45],
    [4.3, 0.55, 0.2, 0.5, 0.38],
  ]) {
    const first = positions.length / 3;
    index.push(...faces.map((f) => first + f));
    for (const c of corners) {
      // Ragged: each corner pushed in or out on its own.
      const k = 0.8 + rng() * 0.4;
      positions.push((Math.cos(a) * off + c.x * radius) * k, (y + c.y * tall) * k, (Math.sin(a) * off + c.z * radius) * k);
    }
  }
  let [wide, high] = [0, 0];
  for (let i = 0; i < positions.length; i += 3) {
    wide = Math.max(wide, Math.hypot(positions[i], positions[i + 2]));
    high = Math.max(high, positions[i + 1]);
  }
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] /= wide;
    positions[i + 1] /= high;
    positions[i + 2] /= wide;
    const light = 0.55 + 0.75 * clamp01(positions[i + 1]);
    colors.push(light, light, light);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** A unit box with rounded edges and corners. */
function bagGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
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
