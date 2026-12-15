// Fitted viewports, cupolas and sights as things a shell can strike. Pure.
//
// A slit or visor is an opening flush in its plate: within its outline the plate is only as thick as the
// part. A cupola or vision block stands on the plate and is solid from the plate up; periscopes and sights
// are solid where their level models are (partShape.ts). A cupola sits over a hole in the roof; the rest
// are fittings on whole armor. All points here are in the frame of the part's mount (turret parts: turret
// coordinates).
import { isTurretSlot, turretsOf } from './turrets';
import { MOUNT_TOLERANCE } from './mounting';
import { partSpec, type PartSize } from './optics';
import { size as scaleOf } from './parts';
import { LEVEL_SHAPES, levelType, standOff } from './partShape';
import type { Design, Mount, Part, V3 } from './types';

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Axes of a part on its plate: `u` across the facing, level; `v` the other way in the plate (along the
 * facing on a roof, up the slope on a front or side plate); `n` out of the plate.
 */
export function partFrame(m: Mount): { u: V3; v: V3; n: V3 } {
  const n = unit(m.normal);
  // On a roof nothing but the facing says which way is across.
  const u: V3 = n[1] > 0.9 ? unit([1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]) : unit(cross([0, 1, 0], n));
  return { u, v: cross(n, u), n };
}

/** A point in the part's own axes: across, along, and out from the plate. */
function toPart(m: Mount, p: V3): V3 {
  const { u, v, n } = partFrame(m);
  const d = sub(p, m.pos);
  return [dot(d, u), dot(d, v), dot(d, n)];
}

export const isOpening = (p: Part): boolean => p.kind === 'driver' && (p.type === 'slit' || p.type === 'visor');

/** True if a point, projected onto the plate, is within the part's outline. */
export function underPart(p: Part, point: V3): boolean {
  const [x, y] = toPart(p.mount, point);
  const s = partSpec(p).size;
  return s.shape === 'cylinder' ? Math.hypot(x, y) <= s.radius : Math.abs(x) <= s.width / 2 && Math.abs(y) <= s.depth / 2;
}

/** The flush opening around a point on a plate with this normal, among `parts`. */
export function openingAt(parts: Part[], point: V3, normal: V3): Part | undefined {
  return parts.find(
    (p) =>
      isOpening(p) &&
      dot(p.mount.normal, normal) >= 0.99 &&
      Math.abs(toPart(p.mount, point)[2]) <= MOUNT_TOLERANCE &&
      underPart(p, point),
  );
}

/** One convex piece of a part: `size.height` runs from `origin` along `n`, the rest lies in u and v. */
interface Piece {
  origin: V3;
  u: V3;
  v: V3;
  n: V3;
  size: PartSize;
}

/** The solids a part is made of, as far as shells are concerned. */
function pieces(p: Part): Piece[] {
  const type = levelType(p);
  if (!type) return [{ origin: p.mount.pos, ...partFrame(p.mount), size: partSpec(p).size }];
  const { pos, normal } = p.mount;
  const k = scaleOf(p.scale) || 1;
  const up = unit(normal);
  const shape = LEVEL_SHAPES[type];
  const centre = standOff(up, shape.clear);
  const place = (at: V3): V3 => [
    pos[0] + (centre[0] + at[0]) * k,
    pos[1] + (centre[1] + at[1]) * k,
    pos[2] + (centre[2] + at[2]) * k,
  ];
  const out: Piece[] = shape.boxes.map(({ at, size: [w, h, d] }) => ({
    origin: place([at[0], at[1] - h / 2, at[2]]),
    u: [1, 0, 0],
    v: [0, 0, 1],
    n: [0, 1, 0],
    size: { shape: 'box', width: w * k, height: h * k, depth: d * k },
  }));
  // The neck stands on the plate and reaches as far out as the body it carries.
  const reach = dot(up, [centre[0] + shape.neck.at[0], centre[1] + shape.neck.at[1], centre[2] + shape.neck.at[2]]);
  if (reach > 0) {
    const { u, v, n } = partFrame(p.mount);
    out.push({ origin: pos, u, v, n, size: { shape: 'cylinder', radius: shape.neck.radius * k, height: reach * k } });
  }
  return out;
}

