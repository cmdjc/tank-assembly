// Foliage, camouflage nets and smoke launchers. All are placed from the design alone, so a design
// always looks the same.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BLANKET_ID, foliageSphere, MUD_ID, paintColors, SKIRTS_ID, type NetPart } from '../tank/camo';
import { bounds, contains, raySolids, type Face, type Solid } from '../tank/geometry';
import { runningLayout } from '../tank/running';
import type { Foliage, Muffler, Paint, Running, SmokeType, V3 } from '../tank/types';
import { isPlain, PaintMaterial, tintOf } from './paint';

/** Repeatable random numbers in [0, 1) from a name. */
function seeded(name: string): () => number {
  let a = 2166136261;
  for (let i = 0; i < name.length; i++) a = Math.imul(a ^ name.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(list: T[], random: () => number): T => list[Math.floor(random() * list.length)];

/** Triangles with one colour each, gathered into a geometry. */
function triangles(): { add(color: THREE.Color, ...verts: THREE.Vector3[]): void; geometry(): THREE.BufferGeometry } {
  const positions: number[] = [];
  const colors: number[] = [];
  return {
    add(color, ...verts) {
      for (let i = 1; i + 1 < verts.length; i++) {
        for (const v of [verts[0], verts[i], verts[i + 1]]) {
          positions.push(v.x, v.y, v.z);
          colors.push(color.r, color.g, color.b);
        }
      }
    },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.computeVertexNormals();
      return g;
    },
  };
}

const leafy = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });

// ---- foliage ----

const LEAVES = [0x3f6b2a, 0x567f33, 0x6c9440, 0x335724, 0x7d903b].map((c) => new THREE.Color(c));
const HEART = new THREE.Color(0x2c4520);
const TWIG = new THREE.Color(0x5a4128);
const LEAF_COUNT = 96;

/** A bunch of leaves and twigs filling its hit sphere, outside the plate; null if it has no usable mount. */
export function foliageMesh(f: Foliage): THREE.Mesh | null {
  const { center, radius } = foliageSphere(f);
  if (![...center, ...f.mount.normal, radius].every(Number.isFinite)) return null;
  const n = new THREE.Vector3(...f.mount.normal).normalize();
  const random = seeded(f.id);
  const t = triangles();

  /** Keeps a point (from the centre) inside the sphere and on the outer side of the plate. */
  const fit = (p: THREE.Vector3): THREE.Vector3 => {
    p.clampLength(0, radius);
    const height = p.dot(n) + radius / 2;
    return height < 0 ? p.addScaledVector(n, -height) : p;
  };
  const direction = (): THREE.Vector3 => {
    const y = 2 * random() - 1;
    const a = 2 * Math.PI * random();
    const d = new THREE.Vector3(Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a));
    // Most of a bunch is on the open side of the plate.
    if (d.dot(n) < -0.3) d.addScaledVector(n, -2 * d.dot(n));
    return d;
  };

  // A dark ragged heart, so the bunch is not see-through.
  const heart = new THREE.IcosahedronGeometry(radius * 0.52, 0);
  const at = heart.getAttribute('position');
  for (let i = 0; i < at.count; i += 3) {
    t.add(HEART, ...[0, 1, 2].map((k) => fit(new THREE.Vector3().fromBufferAttribute(at, i + k))));
  }
  heart.dispose();

  for (let i = 0; i < LEAF_COUNT; i++) {
    const out = direction();
    const middle = out.clone().multiplyScalar(radius * (0.52 + 0.4 * random()));
    // A pointed leaf lying roughly along the surface of the bunch.
    const along = direction().cross(out).normalize();
    const across = along.clone().cross(out).normalize();
    along.addScaledVector(out, 0.7 * (random() - 0.3)).normalize();
    const length = radius * (0.24 + 0.14 * random());
    t.add(
      pick(LEAVES, random),
      fit(middle.clone().addScaledVector(along, length)),
      fit(middle.clone().addScaledVector(across, length * 0.48)),
      fit(middle.clone().addScaledVector(along, -length)),
      fit(middle.clone().addScaledVector(across, -length * 0.48)),
    );
  }

  const root = n.clone().multiplyScalar(-radius / 2);
  for (let i = 0; i < 7; i++) {
    const tip = fit(direction().multiplyScalar(radius));
    const side = tip.clone().cross(n).normalize().multiplyScalar(radius * 0.05);
    t.add(TWIG, root.clone().add(side), tip, root.clone().sub(side));
  }

  const mesh = new THREE.Mesh(t.geometry(), leafy());
  mesh.name = `foliage:${f.id}`;
  mesh.position.set(...center);
  return mesh;
}

