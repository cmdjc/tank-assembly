// Where the running gear sits, shared by the mesh, the sim and the builder's side view.
import { size } from './parts';
import { LIMITS, type Running, type V3 } from './types';

export const TRACK_THICKNESS = 0.05;
export const TRACK_GAP = 0.03;

export interface RunningLayout {
  radius: number;
  trackWidth: number;
  /** Track centres are at x = ±this. */
  x: number;
  /** Height of the road wheel axles: the lowest hull point. */
  axleY: number;
  /** Road wheel centres, rear to front. */
  roadZ: number[];
  /** Distance between neighbouring road wheels; 0 for a single one. */
  pitch: number;
  sprocket: { z: number; y: number; r: number };
  idler: { z: number; y: number; r: number };
  /** Underside of the track below each road wheel, hull-local; the +x side first. */
  contacts: V3[];
}

const clampTo = (v: number | undefined, key: string): number =>
  Number.isFinite(v) ? Math.min(Math.max(v as number, LIMITS[key][0]), LIMITS[key][1]) : 0;

/** `min` and `max` are the hull's bounds. Finite for any input. */
export function runningLayout(running: Running, min: V3, max: V3): RunningLayout {
  const count = Math.min(Math.round(size(running.wheelCount)), 16);
  const radius = Math.min(size(running.wheelRadius), 1) || 0.3;
  const trackWidth = Math.min(size(running.trackWidth), 2) || 0.4;
  const length = max[2] - min[2];
  const midZ = (min[2] + max[2]) / 2;
  const axleY = min[1];

  // Distance covered by the road wheels, from the first rim to the last.
  const span =
    running.wheelStyle === 'interleaved'
      ? Math.min(length * 0.82, 2 * radius + (count - 1) * 1.6 * radius)
      : Math.max(length * 0.82, count * 2.04 * radius);
  const pitch = count > 1 ? (span - 2 * radius) / (count - 1) : 0;
  const roadZ = Array.from({ length: count }, (_, i) => (count > 1 ? midZ - span / 2 + radius + i * pitch : midZ));

  // The sprocket and idler sit higher than the road wheels, at the ends.
  const end = running.sprocket === 'front' ? 1 : -1;
  const reach = span / 2 + 0.72 * radius;
  const y = axleY + 0.7 * radius;
  // Dragged offsets; the front end moves outward to +z, the rear end to -z.
  const off = (e: { z: number; y: number } | undefined, dir: 1 | -1) => ({
    z: dir * clampTo(e?.z, 'endZ'),
    y: clampTo(e?.y, 'endY'),
  });
  const front = off(running.ends?.front, 1);
  const rear = off(running.ends?.rear, -1);
  const sprocketOff = end === 1 ? front : rear;
  const idlerOff = end === 1 ? rear : front;

  const x = max[0] + TRACK_GAP + trackWidth / 2;
  const ground = axleY - radius - TRACK_THICKNESS;
  return {
    radius,
    trackWidth,
    x,
    axleY,
    roadZ,
    pitch,
    sprocket: { z: midZ + end * reach + sprocketOff.z, y: y + sprocketOff.y, r: 0.8 * radius },
    idler: { z: midZ - end * reach + idlerOff.z, y: y + idlerOff.y, r: 0.65 * radius },
    contacts: [x, -x].flatMap((cx) => roadZ.map((z): V3 => [cx, ground, z])),
  };
}

export interface Circle {
  z: number;
  y: number;
  r: number;
}

/** Convex outline (z, y) of the circles, counter-clockwise. */
export function trackLoop(circles: Circle[]): [number, number][] {
  const points = circles.flatMap((c) =>
    Array.from({ length: 16 }, (_, i): [number, number] => {
      const a = (i / 16) * Math.PI * 2;
      return [c.z + Math.cos(a) * c.r, c.y + Math.sin(a) * c.r];
    }),
  );
  points.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const chain = (list: [number, number][]): [number, number][] => {
    const out: [number, number][] = [];
    for (const c of list) {
      while (out.length >= 2) {
        const [o, m] = [out[out.length - 2], out[out.length - 1]];
        if ((m[0] - o[0]) * (c[1] - o[1]) - (m[1] - o[1]) * (c[0] - o[0]) > 1e-9) break;
        out.pop();
      }
      out.push(c);
    }
    out.pop();
    return out;
  };
  return [...chain(points), ...chain([...points].reverse())];
}

/** The wheels the track runs round: road wheels, sprocket, idler. */
export const trackCircles = (l: RunningLayout): Circle[] => [
  ...l.roadZ.map((z) => ({ z, y: l.axleY, r: l.radius })),
  l.sprocket,
  l.idler,
];

/** Length of one track loop in metres. */
export function trackLength(l: RunningLayout): number {
  const loop = trackLoop(trackCircles(l).map((c) => ({ ...c, r: c.r + TRACK_THICKNESS / 2 })));
  return loop.reduce((sum, [z, y], i) => {
    const [z2, y2] = loop[(i + 1) % loop.length];
    return sum + Math.hypot(z2 - z, y2 - y);
  }, 0);
}

/** Track length minus what it would be with both end wheels in their automatic places. */
export function trackExtra(running: Running, min: V3, max: V3): number {
  const zero = { z: 0, y: 0 };
  const base = runningLayout({ ...running, ends: { front: zero, rear: zero } }, min, max);
  return trackLength(runningLayout(running, min, max)) - trackLength(base);
}

/** The end wheels must not touch a road wheel or hang below the road wheels' underside. */
export function endsFit(running: Running, min: V3, max: V3): boolean {
  const l = runningLayout(running, min, max);
  for (const e of [l.sprocket, l.idler]) {
    if (e.y - e.r < l.axleY - l.radius - 1e-6) return false;
    for (const z of l.roadZ) {
      if (Math.hypot(e.z - z, e.y - l.axleY) < e.r + l.radius - 1e-6) return false;
    }
  }
  return true;
}
