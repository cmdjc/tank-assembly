// Machine gun bullets: a plain array of points, no Rapier bodies. Each fixed step is an exact segment test.
import { raySolid, raySolids, type Face } from '../tank/geometry';
import type { DamageState } from '../tank/damage';
import type { mgSpec } from '../tank/parts';
import type { Design, V3 } from '../tank/types';
import { firstCover, GUN, toTurretChain, type Cover } from './combat';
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
  /** What the bullet struck: 'hull', a turret id or a sponson slot. */
  solid: string;
  bounced: boolean;
}

/** Seconds a bullet flies before it is dropped. */
export const BULLET_LIFE = 2;

export interface MgStrike {
  point: V3;
  dir: V3;
  solid: string;
  part?: string;
}

/**
 * What a bullet does to the tank it hits. STUB (Task 4 replaces it): every bullet ricochets and nothing
 * changes.
 */
export function resolveMgHit(
  _design: Design,
  _state: DamageState,
  _hit: MgStrike,
  _spec: MgSpec,
  _rng: () => number,
): { bounced: boolean } {
  return { bounced: true };
}

const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The first hull, turret or sponson solid of `target` the world segment a->b enters. */
function strike(target: SimTank, a: V3, b: V3): { t: number; solid: string; face: Face } | null {
  const la = target.toLocal(a);
  const lb = target.toLocal(b);
  let best: { t: number; solid: string; face: Face } | null = null;
  const take = (t: number, solid: string, face: Face): void => {
    if (!best || t < best.t) best = { t, solid, face };
  };
  const hull = raySolids(target.hullSolids, la, lb);
  if (hull) take(hull.t, 'hull', hull.face);
  for (const sp of target.sponsonSolids) {
    const hit = raySolid(sp.solid, la, lb);
    if (hit) take(hit.t, sp.slot, hit.face);
  }
  for (const rig of target.turretRigs.values()) {
    if (!rig.solid) continue;
    const hit = raySolid(rig.solid, toTurretChain(target, rig.id, la), toTurretChain(target, rig.id, lb));
    if (hit) take(hit.t, rig.id, hit.face);
  }
  return best;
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
    let best: { target: SimTank; t: number; solid: string } | null = null;
    for (const t of world.tanks) {
      if (stop === 0 || t.uid === b.owner || t.team === b.team) continue;
      const s = strike(t, p0, end);
      if (s && (!best || s.t < best.t)) best = { target: t, t: s.t, solid: s.solid };
    }
    if (best) {
      const point = lerp(p0, end, best.t);
      const dir: V3 = [end[0] - p0[0], end[1] - p0[1], end[2] - p0[2]];
      const res = resolveMgHit(best.target.design, best.target.damage, { point, dir, solid: best.solid }, b.spec, world.rng);
      world.mgHits.push({ shooter: b.owner, target: best.target.uid, point, mg: true, solid: best.solid, bounced: res.bounced });
      continue;
    }
    if (stop !== null || b.age >= BULLET_LIFE) continue;
    if (Math.abs(p1[0]) > GUN.ARENA_LIMIT || Math.abs(p1[2]) > GUN.ARENA_LIMIT) continue;
    b.pos = p1;
    alive.push(b);
  }
  world.bullets = alive;
}
