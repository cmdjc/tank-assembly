import { getPart } from '../parts/catalog';
import type { PartDef, PlacedPart, TankDesign } from '../parts/types';
import { cellsOf } from './design';

/** Both maps are keyed by PlacedPart.uid. */
export interface TankState {
  hp: Record<string, number>;
  destroyed: Set<string>;
}

export interface Capabilities {
  alive: boolean;
  leftTrack: boolean;
  rightTrack: boolean;
  canDrive: boolean;
  canAim: boolean;
  canFire: boolean;
  powerFraction: number;
}

export function createTankState(d: TankDesign): TankState {
  const hp: Record<string, number> = {};
  for (const p of d.parts) {
    const def = getPart(p.defId);
    if (def) hp[p.uid] = def.hp;
  }
  return { hp, destroyed: new Set() };
}

export function applyDamage(
  s: TankState,
  _d: TankDesign,
  uid: string,
  amount: number,
): { destroyedNow: boolean } {
  if (!Object.prototype.hasOwnProperty.call(s.hp, uid)) return { destroyedNow: false };
  if (s.destroyed.has(uid)) return { destroyedNow: false };
  if (!(amount > 0)) return { destroyedNow: false }; // negative, zero, NaN
  s.hp[uid] = Math.max(0, s.hp[uid] - amount);
  if (s.hp[uid] <= 0) {
    s.destroyed.add(uid);
    return { destroyedNow: true };
  }
  return { destroyedNow: false };
}

function centerX(p: PlacedPart): number {
  const xs = cellsOf(p).map((c) => c[0]);
  return (Math.min(...xs) + Math.max(...xs) + 1) / 2;
}

export function capabilities(s: TankState, d: TankDesign): Capabilities {
  const ks: { part: PlacedPart; def: PartDef }[] = [];
  for (const part of d.parts) {
    const def = getPart(part.defId);
    if (def) ks.push({ part, def });
  }
  const ofKind = (kind: PartDef['kind']) => ks.filter((k) => k.def.kind === kind);
  const up = (k: { part: PlacedPart }) => !s.destroyed.has(k.part.uid);

  const hulls = ofKind('hull');
  const hull = hulls.length ? hulls[0] : undefined;
  const engines = ofKind('engine');
  const liveEngines = engines.filter(up);
  const alive = !!hull && up(hull) && liveEngines.length > 0;

  let leftTrack = false;
  let rightTrack = false;
  if (hull) {
    const hc = centerX(hull.part);
    for (const t of ofKind('track').filter(up)) {
      const x = centerX(t.part);
      if (x < hc) leftTrack = true;
      else if (x > hc) rightTrack = true;
    }
  }
  const anyTrack = ofKind('track').some(up);

  const canAim = alive && ofKind('turretRing').some(up);
  const canFire = canAim && ofKind('gun').some(up);
  const canDrive = alive && anyTrack;

  const total = engines.reduce((a, k) => a + (k.def.power ?? 0), 0);
  const live = liveEngines.reduce((a, k) => a + (k.def.power ?? 0), 0);
  const powerFraction = total > 0 ? live / total : 0;

  return { alive, leftTrack, rightTrack, canDrive, canAim, canFire, powerFraction };
}