// ---- nets ----

/** Side of a net grid cell and of one tile of its mesh (m). */
const CELL = 0.32;
const MESH_TILE = 0.2;
const CORD = 0x33351f;
const SCRAPS = [0x6b5a36, 0x46552b, 0x7a7444];

/** A diamond mesh of cords, see-through between them. Shared by every net. */
const netTexture = (() => {
  const size = 32;
  const data = new Uint8Array(4 * size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cord = (x + y) % size < 4 || (x - y + size) % size < 4;
      data.set([255, 255, 255, cord ? 255 : 0], 4 * (y * size + x));
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
})();

type P2 = [number, number];

/** The part of a convex polygon on one side of a line: keeps points with sign * (p[axis] - at) <= 0. */
function clip(poly: P2[], axis: 0 | 1, at: number, sign: 1 | -1): P2[] {
  return poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const [da, db] = [sign * (a[axis] - at), sign * (b[axis] - at)];
    const out: P2[] = da <= 0 ? [a] : [];
    if (da * db < 0) out.push([a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)]);
    return out;
  });
}

/** How far a net point sags off its plate: the same wherever two cells meet. */
const slack = (p: THREE.Vector3): number => {
  const s = Math.sin(p.x * 91.7 + p.y * 47.3 + p.z * 63.1) * 4375.85;
  return 0.03 + 0.045 * (s - Math.floor(s));
};

/**
 * A net over every plate of these solids that does not face down, with scraps of cloth tied to it.
 * Cells buried inside another of the solids are left out.
 */
