// Models of the driver viewports, commander cupolas and gun sights. They are in fights too, so each
// is at most three meshes: the fixed metal, one moving lid or shutter, and the commander.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CUPOLA_SPECS } from '../tank/optics';
import { LEVEL_SHAPES, standOff } from '../tank/partShape';
import { size } from '../tank/parts';
import type { CupolaType, Part, SightType, V3, ViewportType } from '../tank/types';

const PAINT = 0x46543a;
const RIM = 0x97a57c;
const STEEL = 0x767b82;
const DARK = 0x0d0f11;
const GLASS = 0x8fd0f0;
const SKIN = 0xd8a57a;
const LEATHER = 0x4a3324;
const TUNIC = 0x6e6a4c;

type Pieces = THREE.BufferGeometry[];

/** A three.js primitive as a flat, single coloured piece that can be merged with others. */
function piece(source: THREE.BufferGeometry, color: number, at: V3 = [0, 0, 0]): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  if (g !== source) source.dispose();
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], 3 * i);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g.translate(...at);
}

const box = (w: number, h: number, d: number, color: number, at?: V3): THREE.BufferGeometry =>
  piece(new THREE.BoxGeometry(w, h, d), color, at);
/** A cylinder along y. */
const drum = (top: number, bottom: number, h: number, color: number, at?: V3, segments = 14): THREE.BufferGeometry =>
  piece(new THREE.CylinderGeometry(top, bottom, h, segments), color, at);
/** A cylinder along x or z. */
function rod(radius: number, length: number, axis: 'x' | 'z', color: number, at: V3, segments = 10): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, length, segments);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else g.rotateX(Math.PI / 2);
  return piece(g, color, at);
}

/** One mesh of all the pieces. */
function merged(name: string, pieces: Pieces): THREE.Mesh {
  const g = mergeGeometries(pieces);
  pieces.forEach((p) => p.dispose());
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
  mesh.name = name;
  return mesh;
}

/** A piece that turns about x at `hinge` when the part is opened; negative lifts its +z edge. */
function lid(pieces: Pieces, hinge: V3, openAngle: number): THREE.Mesh {
  const mesh = merged('lid', pieces);
  mesh.position.set(...hinge);
  mesh.userData.openAngle = openAngle;
  return mesh;
}

/** Head and shoulders, the shoulders at height y; the mesh's origin is between them (see partGroup). */
function commander(y: number, openOnly: boolean): THREE.Mesh {
  const mesh = merged('commander', [
    drum(0.11, 0.14, 0.24, TUNIC, [0, -0.04, 0], 8),
    piece(new THREE.SphereGeometry(0.09, 8, 6), SKIN, [0, 0.17, 0]),
    piece(new THREE.SphereGeometry(0.103, 8, 4, 0, 2 * Math.PI, 0, Math.PI / 2), LEATHER, [0, 0.19, 0]),
    box(0.035, 0.09, 0.07, LEATHER, [0.095, 0.17, 0]),
    box(0.035, 0.09, 0.07, LEATHER, [-0.095, 0.17, 0]),
  ]);
  mesh.position.y = y;
  mesh.userData.openOnly = openOnly;
  mesh.visible = !openOnly;
  return mesh;
}

// ---- driver viewports and cupolas lie on the plate: x across, y out of it, z down it (forward on a roof) ----

const VIEWPORTS: Record<Exclude<ViewportType, 'periscope'>, () => THREE.Mesh[]> = {
  slit: () => [
    merged('body', [
      box(0.36, 0.035, 0.15, STEEL, [0, 0.012, 0]),
      box(0.27, 0.012, 0.03, DARK, [0, 0.032, 0.012]),
      box(0.31, 0.028, 0.022, RIM, [0, 0.042, -0.022]),
      ...[-0.155, 0.155].flatMap((x) => [-0.048, 0.048].map((z) => drum(0.012, 0.012, 0.02, DARK, [x, 0.035, z], 6))),
    ]),
  ],
  visor: () => [
    merged('body', [
      box(0.36, 0.012, 0.19, DARK, [0, 0.006, 0]),
      box(0.04, 0.04, 0.23, RIM, [-0.2, 0.018, 0]),
      box(0.04, 0.04, 0.23, RIM, [0.2, 0.018, 0]),
      box(0.44, 0.04, 0.035, RIM, [0, 0.018, 0.115]),
      rod(0.026, 0.42, 'x', STEEL, [0, 0.045, -0.11], 8),
    ]),
    lid(
      [
        box(0.35, 0.036, 0.2, PAINT, [0, 0, 0.11]),
        box(0.22, 0.008, 0.022, DARK, [0, 0.021, 0.1]),
        rod(0.012, 0.12, 'x', STEEL, [0, 0.032, 0.17], 6),
      ],
      [0, 0.048, -0.11],
      -1.9,
    ),
  ],
  block: () => [
    merged('body', [
      box(0.24, 0.092, 0.085, GLASS, [0, 0.04, 0]),
      box(0.05, 0.075, 0.17, PAINT, [-0.145, 0.032, 0]),
      box(0.05, 0.075, 0.17, PAINT, [0.145, 0.032, 0]),
      box(0.34, 0.08, 0.04, PAINT, [0, 0.034, -0.062]),
      box(0.34, 0.06, 0.04, PAINT, [0, 0.024, 0.062]),
      ...[-0.145, 0.145].flatMap((x) => [-0.055, 0.055].map((z) => drum(0.016, 0.016, 0.02, RIM, [x, 0.076, z], 6))),
    ]),
  ],
};

