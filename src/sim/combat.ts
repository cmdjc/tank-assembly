import { getPart } from '../parts/catalog';
import { applyDamage, capabilities } from '../logic/damage';
import type { SimTank } from './world';

type V3 = [number, number, number];

export interface HitEvent {
  shooter: string;
  target: string;
  partUid: string;
  damage: number;
  destroyed: boolean;
}

export interface Shell {
  pos: V3;
  vel: V3;
  /** uid of the shooting tank. */
  owner: string;
  team: 'player' | 'enemy';
  damage: number;
  age: number;
}

/** A static obstacle; only axis-aligned boxes (yaw 0, pitch 0) block shells. */
export interface StaticBoxInfo {
  center: V3;
  half: V3;
  yaw: number;
  pitch: number;
}

export const COMBAT = {
  FIXED_DT: 1 / 60,
  GRAVITY: 9.81,
  SHELL_LIFE: 5,
  ARENA_LIMIT: 100,
  /** Shell origin is pushed this far past the muzzle face (m). */
  MUZZLE_OFFSET: 0.05,
} as const;

/** Shortest signed angle difference a - b in (-pi, pi]. */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Hull-local point -> hull-local point after rotating about the turret pivot by `yaw`. */
function turretLocal(p: V3, pivot: V3, yaw: number): V3 {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const x = p[0] - pivot[0];
  const z = p[2] - pivot[2];
  return [pivot[0] + x * c + z * s, p[1], pivot[2] - x * s + z * c];
}

export function aimTank(t: SimTank, point: V3): void {
  if (!capabilities(t.state, t.design).canAim) return;
  if (!point.every(Number.isFinite)) return;
  t.aimTarget = [...point];
}

export function stepTurret(t: SimTank, h: number): void {
  t.reload = Math.max(0, t.reload - h);
  if (t.reload < 1e-6) t.reload = 0;
  if (!t.aimTarget) return;
  if (!capabilities(t.state, t.design).canAim) return;
  const ring = t.design.parts.find((p) => getPart(p.defId)?.kind === 'turretRing' && !t.state.destroyed.has(p.uid));
  const rate = (ring && getPart(ring.defId)?.turnRate) || 0;
  const pivot = t.turretPivotLocal();
  const local = t.toLocal(t.aimTarget);
  const dx = local[0] - pivot[0];
  const dz = local[2] - pivot[2];
  if (Math.hypot(dx, dz) < 1e-4) return; // aim point on the turret axis: keep current yaw
  const want = Math.atan2(dx, dz);
  const diff = angleDiff(want, t.turretYaw);
  const maxStep = rate * h;
  t.turretYaw += Math.max(-maxStep, Math.min(maxStep, diff));
}

export function muzzlesOf(t: SimTank): { pos: V3; dir: V3 }[] {
  const out: { pos: V3; dir: V3 }[] = [];
  const pivot = t.turretPivotLocal();
  // Shells fly level along the turret's world yaw: the suspension leaves the hull pitched a few
  // degrees at rest, and there is no gun elevation, so hull pitch/roll is deliberately ignored.
  const yaw = t.headingYaw() + t.turretYaw;
  const dir: V3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  for (const p of t.design.parts) {
    const def = getPart(p.defId);
    if (!def || def.kind !== 'gun' || t.state.destroyed.has(p.uid)) continue;
    const b = t.partBox(p.uid);
    if (!b) continue;
    const face: V3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.max[2]];
    const l = turretLocal(face, pivot, t.turretYaw);
    const pos = t.toWorld(l);
    out.push({
      pos: [
        pos[0] + dir[0] * COMBAT.MUZZLE_OFFSET,
        pos[1] + dir[1] * COMBAT.MUZZLE_OFFSET,
        pos[2] + dir[2] * COMBAT.MUZZLE_OFFSET,
      ],
      dir,
    });
  }
  return out;
}