export function netGroup(part: NetPart, solids: Solid[], paint: Paint): THREE.Group {
  const random = seeded(`net-${part}`);
  const positions: number[] = [];
  const uvs: number[] = [];
  const scraps = triangles();
  const painted = isPlain(paint) ? [] : paintColors(paint);
  const scrapColors = [...SCRAPS, ...painted, ...painted].map((c) => new THREE.Color(c));

  const drape = (solid: Solid, f: Face): void => {
    const n = new THREE.Vector3(...f.normal);
    const u = new THREE.Vector3(0, 1, 0).cross(n);
    if (u.lengthSq() < 1e-6) u.set(1, 0, 0);
    u.normalize();
    const v = n.clone().cross(u);
    const origin = new THREE.Vector3(...f.verts[0]);
    const flat = f.verts.map((p): P2 => {
      const q = new THREE.Vector3(...p).sub(origin);
      return [q.dot(u), q.dot(v)];
    });
    const world = ([a, b]: P2): THREE.Vector3 => origin.clone().addScaledVector(u, a).addScaledVector(v, b);
    const lifted = (p: P2): THREE.Vector3 => {
      const q = world(p);
      return q.addScaledVector(n, slack(q));
    };
    const range = (axis: 0 | 1): number[] => {
      const values = flat.map((p) => p[axis]);
      const [lo, hi] = [Math.min(...values), Math.max(...values)];
      const count = Math.max(1, Math.round((hi - lo) / CELL));
      return Array.from({ length: count + 1 }, (_, i) => lo + ((hi - lo) * i) / count);
    };
    const [us, vs] = [range(0), range(1)];
    for (let i = 0; i + 1 < us.length; i++) {
      for (let j = 0; j + 1 < vs.length; j++) {
        const cell = clip(clip(clip(clip(flat, 0, us[i], -1), 0, us[i + 1], 1), 1, vs[j], -1), 1, vs[j + 1], 1);
        if (cell.length < 3) continue;
        // Cells buried in another block of the hull would never be seen.
        if (solids.some((s) => s !== solid && cell.every((p) => contains(s, world(p).toArray() as V3, -0.01)))) continue;
        const at = cell.map(lifted);
        for (let k = 1; k + 1 < cell.length; k++) {
          for (const m of [0, k, k + 1]) {
            positions.push(...at[m].toArray());
            uvs.push(cell[m][0] / MESH_TILE, cell[m][1] / MESH_TILE);
          }
        }
        if (random() > 0.6) continue;
        // A ragged scrap tied somewhere in the cell.
        const mid = cell.reduce((s, p) => s.add(world(p)), new THREE.Vector3()).divideScalar(cell.length);
        const angle = 2 * Math.PI * random();
        const corners = [0, 1.9, 3.3, 4.6].map((turn) => {
          const r = 0.04 + 0.08 * random();
          return mid
            .clone()
            .addScaledVector(u, r * Math.cos(angle + turn))
            .addScaledVector(v, r * Math.sin(angle + turn))
            .addScaledVector(n, 0.055 + 0.03 * random());
        });
        scraps.add(pick(scrapColors, random), ...corners);
      }
    }
  };
  for (const solid of solids) for (const f of solid.faces) if (f.normal[1] > -0.3) drape(solid, f);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  const cords = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({
      color: CORD,
      map: netTexture,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.05,
      side: THREE.DoubleSide,
    }),
  );
  const group = new THREE.Group();
  group.name = `net:${part}`;
  group.add(cords, new THREE.Mesh(scraps.geometry(), leafy()));
  return group;
}

// ---- smoke launchers ----

const TUBES: Record<SmokeType, number> = { none: 0, light: 2, heavy: 3, dense: 3, engine: 3 };
const TUBE_LENGTH = 0.26;
const TUBE_RADIUS = 0.048;
const ELEVATION = (35 * Math.PI) / 180;
const TUBE = 0x3f4636;
const BORE = 0x0d0f11;
const BRACKET = 0x5f6650;

