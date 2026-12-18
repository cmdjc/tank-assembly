// Low-poly mesh of a parametric design, in design coordinates (+z forward, +y up).
import { bowSlot, coaxSlot, cupolaSlot, sponsonSlot, sponsonsOf, turretFrameChain, turretsOf } from '../tank/turrets';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { deckY, internalBox } from '../tank/design';
import { boundsOf, hullSolids, lowerSolid, raySolids, sponsonSolid, turretSolidById, upperSolid, type Solid } from '../tank/geometry';
import { BOW_GUN_X, COAX_X, gunSpec, isMg, mgSpec, size } from '../tank/parts';
import { runningLayout, trackLoop, TRACK_THICKNESS, wrapLoop, type Circle, type RunningLayout } from '../tank/running';
import { partGroup, setOpenState } from './partMesh';
import { CUPOLA_SPECS } from '../tank/optics';
import { beamGroup, blanketGroup, foliageMesh, launcherGroup, mufflerGroup, netGroup, skirtGroup } from './camoMesh';
import { isPlain, PaintMaterial, shadeOf, tintOf } from './paint';
import { netParts, type NetPart } from '../tank/camo';
import type { Design, FaceClass, Gun, Internal, Paint, Running, Shape, V3 } from '../tank/types';

export interface TankVisual {
  root: THREE.Group;
  /** Origin at the turret pivot; rotate .y. */
  turret: THREE.Group | null;
  /** Origin where the barrel leaves the plate; pitch .x (negative = up). */
  turretGun: THREE.Group | null;
  /** Every turret's group by turret id, in design order; a stacked turret is a child of its parent's group. Rotate .y (setTurretYaw). */
  turrets: Map<string, THREE.Group>;
  /** Every turret's gun by turret id; pitch .x (setTurretPitch). */
  turretGuns: Map<string, THREE.Group>;
  /** The turret net of each turret by id (the 'turret' net covers every turret); empty without that net. */
  turretNets: Map<string, THREE.Group>;
  casemateGun: THREE.Group | null;
  /** Each sponson's gun by gun slot ('sponson-left' / 'sponson-right'), a child of the root; origin where the barrel leaves the bulge. Rotate .y to the hull-relative yaw, pitch .x (setSponsonAim). */
  sponsonGuns: Map<string, THREE.Group>;
  /** Every machine gun's group by gun slot ('bow', 'cupola:<id>', 'coax:<id>', and sponson, casemate and turret MGs by their slot); empty without MGs. Aim with setMgAim. */
  mgGuns: Map<string, THREE.Group>;
  /**
   * 2 * wheelCount meshes named 'roadWheel', then a 'sprocket' and an 'idler' per side
   * (2 * wheelCount + 4 in all). Spin with rotation.x; userData.radius is the rolling radius.
   */
  wheels: THREE.Mesh[];
  /** By internal id; empty unless x-ray. */
  internals: Map<string, THREE.Mesh>;
  /** Viewports, cupolas and sights by part id: children of the turret or the root, closed. */
  parts: Map<string, THREE.Group>;
  /** Bunches of foliage by id, and the nets: children of the turret or the root (camoMesh.ts). */
  foliage: Map<string, THREE.Mesh>;
  nets: Partial<Record<NetPart, THREE.Group>>;
  /** The unditching beam on the roof, a child of the root; null without one (hideCamo('beam') hides it). */
  beam: THREE.Group | null;
  /** Smoke launchers, with their muzzle markers (see smokeMuzzles); null without any. */
  smoke: THREE.Group | null;
  /** Side skirts over the tracks, a child of the root; absent without skirts (hideCamo('skirts') hides them). */
  skirts?: THREE.Group;
  /** The muffler or quiet engine on the rear deck, a child of the root; absent without one. */
  muffler?: THREE.Group;
  /** The blanket over the hull (a child of the root), and one over each turret; only with `design.blanket` (setBlanket, hideCamo('blanket')). */
  blanket?: THREE.Group;
  turretBlankets?: THREE.Group[];
}

/** Sets turret `id`'s traverse from its own heading (its static mountYaw is added here), relative to what it stands on; an unknown id does nothing. */
export function setTurretYaw(v: Pick<TankVisual, 'turrets'>, id: string, yaw: number): void {
  const t = v.turrets.get(id);
  if (t) t.rotation.y = ((t.userData.mountYaw as number | undefined) ?? 0) + yaw;
}

