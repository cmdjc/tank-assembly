import { tracks } from '../../src/render/ruts';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildScenery, VIEW_DISTANCE, type SceneryWorld } from '../../src/render/scenery';
import { STONE_DEPTH } from '../../src/sim/combat';
import type { SimTree } from '../../src/sim/world';
import { LEVELS } from '../../src/tank/levels';
import { groundColor } from '../../src/tank/groundColor';
import { levelScenery } from '../../src/tank/scenery';

/** A level's ground and props as the sim world holds them. */
function levelWorld(id: 1 | 2 | 3): SceneryWorld & { trees: SimTree[] } {
  const level = LEVELS[id - 1];
  const s = levelScenery(level);
  return {
    terrain: s.terrain,
    stones: s.stones,
    trees: s.trees.map((t) => ({ ...t, fallen: null })),
    bushes: s.bushes,
    obstacles: level.obstacles.map((o) => ({ center: o.center, half: o.half, yaw: o.yaw ?? 0, pitch: o.pitch ?? 0 })),
  };
}

const matrixAt = (m: THREE.InstancedMesh, i: number): THREE.Matrix4 => {
  const out = new THREE.Matrix4();
  m.getMatrixAt(i, out);
  return out;
};
const originAt = (m: THREE.InstancedMesh, i: number): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(matrixAt(m, i));
const upAt = (m: THREE.InstancedMesh, i: number): THREE.Vector3 => new THREE.Vector3(0, 1, 0).transformDirection(matrixAt(m, i));

function vertices(mesh: THREE.Mesh, matrix: THREE.Matrix4, start = 0, count?: number): THREE.Vector3[] {
  const p = mesh.geometry.getAttribute('position');
  return Array.from({ length: count ?? p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, start + i).applyMatrix4(matrix));
}

/** The triangles of an indexed geometry, each as a string of its corners. */
function triangles(position: ArrayLike<number>, index: ArrayLike<number>): string[] {
  const corner = (i: number): string => `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`;
  return Array.from({ length: index.length / 3 }, (_, t) => [0, 1, 2].map((k) => corner(index[t * 3 + k])).join(' '));
}

describe('buildScenery: ground', () => {
  const w = levelWorld(2);
  const view = buildScenery(w);

  it('draws exactly the terrain triangles, with a colour per vertex', () => {
    const drawn = view.ground.flatMap((m) => {
      const g = m.geometry;
      expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
      return triangles(g.getAttribute('position').array, g.getIndex()!.array);
    });
    expect(drawn.sort()).toEqual(triangles(w.terrain.vertices, w.terrain.indices).sort());
  });

  it('is the colour the sim matches paint against', () => {
    for (const m of view.ground) {
      const p = m.geometry.getAttribute('position');
      const c = m.geometry.getAttribute('color');
      for (let i = 0; i < p.count; i += 37) {
        const expected = groundColor(w.terrain, p.getX(i), p.getZ(i));
        [c.getX(i), c.getY(i), c.getZ(i)].forEach((v, k) => expect(v).toBeCloseTo(expected[k], 5));
      }
    }
  });

  it('is split into pieces that can be culled when out of view', () => {
    expect(view.ground.length).toBeGreaterThanOrEqual(16);
    for (const m of view.ground) {
      m.geometry.computeBoundingSphere();
      expect(m.geometry.boundingSphere!.radius).toBeLessThan(200);
    }
  });
});

