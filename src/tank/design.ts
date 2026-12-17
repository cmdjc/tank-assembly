import {
  bounds,
  boundsOf,
  contains,
  hullSolids,
  lowerSolid,
  overlapping,
  plateThickness,
  raySolids,
  SPONSON_HALF_HEIGHT,
  SPONSON_HALF_LENGTH,
  sponsonSolid,
  topOfSolids,
  turretSolidById,
  upperSolid,
  type Solid,
} from './geometry';
import { ADAPTIVE_PAINT_COST, DECOY_SPECS, foliageSpec, MAX_FOLIAGE, MAX_PAINT_COLORS, MUFFLER_SPECS, NET_SPECS, netParts, SKIRT_SPEED_FACTOR, SMOKE_SPECS, STEALTH_GEAR } from './camo';
import { hasGun, onSurface, partName } from './mounting';
import { coaxSlot, cupolaSlot, bowSlot, isReservedTurretId, isTurretBody, isTurretSlot, parentChain, sponsonSlot, sponsonsOf, turretById, turretSlot, turretsOf } from './turrets';
import { partSpec } from './optics';
import { endsFit, runningLayout, trackCircles, trackExtra, trackLoop, TRACK_GAP, TRACK_THICKNESS, wrapLoop, wrapTrackLength } from './running';
import { GUN_TYPES, ammoSpec, engineSpec, fuelSpec, gunRanges, gunSpec, isMg, mgBoxSpec, mgSpec, size } from './parts';
import { LIMITS, MAX_TURRETS, type Armor, type Cheek, type Design, type Gun, type GunSlot, type Internal, type Mountable, type Part, type Running, type Shape, type Sponson, type V3 } from './types';

const STEEL = 7850; // kg/m3
const EPS = 1e-6;
const STYLE: Record<Running['wheelStyle'], { mass: number; speed: number }> = {
  large: { mass: 1, speed: 14 },
  bogie: { mass: 0.7, speed: 9 },
  interleaved: { mass: 1.6, speed: 11 },
};

export type { GunSlot };

export interface Stats {
  mass: number;
  cost: number;
  /** kW. */
  power: number;
  /** kW per kg. */
  powerToWeight: number;
  /** m/s. */
  topSpeed: number;
  grip: number;
  /** Litres. */
  fuel: number;
  /** Metres. */
  range: number;
  /** Rounds. */
  ammo: number;
  /** Machine gun rounds in all ammunition boxes. */
  mgRounds: number;
  /** Weakest effective hull plate in mm against a level shot; 0 if there is no such plate. */
  armor: { front: number; side: number; rear: number };
  guns: { slot: GunSlot; penetration: number; reload: number; damage: number }[];
  /** rad/s of the slowest turret; 0 without a turret. */
  turretTurnRate: number;
  /** rad/s per turret id. */
  turretTurnRates: Record<string, number>;
}

/** Penetration, reload, damage and mass of a cannon or a machine gun (reload is 1 / rate). */
function gunFigures(g: Gun): { penetration: number; reload: number; damage: number; mass: number; cost: number } {
  if (!isMg(g)) return gunSpec(g);
  const s = mgSpec(g);
  return { penetration: s.penetration, reload: 1 / s.rate, damage: s.damage, mass: s.mass, cost: 1 };
}

function gunsOf(d: Design): { slot: GunSlot; gun: Gun }[] {
  return [
    ...turretsOf(d).map((t) => ({ slot: turretSlot(t.id), gun: t.gun })),
    ...(d.casemate ? [{ slot: 'casemate' as const, gun: d.casemate.gun }] : []),
    ...sponsonsOf(d).map((s) => ({ slot: sponsonSlot(s.side), gun: s.gun })),
    ...turretsOf(d).flatMap((t) => (t.coax ? [{ slot: coaxSlot(t.id), gun: t.coax }] : [])),
    ...(d.bowGun ? [{ slot: bowSlot, gun: d.bowGun.gun }] : []),
    ...d.parts.flatMap((p) => (p.kind === 'cupola' && p.mg ? [{ slot: cupolaSlot(p.id), gun: p.mg }] : [])),
  ];
}

export function maxCaliber(d: Design): number {
  return Math.max(0, ...gunsOf(d).filter((g) => !isMg(g.gun)).map((g) => size(g.gun.caliber)));
}

/** The biggest round carried: caliber times the gun type's round size. Racks are sized by it. */
export function maxRoundSize(d: Design): number {
  return Math.max(0, ...gunsOf(d).filter((g) => !isMg(g.gun)).map((g) => size(g.gun.caliber) * gunSpec(g.gun).round));
}