/** Raises turret `id`'s gun by `pitch` radians (positive = up); an unknown id does nothing. */
export function setTurretPitch(v: Pick<TankVisual, 'turretGuns'>, id: string, pitch: number): void {
  const g = v.turretGuns.get(id);
  if (g) g.rotation.x = -pitch;
}

/** Lays the sponson gun in `slot` at `yaw` (relative to the hull; the rest is +-pi/2) and `pitch` (positive = up); an unknown slot does nothing. */
export function setSponsonAim(v: Pick<TankVisual, 'sponsonGuns'>, slot: string, yaw: number, pitch: number): void {
  const g = v.sponsonGuns.get(slot);
  if (!g) return;
  g.rotation.y = yaw;
  g.rotation.x = -pitch;
}

/** Lays the machine gun in `slot` at `yaw` (relative to what carries it) and `pitch` (positive = up); an unknown slot does nothing. */
export function setMgAim(v: Pick<TankVisual, 'mgGuns'>, slot: string, yaw: number, pitch: number): void {
  const g = v.mgGuns.get(slot);
  if (!g) return;
  g.rotation.y = yaw;
  g.rotation.x = -pitch;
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
const INTERNAL_COLOR: Record<Internal['kind'], number> = { engine: 0xb04a3a, fuel: 0xd9a032, ammo: 0xc9b458, mgbox: 0x8a8f5a };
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

/**
 * Every face of the solid as flat triangles, coloured by face class. On a painted tank the colours
 * only shade the paint, which `at` (the mesh's place on the tank) keeps running across the meshes.
 */
function solidMesh(solid: Solid | null, xray: boolean, paint: Paint, at = new THREE.Vector3(), mud = false): THREE.Mesh {
  const painted = !isPlain(paint) || mud;
  const positions: number[] = [];
  const colors: number[] = [];
  for (const f of solid?.faces ?? []) {
    const c = painted ? new THREE.Color().setScalar(shadeOf(ARMOR_COLOR[f.cls])) : new THREE.Color(ARMOR_COLOR[f.cls]);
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
  const material = painted ? new PaintMaterial(paint, at) : new THREE.MeshStandardMaterial({ flatShading: true });
  if (material instanceof PaintMaterial) material.mud = mud;
  Object.assign(material, { vertexColors: true, transparent: xray, opacity: xray ? 0.25 : 1, depthWrite: !xray });
  return new THREE.Mesh(geometry, material);
}

/** z of the front plate at (x, y); falls back to the nose, or 0. */
function frontZ(solids: Solid[], y: number, x = 0): number {
  if (!solids.length) return 0;
  return raySolids(solids, [x, y, 100], [x, y, -100])?.point[2] ?? boundsOf(solids)!.max[2];
}

/** Metal of the given colour, or the paint in the shade that colour has, on a painted tank. */
function gunMetal(color: number, paint: Paint, at: THREE.Vector3): THREE.MeshStandardMaterial {
  if (isPlain(paint)) return mat(color);
  const m = new PaintMaterial(paint, at);
  m.color.setScalar(shadeOf(color));
  return m;
}

/** A short ring around the barrel from z0 to z1, named for tests. */
function ring(name: string, r: number, z0: number, z1: number, color: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(r, r, z1 - z0, 10);
  geo.rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2);
  return named(new THREE.Mesh(geo, mat(color)), name);
}

/** The extras that tell the gun classes apart; all sit inside the barrel length. */
function addTypeParts(g: THREE.Group, type: Gun['type'], radius: number, barrel: number, tubeLength: number): void {
  if (type === 'highVelocity') {
    const len = Math.min(radius * 2, barrel * 0.12);
    const brake = ring('muzzle-brake', radius * 1.7, barrel - len, barrel, METAL);
    for (const z of [0.3, 0.7]) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(radius * 3.6, radius * 0.4, len * 0.12), mat(RUBBER));
      slot.position.set(0, 0, barrel - len + len * z);
      brake.add(slot);
    }
    g.add(brake);
  } else if (type === 'howitzer') {
    const len = radius * 0.5;
    g.add(ring('bore-evacuator', radius * 1.35, barrel * 0.66 - len / 2, barrel * 0.66 + len / 2, METAL));
    g.add(ring('muzzle-collar', radius * 1.2, tubeLength - radius * 1.2, tubeLength, RUBBER));
  } else if (type === 'autocannon') {
    const len = Math.min(radius * 6, barrel * 0.2);
    g.add(ring('sleeve', radius * 1.5, barrel / 3 - len / 2, barrel / 3 + len / 2, METAL));
    g.add(ring('flash-hider', radius * 1.25, barrel - radius * 1.5, barrel, RUBBER));
  }
}