describe('buildScenery: stones', () => {
  const w = levelWorld(2);
  const view = buildScenery(w);
  const stoneVertices = (i: number): THREE.Vector3[] => {
    const { mesh, start, count } = view.stones[i];
    mesh.updateMatrixWorld(true);
    return vertices(mesh, mesh.matrixWorld, start, count);
  };

  it('draws each stone, filling but never leaving its collision cylinder', () => {
    expect(view.stones.length).toBe(w.stones.length);
    w.stones.forEach((s, i) => {
      const ground = w.terrain.heightAt(s.x, s.z);
      let radius = 0;
      let top = -Infinity;
      for (const v of stoneVertices(i)) {
        const d = Math.hypot(v.x - s.x, v.z - s.z);
        radius = Math.max(radius, d);
        top = Math.max(top, v.y);
        expect(d).toBeLessThanOrEqual(s.r + 1e-3);
        expect(v.y).toBeLessThanOrEqual(ground + s.h + 1e-3);
        expect(v.y).toBeGreaterThanOrEqual(ground - STONE_DEPTH - 1e-3);
      }
      expect(radius).toBeGreaterThan(0.9 * s.r);
      expect(top).toBeGreaterThan(ground + 0.9 * s.h);
    });
  });

  it('meets the ground with no gap: the open bottom edge is buried, also on slopes', () => {
    w.stones.forEach((_s, i) => {
      const v = stoneVertices(i);
      const key = (p: THREE.Vector3): string => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
      const edges = new Map<string, { n: number; ends: THREE.Vector3[] }>();
      for (let t = 0; t < v.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const ends = [v[t + k], v[t + ((k + 1) % 3)]];
          const id = ends.map(key).sort().join('|');
          const e = edges.get(id) ?? { n: 0, ends };
          e.n++;
          edges.set(id, e);
        }
      }
      const open = [...edges.values()].filter((e) => e.n === 1);
      expect(open.length).toBeGreaterThan(0);
      for (const e of open) for (const p of e.ends) expect(p.y).toBeLessThan(w.terrain.heightAt(p.x, p.z));
    });
  });

  it('faces outward', () => {
    w.stones.forEach((s, i) => {
      const v = stoneVertices(i);
      const core = new THREE.Vector3(s.x, w.terrain.heightAt(s.x, s.z), s.z);
      for (let t = 0; t < v.length; t += 3) {
        const n = v[t + 1].clone().sub(v[t]).cross(v[t + 2].clone().sub(v[t]));
        const c = v[t].clone().add(v[t + 1]).add(v[t + 2]).divideScalar(3);
        expect(n.dot(c.sub(core))).toBeGreaterThan(0);
      }
    });
  });
});

describe('buildScenery: grass and pebbles', () => {
  const w = levelWorld(3);
  const eye = new THREE.Vector3(0, 5, -210);
  const originsOf = (meshes: THREE.InstancedMesh[]): THREE.Vector3[] =>
    meshes.filter((m) => m.visible).flatMap((m) => Array.from({ length: m.count }, (_, i) => originAt(m, i)));
  const at = (e: THREE.Vector3) => {
    const view = buildScenery(levelWorld(3));
    view.update(0, e);
    return view;
  };
  const drawnVertices = (meshes: THREE.InstancedMesh[]): number =>
    meshes.reduce((n, t) => n + (t.visible ? t.count * t.geometry.getAttribute('position').count : 0), 0);
  const snapshot = (meshes: THREE.InstancedMesh[]): string[] =>
    originsOf(meshes)
      .map((p) => `${p.x.toFixed(3)},${p.z.toFixed(3)}`)
      .sort();

  it('grows on the ground round the camera only', () => {
    const tufts = originsOf(at(eye).grass);
    for (const p of tufts) {
      expect(Math.abs(p.y - w.terrain.heightAt(p.x, p.z))).toBeLessThan(0.05);
      expect(Math.hypot(p.x - eye.x, p.z - eye.z)).toBeLessThan(100);
    }
    const near = tufts.filter((p) => Math.hypot(p.x - eye.x, p.z - eye.z) < 14).length;
    expect(near / (Math.PI * 14 * 14)).toBeGreaterThan(0.3);
  });

  it('follows the camera across the map, and is the same when it comes back', () => {
    const view = at(eye);
    const first = snapshot(view.grass);
    for (let z = -210; z <= 300; z += 17) view.update(0, new THREE.Vector3(60, 5, z));
    const away = new THREE.Vector3(60, 5, 300);
    expect(originsOf(view.grass).filter((p) => Math.hypot(p.x - away.x, p.z - away.z) < 14).length).toBeGreaterThan(100);
    view.update(0, eye);
    expect(snapshot(view.grass)).toEqual(first);
    expect(snapshot(at(eye).grass)).toEqual(first);
  });

  it('keeps to its vertex budget however far the camera has gone, and draws little else', () => {
    const view = at(eye);
    for (let k = 0; k < 200; k++) {
      view.update(0, new THREE.Vector3(Math.sin(k / 7) * 300, 5, -400 + k * 4));
      expect(drawnVertices(view.grass)).toBeLessThan(40000);
    }
    expect(view.grass.length).toBeLessThan(45); // the tiles are reused
    expect(view.pebbles.count).toBeLessThan(3000);
  });

  it('keeps tufts and pebbles out of stones and walls', () => {
    const stones = [{ x: 3, z: -205, r: 1.6, h: 2 }];
    const view = buildScenery({ ...levelWorld(3), stones });
    view.update(0, eye);
    const wall = w.obstacles[0];
    for (const p of originsOf([...view.grass, view.pebbles])) {
      for (const s of stones) expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeGreaterThan(s.r);
      expect(Math.abs(p.x - wall.center[0]) > wall.half[0] || Math.abs(p.z - wall.center[2]) > wall.half[2]).toBe(true);
    }
    expect(view.pebbles.count).toBeGreaterThan(100);
  });
});

