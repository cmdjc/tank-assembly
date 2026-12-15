import * as THREE from 'three';
import type { Terrain } from '../tank/terrain';
import type { Prop } from '../tank/scenery';
import { disposeObject } from '../render/tankMesh';

export const course = [
  [0, 0],
  [0, 42],
  [-24, 94],
  [-74, 123],
  [-122, 95],
  [-132, 28],
  [-80, -15],
  [-58, -81],
  [4, -118],
  [60, -80],
  [65, -25],
  [0, 0],
];
const radius = 9;
export function offCourse({ x, z, r }: Prop) {
  return course.slice(1).every(([bx, bz], i) => {
    const [ax, az] = course[i];
    const dx = bx - ax,
      dz = bz - az;
    const u = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    return Math.hypot(x - ax - u * dx, z - az - u * dz) > radius + 4 + r;
  });
}

export class Rally {
  next = 1;
  time = 0;
  splits: number[] = [];
  get done() {
    return this.next === course.length;
  }
  step(x: number, z: number, input: boolean, dt: number) {
    if (this.done || (!input && !this.time)) return false;
    this.time += dt;
    const [gx, gz] = course[this.next];
    if (Math.hypot(x - gx, z - gz) > radius) return false;
    this.next++;
    this.splits.push(this.time);
    return true;
  }
}

const key = 'tank-assembly:ridge:1';
export function createRally(container: HTMLElement, scene: THREE.Scene, terrain: Terrain, store?: Storage) {
  container.classList.add('racing');
  const race = new Rally();
  let best: number[] = [];
  try {
    const saved = JSON.parse((store ?? localStorage).getItem(key) ?? 'null');
    if (Array.isArray(saved) && saved.length === course.length - 1 && saved.every((t) => Number.isFinite(t) && t > 0))
      best = saved;
  } catch {
    /* Storage is optional. */
  }
  const record = best.at(-1);
  const group = new THREE.Group();
  scene.add(group);
  const arch = new THREE.TorusGeometry(radius, 0.36, 8, 48, Math.PI);
  const light = new THREE.MeshBasicMaterial({ color: 0xffb018 });
  const preview = new THREE.MeshBasicMaterial({ color: 0x7cfff6 });
  const gates = course.slice(1).map(([x, z], i) => {
    const gate = new THREE.Mesh(arch, preview);
    const [ax, az] = course[i];
    gate.position.set(x, terrain.heightAt(x, z) - 0.1, z);
    gate.rotation.y = Math.atan2(x - ax, z - az);
    group.add(gate);
    return gate;
  });
  // A dashed trail follows the hills and shows the turn beyond each arch.
  const trail = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.42, 0.14, 1.9),
    new THREE.MeshBasicMaterial({ color: 0xffdf8e }),
    256,
  );
  const dot = new THREE.Object3D();
  let count = 0;
  course.slice(1).forEach(([x, z], i) => {
    const [ax, az] = course[i];
    dot.rotation.y = Math.atan2(x - ax, z - az);
    const steps = Math.ceil(Math.hypot(x - ax, z - az) / 5);
    for (let j = 0; j < steps; j++) {
      const px = ax + ((x - ax) * j) / steps,
        pz = az + ((z - az) * j) / steps;
      dot.position.set(px, terrain.heightAt(px, pz) + 0.14, pz);
      dot.updateMatrix();
      trail.setMatrixAt(count++, dot.matrix);
    }
  });
  trail.count = count;
  group.add(trail);
  const board = document.createElement('div');
  board.className = 'race';
  board.dataset.testid = 'race';
  board.innerHTML = '<strong></strong><div></div><small></small>';
  container.append(board);
  const [timer, guide, note] = Array.from(board.children);
  const format = (s: number) => s.toFixed(2) + ' s';
  function update(x: number, z: number, yaw: number) {
    gates.forEach((gate, i) => {
      gate.visible = i === race.next - 1 || i === race.next;
      gate.material = i === race.next - 1 ? light : preview;
    });
    timer.textContent = format(race.time);
    if (race.done) return;
    const [gx, gz] = course[race.next];
    const angle = Math.atan2(gx - x, gz - z) - yaw;
    const delta = Math.atan2(Math.sin(angle), Math.cos(angle));
    const turn = Math.abs(delta) < 0.12 ? '↑' : delta > 0 ? '◀' : '▶';
    guide.textContent = `RING ${race.next} / ${gates.length}   ${turn} ${Math.round(Math.hypot(gx - x, gz - z))} m`;
    const split = race.splits.at(-1);
    const prev = best[race.next - 2];
    note.textContent = !race.time
      ? 'W to start • A / D to steer'
      : split && race.time - split < 3
        ? prev
          ? (split < prev ? 'Ahead by ' : 'Behind by ') + format(Math.abs(split - prev))
          : 'Split  ' + format(split)
        : record
          ? 'Best  ' + format(record)
          : 'Follow the gold rings';
  }
  return {
    race,
    update,
    finish() {
      const improved = !record || race.time < record;
      if (improved) {
        try {
          (store ?? localStorage).setItem(key, JSON.stringify(race.splits));
        } catch {
          return format(race.time) + ' · Time not saved';
        }
      }
      return format(race.time) + (improved ? ' · New best!' : ' · Best ' + format(record));
    },
    dispose() {
      board.remove();
      trail.dispose();
      disposeObject(group);
      group.removeFromParent();
    },
  };
}
