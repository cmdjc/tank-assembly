// Pure helpers for dragging the edges of a shape in the 3D view.
import { buildSolid, cheekSpan, plateThickness, raySolid } from '../tank/geometry';
import type { Armor, Cheek, Shape, V3 } from '../tank/types';

/**
 * An editable edge of a shape's solid. A 'cross' edge spans -w..+w at one profile point
 * (points = [i]); a 'side' edge joins two profile points on one side (points = [i, j]) and
 * stands for both mirrored copies.
 */
export interface Edge {
  points: number[];
  kind: 'cross' | 'side';
}

const same = (a: V3, b: V3): boolean => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;

/** The real edges of the solid built from the shape; empty if it is not buildable. */
export function edgesOf(shape: Shape): Edge[] {
  const solid = buildSolid(shape);
  if (!solid) return [];
  const find = (v: V3): { index: number; sign: 1 | -1 } | null => {
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i];
      if (same(v, [p.w, p.y, p.z])) return { index: i, sign: 1 };
      if (same(v, [-p.w, p.y, p.z])) return { index: i, sign: -1 };
    }
    return null;
  };
  const seen = new Set<string>();
  const out: Edge[] = [];
  for (const f of solid.faces) {
    f.verts.forEach((v, n) => {
      const a = find(v);
      const b = find(f.verts[(n + 1) % f.verts.length]);
      if (!a || !b) return;
      let edge: Edge;
      if (a.index === b.index && a.sign !== b.sign) edge = { points: [a.index], kind: 'cross' };
      else if (a.index !== b.index && a.sign === b.sign) {
        edge = { points: [a.index, b.index].sort((x, y) => x - y), kind: 'side' };
      } else return;
      const key = `${edge.kind}:${edge.points.join(',')}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(edge);
    });
  }
  return out;
}

/** End points of the edge in shape coordinates, on the +x side or the -x side. */
export function edgeSegment(shape: Shape, edge: Edge, side: 1 | -1 = 1): [V3, V3] {
  if (edge.kind === 'cross') {
    const p = shape[edge.points[0]];
    return [[p.w, p.y, p.z], [-p.w, p.y, p.z]];
  }
  const [p, q] = edge.points.map((i) => shape[i]);
  return [[side * p.w, p.y, p.z], [side * q.w, q.y, q.z]];
}

export interface PlateInfo {
  cls: 'front' | 'side' | 'rear';
  /** Degrees from vertical; 0 is an upright plate. */
  angle: number;
  /** mm of steel met by a level shot square to the tank face the plate belongs to. */
  effective: number;
}

/** Upright plates next to the edge: their slope and effective thickness. */
export function plateInfo(shape: Shape, edge: Edge, armor: Armor): PlateInfo[] {
  const solid = buildSolid(shape);
  if (!solid) return [];
  const [p, q] = edgeSegment(shape, edge, 1);
  const out: PlateInfo[] = [];
  for (const f of solid.faces) {
    if (f.cls !== 'front' && f.cls !== 'side' && f.cls !== 'rear') continue;
    const has = (v: V3): boolean => f.verts.some((u) => same(u, v));
    if (!has(p) || !has(q)) continue;
    const along = f.cls === 'side' ? Math.abs(f.normal[0]) : Math.abs(f.normal[2]);
    out.push({
      cls: f.cls,
      angle: (Math.asin(Math.min(Math.abs(f.normal[1]), 1)) * 180) / Math.PI,
      effective: armor[f.cls] / Math.max(along, 1e-3),
    });
  }
  return out;
}

/** How far a cheek's drag handle floats off the plate, so it does not sit on the shape's edges. */
const HANDLE_OFF = 0.15;

/**
 * Where the 3D drag handle of one cheek goes, in shape coordinates: just outside the middle of the
 * plate, or just off the front corner while there is none. Null for an unbuildable shape.
 */
export function cheekHandle(shape: Shape, cheek: Cheek, side: 1 | -1): V3 | null {
  const solid = buildSolid(shape, cheek);
  if (!solid) return null;
  const plate = solid.faces.find((f) => f.cls === 'cheek' && f.normal[0] * side > 0);
  let at: V3;
  let out: V3;
  if (plate) {
    at = [0, 1, 2].map((k) => plate.verts.reduce((sum, v) => sum + v[k], 0) / plate.verts.length) as V3;
    out = plate.normal;
  } else {
    const ys = shape.map((p) => p.y);
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const zs = shape.map((p) => p.z);
    const z = raySolid(solid, [0, y, 100], [0, y, -100])?.point[2] ?? Math.max(...zs);
    at = [side * Math.max(...shape.map((p) => p.w)), y, z];
    out = [side * Math.SQRT1_2, 0, Math.SQRT1_2];
  }
  return [at[0] + out[0] * HANDLE_OFF, at[1] + out[1] * HANDLE_OFF, at[2] + out[2] * HANDLE_OFF];
}

/**
 * The cheek after its handle moved `outward` (away from the centreline) and `forward` metres. The
 * handle is at the middle of the plate, so each size changes twice as fast as the pointer. A plain
 * corner dragged only one way gets a 45 degree plate.
 */
export function dragCheek(start: Cheek, outward: number, forward: number): Cheek {
  const size = (v: number): number => Math.max(0, Math.round(v * 100) / 100);
  const width = size(start.width - 2 * outward);
  const depth = size(start.depth - 2 * forward);
  const fresh = start.depth === 0 || start.width === 0;
  return fresh ? { width: width || depth, depth: depth || width } : { width, depth };
}

/** A cheek plate's angle from head-on (degrees) and what a level shot from ahead has to get through. */
export function cheekInfo(shape: Shape, cheek: Cheek, armor: Armor): { angle: number; thickness: number; effective: number } | null {
  const span = cheekSpan(shape, cheek);
  if (!span) return null;
  const thickness = plateThickness(armor, 'cheek');
  return {
    angle: (Math.atan2(span.depth, span.width) * 180) / Math.PI,
    thickness,
    effective: (thickness * Math.hypot(span.depth, span.width)) / span.width,
  };
}