export function fireTank(t: SimTank, spawn: (s: Shell) => void): boolean {
  if (!capabilities(t.state, t.design).canFire || t.reload > 0) return false;
  const guns = t.design.parts.filter((p) => getPart(p.defId)?.kind === 'gun' && !t.state.destroyed.has(p.uid));
  const muzzles = muzzlesOf(t);
  if (!guns.length || muzzles.length !== guns.length) return false;
  let reload = 0;
  guns.forEach((g, i) => {
    const def = getPart(g.defId)!;
    reload = Math.max(reload, def.reload ?? 0);
    const speed = def.shellSpeed ?? 0;
    const m = muzzles[i];
    spawn({
      pos: [...m.pos],
      vel: [m.dir[0] * speed, m.dir[1] * speed, m.dir[2] * speed],
      owner: t.uid,
      team: t.team,
      damage: def.damage ?? 0,
      age: 0,
    });
  });
  t.reload = reload;
  return true;
}

/** Parameter t in [0,1] where segment a->b first enters the box, or null. */
function segmentBox(a: V3, b: V3, min: V3, max: V3): number | null {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) {
      if (a[i] < min[i] || a[i] > max[i]) return null;
    } else {
      let ta = (min[i] - a[i]) / d;
      let tb = (max[i] - a[i]) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) return null;
    }
  }
  return t0;
}

/**
 * Advances one fixed sub-step for shells. Hit test is an exact segment-vs-box test in tank-local
 * space against every live part box of every enemy-team tank (no tunnelling at any speed).
 */
export function stepShells(
  tanks: SimTank[],
  shells: Shell[],
  h: number,
  hits: HitEvent[],
  obstacles: readonly StaticBoxInfo[] = [],
): Shell[] {
  const alive: Shell[] = [];
  for (const s of shells) {
    const p0: V3 = [...s.pos];
    s.vel[1] -= COMBAT.GRAVITY * h;
    const p1: V3 = [p0[0] + s.vel[0] * h, p0[1] + s.vel[1] * h, p0[2] + s.vel[2] * h];
    s.age += h;

    let best = Infinity;
    let bestTank: SimTank | null = null;
    let bestPart = '';
    for (const t of tanks) {
      if (t.uid === s.owner || t.team === s.team) continue;
      const a = t.toLocal(p0);
      const b = t.toLocal(p1);
      for (const p of t.design.parts) {
        if (t.state.destroyed.has(p.uid)) continue;
        const box = t.partBox(p.uid);
        if (!box || !t.hasCollider(p.uid)) continue;
        const u = segmentBox(a, b, box.min, box.max);
        if (u !== null && u < best) {
          best = u;
          bestTank = t;
          bestPart = p.uid;
        }
      }
    }

    // Ground crossing.
    let ground = Infinity;
    if (p1[1] <= 0) ground = p0[1] <= 0 ? 0 : p0[1] / (p0[1] - p1[1]);

    // Axis-aligned box walls act like the ground: the shell is removed there.
    for (const o of obstacles) {
      if (o.yaw !== 0 || o.pitch !== 0) continue;
      const u = segmentBox(
        p0,
        p1,
        [o.center[0] - o.half[0], o.center[1] - o.half[1], o.center[2] - o.half[2]],
        [o.center[0] + o.half[0], o.center[1] + o.half[1], o.center[2] + o.half[2]],
      );
      if (u !== null && u < ground) ground = u;
    }

    if (bestTank && best <= ground) {
      const tank = bestTank as SimTank;
      const r = applyDamage(tank.state, tank.design, bestPart, s.damage);
      if (r.destroyedNow) tank.removePart(bestPart);
      hits.push({ shooter: s.owner, target: tank.uid, partUid: bestPart, damage: s.damage, destroyed: r.destroyedNow });
      continue;
    }
    if (ground !== Infinity) continue;
    if (s.age >= COMBAT.SHELL_LIFE) continue;
    if (Math.abs(p1[0]) > COMBAT.ARENA_LIMIT || Math.abs(p1[2]) > COMBAT.ARENA_LIMIT) continue;
    if (!p1.every(Number.isFinite)) continue;
    s.pos = p1;
    alive.push(s);
  }
  return alive;
}
