// Helpers for a design's turrets. A turret stands on the hull deck (parent null) or on another turret.
import { boundsOf, hullSolids, topAt, topOfSolids, turretSolidById } from './geometry';
import type { Solid } from './geometry';
import { isMg } from './parts';
import type { Design, Gun, GunSlot, PartBody, Sponson, Turret, V3 } from './types';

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

export interface TurretFrame {
  turret: Turret;
  /** The turret's ring centre in the hull frame (turret yaw is not applied). */
  origin: V3;
  /** Where the ring centre stands in the parent's frame (traverse yaw 0 of the parent's own turning): (ringX, roof height, ringZ). */
  offset: V3;
  /** Cumulative mountYaw of this turret and the turrets under it (traverse yaw 0), radians. */
  heading: number;
}

const turretSolidList = (d: Design, id: string): Solid[] => [turretSolidById(d, id)].filter((s): s is Solid => s !== null);

const finiteOr = (v: number | undefined, fallback: number): number => (v !== undefined && Number.isFinite(v) ? v : fallback);

/**
 * The frames of the turret `id` and the turrets under it, root first. A turret stands on its parent's
 * roof (hull deck for the root) at its own (ringX, ringZ), in the parent's frame at traverse yaw 0.
 * That frame is turned by the parent's cumulative heading, with the sim's convention
 * (`fromTurretFrame` in sim/combat.ts, about +y: local (x, z) -> (x cos h + z sin h, -x sin h + z cos h)),
 * so a heading of +90 degrees sends local +z to hull +x. A missing roof counts as y 0.
 */
export function turretFrameChain(d: Design, id: string): TurretFrame[] {
  const frames: TurretFrame[] = [];
  let base: V3 = [0, 0, 0];
  let parentHeading = 0;
  parentChain(d, id).forEach((turret, i) => {
    const x = finiteOr(turret.ringX, 0);
    const z = finiteOr(turret.ringZ, 0);
    const roof = i === 0 ? topOfSolids(hullSolids(d), z, x) : topAt(turretSolidById(d, frames[i - 1].turret.id) ?? { faces: [], volume: 0 }, z, x);
    const c = Math.cos(parentHeading);
    const s = Math.sin(parentHeading);
    const origin: V3 = [base[0] + x * c + z * s, base[1] + finiteOr(roof?.y, 0), base[2] - x * s + z * c];
    const heading = parentHeading + finiteOr(turret.mountYaw, 0);
    frames.push({ turret, origin, offset: [x, finiteOr(roof?.y, 0), z], heading });
    base = origin;
    parentHeading = heading;
  });
  return frames;
}

/** The turret's ring centre in the hull frame; [0, 0, 0] for an unknown id. */
export function turretOriginOf(d: Design, id: string): V3 {
  const chain = turretFrameChain(d, id);
  return chain.length ? chain[chain.length - 1].origin : [0, 0, 0];
}

/** The turret's heading at traverse yaw 0 (sum of mountYaw down its chain, radians); 0 for an unknown id. */
export function turretHeadingOf(d: Design, id: string): number {
  const chain = turretFrameChain(d, id);
  return chain.length ? chain[chain.length - 1].heading : 0;
}

/** A turret's roof (its highest point, yaw 0) in the hull frame, with the ring centre it stands on. */
export interface TurretRoof {
  id: string;
  origin: V3;
  y: number;
}

/** The roof of every turret; a turret with no buildable solid is left out. */
export function turretRoofs(d: Design): TurretRoof[] {
  return d.turrets.flatMap((t) => {
    const box = boundsOf(turretSolidList(d, t.id));
    const origin = turretOriginOf(d, t.id);
    return box ? [{ id: t.id, origin, y: origin[1] + box.max[1] }] : [];
  });
}

/** The highest turret roof, or null for a tank without a turret. */
export const highestRoof = (d: Design): TurretRoof | null => turretRoofs(d).reduce<TurretRoof | null>((best, r) => (!best || r.y > best.y ? r : best), null);

/** The id given to a design's first turret, and to the one the builder adds to a turretless tank. */
export const FIRST_TURRET_ID = 't1';

