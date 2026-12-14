// The outlines of periscopes and gun sights, which stay level and look forward whatever plate they are
// on. The model (render/partMesh.ts) is built round the same centre, so what is drawn is what is hit.
// Metres at size 1, in the frame of the body the part is bolted to: x across, y up, z forward. Pure.
import type { Part, SightType, V3 } from './types';

export type LevelType = SightType | 'driver-periscope';

export interface LevelShape {
  /** The room the model takes: it stands off its plate until this much (w, h, d) clears it. */
  clear: V3;
  /** The solid pieces, as offsets from that centre and full sizes. */
  boxes: { at: V3; size: V3 }[];
  /** The round neck from the plate to the body: where it ends, from the centre, and its radius. */
  neck: { at: V3; radius: number };
}

export const LEVEL_SHAPES: Record<LevelType, LevelShape> = {
  'driver-periscope': {
    clear: [0.22, 0.16, 0.18],
    boxes: [{ at: [0, 0.022, 0.015], size: [0.24, 0.116, 0.19] }],
    neck: { at: [0, 0, 0], radius: 0.085 },
  },
  telescopic: {
    clear: [0.14, 0.14, 0.24],
    boxes: [{ at: [0, 0, 0.017], size: [0.17, 0.17, 0.27] }],
    neck: { at: [0, 0, 0], radius: 0.062 },
  },
  // Mostly air: the rod, the two leaves of the rear notch, and the front post inside its ring.
  iron: {
    clear: [0.11, 0.18, 0.3],
    boxes: [
      { at: [0, -0.07, 0], size: [0.045, 0.028, 0.32] },
      ...[-0.033, 0.033].map((x): { at: V3; size: V3 } => ({ at: [x, -0.005, -0.13], size: [0.03, 0.1, 0.025] })),
      { at: [0, -0.012, 0.14], size: [0.022, 0.09, 0.022] },
      ...Array.from({ length: 12 }, (_, i): { at: V3; size: V3 } => {
        const a = (i / 12) * 2 * Math.PI;
        return { at: [0.058 * Math.cos(a), 0.045 + 0.058 * Math.sin(a), 0.14], size: [0.022, 0.022, 0.022] };
      }),
    ],
    neck: { at: [0, -0.07, 0], radius: 0.037 },
  },
  periscope: {
    clear: [0.18, 0.22, 0.22],
    boxes: [
      { at: [0, -0.04, -0.03], size: [0.12, 0.14, 0.13] },
      { at: [0, 0.075, 0.012], size: [0.2, 0.14, 0.24] },
    ],
    neck: { at: [0, -0.05, -0.02], radius: 0.055 },
  },
  // Wide enough that the whole bar clears a side plate, by half its length.
  rangefinder: {
    clear: [1.14, 0.18, 0.22],
    boxes: [
      { at: [0, 0, -0.022], size: [0.8, 0.13, 0.18] },
      ...[-0.48, 0.48].map((x): { at: V3; size: V3 } => ({ at: [x, 0, 0.014], size: [0.18, 0.18, 0.228] })),
    ],
    neck: { at: [0, 0, 0], radius: 0.1 },
  },
  armored: {
    clear: [0.34, 0.25, 0.25],
    boxes: [{ at: [0, 0.009, 0.016], size: [0.4, 0.308, 0.31] }],
    neck: { at: [0, -0.02, 0], radius: 0.11 },
  },
};

/** The level outline of a part; null for one that lies on its plate (slit, visor, block, cupola). */
export function levelType(p: Part): LevelType | null {
  if (p.kind === 'sight') return p.type;
  return p.kind === 'driver' && p.type === 'periscope' ? 'driver-periscope' : null;
}

/** Centre of a w by h by d body standing just clear of the plate with normal n. */
export function standOff(n: V3, [w, h, d]: V3): V3 {
  const reach = (Math.abs(n[0]) * w + Math.abs(n[1]) * h + Math.abs(n[2]) * d) / 2;
  return [n[0] * reach, n[1] * reach, n[2] * reach];
}
