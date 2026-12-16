import type { Armor, Cheek, Design, FaceClass, Shape, Sponson, V3 } from './types';

export interface Face {
  /** Counter-clockwise seen from outside. */
  verts: V3[];
  normal: V3;
  cls: FaceClass;
  area: number;
}

export interface Solid {
  faces: Face[];
  volume: number;
}

const EPS = 1e-6;
const MIN_VOLUME = 0.05;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Signed distance of p outside the face's plane. */
const height = (f: Face, p: V3): number => dot(f.normal, sub(p, f.verts[0]));

export function classify(n: V3): FaceClass {
  const [x, y, z] = n;
  if (y > 0.9) return 'top';
  if (y < -0.9) return 'bottom';
  if (z > 0 && z >= Math.abs(x)) return 'front';
  if (z < 0 && -z >= Math.abs(x)) return 'rear';
  return 'side';
}

/**
 * Corners of the convex polygon spanned by coplanar points, counter-clockwise
 * about n. Points inside the polygon or along an edge are dropped.
 */
function polygon(points: V3[], n: V3): V3[] {
  const edge = sub(points[1], points[0]);
  const len = Math.hypot(...edge);
  const u: V3 = [edge[0] / len, edge[1] / len, edge[2] / len];
  const v = cross(n, u);
  const flat = points
    .map((p) => ({ p, a: dot(sub(p, points[0]), u), b: dot(sub(p, points[0]), v) }))
    .sort((p, q) => p.a - q.a || p.b - q.b);
  type Flat = (typeof flat)[number];
  const chain = (list: Flat[]): Flat[] => {
    const out: Flat[] = [];
    for (const c of list) {
      while (out.length >= 2) {
        const o = out[out.length - 2];
        const m = out[out.length - 1];
        if ((m.a - o.a) * (c.b - o.b) - (m.b - o.b) * (c.a - o.a) > EPS) break;
        out.pop();
      }
      out.push(c);
    }
    out.pop(); // the last point starts the other chain
    return out;
  };
  return [...chain(flat), ...chain([...flat].reverse())].map((c) => c.p);
}

function area(verts: V3[], n: V3): number {
  let twice = 0;
  for (let i = 1; i + 1 < verts.length; i++) {
    twice += dot(cross(sub(verts[i], verts[0]), sub(verts[i + 1], verts[0])), n);
  }
  return twice / 2;
}

/** Faces of the convex hull: every plane through three points with nothing beyond it. */
function hullFaces(points: V3[]): Face[] {
  const faces: Face[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      for (let k = j + 1; k < points.length; k++) {
        const c = cross(sub(points[j], points[i]), sub(points[k], points[i]));
        const len = Math.hypot(...c);
        if (len < EPS) continue;
        for (const sign of [1, -1]) {
          const n: V3 = [(sign * c[0]) / len, (sign * c[1]) / len, (sign * c[2]) / len];
          const heights = points.map((p) => dot(n, sub(p, points[i])));
          if (heights.some((h) => h > EPS)) continue;
          if (faces.some((f) => dot(f.normal, n) > 1 - EPS && Math.abs(height(f, points[i])) < EPS)) continue;
          const verts = polygon(points.filter((_, m) => heights[m] > -EPS), n);
          faces.push({ verts, normal: n, cls: classify(n), area: area(verts, n) });
        }
      }
    }
  }
  return faces;
}

/** Smaller cuts than this are no cheek at all (they would only make slivers). */
const MIN_CHEEK = 1e-3;
/** A corner this close to a cheek plane counts as lying on it. */
const ON_PLANE = 1e-6;

export interface CheekSpan {
  /** z of the nose and of the tail. */
  front: number;
  rear: number;
  /** The widest half width. */
  half: number;
  /** The cut actually made: clamped to the length and to the half width. */
  depth: number;
  width: number;
}

/**
 * Where the cheek plates go: from (z = front, x = half - width) to (z = front - depth, x = half), and
 * the mirror image. Null if there is no cheek.
 */
export function cheekSpan(shape: Shape, cheek: Cheek | undefined): CheekSpan | null {
  if (!cheek || !shape.length || !Number.isFinite(cheek.depth) || !Number.isFinite(cheek.width)) return null;
  const zs = shape.map((p) => p.z);
  const [front, rear] = [Math.max(...zs), Math.min(...zs)];
  const half = Math.max(...shape.map((p) => p.w));
  const depth = Math.min(cheek.depth, front - rear);
  const width = Math.min(cheek.width, half);
  return depth >= MIN_CHEEK && width >= MIN_CHEEK ? { front, rear, half, depth, width } : null;
}