/** A lid hinged at its rear edge, with a handle. */
function hatch(radius: number, y: number, thickness: number): THREE.Mesh {
  return lid(
    [
      drum(radius * 0.94, radius, thickness, PAINT, [0, 0, radius]),
      box(radius * 0.9, 0.025, 0.035, STEEL, [0, thickness / 2 + 0.01, radius * 1.45]),
      box(radius * 0.7, thickness, 0.07, STEEL, [0, 0, 0.02]),
    ],
    [0, y + thickness / 2, -radius],
    -1.9,
  );
}

/** Things spaced evenly round the drum, turned to face out; +z is outward in `make`. */
function around(count: number, radius: number, y: number, make: () => Pieces, from = 0): Pieces {
  return Array.from({ length: count }, (_, i) => {
    const a = from + (i / count) * 2 * Math.PI;
    return make().map((g) => g.translate(0, y, radius).rotateY(a));
  }).flat();
}

const CUPOLAS: Record<CupolaType, (r: number, h: number) => THREE.Mesh[]> = {
  hatch: (r, h) => [
    merged('body', [drum(r, r * 1.08, h * 0.7, RIM, [0, h * 0.3, 0]), drum(r * 0.8, r * 0.8, 0.01, DARK, [0, h * 0.66, 0])]),
    hatch(r * 0.85, h * 0.68, 0.035),
    commander(h - 0.03, true),
  ],
  slit: (r, h) => [
    merged('body', [
      drum(r * 0.92, r, h, PAINT, [0, h / 2 - 0.02, 0]),
      drum(r * 0.98, r * 0.98, 0.035, RIM, [0, h - 0.02, 0]),
      ...around(6, r * 0.95, h * 0.55, () => [box(0.17, 0.038, 0.025, DARK), box(0.19, 0.018, 0.04, RIM, [0, 0.036, 0])]),
    ]),
    hatch(r * 0.7, h, 0.035),
    commander(h, true),
  ],
  periscope: (r, h) => [
    merged('body', [
      drum(r, r * 1.04, h * 0.5, PAINT, [0, h * 0.23, 0]),
      ...around(6, r * 0.8, h * 0.78, () => [
        box(0.12, h * 0.6, 0.09, STEEL),
        box(0.085, h * 0.24, 0.012, GLASS, [0, h * 0.1, 0.048]),
        box(0.13, 0.022, 0.12, RIM, [0, h * 0.31, 0.01]),
      ]),
    ]),
    hatch(r * 0.56, h * 0.48, 0.04),
    commander(h * 0.8, true),
  ],
  ring: (r, h) => {
    const rail = new THREE.TorusGeometry(r, 0.028, 6, 22).rotateX(Math.PI / 2);
    return [
      merged('body', [
        piece(rail, STEEL, [0, h, 0]),
        piece(new THREE.CylinderGeometry(r * 0.92, r * 0.96, 0.05, 18, 1, true), RIM, [0, 0.02, 0]),
        drum(r * 0.9, r * 0.9, 0.008, DARK, [0, 0.008, 0]),
        ...around(5, r, h / 2, () => [box(0.035, h, 0.035, STEEL)], 0.3),
        // The pintle and its machine gun make the ring read from afar.
        box(0.03, 0.09, 0.03, DARK, [0, h + 0.04, r]),
        rod(0.018, 0.32, 'z', DARK, [0, h + 0.09, r + 0.06], 6),
      ]),
      commander(h + 0.05, false),
    ];
  },
  armored: (r, h) => {
    const wall = h * 0.55;
    const dome = new THREE.SphereGeometry(r, 14, 4, 0, 2 * Math.PI, 0, Math.PI / 2).scale(1, (h - wall) / r, 1);
    return [
      merged('body', [
        drum(r * 1.12, r * 1.18, 0.07, RIM, [0, 0.015, 0]),
        drum(r, r * 1.03, wall, PAINT, [0, wall / 2, 0]),
        piece(dome, PAINT, [0, wall, 0]),
        ...around(4, r * 1.0, wall * 0.62, () => [
          box(0.11, 0.028, 0.03, DARK, [0, 0, 0.012]),
          box(0.17, 0.05, 0.1, STEEL, [0, 0.045, -0.005]),
          box(0.17, 0.035, 0.07, STEEL, [0, -0.035, -0.015]),
        ]),
      ]),
      hatch(r * 0.48, h - 0.03, 0.075),
      commander(h + 0.02, true),
    ];
  },
};