/** Muzzle gear a design fits on every barrel. */
export interface MuzzleGear {
  flash?: boolean;
  silencer?: boolean;
}

const FLASH_LENGTH = 0.14;
/** How much a silencer lengthens a barrel (m). */
export const SILENCER_LENGTH = 0.4;

/** Radius of a cannon barrel at its breech. */
function cannonRadius(gun: Gun): number {
  const bore = size(gun.caliber) / 1000;
  return (bore * 0.8 + 0.01) * (gun.type === 'howitzer' ? 1.25 : gun.type === 'autocannon' ? 0.7 : 1);
}

/** How long a muzzle device of this kind is. */
const deviceLength = (kind: 'flash' | 'silencer'): number => (kind === 'flash' ? FLASH_LENGTH : SILENCER_LENGTH);

/**
 * A flash hider (a slotted cone) or a silencer (a long plain tube) for the end of this gun's barrel.
 * The group's origin is the muzzle and it runs along +z; named 'muzzleFlashHider' or 'muzzleSilencer'.
 */
export function muzzleDevice(gun: Gun, kind: 'flash' | 'silencer'): THREE.Group {
  const radius = isMg(gun) ? Math.max(0.006, (size(gun.caliber) / 1000) * 0.5) : cannonRadius(gun) * 0.9;
  const length = deviceLength(kind);
  const g = named(new THREE.Group(), kind === 'flash' ? 'muzzleFlashHider' : 'muzzleSilencer');
  if (kind === 'silencer') {
    const r = Math.max(radius * 1.7, 0.02);
    const tube = new THREE.CylinderGeometry(r, r, length, 12).rotateX(Math.PI / 2).translate(0, 0, length / 2);
    g.add(named(new THREE.Mesh(tube, mat(RUBBER)), 'silencerTube'));
    const cap = new THREE.CylinderGeometry(r * 0.8, r, 0.02, 12).rotateX(Math.PI / 2).translate(0, 0, length + 0.01);
    g.add(new THREE.Mesh(cap, mat(METAL)));
    return g;
  }
  const r = Math.max(radius * 1.5, 0.014);
  const cone = new THREE.CylinderGeometry(r * 1.25, r * 0.8, length, 10).rotateX(Math.PI / 2).translate(0, 0, length / 2);
  g.add(named(new THREE.Mesh(cone, mat(METAL)), 'flashCone'));
  for (let i = 0; i < 4; i++) {
    const slot = new THREE.Mesh(new THREE.BoxGeometry(r * 2.8, r * 0.3, length * 0.5), mat(RUBBER));
    slot.rotation.z = (i * Math.PI) / 4;
    slot.position.set(0, 0, length * 0.55);
    g.add(slot);
  }
  return g;
}

/** Puts the fitted muzzle devices on the end of a barrel `barrel` m long (a silencer goes beyond a flash hider). */
function fitMuzzle(g: THREE.Group, gun: Gun, gear: MuzzleGear, barrel: number): void {
  let tip = barrel;
  for (const kind of ['flash', 'silencer'] as const) {
    if (!(kind === 'flash' ? gear.flash : gear.silencer)) continue;
    const device = muzzleDevice(gun, kind);
    device.position.z = tip;
    g.add(device);
    tip += deviceLength(kind);
  }
}