/** A three.js primitive in one colour, ready to be merged. */
function coloured(source: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const g = source.toNonIndexed();
  source.dispose();
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const colors = new Float32Array(g.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([c.r, c.g, c.b], i);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/**
 * A bank of tubes on each side of these solids, fanned forward, out and up. The group holds one mesh
 * and a marker at each muzzle whose +z is the way it fires. Null without launchers.
 */
export function launcherGroup(type: SmokeType, solids: Solid[], paint: Paint, onTurret: boolean): THREE.Group | null {
  const count = TUBES[type];
  if (!count || !solids.length) return null;
  const boxes = solids.map(bounds);
  const lo = (a: number): number => Math.min(...boxes.map((b) => b.min[a]));
  const hi = (a: number): number => Math.max(...boxes.map((b) => b.max[a]));
  // On a turret: high on the sides, towards the front. On a hull: along the upper side.
  const y = lo(1) + (hi(1) - lo(1)) * (onTurret ? 0.6 : 0.78);
  const front = lo(2) + (hi(2) - lo(2)) * (onTurret ? 0.7 : 0.66);
  const tint = (c: number): number => (isPlain(paint) ? c : tintOf(paint, c));

  const group = new THREE.Group();
  group.name = 'launchers';
  const pieces: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (const side of [1, -1]) {
    const bases: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const z = front - i * 0.14;
      const x = raySolids(solids, [side * 100, y, z], [-side * 100, y, z])?.point[0] ?? (side > 0 ? hi(0) : lo(0));
      const base = new THREE.Vector3(x + side * 0.07, y, z);
      const yaw = side * (0.4 + i * 0.45);
      const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(ELEVATION), Math.sin(ELEVATION), Math.cos(yaw) * Math.cos(ELEVATION));
      const turn = new THREE.Quaternion().setFromUnitVectors(up, dir);
      const place = (g: THREE.BufferGeometry, along: number): THREE.BufferGeometry => {
        const at = base.clone().addScaledVector(dir, along);
        return g.applyQuaternion(turn).translate(at.x, at.y, at.z);
      };
      pieces.push(
        place(coloured(new THREE.CylinderGeometry(TUBE_RADIUS, TUBE_RADIUS, TUBE_LENGTH, 8), tint(TUBE)), TUBE_LENGTH / 2),
        place(coloured(new THREE.CylinderGeometry(TUBE_RADIUS * 1.15, TUBE_RADIUS * 1.15, 0.03, 8), tint(BRACKET)), TUBE_LENGTH - 0.02),
        place(coloured(new THREE.CylinderGeometry(TUBE_RADIUS * 0.72, TUBE_RADIUS * 0.72, 0.008, 8), BORE), TUBE_LENGTH + 0.004),
      );
      bases.push(base);

      const muzzle = new THREE.Object3D();
      muzzle.name = 'muzzle';
      muzzle.position.copy(base).addScaledVector(dir, TUBE_LENGTH + 0.02);
      muzzle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      group.add(muzzle);
    }
    // The bracket the tubes are bolted to.
    const [a, b] = [bases[0], bases[bases.length - 1]];
    const bar = new THREE.BoxGeometry(0.05, 0.06, a.distanceTo(b) + 0.14);
    bar.lookAt(a.clone().sub(b).normalize());
    const mid = a.clone().add(b).multiplyScalar(0.5);
    pieces.push(coloured(bar.translate(mid.x - side * 0.035, mid.y - 0.02, mid.z), tint(BRACKET)));
  }
  const geometry = mergeGeometries(pieces);
  pieces.forEach((p) => p.dispose());
  group.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true })));
  return group;
}

/** Where each launcher tube ends and fires, in world space as the tank now stands. */
export function smokeMuzzles(v: { smoke: THREE.Group | null }): { pos: THREE.Vector3; dir: THREE.Vector3 }[] {
  return (v.smoke?.children ?? [])
    .filter((c) => c.name === 'muzzle')
    .map((c) => ({ pos: c.getWorldPosition(new THREE.Vector3()), dir: c.getWorldDirection(new THREE.Vector3()) }));
}

/** The unditching beam: a log across the roof of these solids, on two short rails. */
export function beamGroup(solids: Solid[]): THREE.Group | null {
  if (!solids.length) return null;
  const boxes = solids.map(bounds);
  const lo = (a: number): number => Math.min(...boxes.map((b) => b.min[a]));
  const hi = (a: number): number => Math.max(...boxes.map((b) => b.max[a]));
  const top = hi(1);
  const mid = (lo(2) + hi(2)) / 2;
  const half = Math.max((hi(0) - lo(0)) / 2, 0.3);
  const group = new THREE.Group();
  group.name = 'beam';
  const log = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.3, 0.16, 0.2), new THREE.MeshStandardMaterial({ color: 0x5a4328, roughness: 1 }));
  log.position.set((lo(0) + hi(0)) / 2, top + 0.2, mid);
  group.add(log);
  for (const side of [1, -1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.3), new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.8 }));
    rail.position.set((lo(0) + hi(0)) / 2 + side * half * 0.6, top + 0.1, mid);
    group.add(rail);
  }
  return group;
}

// ---- skirts and muffler ----

/**
 * Side skirts: a thin plate along each side of the tank, over the upper run of the track (from the
 * running gear's layout, else a guess from the hull's bounds), in the tank's paint.
 */
