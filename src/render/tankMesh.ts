// Low-poly mesh of a parametric design, in design coordinates (+z forward, +y up).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { deckY, internalBox } from '../tank/design';
import { boundsOf, hullSolids, lowerSolid, raySolids, turretSolidOf, upperSolid, type Solid } from '../tank/geometry';
import { gunSpec, size } from '../tank/parts';
import { runningLayout, trackLoop, TRACK_THICKNESS, type Circle } from '../tank/running';
import { partGroup, setOpenState } from './partMesh';
import type { Design, FaceClass, Gun, Internal, Running, Shape, V3 } from '../tank/types';

export interface TankVisual {
  root: THREE.Group;
  /** Origin at the turret pivot; rotate .y. */
  turret: THREE.Group | null;
  /** Origin where the barrel leaves the plate; pitch .x (negative = up). */
  turretGun: THREE.Group | null;
  casemateGun: THREE.Group | null;
  /**
   * 2 * wheelCount meshes named 'roadWheel', then a 'sprocket' and an 'idler' per side
   * (2 * wheelCount + 4 in all). Spin with rotation.x; userData.radius is the rolling radius.
   */
  wheels: THREE.Mesh[];
  /** By internal id; empty unless x-ray. */
  internals: Map<string, THREE.Mesh>;
  /** Viewports, cupolas and sights by part id: children of the turret or the root, closed. */
  parts: Map<string, THREE.Group>;
}

/** Shows parts opened or closed (those that cannot open do not change): all of them, or one. */
export function setPartsOpen(v: TankVisual, open: boolean, id?: string): void {
  for (const [partId, group] of v.parts) if (id === undefined || id === partId) setOpenState(group, open);
}

const ARMOR_COLOR: Record<FaceClass, number> = {
  front: 0x6f8f55,
  side: 0x5c7a4a,
  rear: 0x4d6640,
  top: 0x7c9a60,
  bottom: 0x34452c,
  cheek: 0x87a866,
};
const INTERNAL_COLOR: Record<Internal['kind'], number> = { engine: 0xb04a3a, fuel: 0xd9a032, ammo: 0xc9b458 };
const RUBBER = 0x2a2d31;
const WHEEL = 0x56644a;
const METAL = 0x6b6b72;
const GUN = 0x4a5240;

const mat = (color: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, flatShading: true });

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

function named<T extends THREE.Object3D>(o: T, name: string): T {
  o.name = name;
  return o;
}

/** Every face of the solid as flat triangles, coloured by face class. */
function solidMesh(solid: Solid | null, xray: boolean): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const f of solid?.faces ?? []) {
    const c = new THREE.Color(ARMOR_COLOR[f.cls]);
    for (let i = 1; i + 1 < f.verts.length; i++) {
      for (const v of [f.verts[0], f.verts[i], f.verts[i + 1]]) {
        positions.push(...v);
        colors.push(c.r, c.g, c.b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    transparent: xray,
    opacity: xray ? 0.25 : 1,
    depthWrite: !xray,
  });
  return new THREE.Mesh(geometry, material);
}

/** z of the front plate at (x, y); falls back to the nose, or 0. */
function frontZ(solids: Solid[], y: number, x = 0): number {
  if (!solids.length) return 0;
  return raySolids(solids, [x, y, 100], [x, y, -100])?.point[2] ?? boundsOf(solids)!.max[2];
}

/** Barrel and mantlet; the group origin is on the front plate, the barrel runs along +z. */
function gunGroup(gun: Gun, y: number, solids: Solid[]): THREE.Group {
  const g = new THREE.Group();
  const height = Number.isFinite(y) ? y : 0;
  g.position.set(0, height, frontZ(solids, height));
  const { barrel } = gunSpec(gun);
  const bore = size(gun.caliber) / 1000;
  const radius = bore * 0.8 + 0.01;

  // The muzzle brake is the last stretch of the barrel: a fatter sleeve with dark vents.
  const brakeLength = Math.min(radius * 3 + 0.04, barrel * 0.3);
  const tubeLength = barrel - brakeLength;
  const tube = new THREE.CylinderGeometry(radius * 0.8, radius, tubeLength, 10);
  tube.rotateX(Math.PI / 2).translate(0, 0, tubeLength / 2);
  g.add(named(new THREE.Mesh(tube, mat(GUN)), 'barrel'));
  const brake = new THREE.CylinderGeometry(radius * 1.35, radius * 1.35, brakeLength, 10);
  brake.rotateX(Math.PI / 2).translate(0, 0, tubeLength + brakeLength / 2);
  const brakeMesh = named(new THREE.Mesh(brake, mat(METAL)), 'muzzleBrake');
  for (let i = 0; i < 3; i++) {
    const slot = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 3, radius * 0.5, brakeLength * 0.14),
      mat(RUBBER),
    );
    slot.position.set(0, 0, tubeLength + brakeLength * (0.2 + 0.3 * i));
    brakeMesh.add(slot);
    const slotUp = slot.clone();
    slotUp.rotation.z = Math.PI / 2;
    brakeMesh.add(slotUp);
  }
  g.add(brakeMesh);

  // The mantlet reaches back into the plate so a sloped front or a pointed nose leaves no gap.
  const rim = radius * 2.4;
  const setBack = Math.max(0, frontZ(solids, height) - Math.min(frontZ(solids, height, rim), frontZ(solids, height, -rim)));
  const depth = Math.max(0.08 + size(gun.mantlet) / 1000, Math.min(setBack, 0.6) + 0.02);
  const mantlet = new THREE.CylinderGeometry(radius * 1.7, radius * 2.4, depth * 2, 10);
  mantlet.rotateX(Math.PI / 2);
  g.add(named(new THREE.Mesh(mantlet, mat(METAL)), 'mantlet'));
  return g;
}