describe('buildScenery: walls', () => {
  it('stacks sandbags that fill each obstacle box without leaving it, a mesh per wall', () => {
    const w = levelWorld(3);
    const view = buildScenery(w);
    expect(view.sandbags.length).toBe(w.obstacles.length);
    w.obstacles.forEach((o, k) => {
      const bags = view.sandbags[k];
      const reach = new THREE.Box3();
      for (let i = 0; i < bags.count; i++) {
        for (const v of vertices(bags, matrixAt(bags, i))) {
          expect(Math.abs(v.x - o.center[0])).toBeLessThanOrEqual(o.half[0] + 1e-4);
          expect(Math.abs(v.y - o.center[1])).toBeLessThanOrEqual(o.half[1] + 1e-4);
          expect(Math.abs(v.z - o.center[2])).toBeLessThanOrEqual(o.half[2] + 1e-4);
          reach.expandByPoint(v);
        }
      }
      const size = reach.getSize(new THREE.Vector3());
      [size.x, size.y, size.z].forEach((s, axis) => expect(s).toBeGreaterThan(1.9 * o.half[axis]));
    });
    // All the walls together stay cheap to draw.
    const triangles = view.sandbags.reduce((n, m) => n + (m.count * m.geometry.getIndex()!.count) / 3, 0);
    expect(triangles).toBeLessThan(40000);
  });

  it('has none on a level without obstacles', () => {
    expect(buildScenery(levelWorld(1)).sandbags).toEqual([]);
  });
});

describe('buildScenery: bushes', () => {
  const w = levelWorld(2);
  const view = buildScenery(w);
  const drawn = view.bushes.flatMap((m) => Array.from({ length: m.count }, (_, i) => ({ m, i, at: originAt(m, i) })));

  it('draws every bush, standing on the ground, within its size', () => {
    expect(drawn.length).toBe(w.bushes.length);
    for (const b of w.bushes) {
      const found = drawn.find((d) => Math.hypot(d.at.x - b.x, d.at.z - b.z) < 1e-3)!;
      const ground = w.terrain.heightAt(b.x, b.z);
      let [radius, top, bottom] = [0, -Infinity, Infinity];
      for (const v of vertices(found.m, matrixAt(found.m, found.i))) {
        radius = Math.max(radius, Math.hypot(v.x - b.x, v.z - b.z));
        top = Math.max(top, v.y - ground);
        bottom = Math.min(bottom, v.y - ground);
      }
      expect(radius).toBeLessThanOrEqual(b.r + 1e-3);
      expect(radius).toBeGreaterThan(0.75 * b.r);
      expect(top).toBeLessThanOrEqual(b.h + 1e-3);
      expect(top).toBeGreaterThan(0.75 * b.h);
      expect(bottom).toBeLessThan(0.05); // nothing floats
    }
  });

  it('is cheap: culled in pieces, and few triangles a bush', () => {
    for (const m of view.bushes) {
      expect(m.frustumCulled).toBe(true);
      expect(m.boundingSphere!.radius).toBeLessThan(220);
      const g = m.geometry;
      expect((g.getIndex()?.count ?? g.getAttribute('position').count) / 3).toBeLessThanOrEqual(80);
      // Software GL pays by the vertex: corners are shared.
      expect(g.getAttribute('position').count).toBeLessThanOrEqual(48);
    }
    expect(view.bushes.length).toBeLessThan(20);
  });
});