/** AABB of the internal's cylinder, in the frame of its mount (turret-mounted: turret local). */
export function internalBox(i: Internal, d: Design): { min: V3; max: V3 } {
  const { length, radius } =
    i.kind === 'engine' ? engineSpec(i) : i.kind === 'ammo' ? ammoSpec(i, maxRoundSize(d)) : i.kind === 'mgbox' ? mgBoxSpec(i) : i;
  const half: V3 = i.axis === 'x' ? [length / 2, radius, radius] : [radius, radius, length / 2];
  return {
    min: [i.pos[0] - half[0], i.pos[1] - half[1], i.pos[2] - half[2]],
    max: [i.pos[0] + half[0], i.pos[1] + half[1], i.pos[2] + half[2]],
  };
}

/** Hull deck height under the turret ring; null without a turret or deck. */
export function deckY(d: Design): number | null {
  const turret = turretsOf(d)[0];
  if (!turret) return null;
  const top = topOfSolids(hullSolids(d), turret.ringZ, turret.ringX);
  return top && Number.isFinite(top.y) ? top.y : null;
}

export function turretPivot(d: Design): V3 | null {
  const y = deckY(d);
  return y === null ? null : [turretsOf(d)[0].ringX, y, turretsOf(d)[0].ringZ];
}

function armorMass(s: Solid | null, armor: Armor): number {
  if (!s) return 0;
  return s.faces.reduce(
    (sum, f) => sum + f.area * (size(plateThickness(armor, f.cls)) / 1000) * STEEL,
    0,
  );
}

/** Plate mass of a sponson box; the face against the hull is not plated. */
function sponsonArmorMass(d: Design, s: Sponson): number {
  const out = s.side === 'left' ? 1 : -1;
  return sponsonSolid(d, s).faces
    .filter((f) => f.normal[0] * out > -0.5)
    .reduce((sum, f) => sum + f.area * (size(s.armor) / 1000) * STEEL, 0);
}

function effectiveArmor(solids: Solid[], armor: Armor): Stats['armor'] {
  const weakest = (cls: 'front' | 'side' | 'rear', axis: 0 | 2): number => {
    // A cheek is met both from ahead and from the side.
    const plates = solids
      .flatMap((s) => s.faces)
      .filter((f) => f.cls === cls || (f.cls === 'cheek' && cls !== 'rear' && Math.abs(f.normal[axis]) > 1e-3))
      .map((f) => size(plateThickness(armor, f.cls)) / Math.abs(f.normal[axis]));
    return plates.length ? Math.min(...plates) : 0;
  };
  return { front: weakest('front', 2), side: weakest('side', 0), rear: weakest('rear', 2) };
}

function hullLength(d: Design): number {
  const z = [...d.hull.shape, ...(d.hull.upper ?? [])].map((p) => p.z).filter(Number.isFinite);
  return z.length ? size(Math.max(...z) - Math.min(...z)) : 0;
}

/** Turn rate of a turret from its own load plus the turrets it carries; heavier is slower. */
function turnRate(d: Design, id: string, ownKg: (id: string) => number): number {
  const load = turretsOf(d)
    .filter((t) => parentChain(d, t.id).some((a) => a.id === id))
    .reduce((sum, t) => sum + ownKg(t.id), 0);
  return Math.min(Math.max(1400 / load, 0.3), 1.8);
}

/** rad/s of turret `id`; 0 for an unknown id. */
export function turretTurnRate(d: Design, id: string): number {
  return computeStats(d).turretTurnRates[id] ?? 0;
}