// ---- periscopes and sights stay level and look forward, whatever plate they are on ----
// The pieces placed here must stay within the outlines in tank/partShape.ts, which are what shells hit.

/** A round neck from just inside the plate out to the body. */
function neck(n: V3, to: V3, radius: number): THREE.BufferGeometry {
  const axis = new THREE.Vector3(...n);
  const length = axis.dot(new THREE.Vector3(...to)) + 0.05;
  const g = new THREE.CylinderGeometry(radius, radius * 1.25, length, 10);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
  const centre = axis.multiplyScalar(length / 2 - 0.05);
  return piece(g, RIM, [centre.x, centre.y, centre.z]);
}

const plus = (a: V3, x: number, y: number, z: number): V3 => [a[0] + x, a[1] + y, a[2] + z];

function driverPeriscope(n: V3): THREE.Mesh[] {
  const c = standOff(n, LEVEL_SHAPES['driver-periscope'].clear);
  return [
    merged('body', [
      neck(n, c, 0.075),
      box(0.22, 0.09, 0.14, PAINT, plus(c, 0, 0.01, 0)),
      box(0.17, 0.045, 0.012, GLASS, plus(c, 0, 0.012, 0.074)),
      box(0.24, 0.025, 0.19, RIM, plus(c, 0, 0.067, 0.015)),
    ]),
  ];
}

const SIGHTS: Record<SightType, (n: V3) => THREE.Mesh[]> = {
  telescopic: (n) => {
    const c = standOff(n, LEVEL_SHAPES.telescopic.clear);
    return [
      merged('body', [
        neck(n, c, 0.055),
        rod(0.065, 0.24, 'z', STEEL, c, 12),
        rod(0.095, 0.05, 'z', RIM, plus(c, 0, 0, -0.08), 12),
        rod(0.085, 0.07, 'z', DARK, plus(c, 0, 0, 0.11), 12),
        rod(0.06, 0.012, 'z', GLASS, plus(c, 0, 0, 0.147), 12),
      ]),
    ];
  },
  iron: (n) => {
    const c = standOff(n, LEVEL_SHAPES.iron.clear);
    return [
      merged('body', [
        neck(n, plus(c, 0, -0.07, 0), 0.035),
        box(0.045, 0.028, 0.32, STEEL, plus(c, 0, -0.07, 0)),
        // Rear notch: two leaves; front: a post inside a ring.
        box(0.03, 0.1, 0.025, DARK, plus(c, -0.033, -0.005, -0.13)),
        box(0.03, 0.1, 0.025, DARK, plus(c, 0.033, -0.005, -0.13)),
        box(0.02, 0.09, 0.02, DARK, plus(c, 0, -0.012, 0.14)),
        piece(new THREE.TorusGeometry(0.058, 0.011, 5, 12), DARK, plus(c, 0, 0.045, 0.14)),
      ]),
    ];
  },
  periscope: (n) => {
    const c = standOff(n, LEVEL_SHAPES.periscope.clear);
    return [
      merged('body', [
        neck(n, plus(c, 0, -0.05, -0.02), 0.05),
        box(0.12, 0.14, 0.13, STEEL, plus(c, 0, -0.04, -0.03)),
        box(0.18, 0.12, 0.17, PAINT, plus(c, 0, 0.065, -0.01)),
        box(0.13, 0.07, 0.012, GLASS, plus(c, 0, 0.062, 0.081)),
        box(0.2, 0.022, 0.24, RIM, plus(c, 0, 0.133, 0.012)),
      ]),
    ];
  },
  rangefinder: (n) => {
    // On a side plate the whole bar would be inside the armor: it stands off by half its length there.
    // (That clearance, like the others, is in tank/partShape.ts, where the hit shapes are.)
    const c = standOff(n, LEVEL_SHAPES.rangefinder.clear);
    return [
      merged('body', [
        neck(n, c, 0.09),
        rod(0.058, 0.8, 'x', STEEL, c, 10),
        box(0.22, 0.13, 0.15, PAINT, c),
        rod(0.035, 0.07, 'z', DARK, plus(c, 0, 0.02, -0.1), 8),
        ...[-0.48, 0.48].flatMap((x) => [
          box(0.18, 0.18, 0.2, PAINT, plus(c, x, 0, 0)),
          rod(0.068, 0.03, 'z', RIM, plus(c, x, 0, 0.105), 10),
          rod(0.048, 0.04, 'z', GLASS, plus(c, x, 0, 0.108), 10),
        ]),
      ]),
    ];
  },
  armored: (n) => {
    const c = standOff(n, LEVEL_SHAPES.armored.clear);
    return [
      merged('body', [
        neck(n, plus(c, 0, -0.02, 0), 0.1),
        box(0.3, 0.25, 0.23, PAINT, c),
        box(0.06, 0.29, 0.29, STEEL, plus(c, -0.17, 0, 0.01)),
        box(0.06, 0.29, 0.29, STEEL, plus(c, 0.17, 0, 0.01)),
        box(0.34, 0.045, 0.3, STEEL, plus(c, 0, 0.14, 0.01)),
        box(0.22, 0.13, 0.012, DARK, plus(c, 0, -0.01, 0.115)),
        box(0.15, 0.085, 0.016, GLASS, plus(c, 0, -0.012, 0.118)),
      ]),
      // The shutter, hinged above the glass, with a slit to aim through while down.
      lid(
        [
          box(0.27, 0.2, 0.05, RIM, [0, -0.1, 0]),
          box(0.13, 0.02, 0.012, DARK, [0, -0.1, 0.028]),
        ],
        plus(c, 0, 0.09, 0.145),
        -2,
      ),
    ];
  },
};