/** Thickness in mm of a plate of this class. */
export function plateThickness(armor: Armor, cls: FaceClass): number {
  if (cls === 'cheek') return armor.cheek ?? armor.front;
  return armor[cls === 'bottom' ? 'top' : cls];
}

const distance = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const distinct = (points: V3[]): V3[] => points.filter((p, i) => !points.slice(0, i).some((q) => distance(p, q) < 1e-5));

/** The part of the faces with n . p <= limit, closed by a cheek face on that plane. */
function cut(faces: Face[], n: V3, limit: number): Face[] {
  const h = (p: V3): number => dot(n, p) - limit;
  if (!faces.some((f) => f.verts.some((v) => h(v) > ON_PLANE))) return faces;
  const out: Face[] = [];
  const onPlane: V3[] = [];
  for (const f of faces) {
    const kept: V3[] = [];
    f.verts.forEach((a, i) => {
      const b = f.verts[(i + 1) % f.verts.length];
      const [ha, hb] = [h(a), h(b)];
      if (ha <= ON_PLANE) kept.push(a);
      if ((ha > ON_PLANE && hb < -ON_PLANE) || (ha < -ON_PLANE && hb > ON_PLANE)) {
        const t = ha / (ha - hb);
        kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      }
    });
    const verts = distinct(kept);
    onPlane.push(...verts.filter((v) => Math.abs(h(v)) <= 1e-5));
    if (verts.length < 3) continue;
    const size = area(verts, f.normal);
    if (size > 1e-8) out.push({ ...f, verts, area: size });
  }
  const rim = distinct(onPlane);
  if (rim.length >= 3) {
    const verts = polygon(rim, n);
    out.push({ verts, normal: n, cls: 'cheek', area: area(verts, n) });
  }
  return out;
}

function cutCheeks(faces: Face[], c: CheekSpan): Face[] {
  const len = Math.hypot(c.depth, c.width);
  return [1, -1].reduce((rest, side) => {
    const n: V3 = [(side * c.depth) / len, 0, c.width / len];
    return cut(rest, n, dot(n, [side * c.half, 0, c.front - c.depth]));
  }, faces);
}

function volumeOf(faces: Face[]): number {
  const verts = faces.flatMap((f) => f.verts);
  const centre = verts.reduce<V3>(
    (s, p) => [s[0] + p[0] / verts.length, s[1] + p[1] / verts.length, s[2] + p[2] / verts.length],
    [0, 0, 0],
  );
  return faces.reduce((sum, f) => sum - (f.area * height(f, centre)) / 3, 0);
}

/**
 * Convex hull of the mirrored shape points, with the cheeks cut off its front corners. Null if the
 * shape is not 4..8 finite, distinct points with positive width that are all corners of a solid.
 */
export function buildSolid(shape: Shape, cheek?: Cheek): Solid | null {
  if (shape.length < 4 || shape.length > 8) return null;
  if (!shape.every((p) => Number.isFinite(p.z) && Number.isFinite(p.y) && Number.isFinite(p.w) && p.w > EPS)) {
    return null;
  }
  const duplicate = shape.some((p, i) =>
    shape.some((q, j) => j > i && Math.hypot(p.z - q.z, p.y - q.y, p.w - q.w) < EPS),
  );
  if (duplicate) return null;

  const points = shape.flatMap((p): V3[] => [
    [p.w, p.y, p.z],
    [-p.w, p.y, p.z],
  ]);
  const faces = hullFaces(points);
  const corners = new Set(faces.flatMap((f) => f.verts));
  if (!points.every((p) => corners.has(p))) return null;

  const volume = volumeOf(faces);
  if (!(volume >= MIN_VOLUME)) return null;
  const span = cheekSpan(shape, cheek);
  if (!span) return { faces, volume };
  const trimmed = cutCheeks(faces, span);
  return { faces: trimmed, volume: volumeOf(trimmed) };
}