/** Finite for any design, valid or not. */
export function computeStats(d: Design): Stats {
  const solids = hullSolids(d);
  const upper = upperSolid(d);
  // The upper block's bottom sits inside the lower one.
  const hullArmorKg =
    armorMass(lowerSolid(d), d.hull.armor) +
    (upper ? armorMass({ ...upper, faces: upper.faces.filter((f) => f.cls !== 'bottom') }, d.hull.armor) : 0);
  const armorKg = new Map(turretsOf(d).map((t) => [t.id, armorMass(turretSolidById(d, t.id), t.armor)]));
  const turretArmorKg = [...armorKg.values()].reduce((a, b) => a + b, 0);

  const r = d.running;
  const style = STYLE[r.wheelStyle] ?? STYLE.large;
  const box = boundsOf(solids);
  const extra = box ? trackExtra(r, box.min, box.max) : 0;
  // A wrap track is a full loop round the hull on each side and has no road wheels, only small rollers.
  const wrapLength = r.style === 'wrap' ? wrapTrackLength(d.hull.shape) : 0;
  const runningKg =
    r.style === 'wrap'
      ? size(r.trackWidth) * (Number.isFinite(wrapLength) ? wrapLength : 0) * 2 * 250
      : size(r.wheelCount) * 2 * size(r.wheelRadius) ** 2 * 600 * style.mass +
        size(r.trackWidth) * Math.max(hullLength(d) + (Number.isFinite(extra) ? extra : 0), 0) * 2 * 250;

  const caliber = maxRoundSize(d);
  let internalKg = 0;
  const carried = new Map<string, number>(); // kg of internals, parts and nets on each turret
  const carry = (id: string, kg: number): void => void carried.set(id, (carried.get(id) ?? 0) + kg);
  let power = 0;
  let burn = 0;
  let fuel = 0;
  let ammo = 0;
  let mgRounds = 0;
  for (const i of d.internals) {
    let kg: number;
    if (i.kind === 'engine') {
      const e = engineSpec(i);
      power += e.power;
      burn += e.burn;
      kg = e.mass;
    } else if (i.kind === 'fuel') {
      const f = fuelSpec(i);
      fuel += f.litres;
      kg = f.mass;
    } else if (i.kind === 'mgbox') {
      mgRounds += size(i.rounds);
      kg = mgBoxSpec(i).mass;
    } else {
      ammo += size(i.rounds);
      kg = ammoSpec(i, caliber).mass;
    }
    internalKg += kg;
    if (i.mount !== 'hull') carry(i.mount, kg);
  }

  const sponsonArmorKg = sponsonsOf(d).reduce((sum, sp) => sum + sponsonArmorMass(d, sp), 0);
  const guns = gunsOf(d).map(({ slot, gun }) => ({ slot, ...gunFigures(gun) }));
  const gunKg = guns.reduce((sum, g) => sum + g.mass, 0);
  const gunCostKg = guns.reduce((sum, g) => sum + g.mass * g.cost, 0);
  let partKg = 0;
  let partCost = 0;
  for (const p of d.parts) {
    const spec = partSpec(p);
    partKg += spec.mass;
    partCost += spec.cost;
    if (isTurretBody(p.mount.body)) carry(p.mount.body, spec.mass);
  }
  for (const f of d.foliage) {
    const spec = foliageSpec(f);
    partKg += spec.mass;
    partCost += spec.cost;
    if (isTurretBody(f.mount.body)) carry(f.mount.body, spec.mass);
  }
  for (const net of netParts(d.nets)) {
    const spec = NET_SPECS[net];
    partKg += spec.mass;
    partCost += spec.cost;
    if (net === 'turret') for (const t of turretsOf(d)) carry(t.id, spec.mass); // a turret net covers every turret
  }
  // Launchers count with the hull, wherever they are drawn.
  partKg += SMOKE_SPECS[d.smoke].mass;
  partCost += SMOKE_SPECS[d.smoke].cost;
  if (d.beam) {
    partKg += BEAM.mass;
    partCost += BEAM.cost;
  }
  for (const [on, spec] of [
    [d.mud, STEALTH_GEAR.mud],
    [d.skirts, STEALTH_GEAR.skirts],
    [d.flashHider, STEALTH_GEAR.flashHider],
    [d.silencer, STEALTH_GEAR.silencer],
    [d.blanket, STEALTH_GEAR.blanket],
    [true, MUFFLER_SPECS[d.muffler ?? 'none']],
    [true, DECOY_SPECS[d.decoy ?? 'none']],
  ] as const) {
    if (!on) continue;
    partKg += spec.mass;
    partCost += spec.cost;
  }
  if (d.paint.pattern === 'adaptive') partCost += ADAPTIVE_PAINT_COST;
  const mass = hullArmorKg + turretArmorKg + sponsonArmorKg + runningKg + internalKg + gunKg + partKg;
  const netPower = power * MUFFLER_SPECS[d.muffler ?? 'none'].powerFactor; // the muffler costs power before speed is worked out
  const powerToWeight = mass > 0 ? netPower / mass : 0;
  const topSpeed = Math.min(80 * Math.sqrt(powerToWeight), style.speed) * (d.skirts ? SKIRT_SPEED_FACTOR : 1);
  const ownKg = (id: string): number => (armorKg.get(id) ?? 0) + (carried.get(id) ?? 0) + gunFigures(turretById(d, id)!.gun).mass + (turretById(d, id)!.coax ? gunFigures(turretById(d, id)!.coax!).mass : 0);
  const turretTurnRates = Object.fromEntries(turretsOf(d).map((t) => [t.id, turnRate(d, t.id, ownKg)]));
  const rates = Object.values(turretTurnRates);

  return {
    mass,
    cost: Math.round(
      0.1 * (hullArmorKg + turretArmorKg + sponsonArmorKg) + 5 * power + 2 * gunCostKg + 0.2 * runningKg + fuel + ammo * caliber * 0.05 + partCost,
    ),
    power: netPower,
    powerToWeight,
    topSpeed,
    grip: Math.min(1, 0.6 + 0.5 * size(r.trackWidth) + (r.wheelStyle === 'interleaved' ? 0.1 : 0)),
    fuel,
    range: burn > 0 ? (fuel / burn) * topSpeed : 0,
    ammo,
    mgRounds,
    armor: effectiveArmor(solids, d.hull.armor),
    guns: guns.map(({ slot, penetration, reload, damage }) => ({ slot, penetration, reload, damage })),
    turretTurnRate: rates.length ? Math.min(...rates) : 0,
    turretTurnRates,
  };
}

const INTERNAL_NAME: Record<Internal['kind'], string> = { engine: 'Engine', fuel: 'Fuel tank', ammo: 'Ammo rack', mgbox: 'Machine gun ammunition box' };
const nameOf = (i: Internal): string => `${INTERNAL_NAME[i.kind]} "${i.id}"`;

