// What a machine gun bullet does to a tank: only the soft spots. Pure; randomness is injected.
import { BEAM_ID, coverLeft, netId, netParts, type NetPart } from './camo';
import { HP, PART_HP, type DamageState } from './damage';
import { plateThickness, type Face } from './geometry';
import { partSpec } from './optics';
import { isOpening, openingAt } from './partHit';
import { sponsonSlot, sponsonsOf, turretById } from './turrets';
import type { Design, Part, V3 } from './types';

/** The part of an MG spec the hit rules need. */
export interface MgBulletSpec {
  penetration: number;
}

/** Chance a bullet through a bunch or into a net takes it off. */
export const MG_KNOCK_CHANCE = 0.15;
export const SLIT_DAMAGE = PART_HP / 25;
export const OPTIC_DAMAGE = PART_HP / 100;
export const TRACK_CHIP = HP.track / 500;

/**
 * What the bullet struck. `solid`: 'hull', a turret id, a sponson slot, 'track:left' / 'track:right', or
 * 'foliage' (a bunch it passed through, `part` its id). `part` names a standing part the bullet hit (its
 * `solid` is then the body it stands on). `point` and `dir` are in the frame of the solid struck; `face` is
 * the plate met, if any.
 */
export interface MgStrikeIn {
  point: V3;
  dir: V3;
  solid: string;
  part?: string;
  face?: Face;
}

export interface MgResult {
  bounced: boolean;
  partId?: string;
  partDamage: number;
  knocked: string[];
  trackChip?: 'left' | 'right';
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const hullBody = (body: string): boolean => body === 'hull' || body === 'upper';

/** The hp an MG bullet takes off a fitted part it reaches, given whether hatches are open. */
export function softSpotDamage(p: Part, open: boolean): number {
  // A slit has no cover (no open state): always exposed. A visor is covered by its plate until opened.
  if (isOpening(p)) return !partSpec(p).open || open ? SLIT_DAMAGE : 0;
  if (open && partSpec(p).open) return SLIT_DAMAGE;
  if (p.kind === 'driver') return p.type === 'periscope' ? OPTIC_DAMAGE : 0;
  if (p.kind === 'sight') return p.type === 'armored' ? 0 : OPTIC_DAMAGE;
  if (p.type === 'periscope') return OPTIC_DAMAGE;
  return p.type === 'ring' ? SLIT_DAMAGE : 0;
}

/** Plate thickness met (mm). */
function plate(d: Design, hit: MgStrikeIn): number {
  const sponson = sponsonsOf(d).find((s) => sponsonSlot(s.side) === hit.solid);
  if (sponson) return sponson.armor;
  const armor = hit.solid === 'hull' ? d.hull.armor : turretById(d, hit.solid)?.armor;
  if (!armor) return Infinity;
  if (hit.face) return plateThickness(armor, hit.face.cls);
  return Math.min(armor.front, armor.side, armor.rear, armor.top);
}

/**
 * Resolves one bullet. Armor is never penetrated unless the spec beats the plate (it cannot, for any
 * legal gun); soft spots take the damage; bunches and nets may be knocked off. The beam, internals and
 * guns take nothing. Does not change `state`: see applyMgResult.
 */
export function resolveMgHit(design: Design, state: DamageState, hit: MgStrikeIn, spec: MgBulletSpec, rng: () => number): MgResult {
  const out: MgResult = { bounced: true, partDamage: 0, knocked: [] };
  if (hit.solid === 'foliage') {
    const f = design.foliage.find((x) => x.id === hit.part);
    if (f && !state.knocked.includes(f.id) && rng() < MG_KNOCK_CHANCE) out.knocked.push(f.id);
    return out;
  }
  if (hit.solid === 'track:left' || hit.solid === 'track:right') {
    out.trackChip = hit.solid === 'track:left' ? 'left' : 'right';
    return out;
  }
  const sponson = sponsonsOf(design).some((s) => sponsonSlot(s.side) === hit.solid);
  const turret = turretById(design, hit.solid);
  if (hit.solid !== 'hull' && !sponson && !turret) return out;
  // A bullet that stands on a part, or reaches a flush opening.
  let part = hit.part ? design.parts.find((p) => p.id === hit.part) : undefined;
  if (!part && hit.face && !sponson) {
    part = openingAt(design.parts.filter((p) => (turret ? p.mount.body === hit.solid : hullBody(p.mount.body))), hit.point, hit.face.normal);
  }
  if (part) {
    out.partId = part.id;
    out.partDamage = softSpotDamage(part, state.open);
  } else {
    const cos = hit.face ? Math.abs(dot(hit.face.normal, hit.dir)) / (Math.hypot(...hit.dir) || 1) : 1;
    out.bounced = !(cos > 1e-6 && spec.penetration >= plate(design, hit) / cos);
  }
  // A strike on a body can take its net.
  const netPart: NetPart = turret ? 'turret' : 'hull';
  if (netParts(coverLeft(design, state.knocked).nets).includes(netPart) && rng() < MG_KNOCK_CHANCE) out.knocked.push(netId(netPart));
  return out;
}

/** Applies a result to the tank's damage state. The beam is never knocked off. */
export function applyMgResult(state: DamageState, res: MgResult): void {
  if (res.partId && res.partDamage > 0) state.parts[res.partId] = Math.max(0, (state.parts[res.partId] ?? 0) - res.partDamage);
  if (res.trackChip) state.tracks[res.trackChip] = Math.max(0, state.tracks[res.trackChip] - TRACK_CHIP);
  for (const k of res.knocked) if (k !== BEAM_ID && !state.knocked.includes(k)) state.knocked.push(k);
}