/** Barrel and mantlet; the group origin is on the front plate, the barrel runs along +z. */
function gunGroup(gun: Gun, y: number, solids: Solid[], paint: Paint, on = new THREE.Vector3(), muzzle: MuzzleGear = {}): THREE.Group {
  // Yaw first, then pitch about the yawed barrel's own side axis, as the sim lays a gun.
  const g = new THREE.Group();
  g.rotation.order = 'YXZ';
  const height = Number.isFinite(y) ? y : 0;
  g.position.set(0, height, frontZ(solids, height));
  const at = on.clone().add(g.position);
  const { barrel } = gunSpec(gun);
  const type = gun.type;
  const radius = cannonRadius(gun);

  // The muzzle brake is the last stretch of the barrel: a fatter sleeve with dark vents.
  const brakeLength = Math.min(radius * 3 + 0.04, barrel * 0.3);
  const tubeLength = barrel - brakeLength;
  const tube = new THREE.CylinderGeometry(radius * 0.8, radius, tubeLength, 10);
  tube.rotateX(Math.PI / 2).translate(0, 0, tubeLength / 2);
  g.add(named(new THREE.Mesh(tube, gunMetal(GUN, paint, at)), 'barrel'));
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
  addTypeParts(g, type, radius, barrel, tubeLength);
  fitMuzzle(g, gun, muzzle, barrel);

  // The mantlet reaches back into the plate so a sloped front or a pointed nose leaves no gap.
  const rim = radius * 2.4;
  const setBack = Math.max(0, frontZ(solids, height) - Math.min(frontZ(solids, height, rim), frontZ(solids, height, -rim)));
  const depth = Math.max(0.08 + size(gun.mantlet) / 1000, Math.min(setBack, 0.6) + 0.02);
  const mantlet = new THREE.CylinderGeometry(radius * 1.7, radius * 2.4, depth * 2, 10);
  mantlet.rotateX(Math.PI / 2);
  g.add(named(new THREE.Mesh(mantlet, gunMetal(isPlain(paint) ? METAL : ARMOR_COLOR.rear, paint, at)), 'mantlet'));
  return g;
}

/**
 * A thin machine gun barrel along +z from the origin, with a flash hider at the muzzle and a small
 * receiver block behind the origin; `ball` adds a ball mount (the bow gun). Sized from the caliber.
 */
export function mgGunGroup(gun: Gun, paint: Paint, at = new THREE.Vector3(), ball = false, muzzle: MuzzleGear = {}): THREE.Group {
  const g = named(new THREE.Group(), 'mgGun');
  g.rotation.order = 'YXZ';
  const { barrel } = mgSpec(gun);
  const radius = Math.max(0.006, size(gun.caliber) / 1000 * 0.5);
  const hider = Math.min(radius * 5, barrel * 0.2);
  const tubeLength = barrel - hider;
  const tube = new THREE.CylinderGeometry(radius, radius * 1.15, tubeLength, 8).rotateX(Math.PI / 2).translate(0, 0, tubeLength / 2);
  g.add(named(new THREE.Mesh(tube, gunMetal(GUN, paint, at)), 'mgBarrel'));
  const cone = new THREE.CylinderGeometry(radius * 1.9, radius * 1.3, hider, 8).rotateX(Math.PI / 2).translate(0, 0, tubeLength + hider / 2);
  g.add(named(new THREE.Mesh(cone, mat(METAL)), 'mgFlashHider'));
  const receiver = new THREE.BoxGeometry(radius * 5, radius * 6, radius * 14).translate(0, 0, -radius * 5);
  g.add(named(new THREE.Mesh(receiver, mat(RUBBER)), 'mgReceiver'));
  if (ball) g.add(named(new THREE.Mesh(new THREE.SphereGeometry(radius * 4, 10, 8), mat(METAL)), 'mgBall'));
  fitMuzzle(g, gun, muzzle, barrel);
  return g;
}

/** gunGroup for a cannon, a thin machine gun at the same place for an MG. */
function mountedGun(gun: Gun, y: number, solids: Solid[], paint: Paint, on = new THREE.Vector3(), muzzle: MuzzleGear = {}): THREE.Group {
  if (!isMg(gun)) return gunGroup(gun, y, solids, paint, on, muzzle);
  const height = Number.isFinite(y) ? y : 0;
  const g = mgGunGroup(gun, paint, on.clone().add(new THREE.Vector3(0, height, 0)), false, muzzle);
  g.position.set(0, height, frontZ(solids, height));
  return g;
}

/** A disc with its axle along x, so rotation.x spins it. */
function disc(radius: number, width: number, color: number, segments = 14): THREE.Mesh {
  const g = new THREE.CylinderGeometry(radius, radius, width, segments);
  g.rotateZ(Math.PI / 2);
  return new THREE.Mesh(g, mat(color));
}