/** Where segment a->b first enters one piece; null if it misses or starts inside. */
function rayPiece({ origin, u, v, n, size }: Piece, a: V3, b: V3): { t: number; normal: V3 } | null {
  const local = (p: V3): V3 => {
    const d = sub(p, origin);
    return [dot(d, u), dot(d, v), dot(d, n)];
  };
  const from = local(a);
  const d = sub(local(b), from);
  let enter = -Infinity;
  let exit = 1;
  let normal: V3 = n;
  /** Keeps the stretch of the segment between lo and hi along one axis; false if there is none. */
  const slab = (i: number, lo: number, hi: number, axis: V3): boolean => {
    if (Math.abs(d[i]) < 1e-12) return from[i] >= lo && from[i] <= hi;
    const near = ((d[i] > 0 ? lo : hi) - from[i]) / d[i];
    if (near > enter) {
      enter = near;
      normal = d[i] > 0 ? [-axis[0], -axis[1], -axis[2]] : axis;
    }
    exit = Math.min(exit, ((d[i] > 0 ? hi : lo) - from[i]) / d[i]);
    return true;
  };
  if (!slab(2, 0, size.height, n)) return null;
  if (size.shape === 'box') {
    if (!slab(0, -size.width / 2, size.width / 2, u) || !slab(1, -size.depth / 2, size.depth / 2, v)) return null;
  } else {
    const qa = d[0] * d[0] + d[1] * d[1];
    const qb = from[0] * d[0] + from[1] * d[1];
    const qc = from[0] * from[0] + from[1] * from[1] - size.radius * size.radius;
    if (qa < 1e-12) {
      if (qc > 0) return null;
    } else {
      const disc = qb * qb - qa * qc;
      if (disc < 0) return null;
      const near = (-qb - Math.sqrt(disc)) / qa;
      if (near > enter) {
        enter = near;
        const x = (from[0] + d[0] * near) / size.radius;
        const y = (from[1] + d[1] * near) / size.radius;
        normal = [u[0] * x + v[0] * y, u[1] * x + v[1] * y, u[2] * x + v[2] * y];
      }
      exit = Math.min(exit, (-qb + Math.sqrt(disc)) / qa);
    }
  }
  return enter >= 0 && enter <= exit ? { t: enter, normal } : null;
}

/**
 * Where segment a->b first enters a standing part: the parameter in [0,1] and the outward normal of the
 * surface met. Null if it misses or starts inside.
 */
export function rayPart(p: Part, a: V3, b: V3): { t: number; normal: V3 } | null {
  let best: { t: number; normal: V3 } | null = null;
  for (const piece of pieces(p)) {
    const hit = rayPiece(piece, a, b);
    if (hit && (!best || hit.t < best.t)) best = hit;
  }
  return best;
}

/**
 * Where a shell at `from`, inside the part and flying along `dir`, goes through the hole the part stands
 * over: a cupola's opening into the tank. Null if it leaves the part some other way, or there is no hole.
 */
export function openingBelow(p: Part, from: V3, dir: V3): V3 | null {
  if (p.kind !== 'cupola') return null;
  const n = unit(p.mount.normal);
  const rate = dot(dir, n);
  if (!(rate < -1e-9)) return null;
  const t = Math.max(0, -toPart(p.mount, from)[2] / rate);
  const at: V3 = [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
  return underPart(p, at) ? at : null;
}

/** The part's name in hit reports and on the HUD. */
export function partLabel(d: Design, p: Part): string {
  if (p.kind === 'driver') return 'Viewport';
  if (p.kind === 'cupola') return 'Cupola';
  if (!turretsOf(d)[0] || !d.casemate) return 'Gun sight';
  return isTurretSlot(p.gun) ? 'Turret sight' : 'Hull sight';
}