function checkLimit(errors: string[], what: string, value: number | undefined, key: string, whole = false): void {
  const [min, max] = LIMITS[key];
  if (value !== undefined && value >= min && value <= max && (!whole || Number.isInteger(value))) return;
  errors.push(`${what} must be ${whole ? 'a whole number ' : ''}between ${min} and ${max}.`);
}

function checkPlates(errors: string[], what: string, shape: Shape, armor: Armor, prefix: 'hull' | 'turret'): void {
  shape.forEach((p, i) => {
    checkLimit(errors, `${what} point ${i + 1} length position`, p.z, `${prefix}Z`);
    checkLimit(errors, `${what} point ${i + 1} height`, p.y, `${prefix}Y`);
    checkLimit(errors, `${what} point ${i + 1} half width`, p.w, `${prefix}W`);
  });
  for (const face of ['front', 'side', 'rear', 'top'] as const) {
    checkLimit(errors, `${what} ${face} armor`, armor[face], 'armor');
  }
}

/** The superstructure shares the hull's plates, so only hull and turret have a cheek thickness. */
function checkCheekArmor(errors: string[], what: string, armor: Armor): void {
  if (armor.cheek !== undefined) checkLimit(errors, `${what} cheek armor`, armor.cheek, 'armor');
}

function checkCheek(errors: string[], what: string, cheek: Cheek | undefined): void {
  if (!cheek) return;
  checkLimit(errors, `${what} cheek depth`, cheek.depth, 'cheekDepth');
  checkLimit(errors, `${what} cheek width`, cheek.width, 'cheekWidth');
}

function checkGun(errors: string[], what: string, g: Gun): void {
  checkLimit(errors, `${what} caliber`, g.caliber, isMg(g) ? 'mgCaliber' : 'caliber');
  checkLimit(errors, `${what} barrel length`, g.length, 'gunLength');
  checkLimit(errors, `${what} mantlet`, g.mantlet, 'mantlet');
  // A machine gun ignores `type`; a cannon's type has tighter ranges than the outer limits.
  if (isMg(g)) return;
  const known = g.type === undefined || Object.hasOwn(GUN_TYPES, g.type);
  const name = known ? (g.type ?? 'cannon') : 'cannon';
  const r = gunRanges(g.type);
  if (!known) errors.push(`${what} has an unknown gun type.`);
  if (!(g.caliber >= r.caliber[0] && g.caliber <= r.caliber[1])) errors.push(`${what} caliber must be ${r.caliber[0]} to ${r.caliber[1]} mm for a ${name}.`);
  if (!(g.length >= r.length[0] && g.length <= r.length[1])) errors.push(`${what} barrel length must be ${r.length[0]} to ${r.length[1]} calibers for a ${name}.`);
}

/** A gun that must be a machine gun (bow, coax, cupola): kind 'mg' and a caliber in range. */
function checkMgOnly(errors: string[], what: string, g: Gun): void {
  if (!isMg(g)) errors.push(`The ${what} must be a machine gun.`);
  else checkGun(errors, what, g);
}

/** The deck must be wide and level enough along the whole ring, and the ring must clear the cheeks. */
export function ringFits(hull: Solid[], z: number, radius: number, x = 0): boolean {
  // Cheeks are checked as circles below; the square test here is on the deck without them.
  const uncut = hull.map((s) => ({ ...s, faces: s.faces.filter((f) => f.cls !== 'cheek') }));
  const heights: number[] = [];
  const decks = new Set<Solid>();
  for (const at of [z - radius, z, z + radius]) {
    const top = topOfSolids(uncut, at, x);
    if (!top || !(top.halfWidth >= Math.abs(x) + radius - EPS)) return false;
    heights.push(top.y);
    decks.add(hull[uncut.findIndex((s) => topOfSolids([s], at, x)?.y === top.y)]);
  }
  for (const side of [x - radius, x + radius]) {
    const top = topOfSolids(uncut, z, side);
    if (!top) return false;
    heights.push(top.y);
  }
  const clear = [...decks].every((s) =>
    s.faces
      .filter((f) => f.cls === 'cheek')
      .every((f) => f.normal[0] * (x - f.verts[0][0]) + f.normal[2] * (z - f.verts[0][2]) <= -radius + EPS),
  );
  return clear && Math.max(...heights) - Math.min(...heights) <= 0.15 + EPS;
}

/** Corners and edge midpoints of the box must each lie in some solid. */
function insideSolids(s: Solid[], box: { min: V3; max: V3 }): boolean {
  const pick = (m: number, a: number): number => (m === 0 ? box.min[a] : m === 1 ? box.max[a] : (box.min[a] + box.max[a]) / 2);
  for (let i = 0; i < 27; i++) {
    const m = [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9)];
    if (m.filter((v) => v === 2).length >= 2) continue; // face centres and the centre are not checked
    const p: V3 = [pick(m[0], 0), pick(m[1], 1), pick(m[2], 2)];
    if (!s.some((solid) => contains(solid, p))) return false;
  }
  return true;
}

