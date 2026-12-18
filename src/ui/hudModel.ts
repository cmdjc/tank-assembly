import { GUN, slotConfig, type HitEvent } from '../sim/combat';
import { HEARD_STALE, type Contact } from '../sim/world';
import type { NoiseLabel } from '../tank/noise';
import { HP, PART_HP, type DamageState, type TankStatus } from '../tank/damage';
import { bowSlot, isBowSlot, isMgSlot, isSponsonSlot, isTurretSlot, mgGunsOf, parseCoaxSlot, parseCupolaSlot, sponsonSlot, sponsonsOf, turretsOf } from '../tank/turrets';
import { partLabel } from '../tank/partHit';
import { fuelSpec, gunSpec, isMg, mgSpec } from '../tank/parts';
import type { DecoyType, Design, GunSlot, Part, SmokeType, V3 } from '../tank/types';

export type CompState = 'ok' | 'damaged' | 'destroyed';

export type PartRowId = 'viewport' | 'cupola' | 'turretSight' | 'casemateSight' | `turretSight:${string}` | `mgSight:${string}`;

export interface CompRow {
  id: 'engine' | 'fuel' | 'ammo' | 'leftTrack' | 'rightTrack' | 'turretGun' | 'casemateGun' | `turretGun:${string}` | `sponsonGun:${'left' | 'right'}` | 'mgAmmo' | `mg:${string}` | PartRowId;
  label: string;
  state: CompState;
  /** Remaining hp over full hp, 0..1. */
  fraction: number;
  /** Extra text, e.g. "120 L (80%)". */
  detail: string;
}

const stateOf = (fraction: number): CompState => (fraction <= 0 ? 'destroyed' : fraction < 1 - 1e-9 ? 'damaged' : 'ok');

/** Worst hp fraction over the internals of one kind (1 when there are none). */
function worst(d: Design, s: DamageState, kind: 'engine' | 'fuel' | 'ammo' | 'mgbox'): number {
  const hps = d.internals.filter((i) => i.kind === kind).map((i) => Math.max(0, s.internals[i.id] ?? 0) / HP[kind]);
  return hps.length ? Math.min(...hps) : 1;
}

// The damage record behind a gun: hit points by slot (a turret id or 'casemate').
const gunHp = (s: DamageState, slot: GunSlot): number => s.guns[slot] ?? 0;

/** True when the gun in `slot` is still whole (ammo and a wrecked tank aside). */
export const gunWorks = (s: DamageState, slot: GunSlot): boolean => gunHp(s, slot) > 0;

/** True when the gun in `slot` can fire now, by the tank's status. */
export const canFireSlot = (st: Pick<TankStatus, 'canFire'>, slot: GunSlot): boolean => (st.canFire[slot] ?? false);

/** The machine guns with a slot of their own: the bow gun, the cupola guns, the coaxes. */
const ownMgSlots = (d: Design): GunSlot[] => mgGunsOf(d).map((m) => m.slot).filter(isMgSlot);

/** Every gun of a design: the turret guns in turret order, then the hull gun, then the sponson guns, then the bow, cupola and coax MGs. */
export const gunSlots = (d: Design): GunSlot[] => [
  ...turretsOf(d).map((t) => t.id),
  ...(d.casemate ? ['casemate'] : []),
  ...sponsonsOf(d).map((s) => sponsonSlot(s.side)),
  ...ownMgSlots(d),
];

/** True when the gun in `slot` is a machine gun. */
export const isMgGun = (d: Design, slot: GunSlot): boolean => {
  const gun = slotConfig(d, slot);
  return !!gun && isMg(gun);
};

/** What the gun in `slot` fires at, m/s: bullet speed for an MG, shell speed for a cannon; null for an unknown slot. */
export function ringSpeed(d: Design, slot: GunSlot): number | null {
  const gun = slotConfig(d, slot);
  if (!gun) return null;
  return isMg(gun) ? mgSpec(gun).bulletSpeed : gunSpec(gun).shellSpeed;
}

/** Seconds from one shot of the gun in `slot` to the next (0 for an unknown slot). */
export function reloadOf(d: Design, slot: GunSlot): number {
  const gun = slotConfig(d, slot);
  if (!gun) return 0;
  return isMg(gun) ? 1 / mgSpec(gun).rate : gunSpec(gun).reload;
}

const several = (d: Design): boolean => turretsOf(d).length > 1;

/** "Left sponson" or "Right sponson". */
const sponsonName = (slot: GunSlot): string => (slot === sponsonSlot('left') ? 'Left sponson' : 'Right sponson');

/** "Bow MG", "Cupola MG", "Coax MG (t1)", "Left sponson MG", "Hull MG", "Turret MG (t1)". */
function mgName(slot: GunSlot): string {
  if (isBowSlot(slot)) return 'Bow MG';
  if (parseCupolaSlot(slot) !== null) return 'Cupola MG';
  const coax = parseCoaxSlot(slot);
  if (coax !== null) return `Coax MG (${coax})`;
  if (isSponsonSlot(slot)) return `${sponsonName(slot)} MG`;
  return slot === 'casemate' ? 'Hull MG' : `Turret MG (${slot})`;
}