function wheel(name: 'roadWheel' | 'sprocket' | 'idler', radius: number, width: number, face = WHEEL): THREE.Mesh {
  // The sprocket's disc is undersized so its teeth show as a gear inside the track.
  const rim = name === 'sprocket' ? radius * 0.78 : radius;
  const w = named(disc(rim, width, name === 'sprocket' ? METAL : face), name);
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
  return bandAround(trackLoop(circles.map((c) => ({ ...c, r: c.r + TRACK_THICKNESS / 2 }))), width);
}

/** The same box strip along any closed outline (z, y). */
function bandAround(loop: readonly (readonly [number, number])[], width: number): THREE.Group {
  const band = new THREE.Group();
  const cleats: THREE.BufferGeometry[] = [];
  const links = loop.map(([z, y], i) => {
    const [z2, y2] = loop[(i + 1) % loop.length];
    const length = Math.hypot(z2 - z, y2 - y);
    const count = Math.ceil(length / .18);
    for (let j = 0; j < count; j++) {
      const u = (j + .5) / count;
      cleats.push(new THREE.BoxGeometry(width * .92, TRACK_THICKNESS + .028, .055)
        .rotateX(-Math.atan2(y2 - y, z2 - z))
        .translate(0, y + u*(y2-y), z + u*(z2-z)));
    }
    return new THREE.BoxGeometry(width, TRACK_THICKNESS, length + 0.02)
      .rotateX(-Math.atan2(y2 - y, z2 - z))
      .translate(0, (y + y2) / 2, (z + z2) / 2);
  });
  band.add(new THREE.Mesh(mergeGeometries(links), mat(RUBBER)));
  band.add(new THREE.Mesh(mergeGeometries(cleats), mat(0x515258)));
  for (const g of [...links,...cleats]) g.dispose();
  return band;
}

/** A track hugging the hull profile, with small rollers along the belly instead of road wheels. */
function addWrapGear(root: THREE.Group, layout: RunningLayout, shape: Shape): THREE.Mesh[] {
  const loop = wrapLoop(shape, TRACK_THICKNESS / 2).map((p): [number, number] => [p.z, p.y]);
  const rollerR = 0.07;
  for (const side of [1, -1]) {
    const x = side * layout.x;
    const band = named(bandAround(loop, layout.trackWidth), 'track');
    band.position.x = x;
    root.add(band);
    for (const c of layout.contacts.filter((c) => Math.sign(c[0]) === side)) {
      const roller = disc(rollerR, layout.trackWidth * 0.8, METAL, 8);
      roller.position.set(x, c[1] + TRACK_THICKNESS + rollerR, c[2]);
      root.add(named(roller, 'roller'));
    }
  }
  return [];
}

