import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildScenery, type SceneryWorld } from '../../src/render/scenery';
import { STONE_DEPTH } from '../../src/sim/combat';
import type { SimTree } from '../../src/sim/world';
import { LEVELS } from '../../src/tank/levels';
import { levelScenery } from '../../src/tank/scenery';

/** A level's ground and props as the sim world holds them. */
function levelWorld(id: 1 | 2 | 3): SceneryWorld & { trees: SimTree[] } {
  const level = LEVELS[id - 1];
  const s = levelScenery(level);
  return {
    terrain: s.terrain,
    stones: s.stones,
    trees: s.trees.map((t) => ({ ...t, fallen: null })),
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

function vertices(mesh: THREE.Mesh, matrix: THREE.Matrix4): THREE.Vector3[] {
  const p = mesh.geometry.getAttribute('position');
  return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(matrix));
}

describe('buildScenery: ground', () => {
  it('draws exactly the terrain triangles, with a colour per vertex', () => {
    const w = levelWorld(2);
    const view = buildScenery(w);
    const g = view.ground.geometry;
    expect(Array.from(g.getAttribute('position').array)).toEqual(Array.from(w.terrain.vertices));
    expect(Array.from(g.getIndex()!.array)).toEqual(Array.from(w.terrain.indices));
    expect(g.getAttribute('color').count).toBe(w.terrain.vertices.length / 3);
  });
});

describe('buildScenery: stones', () => {
  const w = levelWorld(2);
  const view = buildScenery(w);

  it('has one mesh per stone, filling but never leaving its collision cylinder', () => {
    expect(view.stones.length).toBe(w.stones.length);
    w.stones.forEach((s, i) => {
      const mesh = view.stones[i];
      mesh.updateMatrixWorld(true);
      const ground = w.terrain.heightAt(s.x, s.z);
      let radius = 0;
      let top = -Infinity;
      for (const v of vertices(mesh, mesh.matrixWorld)) {
        const d = Math.hypot(v.x - s.x, v.z - s.z);
        radius = Math.max(radius, d);
        top = Math.max(top, v.y);
        expect(d).toBeLessThanOrEqual(s.r + 1e-4);
        expect(v.y).toBeLessThanOrEqual(ground + s.h + 1e-4);
        expect(v.y).toBeGreaterThanOrEqual(ground - STONE_DEPTH - 1e-4);
      }
      expect(radius).toBeGreaterThan(0.9 * s.r);
      expect(top).toBeGreaterThan(ground + 0.9 * s.h);
    });
  });

  it('meets the ground with no gap: the open bottom edge is buried, also on slopes', () => {
    w.stones.forEach((s, i) => {
      const mesh = view.stones[i];
      mesh.updateMatrixWorld(true);
      const v = vertices(mesh, mesh.matrixWorld);
      const key = (p: THREE.Vector3): string => `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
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
      const mesh = view.stones[i];
      mesh.updateMatrixWorld(true);
      const v = vertices(mesh, mesh.matrixWorld);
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
  const view = buildScenery(w);
  const originsOf = (meshes: THREE.InstancedMesh[]): THREE.Vector3[] =>
    meshes.flatMap((m) => Array.from({ length: m.count }, (_, i) => originAt(m, i)));
  const inPlay = (p: THREE.Vector3): boolean => Math.abs(p.x) < 35 && p.z > -15 && p.z < 55;

  it('stands several thousand tufts on the ground, denser near the play area', () => {
    const tufts = originsOf(view.grass);
    const n = tufts.length;
    expect(n).toBeGreaterThan(5000);
    let near = 0;
    for (const p of tufts) {
      expect(Math.abs(p.y - w.terrain.heightAt(p.x, p.z))).toBeLessThan(0.05);
      if (inPlay(p)) near++;
    }
    // Per square metre: the play area is 70 x 70 m of the 200 x 200 m ground.
    expect(near / 4900).toBeGreaterThan((3 * (n - near)) / (40000 - 4900));
  });

  it('keeps tufts and pebbles out of stones and walls', () => {
    for (const p of originsOf([...view.grass, view.pebbles])) {
      for (const s of w.stones) expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeGreaterThan(s.r);
      for (const o of w.obstacles) {
        expect(Math.abs(p.x - o.center[0]) > o.half[0] || Math.abs(p.z - o.center[2]) > o.half[2]).toBe(true);
      }
    }
  });

  it('splits the grass into compact tiles and hides the ones too far from the eye to see', () => {
    for (const tile of view.grass) {
      const box = new THREE.Box3().setFromPoints(originsOf([tile]));
      expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z)).toBeLessThanOrEqual(26);
    }
    view.update(0, new THREE.Vector3(0, 5, -10));
    for (const tile of view.grass) {
      // A hidden tile still knows where its tufts are.
      const nearest = Math.hypot(tile.boundingSphere!.center.x, tile.boundingSphere!.center.z + 10) - tile.boundingSphere!.radius;
      if (nearest < 40) expect(tile.visible).toBe(true);
      if (nearest > 70) expect(tile.visible).toBe(false);
    }
  });

  it('draws every tuft near the eye and thins them with distance, to keep the vertex count down', () => {
    const fresh = buildScenery(levelWorld(3));
    const eye = new THREE.Vector3(0, 5, -10);
    const nearEye = (p: THREE.Vector3): boolean => Math.hypot(p.x - eye.x, p.z - eye.z) < 15;
    const all = originsOf(fresh.grass);
    fresh.update(0, eye);
    const drawn = originsOf(fresh.grass.filter((tile) => tile.visible));
    expect(drawn.filter(nearEye).length).toBe(all.filter(nearEye).length);
    const vertices = fresh.grass.reduce((n, t) => n + (t.visible ? t.count * t.geometry.getAttribute('position').count : 0), 0);
    expect(vertices).toBeLessThan(40000);
    // Coming closer brings the thinned tufts back.
    const tile = fresh.grass.find((t) => t.visible && t.count < t.instanceMatrix.count)!;
    fresh.update(0, tile.boundingSphere!.center);
    expect(tile.count).toBe(tile.instanceMatrix.count);
  });

  it('is the same every time', () => {
    const again = buildScenery(levelWorld(3));
    const matrices = (meshes: THREE.InstancedMesh[]): number[] => meshes.flatMap((m) => Array.from(m.instanceMatrix.array));
    expect(matrices(again.grass)).toEqual(matrices(view.grass));
    expect(Array.from(again.pebbles.instanceMatrix.array)).toEqual(Array.from(view.pebbles.instanceMatrix.array));
    expect(Array.from(again.ground.geometry.getAttribute('color').array)).toEqual(
      Array.from(view.ground.geometry.getAttribute('color').array),
    );
  });
});

describe('buildScenery: walls', () => {
  it('stacks sandbags that fill each obstacle box without leaving it', () => {
    const w = levelWorld(3);
    const view = buildScenery(w);
    const bags = view.sandbags!;
    const reach = w.obstacles.map(() => new THREE.Box3());
    for (let i = 0; i < bags.count; i++) {
      const verts = vertices(bags, matrixAt(bags, i));
      const k = w.obstacles.findIndex((o) => {
        const c = originAt(bags, i);
        return Math.abs(c.x - o.center[0]) <= o.half[0] && Math.abs(c.z - o.center[2]) <= o.half[2];
      });
      expect(k).toBeGreaterThanOrEqual(0);
      const o = w.obstacles[k];
      for (const v of verts) {
        expect(Math.abs(v.x - o.center[0])).toBeLessThanOrEqual(o.half[0] + 1e-4);
        expect(Math.abs(v.y - o.center[1])).toBeLessThanOrEqual(o.half[1] + 1e-4);
        expect(Math.abs(v.z - o.center[2])).toBeLessThanOrEqual(o.half[2] + 1e-4);
        reach[k].expandByPoint(v);
      }
    }
    w.obstacles.forEach((o, k) => {
      const size = reach[k].getSize(new THREE.Vector3());
      [size.x, size.y, size.z].forEach((s, axis) => expect(s).toBeGreaterThan(1.9 * o.half[axis]));
    });
  });

  it('has none on a level without obstacles', () => {
    expect(buildScenery(levelWorld(1)).sandbags).toBeNull();
  });
});

describe('buildScenery: trees', () => {
  const tree = (x: number, z: number): SimTree => ({ x, z, r: 0.3, h: 5, fallen: null });
  const flat = (): SceneryWorld & { trees: SimTree[] } => ({ ...levelWorld(1), stones: [], trees: [tree(0, 10), tree(8, 10)] });

  it('leaves standing trees upright', () => {
    const view = buildScenery(flat());
    const before = view.trees.flatMap((m) => Array.from(m.instanceMatrix.array));
    view.update(1);
    expect(view.trees.flatMap((m) => Array.from(m.instanceMatrix.array))).toEqual(before);
    expect(upAt(view.trunks, 0).y).toBeCloseTo(1);
  });

  it('tips a felled tree over about its base, speeding up, and leaves it lying', () => {
    const w = flat();
    const view = buildScenery(w);
    const standing = view.trees.map((m) => Array.from(m.instanceMatrix.array));
    const base = originAt(view.trunks, 1);
    w.trees[1].fallen = { x: 0, z: -1 };

    view.update(0.3);
    const early = Math.acos(upAt(view.trunks, 1).y);
    view.update(0.3);
    const later = Math.acos(upAt(view.trunks, 1).y);
    expect(early).toBeGreaterThan(0);
    expect(later - early).toBeGreaterThan(early);

    view.update(1);
    const up = upAt(view.trunks, 1);
    expect(up.z).toBeLessThan(-0.95); // along the fall direction
    expect(up.y).toBeGreaterThan(0); // not through the ground
    expect(up.y).toBeLessThan(0.3);
    expect(originAt(view.trunks, 1).distanceTo(base)).toBeLessThan(1e-6);
    const lying = Array.from(view.trunks.instanceMatrix.array);
    view.update(5);
    expect(Array.from(view.trunks.instanceMatrix.array)).toEqual(lying);

    expect(upAt(view.trunks, 0).y).toBeCloseTo(1);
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
  it('sets a sky and fog of one colour', () => {
    const view = buildScenery(levelWorld(1));
    const scene = new THREE.Scene();
    view.apply(scene);
    expect(scene.children).toContain(view.group);
    expect((scene.background as THREE.Color).getHex()).toBe((scene.fog as THREE.Fog).color.getHex());
  });

  it('dispose frees every geometry, material and instanced mesh', () => {
    const view = buildScenery(levelWorld(3));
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