/** True for a machine gun that cannot reach the aim point: it holds fire and shows no landing ring. */
export const mgOutOfArc = (d: Design, g: { slot: GunSlot; bears: boolean }): boolean => !g.bears && isMgGun(d, g.slot);

/** The HUD's line for one gun: its name, the gun type when known, and ready / reload time / out of arc / out of action. */
export function gunStatusText(g: { label: string; typeLabel?: string; reload: number; usable: boolean; outOfArc?: boolean }): string {
  const name = g.typeLabel ? `${g.label} (${g.typeLabel})` : g.label;
  return `${name}: ${!g.usable ? 'OUT OF ACTION' : g.outOfArc ? 'OUT OF ARC' : g.reload <= 0 ? 'READY' : `${g.reload.toFixed(1)} s`}`;
}

/** The HUD's name of a gun: "Turret gun" and "Hull gun", with the turret's id when there are several turrets. */
export const gunLabel = (d: Design, slot: GunSlot): string =>
  isMgGun(d, slot)
    ? mgName(slot)
    : isSponsonSlot(slot) ? sponsonName(slot) + ' gun' : !isTurretSlot(slot) ? 'Hull gun' : several(d) ? `Turret ${slot} gun` : 'Turret gun';

/** The landing ring colour of the sponson guns. */
export const SPONSON_RING = 0x60e0a0;
/** The landing ring colour of every machine gun. */
export const MG_RING = 0xffe040;
/** How large a gun's landing ring is, against a cannon's: machine guns have small ones. */
export const ringScale = (d: Design, slot: GunSlot): number => (isMgGun(d, slot) ? 0.6 : 1);
const RING_COLOURS = [0xffa030, 0xff5a8a, 0xb070ff, 0xc8e040];
/** The colour of a gun's landing ring: blue for the hull gun, one of a set for each turret. */
export function ringColor(d: Design, slot: GunSlot): number {
  if (isMgGun(d, slot)) return MG_RING;
  if (isSponsonSlot(slot)) return SPONSON_RING;
  if (!isTurretSlot(slot)) return 0x40d0ff;
  return RING_COLOURS[Math.max(0, turretsOf(d).findIndex((t) => t.id === slot)) % RING_COLOURS.length];
}

/** What the left click fires: every turret gun at once, or the hull gun on a tank without a turret. */
export const leftClickFires = (d: Design): 'turrets' | 'casemate' => (turretsOf(d)[0] ? 'turrets' : 'casemate');

/** The limit message for a gun laid at the end of its travel; '' when none is.  `allTurrets` checks every turret gun, not only the selected one. */
export function aimLimit(
  d: Design,
  guns: readonly { slot: GunSlot; pitch: number; yaw: number; disabled: boolean }[],
  selected: GunSlot,
  allTurrets: boolean,
): string {
  const named = several(d);
  const checked = guns.filter((g) => g.slot === selected || (allTurrets && isTurretSlot(selected) && isTurretSlot(g.slot)));
  // The selected gun first, so that its message wins.
  checked.sort((a, b) => Number(b.slot === selected) - Number(a.slot === selected));
  for (const g of checked) {
    if (g.disabled) continue;
    // A coax lies where its turret's gun does: that gun reports the limit.
    if (parseCoaxSlot(g.slot) !== null) continue;
    const cupola = parseCupolaSlot(g.slot) !== null;
    const [lo, hi] = cupola ? [GUN.CUPOLA_ELEV_MIN, GUN.CUPOLA_ELEV_MAX] : [GUN.ELEV_MIN, GUN.ELEV_MAX];
    const sideLimit = cupola ? false : isBowSlot(g.slot) ? Math.abs(g.yaw) >= GUN.BOW_ARC - 1e-6 : g.slot === 'casemate' ? Math.abs(g.yaw) >= GUN.CASEMATE_ARC : isSponsonSlot(g.slot) && Math.abs(g.yaw - sponsonRestYaw(g.slot)) >= GUN.SPONSON_ARC - 1e-6;
    const text = g.pitch <= lo ? 'Lower aim limit' : g.pitch >= hi ? 'Upper aim limit' : sideLimit ? 'Side aim limit' : '';
    if (!text) continue;
    if (isMgGun(d, g.slot)) return `${gunLabel(d, g.slot)}: ${text.toLowerCase()}`;
    if (isSponsonSlot(g.slot)) return `${sponsonName(g.slot)}: ${text.toLowerCase()}`;
    return named && isTurretSlot(g.slot) ? `Turret ${g.slot}: ${text.toLowerCase()}` : text;
  }
  return '';
}

/** The yaw a sponson gun rests at, relative to the hull. */
const sponsonRestYaw = (slot: GunSlot): number => (slot === sponsonSlot('left') ? Math.PI / 2 : -Math.PI / 2);