/** A disc with its axle along x, so rotation.x spins it. */
function disc(radius: number, width: number, color: number, segments = 14): THREE.Mesh {
  const g = new THREE.CylinderGeometry(radius, radius, width, segments);
  g.rotateZ(Math.PI / 2);
  return new THREE.Mesh(g, mat(color));
}

function wheel(name: 'roadWheel' | 'sprocket' | 'idler', radius: number, width: number): THREE.Mesh {
  // The sprocket's disc is undersized so its teeth show as a gear inside the track.
  const rim = name === 'sprocket' ? radius * 0.78 : radius;
  const w = named(disc(rim, width, name === 'sprocket' ? METAL : WHEEL), name);
  w.userData.radius = radius;
  w.add(disc(radius * 0.3, width * 1.15, METAL, 8));
  // Spokes make the spin visible.
  for (const angle of [0, Math.PI / 2]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(width * 1.05, rim * 1.5, radius * 0.12), mat(RUBBER));
    spoke.rotation.x = angle + Math.PI / 4;
    w.add(spoke);
  }
  if (name === 'sprocket') {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(width * 1.05, radius * 0.26, radius * 0.24), mat(METAL));
      tooth.position.set(0, Math.cos(a) * radius * 0.86, Math.sin(a) * radius * 0.86);
      tooth.rotation.x = a;
      w.add(tooth);
    }
  }
  return w;
}

/**
 * A closed band around the wheels, one box per outline edge, merged into one mesh: a track has dozens
 * of links, far too many to draw one by one for tanks that are a few pixels across.
 */
function trackBand(circles: Circle[], width: number): THREE.Group {
  const band = new THREE.Group();
  const loop = trackLoop(circles.map((c) => ({ ...c, r: c.r + TRACK_THICKNESS / 2 })));
  const links = loop.map(([z, y], i) => {
    const [z2, y2] = loop[(i + 1) % loop.length];
    const length = Math.hypot(z2 - z, y2 - y);
    return new THREE.BoxGeometry(width, TRACK_THICKNESS, length + 0.02)
      .rotateX(-Math.atan2(y2 - y, z2 - z))
      .translate(0, (y + y2) / 2, (z + z2) / 2);
  });
  band.add(new THREE.Mesh(mergeGeometries(links), mat(RUBBER)));
  for (const g of links) g.dispose();
  return band;
}