export function skirtGroup(solids: Solid[], paint: Paint, running?: Running, mud = false): THREE.Group {
  const boxes = solids.map(bounds);
  const min: V3 = [Math.min(...boxes.map((b) => b.min[0])), Math.min(...boxes.map((b) => b.min[1])), Math.min(...boxes.map((b) => b.min[2]))];
  const max: V3 = [Math.max(...boxes.map((b) => b.max[0])), Math.max(...boxes.map((b) => b.max[1])), Math.max(...boxes.map((b) => b.max[2]))];
  let x = max[0] + 0.5;
  let top = min[1] + 0.7;
  let [z0, z1, height] = [min[2] + 0.2, max[2] - 0.2, 0.55];
  if (running) {
    const l = runningLayout(running, min, max);
    x = l.x + l.trackWidth / 2 + 0.03;
    top = l.axleY + l.radius * 1.15;
    height = l.radius * 1.3;
    z0 = Math.min(...l.roadZ) - l.radius;
    z1 = Math.max(...l.roadZ) + l.radius;
  }
  const group = new THREE.Group();
  group.name = 'skirts';
  const material = new PaintMaterial(paint);
  material.mud = mud;
  for (const side of [1, -1]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.04, height, Math.max(z1 - z0, 0.5)), material);
    plate.name = 'skirtPlate';
    plate.position.set(side * x, top - height / 2, (z0 + z1) / 2);
    group.add(plate);
  }
  return group;
}

/** A muffler pipe, or the bigger box of a quiet engine, on the rear deck of these solids. */
export function mufflerGroup(solids: Solid[], type: Exclude<Muffler, 'none'>): THREE.Group {
  const boxes = solids.map(bounds);
  const lo = (a: number): number => Math.min(...boxes.map((b) => b.min[a]));
  const hi = (a: number): number => Math.max(...boxes.map((b) => b.max[a]));
  const half = (hi(0) - lo(0)) / 2;
  const group = new THREE.Group();
  group.name = 'muffler';
  const metal = new THREE.MeshStandardMaterial({ color: type === 'quiet' ? 0x3a3d40 : 0x55504a, roughness: 0.7, flatShading: true });
  const deck = (x: number, z: number): number => raySolids(solids, [x, 100, z], [x, -100, z])?.point[1] ?? hi(1);
  const z = lo(2) + Math.min(0.7, (hi(2) - lo(2)) * 0.2);
  if (type === 'quiet') {
    const [w, h, l] = [Math.max(0.4, half * 0.9), 0.3, 0.6];
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), metal);
    box.name = 'quietBox';
    box.position.set(0, deck(0, z) + h / 2, z);
    group.add(box);
    return group;
  }
  const length = 0.55;
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, length, 10).rotateX(Math.PI / 2), metal);
  pipe.name = 'mufflerPipe';
  const x = Math.min(half * 0.5, 0.4);
  pipe.position.set(x, deck(x, z) + 0.1, z);
  group.add(pipe);
  return group;
}

// ---- blanket ----

/** A paint's colours, darker (a cloth in the shade of the tank). */
const darker = (paint: Paint): Paint => ({ ...paint, colors: paint.colors.map((c) => new THREE.Color(c).multiplyScalar(0.62).getHex()) });

/**
 * A lumpy cloth draped over the top of these solids: a slightly noisy box a bit larger than the armor,
 * drooping at the sides, in the paint's colours but darker and matte. The group's origin is the cloth's
 * lower edge, so scaling it in y lifts it up from there.
 */