const SIGHT_ROW = (d: Design, slot: GunSlot): PartRowId => (isMgSlot(slot) ? `mgSight:${slot}` : !isTurretSlot(slot) ? 'casemateSight' : slot === turretsOf(d)[0]?.id ? 'turretSight' : `turretSight:${slot}`);
const gunRow = (d: Design, slot: GunSlot): CompRow['id'] => (isMgSlot(slot) ? `mg:${slot}` : isSponsonSlot(slot) ? `sponsonGun:${slot === sponsonSlot('left') ? 'left' : 'right'}` : !isTurretSlot(slot) ? 'casemateGun' : slot === turretsOf(d)[0]?.id ? 'turretGun' : `turretGun:${slot}`);
const isOptic = (id: string): boolean => id === 'viewport' || id === 'cupola' || id.includes('Sight');

/** Per-component status of one tank, in HUD order. Pure. */
/** The name of a sight: by gun when several guns have one, with the turret's id when there are several turrets. */
export function sightLabel(d: Design, p: Part): string {
  if (p.kind === 'sight' && several(d)) return isTurretSlot(p.gun) ? `Turret ${p.gun} sight` : 'Hull sight';
  return partLabel(d, p);
}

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
  // An all-MG tank carries no shells, so it has no shell row.
  if (d.internals.some((i) => i.kind === 'ammo')) row('ammo', 'Ammo', s.exploded ? 0 : worst(d, s, 'ammo'), `${rounds} rounds`);
  if (mgGunsOf(d).length || d.internals.some((i) => i.kind === 'mgbox')) {
    const left = Math.max(0, Math.floor(s.mgAmmo));
    row('mgAmmo', 'MG rounds', left < 1 || s.exploded ? 0 : worst(d, s, 'mgbox'), `${left}`);
  }
  row('leftTrack', 'Left track', s.tracks.left / HP.track);
  row('rightTrack', 'Right track', s.tracks.right / HP.track);
  for (const slot of gunSlots(d)) row(gunRow(d, slot), gunLabel(d, slot), gunHp(s, slot) / HP.gun);
  for (const kind of ['driver', 'cupola'] as const) {
    const part = d.parts.find((p) => p.kind === kind);
    if (part) row(kind === 'driver' ? 'viewport' : 'cupola', partLabel(d, part), (s.parts[part.id] ?? 0) / PART_HP);
  }
  for (const slot of gunSlots(d)) {
    const part = d.parts.find((p) => p.kind === 'sight' && p.gun === slot);
    if (part) row(SIGHT_ROW(d, slot), sightLabel(d, part), (s.parts[part.id] ?? 0) / PART_HP);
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
  const rows = componentRows(d, s).filter((r) => !isOptic(r.id));
  return rows.reduce((sum, r) => sum + r.fraction, 0) / rows.length;
}


/** True when the design carries any machine gun. */
export const hasMgs = (d: Design): boolean => mgGunsOf(d).length > 0;

/** The HUD's noise row: how loud the player's tank is, and whether it is sneaking. */
export const noiseRow = (label: NoiseLabel, sneaking: boolean): string => `Noise: ${label}${sneaking ? ' (sneaking)' : ''}`;

/** The HUD's line about the decoys; '' without any fitted. */
export function decoyStatus(type: DecoyType, left: number, cooldown: number): string {
  if (type === 'none') return '';
  if (left < 1) return 'Decoy: used up';
  return cooldown > 0 ? `Decoy: ${left} left, ready in ${Math.ceil(cooldown)} s` : `Decoy: ${left} left (X)`;
}

/** Where to mark enemies that are only heard or lured (never seen now): the sim's fuzzed position, while the contact is recent. */
export function heardMarkers(contacts: readonly Readonly<Contact>[], visibleUids: ReadonlySet<string>, time: number): { uid: string; pos: V3 }[] {
  return contacts
    .filter((c) => !c.visible && !visibleUids.has(c.uid) && (c.heard || c.lure) && time - c.lastSeen < HEARD_STALE)
    .map((c) => ({ uid: c.uid, pos: c.lastPos }));
}

/** The feed line for a shell hit that was the player's own ambush shot; '' otherwise. */
export const ambushMessage = (e: Pick<HitEvent, 'shooter' | 'ambush'>, playerUid: string): string => (e.ambush && e.shooter === playerUid ? 'Ambush! x1.5' : '');

/** The HUD's line about the blanket; '' without one fitted. */
export function blanketStatus(state: 'off' | 'deploying' | 'on' | 'lost', hasBlanket: boolean): string {
  if (!hasBlanket) return '';
  if (state === 'deploying') return 'Blanket: throwing (stand still)';
  if (state === 'on') return 'Blanket: hidden';
  if (state === 'lost') return 'Blanket: destroyed';
  return 'Blanket: ready (B)';
}

/** The controls line of the HUD and the pause menu; F (hold) is listed only for a tank with machine guns, X only with a decoy. */
export const controlsHelp = (mgs: boolean, decoy = false, blanket = false): string =>
  `W/S drive  A/D steer  Mouse aim  Left click turret gun  Right click / Space hull gun${mgs ? '  F (hold) machine guns' : ''}  1-4 views  H hatches  G smoke  C sneak${decoy ? '  X decoy' : ''}${blanket ? '  B blanket' : ''}  V wipe  Z / wheel zoom  Esc pause`;