/** The part of the segment a-b that is behind every cheek plate of the solid; null if none is. */
export function clipToCheeks(s: Solid, a: V3, b: V3): [V3, V3] | null {
  let [t0, t1] = [0, 1];
  for (const f of s.faces) {
    if (f.cls !== 'cheek') continue;
    const [ha, hb] = [height(f, a), height(f, b)];
    if (ha > EPS && hb > EPS) return null;
    if (ha > EPS) t0 = Math.max(t0, ha / (ha - hb));
    else if (hb > EPS) t1 = Math.min(t1, ha / (ha - hb));
  }
  if (t1 - t0 < 1e-6) return null;
  const at = (t: number): V3 =>
    t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return [at(t0), at(t1)];
}

export function contains(s: Solid, p: V3, eps = EPS): boolean {
  return s.faces.every((f) => height(f, p) <= eps);
}

/** Where the segment a→b first enters the solid; null if it misses or starts inside. */
export function raySolid(s: Solid, a: V3, b: V3): { t: number; face: Face; point: V3 } | null {
  if (![...a, ...b].every(Number.isFinite)) return null;
  const d = sub(b, a);
  let enter = -Infinity;
  let exit = Infinity;
  let face: Face | null = null;
  for (const f of s.faces) {
    const start = height(f, a);
    const rate = dot(f.normal, d);
    if (Math.abs(rate) < 1e-12) {
      if (start > EPS) return null;
      continue;
    }
    const t = -start / rate;
    if (rate < 0) {
      if (t > enter) {
        enter = t;
        face = f;
      }
    } else if (t < exit) {
      exit = t;
    }
  }
  if (!face || enter > exit || enter < -1e-9 || enter > 1) return null;
  const t = Math.max(enter, 0);
  return { t, face, point: [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t] };
}

/**
 * Deck height at (x, z) (x defaults to the centreline), and how far to each side of the centreline
 * the deck stays at that height (an absolute x extent). Null if (x, z) is not over the solid.
 */
export function topAt(s: Solid, z: number, x = 0): { y: number; halfWidth: number } | null {
  let low = -Infinity;
  let high = Infinity;
  for (const f of s.faces) {
    const [nx, ny, nz] = f.normal;
    // Plane at this x: ny * y <= rest
    const rest = dot(f.normal, f.verts[0]) - nx * x - nz * z;
    if (Math.abs(ny) < EPS) {
      if (rest < -EPS) return null;
    } else if (ny > 0) {
      high = Math.min(high, rest / ny);
    } else {
      low = Math.max(low, rest / ny);
    }
  }
  if (!(high >= low - EPS) || !Number.isFinite(high)) return null;

  let halfWidth = Infinity;
  for (const f of s.faces) {
    const [nx, ny, nz] = f.normal;
    if (nx < EPS) continue;
    halfWidth = Math.min(halfWidth, (dot(f.normal, f.verts[0]) - ny * high - nz * z) / nx);
  }
  return { y: high, halfWidth: Math.max(halfWidth, 0) };
}

export function bounds(s: Solid): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const f of s.faces) {
    for (const v of f.verts) {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], v[i]);
        max[i] = Math.max(max[i], v[i]);
      }
    }
  }
  return { min, max };
}

export const lowerSolid = (d: Design): Solid | null => buildSolid(d.hull.shape, d.hull.cheek);
export const upperSolid = (d: Design): Solid | null => (d.hull.upper ? buildSolid(d.hull.upper, d.hull.upperCheek) : null);
/** The solid of turret `id` in its own frame (origin at its ring centre); null for an unknown id or a bad shape. */
export function turretSolidById(d: Design, id: string): Solid | null {
  const t = d.turrets.find((x) => x.id === id);
  return t ? buildSolid(t.shape, t.cheek) : null;
}
/** The first turret's solid (stopgap for code that still handles one turret). */
export const turretSolidOf = (d: Design): Solid | null => (d.turrets[0] ? turretSolidById(d, d.turrets[0].id) : null);

/** Lower hull block first (if buildable), then the superstructure (if present and buildable). */
export function hullSolids(d: Design): Solid[] {
  return [lowerSolid(d), upperSolid(d)].filter((s): s is Solid => s !== null);
}

