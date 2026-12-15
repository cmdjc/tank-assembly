// Helpers for a design's turrets. A turret stands on the hull deck (parent null) or on another turret.
import type { Design, Gun, GunSlot, PartBody, Turret } from './types';

export const turretsOf = (d: Design): readonly Turret[] => d.turrets;

export const turretById = (d: Design, id: string): Turret | undefined => d.turrets.find((t) => t.id === id);

/** The gun slot of the gun in turret `id`. */
export const turretSlot = (id: string): GunSlot => id;

/**
 * The turret `id` and the turrets under it, from the one on the hull deck down to `id` itself. Stops
 * at an unknown parent and never loops on a cycle; an unknown `id` gives an empty chain.
 */
export function parentChain(d: Design, id: string): Turret[] {
  const chain: Turret[] = [];
  const seen = new Set<string>();
  let t = turretById(d, id);
  while (t && !seen.has(t.id)) {
    seen.add(t.id);
    chain.unshift(t);
    t = t.parent === null ? undefined : turretById(d, t.parent);
  }
  return chain;
}

/** The id given to a design's first turret, and to the one the builder adds to a turretless tank. */
export const FIRST_TURRET_ID = 't1';

// Stopgap for code that still handles one turret: it treats every turret body or slot as "the turret".

/** True for a body that is a turret rather than the hull or the superstructure. */
export const isTurretBody = (body: PartBody): boolean => body !== 'hull' && body !== 'upper';

/** True for a gun slot that is a turret gun rather than the casemate gun. */
export const isTurretSlot = (slot: GunSlot): boolean => slot !== 'casemate';

/** The per-gun record key (damage, AI orders) of a slot: every turret gun shares 'turret'. */
export const gunKey = (slot: GunSlot): 'turret' | 'casemate' => (isTurretSlot(slot) ? 'turret' : 'casemate');

/** The id of the first turret, or the one a turret added to this design would get. */
export const firstTurretId = (d: Design): string => d.turrets[0]?.id ?? FIRST_TURRET_ID;

/** The gun in a slot: the first turret's for any turret slot, else the casemate's. */
export const slotGun = (d: Design, slot: GunSlot): Gun | undefined => (isTurretSlot(slot) ? d.turrets[0]?.gun : d.casemate?.gun);
