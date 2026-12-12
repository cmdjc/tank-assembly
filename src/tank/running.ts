// Where the running gear sits, shared by the mesh, the sim and the builder's side view.
import { size } from './parts';
import type { Running, V3 } from './types';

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

  const x = max[0] + TRACK_GAP + trackWidth / 2;
  const ground = axleY - radius - TRACK_THICKNESS;
  return {
    radius,
    trackWidth,
    x,
    axleY,
    roadZ,
    pitch,
    sprocket: { z: midZ + end * reach, y, r: 0.8 * radius },
    idler: { z: midZ - end * reach, y, r: 0.65 * radius },
    contacts: [x, -x].flatMap((cx) => roadZ.map((z): V3 => [cx, ground, z])),
  };
}