/** First entry of the segment a→b into the union of solids; null if it misses or starts inside. */
export function raySolids(
  s: Solid[],
  a: V3,
  b: V3,
): { t: number; face: Face; point: V3; index: number } | null {
  if (s.some((solid) => contains(solid, a))) return null;
  let best: { t: number; face: Face; point: V3; index: number } | null = null;
  s.forEach((solid, index) => {
    const hit = raySolid(solid, a, b);
    if (hit && (!best || hit.t < best.t)) best = { ...hit, index };
  });
  return best;
}

/** Highest deck at (x, z) over all solids, with that deck's half width. */
export function topOfSolids(s: Solid[], z: number, x = 0): { y: number; halfWidth: number } | null {
  let best: { y: number; halfWidth: number } | null = null;
  for (const solid of s) {
    const top = topAt(solid, z, x);
    if (top && (!best || top.y > best.y + EPS || (Math.abs(top.y - best.y) <= EPS && top.halfWidth > best.halfWidth))) {
      best = top;
    }
  }
  return best;
}

/** Bounds of the union; null for an empty list. */
export function boundsOf(s: Solid[]): { min: V3; max: V3 } | null {
  if (!s.length) return null;
  const all = s.map(bounds);
  return {
    min: [0, 1, 2].map((i) => Math.min(...all.map((b) => b.min[i]))) as V3,
    max: [0, 1, 2].map((i) => Math.max(...all.map((b) => b.max[i]))) as V3,
  };
}

/** True if the two solids share volume (sampled on a grid, plus corner tests). */
export function overlapping(a: Solid, b: Solid): boolean {
  const [ba, bb] = [bounds(a), bounds(b)];
  const lo = [0, 1, 2].map((i) => Math.max(ba.min[i], bb.min[i]));
  const hi = [0, 1, 2].map((i) => Math.min(ba.max[i], bb.max[i]));
  if (lo.some((v, i) => v >= hi[i])) return false;
  const n = 10;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++)
      for (let k = 0; k <= n; k++) {
        const p: V3 = [lo[0] + ((hi[0] - lo[0]) * i) / n, lo[1] + ((hi[1] - lo[1]) * j) / n, lo[2] + ((hi[2] - lo[2]) * k) / n];
        if (contains(a, p, -1e-4) && contains(b, p, -1e-4)) return true;
      }
  return false;
}

/** Half the length (z) and half the height (y) of a sponson box, in metres. */
export const SPONSON_HALF_LENGTH = 0.45;
export const SPONSON_HALF_HEIGHT = 0.3;

/** A solid box with outward counter-clockwise faces. */
function boxSolid(min: V3, max: V3): Solid {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (verts: V3[], normal: V3): Face => ({ verts, normal, cls: classify(normal), area: area(verts, normal) });
  const faces = [
    quad([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]),
    quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]),
    quad([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]),
    quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]),
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]),
    quad([[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], [0, 0, -1]),
  ];
  return { faces, volume: (x1 - x0) * (y1 - y0) * (z1 - z0) };
}

const finiteOr = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback);

/** How far the hull reaches out to the side (x >= 0) at height y and length z; the widest point if the hull does not reach there, 0 for no hull. */
export function hullSideAt(d: Design, y: number, z: number): number {
  const solids = hullSolids(d);
  const hit = raySolids(solids, [100, y, z], [0, y, z]);
  if (hit) return Math.max(hit.point[0], 0);
  return Math.max(boundsOf(solids)?.max[0] ?? 0, 0);
}

/**
 * The sponson's box in hull coordinates: from the hull side at its height and place out by `bulge`,
 * SPONSON_HALF_LENGTH either side of z and SPONSON_HALF_HEIGHT either side of y. Left is +x, right -x.
 * Finite for any input (non-finite values count as 0).
 */
export function sponsonSolid(d: Design, s: Sponson): Solid {
  const [z, y] = [finiteOr(s.z, 0), finiteOr(s.y, 0)];
  const bulge = Math.max(finiteOr(s.bulge, 0), 0);
  const sign = s.side === 'left' ? 1 : -1;
  const [inner, outer] = [hullSideAt(d, y, z), hullSideAt(d, y, z) + bulge];
  const xs = [sign * inner, sign * outer];
  return boxSolid(
    [Math.min(...xs), y - SPONSON_HALF_HEIGHT, z - SPONSON_HALF_LENGTH],
    [Math.max(...xs), y + SPONSON_HALF_HEIGHT, z + SPONSON_HALF_LENGTH],
  );
}
