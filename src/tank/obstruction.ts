// Foliage and nets in front of viewports, cupolas and sights: how much of a part's view they take. Pure.
import { isTurretBody } from './turrets';
import { foliageSphere, netParts } from './camo';
import { partSpec, type View } from './optics';
import type { Cover, Mount, Part, V3 } from './types';

export const OBSTRUCTION = {
  /** Share of the view a bunch of size 1 takes when it is right over a part no bigger than itself. */
  BUNCH: 0.4,
  /** Share a net over the part's body takes. */
  NET: 0.1,
  /** Nothing takes more than this, however much is piled on. */
  MAX: 0.75,
} as const;

/** How far a part reaches from its middle across the plate. */
function partRadius(p: Part): number {
  const s = partSpec(p).size;
  return s.shape === 'cylinder' ? s.radius : Math.max(s.width, s.depth) / 2;
}

/** 0 (clear) to OBSTRUCTION.MAX: the share of the part's view that the fitted cover takes. */
export function obstruction(p: Part, { foliage, nets }: Cover): number {
  // Each turret turns on its own; the hull and its upper block are one frame, under one net. A turret
  // net covers every turret.
  const frame = (body: Mount['body']): string => (body === 'upper' ? 'hull' : body);
  let loss = netParts(nets).includes(isTurretBody(p.mount.body) ? 'turret' : 'hull') ? OBSTRUCTION.NET : 0;
  const { pos, normal } = p.mount;
  const half = partSpec(p).size.height / 2;
  const middle = pos.map((v, i) => v + normal[i] * half) as V3;
  const reach = partRadius(p);
  for (const f of foliage) {
    if (frame(f.mount.body) !== frame(p.mount.body)) continue;
    const { center, radius } = foliageSphere(f);
    const apart = Math.hypot(center[0] - middle[0], center[1] - middle[1], center[2] - middle[2]);
    // Full while the smaller one's middle is inside the larger, none once they no longer touch.
    const over = Math.max(0, Math.min(1, (radius + reach - apart) / Math.min(radius, reach)));
    // A part wider than the bunch is only covered in part.
    if (over > 0) loss += OBSTRUCTION.BUNCH * f.scale * over * Math.min(1, radius / reach);
  }
  return Math.min(OBSTRUCTION.MAX, loss);
}

/**
 * The view with `loss` of it covered: narrower and shorter sighted. A view all round keeps its circle
 * (there is no one side to take it from) and loses more range instead.
 */
export function obscured<T extends View>(view: T, loss: number): T {
  if (!(loss > 0)) return view;
  const round = view.azimuth >= 2 * Math.PI - 1e-6;
  return {
    ...view,
    azimuth: round ? view.azimuth : view.azimuth * (1 - loss),
    elevation: view.elevation * (1 - loss),
    range: view.range * (1 - (round ? loss : loss / 2)),
  };
}
