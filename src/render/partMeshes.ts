import * as THREE from 'three';
import { getPart } from '../parts/catalog';
import type { PartKind, PlacedPart, TankDesign } from '../parts/types';

const CELL_M = 0.5;

const KIND_COLOR: Record<PartKind, number> = {
  hull: 0x5c7a4a,
  track: 0x2f3338,
  turretRing: 0x8a8f55,
  gun: 0x6b6b72,
  armor: 0x9a6b3c,
  engine: 0xb04a3a,
};

function mat(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, flatShading: true });
}

/** Extent in meters (x, y, z) after rotation. */
function extentOf(p: PlacedPart, size: [number, number, number]): [number, number, number] {
  const odd = p.rot % 2 === 1;
  return [(odd ? size[2] : size[0]) * CELL_M, size[1] * CELL_M, (odd ? size[0] : size[2]) * CELL_M];
}

/**
 * Low-poly mesh covering exactly the part's cells. The group's position is the
 * box center in tank-local meters; all decorations stay inside the cell box.
 */
export function buildPartMesh(p: PlacedPart): THREE.Object3D {
  const def = getPart(p.defId);
  if (!def) throw new Error(`unknown part ${p.defId}`);
  const [w, h, d] = extentOf(p, def.size);
  const g = new THREE.Group();
  const color = KIND_COLOR[def.kind];
  g.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color)));

  const dark = new THREE.Color(color).multiplyScalar(0.6).getHex();
  const light = new THREE.Color(color).multiplyScalar(1.3).getHex();
  const alongZ = w <= d;
  if (def.kind === 'track') {
    // wheels: cylinders with axis along x, kept strictly inside the box
    const r = h * 0.4;
    const len = (alongZ ? w : d) * 0.9;
    const along = alongZ ? d : w;
    const n = Math.max(2, Math.round(along / h));
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1) - 0.5;
      const off = t * (along - 2 * r - 0.02);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat(dark));
      if (alongZ) {
        wheel.rotation.z = Math.PI / 2;
        wheel.position.z = off;
      } else {
        wheel.rotation.x = Math.PI / 2;
        wheel.position.x = off;
      }
      g.add(wheel);
    }
  } else if (def.kind === 'gun') {
    // muzzle ring near the front end, inside the box
    const r = Math.min(w, h, d) * 0.45;
    const len = Math.max(w, d) * 0.2;
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat(dark));
    if (alongZ) {
      muzzle.rotation.x = Math.PI / 2;
      muzzle.position.z = d / 2 - len / 2;
    } else {
      muzzle.rotation.z = Math.PI / 2;
      muzzle.position.x = w / 2 - len / 2;
    }
    g.add(muzzle);
  } else if (def.kind === 'turretRing') {
    const r = Math.min(w, d) * 0.4;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h * 0.3, 10), mat(light));
    cap.position.y = h / 2 - h * 0.15;
    g.add(cap);
  } else if (def.kind === 'engine') {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, h * 0.2, d * 0.6), mat(dark));
    vent.position.y = h / 2 - h * 0.1;
    g.add(vent);
  }

  const box = new THREE.Box3(
    new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]).multiplyScalar(CELL_M),
    new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]).multiplyScalar(CELL_M).add(new THREE.Vector3(w, h, d)),
  );
  box.getCenter(g.position);
  g.userData.uid = p.uid;
  g.userData.kind = def.kind;
  return g;
}

export function buildTankMesh(d: TankDesign): {
  root: THREE.Group;
  parts: Map<string, THREE.Object3D>;
  turret: THREE.Group;
} {
  const root = new THREE.Group();
  const turret = new THREE.Group();
  const parts = new Map<string, THREE.Object3D>();

  const ringPart = d.parts.find((p) => getPart(p.defId)?.kind === 'turretRing');
  if (ringPart) {
    const def = getPart(ringPart.defId)!;
    const [w, , dd] = extentOf(ringPart, def.size);
    turret.position.set(
      ringPart.pos[0] * CELL_M + w / 2,
      ringPart.pos[1] * CELL_M,
      ringPart.pos[2] * CELL_M + dd / 2,
    );
  }
  root.add(turret);

  for (const p of d.parts) {
    const def = getPart(p.defId);
    if (!def) continue;
    const mesh = buildPartMesh(p);
    parts.set(p.uid, mesh);
    if (def.kind === 'turretRing' || def.kind === 'gun') {
      mesh.position.sub(turret.position);
      turret.add(mesh);
    } else {
      root.add(mesh);
    }
  }
  return { root, parts, turret };
}

export function disposeObject(o: THREE.Object3D): void {
  o.traverse((n) => {
    if (n instanceof THREE.Mesh) {
      n.geometry.dispose();
      const m = n.material as THREE.Material | THREE.Material[];
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m.dispose();
    }
  });
}