const overlaps = (a: { min: V3; max: V3 }, b: { min: V3; max: V3 }): boolean =>
  [0, 1, 2].every((i) => a.min[i] < b.max[i] - EPS && b.min[i] < a.max[i] - EPS);

/** True if the internal lies inside its mount and clear of the other internals in it. */
export function internalFits(d: Design, i: Internal, solids: Solid[] = hullSolids(d)): boolean {
  let inside = solids;
  if (i.mount !== 'hull') {
    const turret = turretSolidById(d, i.mount);
    if (!turret || (i.kind !== 'ammo' && i.kind !== 'mgbox')) return false;
    inside = [turret];
  }
  const box = internalBox(i, d);
  if (!inside.length || ![...box.min, ...box.max].every(Number.isFinite) || !insideSolids(inside, box)) return false;
  return !d.internals.some((o) => o.id !== i.id && o.mount === i.mount && overlaps(box, internalBox(o, d)));
}

/** Reports a part or bunch mounted on a turret the tank does not have. */
function missingTurret(errors: string[], d: Design, p: Mountable): boolean {
  if (!isTurretBody(p.mount.body) || turretById(d, p.mount.body)) return false;
  errors.push(`${partName(p)} is mounted on turret "${p.mount.body}", which is not a turret of this tank.`);
  return true;
}

/** One driver viewport, at most one cupola and one sight per gun, all on the armor. */
function checkParts(errors: string[], d: Design): void {
  const count = (kind: Part['kind']): number => d.parts.filter((p) => p.kind === kind).length;
  if (count('driver') !== 1) errors.push('The tank needs exactly one driver viewport.');
  if (count('cupola') > 1) errors.push('Only one commander cupola can be fitted.');
  const slots: [GunSlot, string][] = [...turretsOf(d).map((t): [GunSlot, string] => [turretSlot(t.id), turretsOf(d).length === 1 ? 'turret' : `turret "${t.id}"`]), ['casemate', 'hull']];
  for (const [slot, gun] of slots) {
    if (d.parts.filter((p) => p.kind === 'sight' && p.gun === slot).length > 1) {
      errors.push(`The ${gun} gun can have only one sight.`);
    }
  }
  const ids = new Set<string>();
  for (const p of d.parts) {
    if (ids.has(p.id)) errors.push(`Two parts share the id "${p.id}".`);
    ids.add(p.id);
    checkLimit(errors, `${partName(p)} size`, p.scale, 'partScale');
    if (p.kind === 'cupola' && p.mg) checkMgOnly(errors, `${partName(p)} machine gun`, p.mg);
    if (p.kind !== 'cupola' && (p as { mg?: Gun }).mg !== undefined) errors.push(`${partName(p)} cannot carry a machine gun; only a cupola can.`);
    if (p.kind === 'sight') {
      checkLimit(errors, `${partName(p)} magnification`, p.magnification, 'magnification');
      if (!hasGun(d, p.gun)) {
        errors.push(`${partName(p)} is fitted, but the tank has no ${isTurretSlot(p.gun) ? `turret "${p.gun}"` : 'hull'} gun.`);
        continue;
      }
    }
    if (missingTurret(errors, d, p)) continue;
    if (!onSurface(d, p)) errors.push(`${partName(p)} is not mounted on the armor.`);
  }
}

/** The unditching beam: kg, credits, and what is left of a stuck time while it is carried. */
export const BEAM = { mass: 250, cost: 40, stuckFactor: 0.5 } as const;

/** Paint, foliage and nets. Ids are shared with the fitted parts, so those are checked first. */
function checkCamo(errors: string[], d: Design): void {
  const { colors, scale } = d.paint;
  const colour = (c: number): boolean => Number.isInteger(c) && c >= 0 && c <= 0xffffff;
  if (colors.length < 1 || colors.length > MAX_PAINT_COLORS || !colors.every(colour)) {
    errors.push('Paint needs one to three colours.');
  }
  checkLimit(errors, 'Paint pattern size', scale, 'paintScale');
  if (d.foliage.length > MAX_FOLIAGE) errors.push(`At most ${MAX_FOLIAGE} bunches of foliage can be fitted.`);
  const ids = new Set(d.parts.map((p) => p.id));
  for (const f of d.foliage) {
    if (ids.has(f.id)) errors.push(`Two parts share the id "${f.id}".`);
    ids.add(f.id);
    checkLimit(errors, `${partName(f)} size`, f.scale, 'foliageScale');
    if (missingTurret(errors, d, f)) continue;
    if (!onSurface(d, f)) errors.push(`${partName(f)} is not mounted on the armor.`);
  }
  if (!turretsOf(d)[0] && netParts(d.nets).includes('turret')) errors.push('A turret net needs a turret.');
}

