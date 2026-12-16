// Machine gun bullets: a plain array of points, no Rapier bodies. Each fixed step is an exact segment test.
import { foliageSphere } from '../tank/camo';
import { segmentBox } from '../tank/damage';
import { raySolid, raySolids } from '../tank/geometry';
import { applyMgResult, resolveMgHit, type MgStrikeIn } from '../tank/mgDamage';
import type { mgSpec } from '../tank/parts';
import { isOpening, rayPart } from '../tank/partHit';
import type { V3 } from '../tank/types';
import { firstCover, GUN, segmentSphere, toTurretChain, type Cover } from './combat';
import type { SimTank } from './world';

export type MgSpec = ReturnType<typeof mgSpec>;

export interface Bullet {
  pos: V3;
  vel: V3;
  /** uid of the shooting tank. */
  owner: string;
  team: 'player' | 'enemy';
  spec: MgSpec;
  age: number;
}

/** A bullet's strike on a tank, as the world records it. */
export interface MgHitEvent {
  /** uid */
  shooter: string;
  /** uid */
  target: string;
  /** World coordinates. */
  point: V3;
  mg: true;
  /** What the bullet struck: 'hull', a turret id, a sponson slot, 'track:left' / 'track:right' or 'foliage'. */
  solid: string;
  bounced: boolean;
  /** A fitted part the bullet damaged, and by how much. */
  partId?: string;
  partDamage?: number;
  /** Foliage and nets (camo.ts ids) the bullet knocked off. */
  knocked?: string[];
  /** The track chipped. */
  trackChip?: 'left' | 'right';
}

/** Seconds a bullet flies before it is dropped. */
export const BULLET_LIFE = 2;

/** Kept for callers of the old stub: the hit as the sim describes it (see mgDamage.ts). */
export type MgStrike = MgStrikeIn;

export { resolveMgHit };

const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hullBody = (body: string): boolean => body === 'hull' || body === 'upper';

interface Strike extends MgStrikeIn {
  t: number;
}

/**
 * The first thing of `target` the world segment a->b meets: hull, sponson, turret, a track, or a standing
 * part (flush openings are found by resolveMgHit from the plate). Guns take no MG hits and are not in the way.
 */
