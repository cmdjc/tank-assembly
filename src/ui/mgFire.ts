import type { MgHitEvent } from '../sim/bullets';
import type { GunState } from '../sim/combat';
import type { SimTank } from '../sim/world';
import { parseCoaxSlot } from '../tank/turrets';

/** Where the machine gun key is held: F. */
export const MG_KEY = 'KeyF';

/** The held state of the machine gun key. Cleared by `clear()` when the fight pauses or ends, and by `blur()`. */
export interface FireKey {
  readonly held: boolean;
  down(e: { code: string; repeat: boolean }): void;
  up(e: { code: string }): void;
  blur(): void;
  clear(): void;
}

export function createFireKey(): FireKey {
  let held = false;
  return {
    get held() {
      return held;
    },
    down: (e) => {
      if (e.code === MG_KEY) held = true;
    },
    up: (e) => {
      if (e.code === MG_KEY) held = false;
    },
    blur: () => {
      held = false;
    },
    clear: () => {
      held = false;
    },
  };
}

/** Says true for the 1st, then every `every`th call per key: a tracer for every 3rd bullet of each gun. */
export function createTracerGate(every: number): (key: string) => boolean {
  const counts = new Map<string, number>();
  return (key) => {
    const n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    return n % every === 0;
  };
}

/** `ready(now)` is true at most once per `gap` seconds. */
export function createThrottle(gap: number): (now: number) => boolean {
  let next = -Infinity;
  return (now) => {
    if (now < next) return false;
    next = now + gap;
    return true;
  };
}

/**
 * The yaw (relative to what carries the mesh) and pitch to give a machine gun's mesh through `setMgAim`.
 * The sim keeps a gun's yaw relative to the hull (a turret gun's is the turret's bearing), the mesh hangs
 * in its carrier's frame: a coax or a turret-mounted gun in its turret's, the rest in the hull's.
 */
export function mgAimOf(t: SimTank, g: GunState): { yaw: number; pitch: number } {
  // A turret's own gun turns with the turret group: no yaw of its own.
  if (t.turretRigs.has(g.slot)) return { yaw: 0, pitch: g.pitch };
  const frame = parseCoaxSlot(g.slot) ?? g.frame;
  return { yaw: frame ? g.yaw - t.turretWorldYaw(frame) : g.yaw, pitch: g.pitch };
}

/** One line for the hit feed about what a machine gun strike did; '' when it only bounced off armor. */
export function mgHitText(e: MgHitEvent): string {
  if (e.knocked?.length) return e.knocked.some((id) => id.startsWith('net-')) ? 'MG: net torn off' : 'MG: foliage knocked off';
  if (e.trackChip) return 'MG: track chipped';
  if (e.partId && (e.partDamage ?? 0) > 0) return 'MG: soft spot hit';
  return '';
}