/** Plates, gun, ring and place of every turret; the turrets as a set. */
function checkTurrets(errors: string[], d: Design, hull: Solid[]): void {
  const turrets = turretsOf(d);
  const single = turrets.length === 1;
  if (turrets.length > MAX_TURRETS) errors.push(`A tank can have at most ${MAX_TURRETS} turrets, not ${turrets.length}.`);
  const seen = new Set<string>();
  for (const t of turrets) {
    if (seen.has(t.id)) errors.push(`Turret "${t.id}" shares its id with another turret.`);
    if (isReservedTurretId(t.id)) errors.push(`Turret id "${t.id}" is reserved for gun slots.`);
    seen.add(t.id);
  }
  const reported = new Set<string>();
  for (const t of turrets) {
    const label = single ? 'Turret' : `Turret "${t.id}"`;
    const solid = turretSolidById(d, t.id);
    if (!solid) errors.push(`${single ? 'The turret' : label} shape is not a solid with 4 to 8 corner points.`);
    checkPlates(errors, label, t.shape, t.armor, 'turret');
    checkCheekArmor(errors, label, t.armor);
    checkCheek(errors, label, t.cheek);
    checkGun(errors, `${label} gun`, t.gun);
    if (t.coax) checkMgOnly(errors, `${label} coaxial gun`, t.coax);
    checkLimit(errors, `${label} ring radius`, t.ringRadius, 'ringRadius');
    checkLimit(errors, `${label} ring x`, t.ringX, 'turretX');
    checkLimit(errors, `${label} heading`, t.mountYaw, 'mountYaw');
    if (solid) {
      const { min, max } = bounds(solid);
      if (!(t.gunY >= min[1] && t.gunY <= max[1])) errors.push(`${single ? 'The turret' : label} gun height must be within the turret.`);
    }
    const parent = t.parent === null ? null : turretById(d, t.parent);
    if (t.parent !== null && !parent) {
      errors.push(`Turret "${t.id}" stands on "${t.parent}", which is not a turret of this tank.`);
    } else if (t.parent !== null && !parentChain(d, t.id).some((a) => a.parent === null)) {
      if (!reported.has(t.id)) {
        const loop = parentChain(d, t.id).map((a) => a.id);
        loop.forEach((id) => reported.add(id));
        errors.push(`Turret "${t.id}" is part of a parent cycle (${loop.join(' > ')}).`);
      }
    } else if (parent) {
      const roof = turretSolidById(d, parent.id);
      if (roof && !ringFits([roof], t.ringZ, t.ringRadius, t.ringX)) errors.push(`Turret "${t.id}" ring does not fit on the roof of turret "${parent.id}".`);
    } else if (hull.length && !ringFits(hull, t.ringZ, t.ringRadius, t.ringX)) {
      errors.push(single ? 'The turret ring does not fit on a level part of the hull deck.' : `Turret "${t.id}" ring does not fit on a level part of the hull deck.`);
    }
  }
  turrets.forEach((a, i) =>
    turrets.slice(i + 1).forEach((b) => {
      if (a.parent === b.parent && Math.hypot(a.ringX - b.ringX, a.ringZ - b.ringZ) < a.ringRadius + b.ringRadius - EPS) {
        errors.push(`The rings of turrets "${a.id}" and "${b.id}" overlap.`);
      }
    }),
  );
}

/** True if the box (z, y ranges) overlaps the side view of the track loop (convex, sampled on a grid). */
function overlapsTrackLoop(loop: [number, number][], z: [number, number], y: [number, number]): boolean {
  const inside = (pz: number, py: number): boolean =>
    loop.every(([az, ay], i) => {
      const [bz, by] = loop[(i + 1) % loop.length];
      return (bz - az) * (py - ay) - (by - ay) * (pz - az) >= -EPS;
    });
  const n = 6;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++) if (inside(z[0] + ((z[1] - z[0]) * i) / n, y[0] + ((y[1] - y[0]) * j) / n)) return true;
  return loop.some(([pz, py]) => pz >= z[0] && pz <= z[1] && py >= y[0] && py <= y[1]);
}