/** True for a body that is a turret rather than the hull or the superstructure. */
export const isTurretBody = (body: PartBody): boolean => body !== 'hull' && body !== 'upper';

/** True for the gun slot of a sponson ('sponson-left' or 'sponson-right'). */
export const isSponsonSlot = (slot: GunSlot): boolean => slot === 'sponson-left' || slot === 'sponson-right';

/** True for a gun slot that is a turret gun rather than the casemate or a sponson gun. */
export const isTurretSlot = (slot: GunSlot): boolean => slot !== 'casemate' && !isSponsonSlot(slot) && !isMgSlot(slot);

/** The per-gun record key (damage, AI orders) of a slot: every turret gun and coax shares 'turret'; sponsons, bow and cupola guns count with the hull gun. */
export const gunKey = (slot: GunSlot): 'turret' | 'casemate' => (isTurretSlot(slot) || parseCoaxSlot(slot) !== null ? 'turret' : 'casemate');

/** The slot of the hull-front machine gun. */
export const bowSlot: GunSlot = 'bow';
export const isBowSlot = (slot: GunSlot): boolean => slot === bowSlot;

const CUPOLA_PREFIX = 'cupola:';
const COAX_PREFIX = 'coax:';
/** The slot of the machine gun on cupola part `partId`. */
export const cupolaSlot = (partId: string): GunSlot => CUPOLA_PREFIX + partId;
/** The slot of the coaxial machine gun of turret `turretId`. */
export const coaxSlot = (turretId: string): GunSlot => COAX_PREFIX + turretId;
/** The part id of a cupola slot, or null for any other slot. */
export const parseCupolaSlot = (slot: GunSlot): string | null => (slot.startsWith(CUPOLA_PREFIX) ? slot.slice(CUPOLA_PREFIX.length) : null);
/** The turret id of a coax slot, or null for any other slot. */
export const parseCoaxSlot = (slot: GunSlot): string | null => (slot.startsWith(COAX_PREFIX) ? slot.slice(COAX_PREFIX.length) : null);
/** True for the machine-gun-only slots: bow, cupola:<id> and coax:<id>. */
export const isMgSlot = (slot: GunSlot): boolean => isBowSlot(slot) || parseCupolaSlot(slot) !== null || parseCoaxSlot(slot) !== null;

/** Ids a turret may not have: they would clash with gun slot names. */
export const isReservedTurretId = (id: string): boolean =>
  id.startsWith('sponson-') || id.startsWith(CUPOLA_PREFIX) || id.startsWith(COAX_PREFIX) || id === bowSlot || id === 'casemate';

/** Every machine gun on the tank, in every slot: sponsons, casemate, turret main guns, coaxes, bow and cupolas. */
export function mgGunsOf(d: Design): { slot: GunSlot; gun: Gun }[] {
  const all: { slot: GunSlot; gun: Gun | undefined }[] = [
    ...sponsonsOf(d).map((s) => ({ slot: sponsonSlot(s.side), gun: s.gun })),
    { slot: 'casemate', gun: d.casemate?.gun },
    ...d.turrets.flatMap((t) => [{ slot: turretSlot(t.id), gun: t.gun }, { slot: coaxSlot(t.id), gun: t.coax }]),
    { slot: bowSlot, gun: d.bowGun?.gun },
    ...d.parts.map((p) => ({ slot: cupolaSlot(p.id), gun: p.kind === 'cupola' ? p.mg : undefined })),
  ];
  return all.flatMap(({ slot, gun }) => (gun && isMg(gun) ? [{ slot, gun }] : []));
}

/** The id of the first turret, or the one a turret added to this design would get. */
export const firstTurretId = (d: Design): string => d.turrets[0]?.id ?? FIRST_TURRET_ID;

/** The gun slot of the sponson on `side`. */
export const sponsonSlot = (side: Sponson['side']): GunSlot => (side === 'left' ? 'sponson-left' : 'sponson-right');

/** The design's sponsons; none for a design without the field. */
export const sponsonsOf = (d: Design): readonly Sponson[] => d.sponsons ?? [];