describe('buildScenery: trees', () => {
  const tree = (x: number, z: number): SimTree => ({ x, z, r: 0.3, h: 5, fallen: null });
  const flat = (): SceneryWorld & { trees: SimTree[] } => ({ ...levelWorld(1), stones: [], trees: [tree(1, 10), tree(8, 10), tree(400, -400)] });
  const matrices = (meshes: THREE.InstancedMesh[]): number[][] => meshes.map((m) => Array.from(m.instanceMatrix.array));

  it('plants every tree, in pieces that can be culled when out of view', () => {
    const w = levelWorld(1);
    const view = buildScenery(w);
    w.trees.forEach((t, i) => {
      const { trunks, index } = view.tree(i);
      const p = originAt(trunks, index);
      expect(Math.hypot(p.x - t.x, p.z - t.z)).toBeLessThan(1e-3);
    });
    for (const m of view.trees) {
      expect(m.frustumCulled).toBe(true);
      expect(m.boundingSphere!.radius).toBeLessThan(220);
    }
  });

  it('leaves standing trees upright', () => {
    const view = buildScenery(flat());
    const before = matrices(view.trees);
    view.update(1);
    expect(matrices(view.trees)).toEqual(before);
    const { trunks, index } = view.tree(0);
    expect(upAt(trunks, index).y).toBeCloseTo(1);
  });

  it('tips a felled tree over about its base, speeding up, and leaves it lying', () => {
    const w = flat();
    const view = buildScenery(w);
    const standing = matrices(view.trees);
    const { trunks, index } = view.tree(1);
    const base = originAt(trunks, index);
    w.trees[1].fallen = { x: 0, z: -1 };

    view.update(0.3);
    const early = Math.acos(upAt(trunks, index).y);
    view.update(0.3);
    const later = Math.acos(upAt(trunks, index).y);
    expect(early).toBeGreaterThan(0);
    expect(later - early).toBeGreaterThan(early);

    view.update(1);
    const up = upAt(trunks, index);
    expect(up.z).toBeLessThan(-0.95); // along the fall direction
    expect(up.y).toBeGreaterThan(0); // not through the ground
    expect(up.y).toBeLessThan(0.3);
    expect(originAt(trunks, index).distanceTo(base)).toBeLessThan(1e-6);
    const lying = matrices(view.trees);
    view.update(5);
    expect(matrices(view.trees)).toEqual(lying);

    const other = view.tree(0);
    expect(upAt(other.trunks, other.index).y).toBeCloseTo(1);
    // The crown goes with the trunk: only the felled tree's instances move.
    let moved = 0;
    view.trees.forEach((m, k) => {
      for (let i = 0; i < m.count; i++) {
        const now = Array.from(m.instanceMatrix.array.slice(i * 16, i * 16 + 16));
        if (now.every((v, j) => v === standing[k][i * 16 + j])) continue;
        moved++;
        expect(originAt(m, i).z).toBeLessThanOrEqual(10 + 0.5);
        expect(Math.abs(originAt(m, i).x - 8)).toBeLessThan(2);
      }
    });
    expect(moved).toBeGreaterThan(2);
  });
});