/** Distance from a point to a segment. */
function distToSegment(pz: number, py: number, [az, ay]: [number, number], [bz, by]: [number, number]): number {
  const dz = bz - az;
  const dy = by - ay;
  const len2 = dz * dz + dy * dy;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((pz - az) * dz + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(pz - (az + t * dz), py - (ay + t * dy));
}

/** True if segment a-b crosses (or lies in) the rectangle. */
function segmentHitsRect(a: [number, number], b: [number, number], z: [number, number], y: [number, number]): boolean {
  const inRect = ([pz, py]: [number, number]) => pz >= z[0] && pz <= z[1] && py >= y[0] && py <= y[1];
  if (inRect(a) || inRect(b)) return true;
  const corners: [number, number][] = [[z[0], y[0]], [z[1], y[0]], [z[1], y[1]], [z[0], y[1]]];
  const cross = (o: [number, number], p: [number, number], q: [number, number]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  return corners.some((c, i) => {
    const d = corners[(i + 1) % 4];
    const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
    return d1 * d2 < 0 && d3 * d4 < 0;
  });
}

/** True if the box touches the thin band of a wrap track: any loop edge thickened by `thickness`. */
function overlapsTrackBand(loop: [number, number][], z: [number, number], y: [number, number], thickness: number): boolean {
  const corners: [number, number][] = [[z[0], y[0]], [z[1], y[0]], [z[1], y[1]], [z[0], y[1]]];
  return loop.some((a, i) => {
    const b = loop[(i + 1) % loop.length];
    return segmentHitsRect(a, b, z, y) ||
      corners.some(([cz, cy]) => distToSegment(cz, cy, a, b) <= thickness) ||
      // segment ends near the rectangle
      [a, b].some(([pz, py]) => {
        const nz = Math.min(z[1], Math.max(z[0], pz));
        const ny = Math.min(y[1], Math.max(y[0], py));
        return Math.hypot(pz - nz, py - ny) <= thickness;
      });
  });
}

/** At most one sponson per side, each on the hull, inside its length and clear of the track. */
function checkSponsons(errors: string[], d: Design, hull: Solid[]): void {
  const list = sponsonsOf(d);
  const box = boundsOf(hull);
  const layout = box ? runningLayout(d.running, box.min, box.max, d.hull.shape) : null;
  // A wrap track follows the hull profile; a wheeled one runs round its wheels.
  const loop: [number, number][] | null = !layout
    ? null
    : d.running.style === 'wrap'
      ? wrapLoop(d.hull.shape, TRACK_THICKNESS).map((p): [number, number] => [p.z, p.y])
      : trackLoop(trackCircles(layout).map((c) => ({ ...c, r: c.r + TRACK_THICKNESS })));
  for (const side of ['left', 'right'] as const) {
    if (list.filter((s) => s.side === side).length > 1) errors.push(`Two sponsons on the ${side} side; only one per side is allowed.`);
  }
  for (const s of list) {
    const label = `The ${s.side} sponson`;
    const before = errors.length;
    checkLimit(errors, `${label} length position`, s.z, 'sponsonZ');
    checkLimit(errors, `${label} height`, s.y, 'sponsonY');
    checkLimit(errors, `${label} bulge`, s.bulge, 'sponsonBulge');
    checkLimit(errors, `${label} armor`, s.armor, 'armor');
    checkGun(errors, `${label} gun`, s.gun);
    if (errors.length > before || !box || !layout || !loop) continue;
    if (s.z - SPONSON_HALF_LENGTH < box.min[2] - EPS || s.z + SPONSON_HALF_LENGTH > box.max[2] + EPS) {
      errors.push(`${label} must lie within the hull length.`);
      continue;
    }
    if (!raySolids(hull, [100, s.y, s.z], [0, s.y, s.z])) {
      errors.push(`${label} is not on the side of the hull.`);
      continue;
    }
    const reach = Math.max(...sponsonSolid(d, s).faces.flatMap((f) => f.verts.map((v) => Math.abs(v[0]))));
    const zr: [number, number] = [s.z - SPONSON_HALF_LENGTH, s.z + SPONSON_HALF_LENGTH];
    const yr: [number, number] = [s.y - SPONSON_HALF_HEIGHT, s.y + SPONSON_HALF_HEIGHT];
    const hits = d.running.style === 'wrap' ? overlapsTrackBand(loop, zr, yr, TRACK_THICKNESS) : overlapsTrackLoop(loop, zr, yr);
    if (reach > box.max[0] + TRACK_GAP + EPS && hits) {
      errors.push(`${label} bulge overlaps the track.`);
    }
  }
}

/** Just the sponson problems of `validate(d)`, without the rest of the checks (cheap enough to search with). */
export function sponsonErrors(d: Design): string[] {
  const errors: string[] = [];
  checkSponsons(errors, d, hullSolids(d));
  return errors;
}

/** One sentence per problem; an empty list means the design is valid. */
export function validate(d: Design): string[] {
  const errors: string[] = [];
  const hull = lowerSolid(d);
  const solids = hullSolids(d);
  const turret = turretsOf(d)[0];

  if (!hull) errors.push('The hull shape is not a solid with 4 to 8 corner points.');
  checkPlates(errors, 'Hull', d.hull.shape, d.hull.armor, 'hull');
  checkCheekArmor(errors, 'Hull', d.hull.armor);
  checkCheek(errors, 'Hull', d.hull.cheek);
  if (d.hull.upper) {
    checkCheek(errors, 'Superstructure', d.hull.upperCheek);
    const upper = upperSolid(d);
    if (!upper) errors.push('The superstructure shape is not a solid with 4 to 8 corner points.');
    checkPlates(errors, 'Superstructure', d.hull.upper, d.hull.armor, 'hull');
    if (upper && hull && !overlapping(hull, upper)) {
      errors.push('The superstructure must reach down into the lower hull.');
    }
  }

  const r = d.running;
  checkLimit(errors, 'Wheel count', r.wheelCount, 'wheelCount', true);
  checkLimit(errors, 'Wheel radius', r.wheelRadius, 'wheelRadius');
  checkLimit(errors, 'Track width', r.trackWidth, 'trackWidth');
  const overlap = r.wheelStyle === 'interleaved' ? 0.7 : 1;
  for (const end of ['front', 'rear'] as const) {
    checkLimit(errors, `Track ${end} end forward offset`, r.ends?.[end]?.z, 'endZ');
    checkLimit(errors, `Track ${end} end height offset`, r.ends?.[end]?.y, 'endY');
  }
  const box = boundsOf(solids);
  if (box && !errors.some((e) => e.startsWith('Track ')) && !endsFit(r, box.min, box.max)) {
    errors.push('A track end wheel overlaps a road wheel or hangs below them.');
  }
  if (r.style !== 'wrap' && r.wheelCount * 2 * r.wheelRadius * overlap > hullLength(d) * 1.1) {
    errors.push('The road wheels do not fit along the hull.');
  }

  checkTurrets(errors, d, solids);
  if (d.casemate) {
    checkGun(errors, 'Hull gun', d.casemate.gun);
    const y = d.casemate.y;
    const plate = raySolids(solids, [0, y, 100], [0, y, -100])?.face.cls;
    if (solids.length && plate !== 'front' && plate !== 'cheek') {
      errors.push('The hull gun must be mounted on the front of the hull.');
    }
  }
  if (d.bowGun) {
    checkMgOnly(errors, 'bow gun', d.bowGun.gun);
    const y = d.bowGun.y;
    const plate = Number.isFinite(y) ? raySolids(solids, [0, y, 100], [0, y, -100])?.face.cls : undefined;
    if (solids.length && plate !== 'front' && plate !== 'cheek') errors.push('The bow gun must be mounted on the front of the hull.');
  }
  if (!gunsOf(d).length) errors.push('The tank needs at least one gun.');
  checkSponsons(errors, d, solids);
  checkParts(errors, d);
  checkCamo(errors, d);

  if (gunsOf(d).some((g) => isMg(g.gun)) && !d.internals.some((i) => i.kind === 'mgbox')) {
    const first = gunsOf(d).find((g) => isMg(g.gun))!;
    errors.push(`The machine gun in "${first.slot}" has no ammunition box.`);
  }

  const inHull = d.internals.filter((i) => i.mount === 'hull');
  if (inHull.filter((i) => i.kind === 'engine').length !== 1) errors.push('The hull needs exactly one engine.');
  if (!inHull.some((i) => i.kind === 'fuel')) errors.push('The hull needs at least one fuel tank.');
  const allMgs = gunsOf(d).length > 0 && gunsOf(d).every((g) => isMg(g.gun));
  if (!allMgs && !d.internals.some((i) => i.kind === 'ammo')) errors.push('The tank needs at least one ammo rack.');

  const boxes = d.internals.map((i) => internalBox(i, d));
  d.internals.forEach((i, n) => {
    const name = nameOf(i);
    if (i.kind === 'engine') {
      checkLimit(errors, `${name} cylinder count`, i.cylinders, 'cylinders', true);
      checkLimit(errors, `${name} bore`, i.bore, 'bore');
      checkLimit(errors, `${name} stroke`, i.stroke, 'stroke');
    } else if (i.kind === 'fuel') {
      checkLimit(errors, `${name} length`, i.length, 'fuelLength');
      checkLimit(errors, `${name} radius`, i.radius, 'fuelRadius');
    } else if (i.kind === 'mgbox') {
      checkLimit(errors, `${name} rounds`, i.rounds, 'mgRounds', true);
    } else {
      checkLimit(errors, `${name} rounds`, i.rounds, 'rounds', true);
    }

    if (i.mount !== 'hull') {
      if (i.kind !== 'ammo' && i.kind !== 'mgbox') errors.push(`${name} cannot go in the turret; only ammo racks and machine gun boxes can.`);
      if (!turretById(d, i.mount)) errors.push(`${name} is mounted in turret "${i.mount}", but the tank has no turret "${i.mount}".`);
    }
    const turretSolid = i.mount !== 'hull' ? turretSolidById(d, i.mount) : null;
    const inside = i.mount !== 'hull' ? (turretSolid ? [turretSolid] : []) : solids;
    if (inside.length && !insideSolids(inside, boxes[n])) errors.push(`${name} does not fit inside the ${i.mount === 'hull' ? 'hull' : 'turret'}.`);

    for (let m = n + 1; m < d.internals.length; m++) {
      if (d.internals[m].mount === i.mount && overlaps(boxes[n], boxes[m])) {
        errors.push(`${name} and ${nameOf(d.internals[m])} overlap.`);
      }
    }
  });

  return errors;
}

export function cloneDesign(d: Design): Design {
  return structuredClone(d);
}