function strike(target: SimTank, a: V3, b: V3): Strike | null {
  const la = target.toLocal(a);
  const lb = target.toLocal(b);
  const dirOf = (p: V3, q: V3): V3 => [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  let best: Strike | null = null;
  const take = (t: number, solid: string, at: [V3, V3], extra: Partial<MgStrikeIn> = {}): void => {
    if (!best || t < best.t) best = { t, solid, point: lerp(at[0], at[1], t), dir: dirOf(at[0], at[1]), ...extra };
  };
  const frames = new Map<string, [V3, V3]>([['hull', [la, lb]]]);
  const hull = raySolids(target.hullSolids, la, lb);
  if (hull) take(hull.t, 'hull', [la, lb], { face: hull.face });
  for (const sp of target.sponsonSolids) {
    const hit = raySolid(sp.solid, la, lb);
    if (hit) take(hit.t, sp.slot, [la, lb], { face: hit.face });
  }
  for (const rig of target.turretRigs.values()) {
    const seg: [V3, V3] = [toTurretChain(target, rig.id, la), toTurretChain(target, rig.id, lb)];
    frames.set(rig.id, seg);
    if (!rig.solid) continue;
    const hit = raySolid(rig.solid, seg[0], seg[1]);
    if (hit) take(hit.t, rig.id, seg, { face: hit.face });
  }
  for (const box of target.trackBoxes) {
    const u = segmentBox(la, lb, box.min, box.max);
    if (u !== null) take(u, `track:${box.side}`, [la, lb]);
  }
  for (const part of target.design.parts) {
    if (isOpening(part)) continue;
    const seg = frames.get(hullBody(part.mount.body) ? 'hull' : part.mount.body);
    const hit = seg && rayPart(part, seg[0], seg[1]);
    if (hit && seg) take(hit.t, hullBody(part.mount.body) ? 'hull' : part.mount.body, seg, { part: part.id });
  }
  return best;
}

/** Foliage bunches of `target` the world segment a->b passes through before parameter `reach`: id and where. */
function bunches(target: SimTank, a: V3, b: V3, reach: number): string[] {
  const la = target.toLocal(a);
  const lb = target.toLocal(b);
  const out: string[] = [];
  for (const f of target.design.foliage) {
    if (target.damage.knocked.includes(f.id)) continue;
    const body = hullBody(f.mount.body) ? null : f.mount.body;
    if (body !== null && !target.turretRigs.has(body)) continue;
    const { center, radius } = foliageSphere(f);
    const u = body === null ? segmentSphere(la, lb, center, radius) : segmentSphere(toTurretChain(target, body, la), toTurretChain(target, body, lb), center, radius);
    if (u !== null && u <= reach) out.push(f.id);
  }
  return out;
}

export interface BulletWorld extends Cover {
  tanks: SimTank[];
  bullets: Bullet[];
  mgHits: MgHitEvent[];
  rng: () => number;
}

/** Advances every bullet by h seconds; hits go through resolveMgHit and are recorded in `world.mgHits`. */
export function stepBullets(world: BulletWorld, h: number): void {
  const alive: Bullet[] = [];
  for (const b of world.bullets) {
    const p0: V3 = [...b.pos];
    b.vel[1] -= GUN.GRAVITY * h;
    const p1: V3 = [p0[0] + b.vel[0] * h, p0[1] + b.vel[1] * h, p0[2] + b.vel[2] * h];
    b.age += h;
    if (!p1.every(Number.isFinite)) continue;
    const stop = firstCover(world, p0, p1);
    const end = stop === null ? p1 : lerp(p0, p1, stop);
    let best: { target: SimTank; s: Strike } | null = null;
    const targets = world.tanks.filter((t) => stop !== 0 && t.uid !== b.owner && t.team !== b.team);
    for (const t of targets) {
      const s = strike(t, p0, end);
      if (s && (!best || s.t < best.s.t)) best = { target: t, s };
    }
    // Bunches passed through on the way, short of whatever stops the bullet.
    const reach = best ? best.s.t : 1;
    let leaves: string[] = [];
    for (const t of targets) {
      const knocked: string[] = [];
      for (const id of bunches(t, p0, end, reach)) {
        const res = resolveMgHit(t.design, t.damage, { point: p0, dir: [0, 0, 0], solid: 'foliage', part: id }, b.spec, world.rng);
        applyMgResult(t.damage, res);
        knocked.push(...res.knocked);
      }
      if (best?.target === t) leaves = knocked;
      else if (knocked.length) world.mgHits.push({ shooter: b.owner, target: t.uid, point: p0, mg: true, solid: 'foliage', bounced: false, knocked });
    }
    if (best) {
      const point = lerp(p0, end, best.s.t);
      const { t: _t, ...hit } = best.s;
      const res = resolveMgHit(best.target.design, best.target.damage, hit, b.spec, world.rng);
      applyMgResult(best.target.damage, res);
      const knocked = [...leaves, ...res.knocked];
      world.mgHits.push({
        shooter: b.owner,
        target: best.target.uid,
        point,
        mg: true,
        solid: best.s.solid,
        bounced: res.bounced,
        ...(res.partId && { partId: res.partId, partDamage: res.partDamage }),
        ...(res.trackChip && { trackChip: res.trackChip }),
        ...(knocked.length && { knocked }),
      });
      continue;
    }
    if (stop !== null || b.age >= BULLET_LIFE) continue;
    if (Math.abs(p1[0]) > GUN.ARENA_LIMIT || Math.abs(p1[2]) > GUN.ARENA_LIMIT) continue;
    b.pos = p1;
    alive.push(b);
  }
  world.bullets = alive;
}