describe('buildScenery: scene', () => {
  it('sets a sky and fog of one colour, hazy but clear at the ranges tanks fight at', () => {
    const view = buildScenery(levelWorld(1));
    const scene = new THREE.Scene();
    view.apply(scene);
    expect(scene.children).toContain(view.group);
    const fog = scene.fog as THREE.Fog;
    expect((scene.background as THREE.Color).getHex()).toBe(fog.color.getHex());
    const haze = (d: number): number => (d - fog.near) / (fog.far - fog.near);
    expect(haze(500)).toBeLessThan(0.35);
    expect(haze(500)).toBeGreaterThan(0.1);
  });

  it('keeps the sky centred on the camera and within its far plane', () => {
    const view = buildScenery(levelWorld(1));
    view.update(0, new THREE.Vector3(300, 8, -400));
    expect(view.sky.position.x).toBe(300);
    expect(view.sky.position.z).toBe(-400);
    const radius = view.sky.geometry.parameters.radius;
    expect(radius).toBeGreaterThan(1400);
    expect(radius).toBeLessThan(VIEW_DISTANCE);
  });

  it('draws everything in few enough pieces', () => {
    const view = buildScenery(levelWorld(3));
    view.update(0, new THREE.Vector3(0, 5, -210));
    let pieces = 0;
    view.group.traverseVisible((n) => {
      if (n instanceof THREE.Mesh) pieces++;
    });
    expect(pieces).toBeLessThan(160);
  });

  it('dispose frees every geometry, material and instanced mesh', () => {
    const view = buildScenery(levelWorld(3));
    view.update(0, new THREE.Vector3(0, 5, -210));
    const pending = new Set<object>();
    const watch = (o: THREE.BufferGeometry | THREE.Material | THREE.InstancedMesh): void => {
      pending.add(o);
      (o as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => pending.delete(o));
    };
    view.group.traverse((n) => {
      if (!(n instanceof THREE.Mesh)) return;
      watch(n.geometry);
      watch(n.material as THREE.Material);
      if (n instanceof THREE.InstancedMesh) watch(n);
    });
    expect(pending.size).toBeGreaterThan(10);
    view.dispose();
    expect(pending.size).toBe(0);
  });
});

it('keeps twin prints on slopes, skips jumps and reuses a fixed buffer', () => {
  const scene = new THREE.Scene();
  const { terrain } = levelWorld(3);
  const trail = tracks(scene, terrain, 1, 0.5, 'Mud');
  const mesh = scene.getObjectByName('tread marks') as THREE.Mesh;
  const range = mesh.geometry.drawRange;
  trail.stamp(0, 0, 0);
  trail.stamp(0, 0.3, 0);
  expect(range.count).toBe(12);
  for (const v of vertices(mesh, new THREE.Matrix4(), 0, 8)) {
    expect(v.y).toBeCloseTo(terrain.heightAt(v.x, v.z) + 0.014, 5);
  }
  trail.stamp(0, 30, 0);
  expect(range.count).toBe(12);
  trail.stamp(0, 30, Math.PI / 2);
  expect(range.count).toBeGreaterThan(12);
  for (let i = 0; i < 1300; i++) trail.stamp(i * 0.2, 30, Math.PI / 2);
  expect(range.count).toBe(14400);
  trail.dispose();
  expect(mesh.parent).toBeNull();
});

it('adds detail through the zoom lens and removes extra leaves when a tree falls', () => {
  const tree: SimTree = { x: 0, z: 100, h: 5, r: 0.3, fallen: null };
  const view = buildScenery({ ...levelWorld(1), trees: [tree], stones: [{ x: 4, z: 100, h: 2, r: 1.5 }] });
  const count = (name: string) => (view.group.getObjectByName(name) as THREE.InstancedMesh).count;
  const leaves = () => count('near canopy') + count('near boughs');
  const eye = new THREE.Vector3();
  view.update(0, eye);
  expect(leaves()).toBe(0);
  expect(count('near rubble')).toBe(0);
  view.update(0, eye, 4);
  expect(leaves()).toBeGreaterThan(0);
  expect(count('near rubble')).toBeGreaterThan(0);
  tree.fallen = { x: 0, z: 1 };
  view.update(0.1, eye, 4);
  expect(leaves()).toBe(0);
  view.dispose();
});

it('drops only the destroyed building and keeps neighboring instances intact', () => {
  const w = levelWorld(1);
  const a = { center: [-14, 2, 15] as [number,number,number], half: [4,2,4] as [number,number,number], yaw:0,pitch:0 };
  const b = {...a, center:[16,2,30] as [number,number,number]};
  w.obstacles = [a,b];
  const view = buildScenery(w,7,{region:'Village',weather:'Clear',surface:'Dry',wins:0,losses:0,draws:0});
  const buildings = view.group.getObjectByName('buildings') as THREE.InstancedMesh;
  const before = Array.from({length:buildings.count},(_,i)=>originAt(buildings,i));
  view.damage({kind:'building',prop:a,point:a.center,player:true,remaining:0,total:3,restored:false});
  view.update(.8);
  before.forEach((pos,i)=>{
    if(pos.x<0) expect(originAt(buildings,i).y).toBeLessThan(0);
    else expect(originAt(buildings,i)).toEqual(pos);
  });
  view.dispose();
});