export function blanketGroup(solids: Solid[], paint: Paint): THREE.Group {
  const boxes = solids.map(bounds);
  const lo = (a: number): number => Math.min(...boxes.map((b) => b.min[a]));
  const hi = (a: number): number => Math.max(...boxes.map((b) => b.max[a]));
  const bottom = lo(1) + (hi(1) - lo(1)) * 0.35;
  const [w, h, l] = [hi(0) - lo(0) + 0.16, hi(1) - bottom + 0.1, hi(2) - lo(2) + 0.16];
  const random = seeded(`blanket-${w.toFixed(2)}-${h.toFixed(2)}-${l.toFixed(2)}`);
  const geometry = new THREE.BoxGeometry(w, h, l, 10, 5, 12);
  const at = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i);
    const sides = Math.max(Math.abs(v.x) / (w / 2), Math.abs(v.z) / (l / 2));
    // The cloth sags in toward the middle of its top, bulges in lumps, and the lower edge flares out and wobbles.
    const low = Math.max(0, 1 - (v.y + h / 2) / (h * 0.5));
    const lump = (random() - 0.5) * 0.09 + Math.sin(v.x * 7.3 + v.z * 5.1) * 0.03;
    v.x += Math.sign(v.x) * (lump + 0.06 * low) * Math.min(1, sides + 0.2);
    v.z += Math.sign(v.z) * (lump + 0.06 * low) * Math.min(1, sides + 0.2);
    v.y += lump * (v.y > 0 ? 1 : 0.3) - 0.06 * low * random() - 0.04 * (1 - sides) * (v.y > 0 ? 1 : 0);
    at.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  const material = new PaintMaterial(darker(paint));
  material.roughness = 1;
  material.metalness = 0;
  const cloth = new THREE.Mesh(geometry, material);
  cloth.name = 'blanketCloth';
  cloth.position.set((lo(0) + hi(0)) / 2, h / 2, (lo(2) + hi(2)) / 2);
  const group = new THREE.Group();
  group.name = 'blanket';
  group.position.y = bottom;
  group.add(cloth);
  return group;
}

/** The blanket's groups (hull and turrets) of a tank; empty without one. */
const blanketsOf = (v: { blanket?: THREE.Group; turretBlankets?: THREE.Group[] }): THREE.Group[] => [...(v.blanket ? [v.blanket] : []), ...(v.turretBlankets ?? [])];

/**
 * Shows the blanket for its state: hidden when `off` or `lost`, lifted and scaled from nothing to the full
 * drape over `progress` (0 to 1) while `deploying` and fully draped when `on`.
 */
export function setBlanket(v: { blanket?: THREE.Group; turretBlankets?: THREE.Group[] }, state: 'off' | 'deploying' | 'on' | 'lost', progress: number): void {
  const p = state === 'on' ? 1 : Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const eased = p * p * (3 - 2 * p);
  for (const g of blanketsOf(v)) {
    g.visible = state === 'on' || state === 'deploying';
    g.scale.set(1, 0.04 + 0.96 * eased, 1);
  }
}

/** Hides a knocked-off bunch (by its id), net ('net-hull', 'net-turret'), the skirts, or washes the mud off. */
export function hideCamo(v: { root?: THREE.Object3D; blanket?: THREE.Object3D; turretBlankets?: THREE.Object3D[]; skirts?: THREE.Object3D; beam?: THREE.Object3D | null; foliage: Map<string, THREE.Object3D>; nets: Partial<Record<NetPart, THREE.Object3D>>; turretNets?: Map<string, THREE.Object3D> }, id: string): void {
  if (id === SKIRTS_ID) {
    if (v.skirts) v.skirts.visible = false;
    return;
  }
  if (id === MUD_ID) {
    v.root?.traverse((n) => {
      const m = n instanceof THREE.Mesh ? n.material : null;
      for (const x of Array.isArray(m) ? m : [m]) if (x instanceof PaintMaterial) x.mud = false;
    });
    return;
  }
  if (id === BLANKET_ID) {
    for (const g of [v.blanket, ...(v.turretBlankets ?? [])]) if (g) g.visible = false;
    return;
  }
  if (id === 'beam') {
    if (v.beam) v.beam.visible = false;
    return;
  }
  if (id === 'net-turret' && v.turretNets?.size) {
    for (const n of v.turretNets.values()) n.visible = false;
    return;
  }
  const o = v.foliage.get(id) ?? (id === 'net-hull' ? v.nets.hull : id === 'net-turret' ? v.nets.turret : undefined);
  if (o) o.visible = false;
}
