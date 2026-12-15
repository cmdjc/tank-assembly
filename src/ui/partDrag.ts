// Where a dragged viewport, cupola or sight is being pointed, and what that plate is called. Pure.
import { isTurretBody } from '../tank/turrets';
import { classify, lowerSolid, raySolid, turretSolidById, upperSolid } from '../tank/geometry';
import { mountPoint } from '../tank/mounting';
import type { Design, Mount, PartBody, V3 } from '../tank/types';

/** Longest ray followed (m); the builder's camera is never further than this from the tank. */
const REACH = 200;

/**
 * The first armor of the given bodies along a ray, in hull coordinates with the turret facing
 * forward; null if it misses them all.
 */
export function armorHit(d: Design, bodies: PartBody[], origin: V3, dir: V3): { point: V3; normal: V3 } | null {
  let best: { t: number; point: V3; normal: V3 } | null = null;
  for (const body of bodies) {
    const solid = isTurretBody(body) ? turretSolidById(d, body) : body === 'upper' ? upperSolid(d) : lowerSolid(d);
    if (!solid) continue;
    const offset = mountPoint(d, { body, pos: [0, 0, 0], normal: [0, 1, 0] });
    const from = origin.map((v, i) => v - offset[i]) as V3;
    const to = from.map((v, i) => v + dir[i] * REACH) as V3;
    const hit = raySolid(solid, from, to);
    if (hit && (!best || hit.t < best.t)) {
      best = { t: hit.t, point: hit.point.map((v, i) => v + offset[i]) as V3, normal: hit.face.normal };
    }
  }
  return best && { point: best.point, normal: best.normal };
}

const BODY_NAME: Record<'hull' | 'upper', string> = { hull: 'hull', upper: 'superstructure' };

/** "turret roof", "hull cheek" and so on. */
export function plateName({ body, normal }: Mount): string {
  const [x, y, z] = normal;
  const cls = Math.abs(x) > 0.3 && z > 0.3 && Math.abs(y) < 0.2 ? 'cheek' : classify(normal);
  return `${isTurretBody(body) ? 'turret' : BODY_NAME[body as 'hull' | 'upper']} ${cls === 'top' ? 'roof' : cls}`;
}
