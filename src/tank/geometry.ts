import type { Design, FaceClass, Shape, V3 } from './types';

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

/**
 * Convex hull of the mirrored shape points. Null if the shape is not 4..8 finite,
 * distinct points with positive width that are all corners of a solid.
 */
export function buildSolid(shape: Shape): Solid | null {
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

  const centre = points.reduce<V3>(
    (s, p) => [s[0] + p[0] / points.length, s[1] + p[1] / points.length, s[2] + p[2] / points.length],
    [0, 0, 0],
  );
  const volume = faces.reduce((sum, f) => sum - (f.area * height(f, centre)) / 3, 0);
  return volume >= MIN_VOLUME ? { faces, volume } : null;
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

/** Deck height on the centreline at z, and how far to each side the deck stays at that height. */
export function topAt(s: Solid, z: number): { y: number; halfWidth: number } | null {
  let low = -Infinity;
  let high = Infinity;
  for (const f of s.faces) {
    const [, ny, nz] = f.normal;
    // Plane at x = 0: ny * y <= rest
    const rest = dot(f.normal, f.verts[0]) - nz * z;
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

/** Lower hull block first (if buildable), then the superstructure (if present and buildable). */
export function hullSolids(d: Design): Solid[] {
  return [d.hull.shape, d.hull.upper]
    .map((s) => (s ? buildSolid(s) : null))
    .filter((s): s is Solid => s !== null);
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

/** Highest deck at z over all solids, with that deck's half width. */
export function topOfSolids(s: Solid[], z: number): { y: number; halfWidth: number } | null {
  let best: { y: number; halfWidth: number } | null = null;
  for (const solid of s) {
    const top = topAt(solid, z);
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