/** Wheels and tracks beside the hull, placed by tank/running.ts. */
function addRunningGear(root: THREE.Group, running: Running, box: { min: V3; max: V3 } | null): THREE.Mesh[] {
  const { min, max } = box ?? { min: [-1, 0, -2] as V3, max: [1, 1, 2] as V3 };
  const layout = runningLayout(running, min, max);
  const { radius: r, trackWidth: width, roadZ, pitch, axleY } = layout;
  const interleaved = running.wheelStyle === 'interleaved';
  const count = roadZ.length;
  const ends = [
    { name: 'sprocket' as const, ...layout.sprocket },
    { name: 'idler' as const, ...layout.idler },
  ];

  const road: THREE.Mesh[] = [];
  const drive: THREE.Mesh[] = [];
  for (const side of [1, -1]) {
    const x = side * layout.x;
    roadZ.forEach((z, i) => {
      // Interleaved wheels alternate between an outer and an inner layer.
      const layer = interleaved ? width * 0.4 : width * 0.8;
      const w = wheel('roadWheel', r, layer);
      const offset = interleaved ? side * (i % 2 === 0 ? 1 : -1) * width * 0.21 : 0;
      w.position.set(x + offset, axleY, z);
      road.push(w);
    });
    for (const e of ends) {
      const w = wheel(e.name, e.r, width * 0.6);
      w.position.set(x, e.y, e.z);
      drive.push(w);
    }
    if (running.wheelStyle === 'bogie') {
      for (let i = 0; i + 1 < count; i += 2) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.06, r * 0.35, pitch), mat(METAL));
        beam.position.set(x + side * width * 0.47, axleY, (roadZ[i] + roadZ[i + 1]) / 2);
        root.add(named(beam, 'bogie'));
      }
    }
    const circles = [...roadZ.map((z) => ({ z, y: axleY, r })), ...ends];
    const band = named(trackBand(circles, width), 'track');
    band.position.x = x;
    root.add(band);
  }

  // Axles tie the wheels to the hull.
  for (const z of roadZ) {
    const axle = disc(r * 0.16, 2 * layout.x, METAL, 8);
    axle.position.set(0, axleY, z);
    root.add(named(axle, 'axle'));
  }

  const wheels = [...road, ...drive];
  root.add(...wheels);
  return wheels;
}

function internalMesh(i: Internal, d: Design): THREE.Mesh {
  const { min, max } = internalBox(i, d);
  const along = i.axis === 'x' ? 0 : 2;
  const radius = (max[1] - min[1]) / 2;
  const g = new THREE.CylinderGeometry(radius, radius, max[along] - min[along], 16);
  if (i.axis === 'x') g.rotateZ(Math.PI / 2);
  else g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat(INTERNAL_COLOR[i.kind]));
  m.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  return m;
}

/** Makes everything under `o` see-through. */
function fade(o: THREE.Object3D): void {
  o.traverse((n) => {
    if (n instanceof THREE.Mesh) Object.assign(n.material as THREE.Material, { transparent: true, opacity: 0.18, depthWrite: false });
  });
}

/** Highest finite point of a shape, for placing a turret on a design with no usable deck. */
const topOf = (shape: Shape): number => Math.max(0, ...shape.map((p) => p.y).filter(Number.isFinite));

/** Never throws on an invalid design: unbuildable solids are simply not drawn. */
export function buildDesignMesh(d: Design, opts: { xray?: boolean } = {}): TankVisual {
  const xray = opts.xray ?? false;
  const root = new THREE.Group();
  const hull = lowerSolid(d);
  const upper = upperSolid(d);
  const solids = hullSolids(d);
  root.add(named(solidMesh(hull, xray), 'hull'));
  if (upper) root.add(named(solidMesh({ ...upper, faces: upper.faces.filter((f) => f.cls !== 'bottom') }, xray), 'upper'));
  const gearStart = root.children.length;
  const wheels = addRunningGear(root, d.running, boundsOf(solids));
  if (xray) {
    // Fade the running gear too, so internals can be seen from the side.
    for (const part of root.children.slice(gearStart)) fade(part);
  }

  let turret: THREE.Group | null = null;
  let turretGun: THREE.Group | null = null;
  if (d.turret) {
    const solid = turretSolidOf(d);
    turret = named(new THREE.Group(), 'turret');
    turret.position.set(0, deckY(d) ?? topOf([...d.hull.shape, ...(d.hull.upper ?? [])]), Number.isFinite(d.turret.ringZ) ? d.turret.ringZ : 0);
    turret.add(named(solidMesh(solid, xray), 'turretHull'));
    turretGun = gunGroup(d.turret.gun, d.turret.gunY, solid ? [solid] : []);
    turret.add(turretGun);
    root.add(turret);
  }

  let casemateGun: THREE.Group | null = null;
  if (d.casemate) {
    casemateGun = gunGroup(d.casemate.gun, d.casemate.y, solids);
    root.add(casemateGun);
  }

  const internals = new Map<string, THREE.Mesh>();
  if (xray) {
    for (const i of d.internals) {
      if (!i.pos.every(Number.isFinite)) continue;
      const m = internalMesh(i, d);
      ((i.mount === 'turret' && turret) || root).add(m);
      internals.set(i.id, m);
    }
  }

  const parts = new Map<string, THREE.Group>();
  for (const p of d.parts) {
    const body = p.mount.body === 'turret' ? turret : root;
    const group = body && partGroup(p);
    if (!group) continue;
    if (xray) fade(group);
    body.add(group);
    parts.set(p.id, group);
  }

  return { root, turret, turretGun, casemateGun, wheels, internals, parts };
}