/** Across the plate, out of it, and down it; on a side plate x runs along the hull. */
function plateFrame(n: THREE.Vector3): THREE.Quaternion {
  const x =
    Math.abs(n.x) > 0.7
      ? new THREE.Vector3(0, 1, 0).cross(n).normalize()
      : new THREE.Vector3(1, 0, 0).addScaledVector(n, -n.x).normalize();
  const z = new THREE.Vector3().crossVectors(x, n);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, z));
}

/** Changes the olive pieces of a model to the tank's paint; steel, glass and the crew stay. */
function repaint(mesh: THREE.Mesh, tint: (color: number) => number): void {
  const colors = mesh.geometry.getAttribute('color');
  const c = new THREE.Color();
  for (const olive of [PAINT, RIM]) {
    const from = new THREE.Color(olive);
    const to = new THREE.Color(tint(olive));
    for (let i = 0; i < colors.count; i++) {
      c.fromBufferAttribute(colors, i);
      if (Math.abs(c.r - from.r) + Math.abs(c.g - from.g) + Math.abs(c.b - from.b) < 1e-4) colors.setXYZ(i, to.r, to.g, to.b);
    }
  }
}

/**
 * The model of a fitted part, closed, placed in the frame of the body it is bolted to. Null if its
 * mount is not usable. `tint` repaints its painted pieces.
 */
export function partGroup(p: Part, tint?: (color: number) => number): THREE.Group | null {
  const { pos, normal } = p.mount;
  const up = new THREE.Vector3(...normal);
  if (![...pos, ...normal].every(Number.isFinite) || up.lengthSq() < 1e-6) return null;
  up.normalize();
  const n: V3 = [up.x, up.y, up.z];

  const group = new THREE.Group();
  group.name = `part:${p.id}`;
  group.position.set(...pos);
  group.scale.setScalar(size(p.scale) || 1);
  const flat = (p.kind === 'driver' && p.type !== 'periscope') || p.kind === 'cupola';
  if (flat) group.quaternion.copy(plateFrame(up));

  let meshes: THREE.Mesh[] | undefined;
  if (p.kind === 'driver') meshes = p.type === 'periscope' ? driverPeriscope(n) : VIEWPORTS[p.type]?.();
  else if (p.kind === 'cupola') {
    const s = CUPOLA_SPECS[p.type]?.size;
    if (s?.shape === 'cylinder') meshes = CUPOLAS[p.type](s.radius, s.height);
  } else meshes = SIGHTS[p.type]?.(n);
  if (!meshes) return null;
  if (tint) meshes.forEach((m) => m.name !== 'commander' && repaint(m, tint));
  group.add(...meshes);
  // The man is human size whatever the cupola's: he moves with its top but does not grow with it.
  group.getObjectByName('commander')?.scale.setScalar(1 / group.scale.x);
  return group;
}

/** Swings the lid or shutter and shows the commander of an opened part; closed again with false. */
export function setOpenState(group: THREE.Object3D, open: boolean): void {
  for (const c of group.children) {
    if (typeof c.userData.openAngle === 'number') c.rotation.x = open ? c.userData.openAngle : 0;
    if (c.userData.openOnly) c.visible = open;
  }
}