/** Wheels and tracks beside the hull, placed by tank/running.ts. */
function addRunningGear(root: THREE.Group, running: Running, box: { min: V3; max: V3 } | null, face: number, shape?: Shape): THREE.Mesh[] {
  const { min, max } = box ?? { min: [-1, 0, -2] as V3, max: [1, 1, 2] as V3 };
  const layout = runningLayout(running, min, max, shape);
  if (running.style === 'wrap' && shape) return addWrapGear(root, layout, shape);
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
      const w = wheel('roadWheel', r, layer, face);
      const offset = interleaved ? side * (i % 2 === 0 ? 1 : -1) * width * 0.21 : 0;
      w.position.set(x + offset, axleY, z);
      road.push(w);
    });
    for (const e of ends) {
      const w = wheel(e.name, e.r, width * 0.6, face);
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
  if (i.kind === 'mgbox') {
    const box = new THREE.Mesh(new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]), mat(INTERNAL_COLOR.mgbox));
    box.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    return box;
  }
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
  const paint = d.paint;
  const painted = !isPlain(paint);
  const mud = d.mud === true;
  const muzzle: MuzzleGear = { flash: d.flashHider === true, silencer: d.silencer === true };
  root.add(named(solidMesh(hull, xray, paint, undefined, mud), 'hull'));
  if (upper) root.add(named(solidMesh({ ...upper, faces: upper.faces.filter((f) => f.cls !== 'bottom') }, xray, paint, undefined, mud), 'upper'));
  const gearStart = root.children.length;
  const wheels = addRunningGear(root, d.running, boundsOf(solids), painted ? tintOf(paint, WHEEL) : WHEEL, d.hull.shape);
  if (xray) {
    // Fade the running gear too, so internals can be seen from the side.
    for (const part of root.children.slice(gearStart)) fade(part);
  }

  // One group per turret, a stacked turret under its parent's so yaw composes.
  const turrets = new Map<string, THREE.Group>();
  const turretGuns = new Map<string, THREE.Group>();
  const mgGuns = new Map<string, THREE.Group>();
  turretsOf(d).forEach((t, i) => {
    const solid = turretSolidById(d, t.id);
    const group = named(new THREE.Group(), 'turret');
    group.userData.turretId = t.id;
    const chain = turretFrameChain(d, t.id);
    const parent = t.parent === null ? undefined : turrets.get(t.parent);
    const frame = chain[chain.length - 1];
    const ringX = Number.isFinite(t.ringX) ? t.ringX : 0;
    if (i === 0 && t.parent === null) {
      group.position.set(ringX, deckY(d) ?? topOf([...d.hull.shape, ...(d.hull.upper ?? [])]), Number.isFinite(t.ringZ) ? t.ringZ : 0);
    } else {
      // The ring centre in the parent's frame (the parent's group is turned, so its rotation carries this).
      const o = frame?.offset ?? [0, 0, 0];
      group.position.set(o[0], o[1], o[2]);
    }
    const mountYaw = Number.isFinite(t.mountYaw) ? t.mountYaw : 0;
    group.userData.mountYaw = mountYaw;
    group.rotation.y = mountYaw;
    // Paint runs across the tank by hull-frame position.
    const at = chain.length ? new THREE.Vector3(...chain[chain.length - 1].origin) : group.position.clone();
    if (i === 0 && t.parent === null) at.copy(group.position);
    group.add(named(solidMesh(solid, xray, paint, at, mud), 'turretHull'));
    const gun = mountedGun(t.gun, t.gunY, solid ? [solid] : [], paint, at, muzzle);
    group.add(gun);
    // A turret on an unknown parent stands on the hull.
    (parent ?? root).add(group);
    turrets.set(t.id, group);
    turretGuns.set(t.id, gun);
    if (isMg(t.gun)) mgGuns.set(t.id, gun);
    if (t.coax && isMg(t.coax)) {
      // A thin barrel beside the main gun, level with it.
      const coax = mgGunGroup(t.coax, paint, at, false, muzzle);
      coax.position.set(gun.position.x + COAX_X, gun.position.y, gun.position.z);
      group.add(coax);
      mgGuns.set(coaxSlot(t.id), coax);
    }
  });
  const turret = turrets.get(turretsOf(d)[0]?.id ?? '') ?? null;
  const turretGun = turretGuns.get(turretsOf(d)[0]?.id ?? '') ?? null;
  /** The group a mount body names: a turret's, or the root for the hull and upper works; null if the turret is gone. */
  const bodyGroup = (body: string): THREE.Group | null => (body === 'hull' || body === 'upper' ? root : turrets.get(body) ?? null);

  let casemateGun: THREE.Group | null = null;
  if (d.casemate) {
    casemateGun = mountedGun(d.casemate.gun, d.casemate.y, solids, paint, undefined, muzzle);
    root.add(casemateGun);
    if (isMg(d.casemate.gun)) mgGuns.set('casemate', casemateGun);
  }
  if (d.bowGun && isMg(d.bowGun.gun)) {
    const y = Number.isFinite(d.bowGun.y) ? d.bowGun.y : 0;
    const bow = mgGunGroup(d.bowGun.gun, paint, new THREE.Vector3(BOW_GUN_X, y, 0), true, muzzle);
    bow.position.set(BOW_GUN_X, y, frontZ(solids, y, BOW_GUN_X));
    root.add(bow);
    mgGuns.set(bowSlot, bow);
  }

  // A sponson is a box on the hull side with a gun at its outer face; paint treats it as hull.
  const sponsonGuns = new Map<string, THREE.Group>();
  for (const sp of sponsonsOf(d)) {
    const solid = sponsonSolid(d, sp);
    const box = boundsOf([solid]);
    if (!box) continue;
    const slot = sponsonSlot(sp.side);
    const group = named(new THREE.Group(), 'sponson');
    group.userData.side = sp.side;
    group.add(named(solidMesh(solid, xray, paint, undefined, mud), 'sponsonHull'));
    const gun = mountedGun(sp.gun, sp.y, [], paint, undefined, muzzle);
    const sign = sp.side === 'left' ? 1 : -1;
    gun.position.set(sign * Math.max(Math.abs(box.min[0]), Math.abs(box.max[0])), (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
    gun.rotation.y = (sign * Math.PI) / 2;
    group.add(gun);
    root.add(group);
    sponsonGuns.set(slot, gun);
    if (isMg(sp.gun)) mgGuns.set(slot, gun);
  }

  const internals = new Map<string, THREE.Mesh>();
  if (xray) {
    for (const i of d.internals) {
      if (!i.pos.every(Number.isFinite)) continue;
      const m = internalMesh(i, d);
      (bodyGroup(i.mount) ?? root).add(m);
      internals.set(i.id, m);
    }
  }

  const parts = new Map<string, THREE.Group>();
  for (const p of d.parts) {
    const body = bodyGroup(p.mount.body);
    const group = body && partGroup(p, painted ? (c) => tintOf(paint, c) : undefined);
    if (!group) continue;
    if (p.kind === 'cupola' && p.mg && isMg(p.mg)) {
      // The pintle gun stands on top of the cupola, in the part's frame (y out of the plate).
      const height = CUPOLA_SPECS[p.type]?.size.height ?? 0.2;
      const pintle = mgGunGroup(p.mg, paint, new THREE.Vector3(...p.mount.pos), false, muzzle);
      pintle.position.set(0, height, 0);
      group.add(pintle);
      mgGuns.set(cupolaSlot(p.id), pintle);
    }
    if (xray) fade(group);
    body.add(group);
    parts.set(p.id, group);
  }

  const foliage = new Map<string, THREE.Mesh>();
  for (const f of d.foliage) {
    const body = bodyGroup(f.mount.body);
    const bunch = body && foliageMesh(f);
    if (!bunch) continue;
    if (xray) fade(bunch);
    body.add(bunch);
    foliage.set(f.id, bunch);
  }

  const turretSolid = turret && turretSolidById(d, turretsOf(d)[0].id);
  const nets: TankVisual['nets'] = {};
  const turretNets = new Map<string, THREE.Group>();
  for (const part of netParts(d.nets)) {
    if (part === 'turret') {
      for (const [id, group] of turrets) {
        const solid = turretSolidById(d, id);
        if (!solid) continue;
        const net = netGroup(part, [solid], paint);
        if (xray) fade(net);
        group.add(net);
        turretNets.set(id, net);
      }
      const first = turretNets.values().next().value;
      if (first) nets.turret = first;
      continue;
    }
    if (!solids.length) continue;
    const net = netGroup(part, solids, paint);
    if (xray) fade(net);
    root.add(net);
    nets[part] = net;
  }

  // Launchers go on the turret, so they turn with it; else on the hull.
  const smoke = launcherGroup(d.smoke, turretSolid ? [turretSolid] : solids, paint, turretSolid !== null);
  if (smoke) {
    if (xray) fade(smoke);
    ((turretSolid && turret) || root).add(smoke);
  }

  const beam = d.beam ? beamGroup(solids) : null;
  if (beam) {
    if (xray) fade(beam);
    root.add(beam);
  }

  const visual: TankVisual = { root, turret, turretGun, turrets, turretGuns, turretNets, casemateGun, sponsonGuns, mgGuns, wheels, internals, parts, foliage, nets, beam, smoke };
  if (d.skirts && solids.length) {
    const skirts = skirtGroup(solids, paint, d.running, mud);
    if (xray) fade(skirts);
    root.add(skirts);
    visual.skirts = skirts;
  }
  if (d.blanket && solids.length) {
    const cover = blanketGroup(solids, paint);
    cover.visible = false;
    if (xray) fade(cover);
    root.add(cover);
    visual.blanket = cover;
    visual.turretBlankets = [];
    for (const [id, group] of turrets) {
      const solid = turretSolidById(d, id);
      if (!solid) continue;
      const hood = blanketGroup([solid], paint);
      hood.visible = false;
      if (xray) fade(hood);
      group.add(hood);
      visual.turretBlankets.push(hood);
    }
  }
  if ((d.muffler === 'muffler' || d.muffler === 'quiet') && solids.length) {
    const muffler = mufflerGroup(solids, d.muffler);
    if (xray) fade(muffler);
    root.add(muffler);
    visual.muffler = muffler;
  }
  return visual;
}
