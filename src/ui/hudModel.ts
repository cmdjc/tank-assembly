import { HP, PART_HP, type DamageState } from '../tank/damage';
import { gunKey, turretsOf } from '../tank/turrets';
import { partLabel } from '../tank/partHit';
import { fuelSpec } from '../tank/parts';
import type { Design, Part, SmokeType } from '../tank/types';

export type CompState = 'ok' | 'damaged' | 'destroyed';

export type PartRowId = 'viewport' | 'cupola' | 'turretSight' | 'casemateSight';

export interface CompRow {
  id: 'engine' | 'fuel' | 'ammo' | 'leftTrack' | 'rightTrack' | 'turretGun' | 'casemateGun' | PartRowId;
  label: string;
  state: CompState;
  /** Remaining hp over full hp, 0..1. */
  fraction: number;
  /** Extra text, e.g. "120 L (80%)". */
  detail: string;
}

const stateOf = (fraction: number): CompState => (fraction <= 0 ? 'destroyed' : fraction < 1 - 1e-9 ? 'damaged' : 'ok');

/** Worst hp fraction over the internals of one kind (1 when there are none). */
function worst(d: Design, s: DamageState, kind: 'engine' | 'fuel' | 'ammo'): number {
  const hps = d.internals.filter((i) => i.kind === kind).map((i) => Math.max(0, s.internals[i.id] ?? 0) / HP[kind]);
  return hps.length ? Math.min(...hps) : 1;
}

const partRowId = (p: Part): PartRowId => (p.kind === 'driver' ? 'viewport' : p.kind === 'cupola' ? 'cupola' : `${gunKey(p.gun)}Sight`);
const PART_ROWS: PartRowId[] = ['viewport', 'cupola', 'turretSight', 'casemateSight'];

/** Per-component status of one tank, in HUD order. Pure. */
export function componentRows(d: Design, s: DamageState): CompRow[] {
  const rows: CompRow[] = [];
  const row = (id: CompRow['id'], label: string, fraction: number, detail = '', state = stateOf(fraction)): void => {
    rows.push({ id, label, state, fraction: Math.max(0, Math.min(1, fraction)), detail });
  };
  row('engine', 'Engine', worst(d, s, 'engine'));

  const capacity = d.internals.reduce((sum, i) => sum + (i.kind === 'fuel' ? fuelSpec(i).litres : 0), 0);
  const litres = Math.max(0, s.fuel);
  const pct = capacity > 0 ? Math.round((litres / capacity) * 100) : 0;
  const fuelFraction = worst(d, s, 'fuel');
  // A holed tank is at least damaged even though its hp may be full.
  const fuelState = stateOf(fuelFraction);
  row('fuel', 'Fuel', fuelFraction, `${litres.toFixed(0)} L (${pct}%)`, fuelState === 'ok' && s.leaks.length > 0 ? 'damaged' : fuelState);

  const rounds = Math.max(0, Math.floor(s.ammo));
  row('ammo', 'Ammo', s.exploded ? 0 : worst(d, s, 'ammo'), `${rounds} rounds`);
  row('leftTrack', 'Left track', s.tracks.left / HP.track);
  row('rightTrack', 'Right track', s.tracks.right / HP.track);
  if (turretsOf(d)[0]) row('turretGun', 'Turret gun', s.guns.turret / HP.gun);
  if (d.casemate) row('casemateGun', 'Hull gun', s.guns.casemate / HP.gun);
  for (const id of PART_ROWS) {
    const part = d.parts.find((p) => partRowId(p) === id);
    if (part) row(id, partLabel(d, part), (s.parts[part.id] ?? 0) / PART_HP);
  }
  return rows;
}

/** The HUD's line about the smoke launchers; '' without any. */
export function smokeStatus(type: SmokeType, left: number, cooldown: number): string {
  if (type === 'none') return '';
  if (left < 1) return 'Smoke: used up';
  const salvos = `Smoke: ${left} ${left === 1 ? 'salvo' : 'salvos'}`;
  return cooldown > 0 ? `${salvos}, ready in ${Math.ceil(cooldown)} s` : `${salvos} (G)`;
}

/** Mean component fraction, 0..1 (what is left of the tank's driving and fighting parts; optics aside). */
export function healthFraction(d: Design, s: DamageState): number {
  const rows = componentRows(d, s).filter((r) => !(PART_ROWS as string[]).includes(r.id));
  return rows.reduce((sum, r) => sum + r.fraction, 0) / rows.length;
}

