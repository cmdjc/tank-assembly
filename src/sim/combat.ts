import { SHELL_GRAVITY, shellDrop } from '../tank/ballistics';
import { bowSlot, isSponsonSlot, coaxSlot, cupolaSlot, parseCoaxSlot, parseCupolaSlot, sponsonSlot, sponsonsOf, turretSlot } from '../tank/turrets';
import { BEAM_ID, BLANKET, BLANKET_ID, beamLeft, coverLeft, foliageSphere, MUD_ID, netId, netParts, SKIRTS_ID, type NetPart } from '../tank/camo';
import { applyShell, enterTank, HP, hitGun, hitPart, hitTrack, penetrate, type Entry } from '../tank/damage';
import { boundsOf, raySolid, raySolids, sponsonSolid, type Face, type Solid } from '../tank/geometry';
import { partArmor } from '../tank/optics';
import { isOpening, openingAt, openingBelow, partLabel, rayPart } from '../tank/partHit';
import { BOW_GUN_X, COAX_X, gunSpec, isMg, mgSpec } from '../tank/parts';
import { mountPoint } from '../tank/mounting';
import type { GunSlot } from '../tank/design';
import type { Stone } from '../tank/scenery';
import { GROUND_HALF, type Terrain } from '../tank/terrain';
import type { Design, FaceClass, Gun, Part, V3 } from '../tank/types';
import type { Bullet } from './bullets';
import type { SimTank, SimTree, StaticBoxInfo } from './world';

export type { GunSlot };

const RAD = Math.PI / 180;

export const GUN = {
  ELEV_MIN: -8 * RAD,
  ELEV_MAX: 20 * RAD,
  /** Casemate traverse each side of hull forward. */
  CASEMATE_ARC: 10 * RAD,
  /** Sponson traverse each side of its rest direction (straight out to its side); it turns at CASEMATE_RATE. */
  SPONSON_ARC: 90 * RAD,
  GRAVITY: SHELL_GRAVITY,
  /** rad/s */
  ELEV_RATE: 0.35,
  /** rad/s, casemate traverse. */
  CASEMATE_RATE: 0.5,
  FIXED_DT: 1 / 60,
  SHELL_LIFE: 5,
  /** Shells are gone once they leave the ground. */
  ARENA_LIMIT: GROUND_HALF,
  /** Shell origin is pushed this far past the muzzle (m). */
  MUZZLE_OFFSET: 0.05,
  /** Bow machine gun traverse each side of hull forward. */
  BOW_ARC: 25 * RAD,
  /** rad/s, a cupola machine gun turns through a full circle at this rate. */
  CUPOLA_RATE: 0.8,
  CUPOLA_ELEV_MIN: -10 * RAD,
  CUPOLA_ELEV_MAX: 60 * RAD,
  /** A gun bears on its aim point when the wanted yaw and pitch are within this of its arc and elevation limits. */
  BEAR_TOLERANCE: 4 * RAD,
} as const;

/** Stones reach this far below the ground at their centre. */
export const STONE_DEPTH = 1;
/** A tree's crown, as far as shells are concerned: a cylinder from this fraction of its height to the top. */
const CANOPY = { radius: 1.2, from: 0.3 } as const;

/** What stops shells and sight lines. */
export interface Cover {
  terrain: Terrain;
  stones: readonly Stone[];
  obstacles: readonly StaticBoxInfo[];
}

/** A shell fired by a concealed, unseen tank does this much more damage (penetration is unchanged). */
export const AMBUSH_BONUS = 1.5;
/** The all-round concealment amount a tank needs for an ambush. */
export const AMBUSH_MIN_AMOUNT = 0.2;
/** Seconds unseen before a tank that has fired can ambush again. */
export const AMBUSH_REARM = 6;

export interface Shell {
  pos: V3;
  vel: V3;
  /** uid of the shooting tank. */
  owner: string;
  team: 'player' | 'enemy';
  penetration: number;
  damage: number;
  caliber: number;
  age: number;
  /** Fired from ambush: `damage` already carries AMBUSH_BONUS. */
  ambush?: boolean;
}

export interface HitEvent {
  /** uid */
  shooter: string;
  /** uid */
  target: string;
  /** 'clipped': the shell met only foliage and flies on. */
  result: 'penetrated' | 'bounced' | 'ricochet' | 'track' | 'gun' | 'clipped';
  damaged: string[];
  killed: boolean;
  /** The turret (by id) the shell struck, when it struck one. */
  turret?: string;
  /** The sponson (its gun slot, 'sponson-left' / 'sponson-right') the shell struck, when it struck one. */
  solid?: string;
  /** World coordinates. */
  point: V3;
  /** Class of the armor plate struck; unset for tracks and barrels. */
  plate?: FaceClass;
  /** The viewport, cupola or sight struck, if any (see partLabel). */
  part?: string;
  /** Foliage (by id) and nets (camo.ts netId) this shell knocked off, if any. */
  knocked?: string[];
  /** The shell was an ambush shot. */
  ambush?: boolean;
}

/** One turret as the sim sees it: where it stands, its solid and its place in the chain. */
export interface TurretRig {
  id: string;
  parent: string | null;
  /**
   * Ring centre (ringX, roof height, ringZ) in the frame of what it stands on (the hull, or the parent
   * turret's frame, which is turned by the parent's mountYaw and live traverse).
   */
  offset: V3;
  /** The heading it faces at traverse yaw 0, relative to what it stands on (rad). Its frame turns by this plus its traverse. */
  mountYaw: number;
  solid: Solid | null;
  /** rad/s */
  turnRate: number;
  /** This turret and the ones under it, root first. */
  chain: TurretRig[];
}

/** The gun fitted in a slot: a turret's by id, the casemate's or a sponson's; undefined for an unknown slot. */
export function slotConfig(d: Design, slot: GunSlot): Gun | undefined {
  if (slot === 'casemate') return d.casemate?.gun;
  if (slot === bowSlot) return d.bowGun?.gun;
  const cupola = parseCupolaSlot(slot);
  if (cupola !== null) {
    const part = d.parts.find((p) => p.id === cupola);
    return part?.kind === 'cupola' ? part.mg : undefined;
  }
  const coax = parseCoaxSlot(slot);
  if (coax !== null) return d.turrets.find((x) => x.id === coax)?.coax;
  if (isSponsonSlot(slot)) return sponsonsOf(d).find((s) => sponsonSlot(s.side) === slot)?.gun;
  return d.turrets.find((x) => x.id === slot)?.gun;
}

/** The yaw a sponson gun rests at, relative to the hull: left looks +x, right looks -x. */
const sponsonRest = (slot: GunSlot): number => (slot === 'sponson-left' ? Math.PI / 2 : -Math.PI / 2);

export interface GunState {
  slot: GunSlot;
  /**
   * Radians relative to the hull: where the gun points. For a turret gun this is the TOTAL bearing,
   * the mountYaw and traverse yaw of the turret and of every turret under it, summed (so it equals
   * the old value for a turret with mountYaw 0). A gun starts at its heading, not at 0.
   */
  yaw: number;
  /** Radians above the hull's horizontal. */
  pitch: number;
  /** Seconds until it can fire again. */
  reload: number;
  disabled: boolean;
  /** False when the arc or elevation limits keep it off the aim point (not merely still turning); an MG then holds fire. */
  bears: boolean;
  /** Barrel base: turret-local for the turret gun, hull-local for the casemate and sponsons. */
  mount: V3;
  /** The turret whose frame `mount` is in, when it is not the gun's own slot (a coax, or a cupola gun on a turret). */
  frame?: string;
}

/** Barrel length and the speed of what it fires, whether the gun is a cannon or a machine gun. */
const barrelOf = (g: Gun): number => (isMg(g) ? mgSpec(g).barrel : gunSpec(g).barrel);
const muzzleSpeedOf = (g: Gun): number => (isMg(g) ? mgSpec(g).bulletSpeed : gunSpec(g).shellSpeed);

const MANTLET_RADIUS = 0.35;
/** A cupola machine gun's pintle stands this far above the cupola part's mount point (m). */
const CUPOLA_LIFT = 0.15;
/** How far past a part a shell is followed to the armor behind it (m). */
const PART_REACH = 8;

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Distance from p to the infinite line through o along unit d. */
function lineDistance(p: V3, o: V3, d: V3): number {
  const v = sub3(p, o);
  const along = dot3(v, d);
  return Math.hypot(v[0] - d[0] * along, v[1] - d[1] * along, v[2] - d[2] * along);
}

/** Entry parameter of segment a->b into the barrel of gun g (a box round the tube), or null. */
function segmentBarrel(t: SimTank, g: GunState, a: V3, b: V3): number | null {
  const gun = slotConfig(t.design, g.slot);
  if (!gun) return null;
  const o = originLocal(t, g);
  const f = dirLocal(g);
  const right: V3 = [Math.cos(g.yaw), 0, -Math.sin(g.yaw)];
  const up: V3 = [f[1] * right[2] - f[2] * right[1], f[2] * right[0] - f[0] * right[2], f[0] * right[1] - f[1] * right[0]];
  const to = (p: V3): V3 => {
    const v = sub3(p, o);
    return [dot3(v, right), dot3(v, up), dot3(v, f)];
  };
  const r = (gun.caliber / 1000) * 0.8 * 1.35 + 0.013;
  return segmentBox(to(a), to(b), [-r, -r, 0], [r, r, barrelOf(gun)]);
}

/**
 * Resolves shell segment a->b (world coordinates) against `target`. What the shell crosses is taken in
 * order (see tank/damage.ts for plates, tank/partHit.ts for viewports, cupolas and sights):
 *
 * A standing part is met with its own thickness. If the shell bounces, that is the end of it. If it
 * gets through, the part is damaged; a shell that goes on down through a cupola's opening enters the
 * tank there without meeting the roof, and otherwise it flies on with what penetration is left, to
 * the plate the part stands on or whatever else is next. It is spent either way.
 *
 * Tracks and barrels take the hit when they are crossed before any armor; otherwise the first plate
 * crossed decides between penetration, bounce and ricochet.
 *
 * Foliage and nets are no armor and do not slow a shell, but are knocked off: every bunch it passes
 * through, and the net of the hull or turret it strikes.
 */
export function resolveHit(target: SimTank, a: V3, b: V3, shell: Shell, rng: () => number): HitEvent | null {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (!(length > 0)) return null;
  // Looked at further than this step, for the plate behind a part struck at the very end of it.
  const stretch = 1 + PART_REACH / length;
  const la = target.toLocal(a);
  const lb = lerp3(la, target.toLocal(b), stretch);
  const d = target.design;
  const state = target.damage;
  const wasAlive = target.status().alive;

  type Pick =
    | { t: number; kind: 'hull'; face: Face; index: number }
    | { t: number; kind: 'turret'; id: string; face: Face }
    | { t: number; kind: 'track'; side: 'left' | 'right' }
    | { t: number; kind: 'gun'; slot: GunSlot }
    | { t: number; kind: 'sponson'; slot: GunSlot; face: Face }
    | { t: number; kind: 'part'; part: Part; normal: V3 };
  const picks: Pick[] = [];

  const hull = raySolids(target.hullSolids, la, lb);
  if (hull) picks.push({ t: hull.t, kind: 'hull', face: hull.face, index: hull.index });
  // The shell's segment in each turret's own frame (through the chain for a stacked one).
  const frames = new Map<string, { a: V3; b: V3 }>();
  for (const rig of target.turretRigs.values()) {
    if (!rig.solid) continue;
    const seg = { a: toTurretChain(target, rig.id, la), b: toTurretChain(target, rig.id, lb) };
    frames.set(rig.id, seg);
    const hit = raySolid(rig.solid, seg.a, seg.b);
    if (hit) picks.push({ t: hit.t, kind: 'turret', id: rig.id, face: hit.face });
  }
  /** The shell's segment in the frame of body `body`: the hull's, or a turret's; null for an unknown body. */
  const segmentOf = (body: string): { a: V3; b: V3 } | null => (hullBody(body) ? { a: la, b: lb } : frames.get(body) ?? null);
  for (const sp of target.sponsonSolids) {
    const hit = raySolid(sp.solid, la, lb);
    if (hit) picks.push({ t: hit.t, kind: 'sponson', slot: sp.slot, face: hit.face });
  }
  for (const box of target.trackBoxes) {
    const u = segmentBox(la, lb, box.min, box.max);
    if (u !== null) picks.push({ t: u, kind: 'track', side: box.side });
  }
  for (const g of target.guns) {
    const u = segmentBarrel(target, g, la, lb);
    if (u !== null) picks.push({ t: u, kind: 'gun', slot: g.slot });
  }
  for (const part of d.parts) {
    if (isOpening(part)) continue;
    const seg = segmentOf(part.mount.body);
    const hit = seg && rayPart(part, seg.a, seg.b);
    if (hit) picks.push({ t: hit.t, kind: 'part', part, normal: hit.normal });
  }
  picks.sort((p, q) => p.t - q.t);

  const struckTank = picks.length > 0 && picks[0].t * stretch <= 1;
  // Bunches the shell goes through on this step, short of whatever stops it.
  const reach = struckTank ? picks[0].t : 1 / stretch;
  const knocked: string[] = [];
  /** Where the first bunch taken off hung. */
  let leavesAt: V3 | undefined;
  for (const f of d.foliage) {
    if (state.knocked.includes(f.id)) continue;
    const seg = segmentOf(f.mount.body);
    if (!seg) continue;
    const { center, radius } = foliageSphere(f);
    const u = segmentSphere(seg.a, seg.b, center, radius);
    if (u === null || u > reach) continue;
    state.knocked.push(f.id);
    knocked.push(f.id);
    leavesAt ??= target.toWorld(hullBody(f.mount.body) ? center : fromTurretChain(target, f.mount.body, center));
  }
  if (!struckTank) {
    if (!leavesAt) return null;
    return { shooter: shell.owner, target: target.uid, result: 'clipped', damaged: [], killed: false, point: leavesAt, knocked };
  }
  const netted = netParts(coverLeft(d, state.knocked).nets);
  const strikeNet = (part: NetPart): void => {
    if (!netted.includes(part)) return;
    state.knocked.push(netId(part));
    knocked.push(netId(part));
  };
  // Roof gear: a strike on the hull takes the net and the beam alike.
  const strikeBeam = (): void => {
    if (!beamLeft(d, state.knocked)) return;
    state.knocked.push(BEAM_ID);
    knocked.push(BEAM_ID);
  };

  const point = target.toWorld(lerp3(la, lb, picks[0].t));
  const damaged: string[] = [];
  let struck: string | undefined;
  let struckTurret: string | undefined;
  let struckSponson: string | undefined;
  const event = (result: HitEvent['result'], plate?: FaceClass): HitEvent => ({
    shooter: shell.owner,
    target: target.uid,
    result,
    damaged,
    killed: wasAlive && !target.status().alive,
    point,
    ...(plate && { plate }),
    ...(struck && { part: struck }),
    ...(struckTurret && { turret: struckTurret }),
    ...(struckSponson && { solid: struckSponson }),
    ...(knocked.length && { knocked }),
    ...(shell.ambush && { ambush: true }),
  });
  // Any shell that strikes the tank knocks its mud off; one that strikes a track, its skirts.
  const strikeMud = (id: string, fitted: boolean | undefined): void => {
    if (!fitted || state.knocked.includes(id)) return;
    state.knocked.push(id);
    knocked.push(id);
  };
  strikeMud(MUD_ID, d.mud);
  strikeMud(BLANKET_ID, d.blanket);
  target.loseBlanket();
  /** A part has been got through: from here on the hit is a penetration, whatever follows. */
  let through = false;
  let penetration = shell.penetration;

  for (const pick of picks) {
    const local = lerp3(la, lb, pick.t);
    if (pick.kind === 'track') {
      strikeMud(SKIRTS_ID, d.skirts);
      damaged.push(...hitTrack(state, pick.side, shell));
      return event(through ? 'penetrated' : 'track');
    }
    if (pick.kind === 'gun') {
      if (target.turretRigs.has(pick.slot)) struckTurret = pick.slot;
      damaged.push(...hitGun(state, pick.slot, shell));
      return event(through ? 'penetrated' : 'gun');
    }

    if (pick.kind === 'sponson') {
      strikeNet('hull');
      struckSponson = pick.slot;
      const res = applyShell(d, state, { solid: pick.slot, point: local, dir: sub3(lb, la), face: pick.face, turretYaws: target.turretYaws }, { ...shell, penetration }, rng);
      damaged.push(...res.damaged);
      return event(res.result, pick.face.cls);
    }

    const body = pick.kind === 'turret' ? pick.id : pick.kind === 'part' ? pick.part.mount.body : 'hull';
    const onTurret = !hullBody(body);
    const seg = segmentOf(body) ?? { a: la, b: lb };
    strikeNet(onTurret ? 'turret' : 'hull');
    if (!onTurret) strikeBeam();
    const at = onTurret ? lerp3(seg.a, seg.b, pick.t) : local;
    const dir = sub3(seg.b, seg.a);
    if (onTurret) struckTurret = body;
    const entry: Entry = { solid: onTurret ? body : 'hull', point: at, dir, turretYaws: target.turretYaws };

    if (pick.kind === 'part') {
      const name = partLabel(d, pick.part);
      struck ??= name;
      const thickness = partArmor(pick.part, state.open);
      const cos = Math.abs(dot3(pick.normal, dir)) / Math.hypot(...dir);
      const result = penetrate(thickness, cos, penetration);
      if (result !== 'penetrated') return event(through ? 'penetrated' : result);
      through = true;
      penetration -= thickness / cos;
      hitPart(state, pick.part.id, shell);
      damaged.push(name);
      const hole = openingBelow(pick.part, at, dir);
      if (hole) {
        damaged.push(...enterTank(d, state, { ...entry, point: hole }, penetration, shell, rng));
        return event('penetrated');
      }
      continue;
    }

    // Mantlet: a front plate near the gun axis counts as the thicker of plate and mantlet.
    const gun = target.guns.find((g) => g.slot === (onTurret ? body : 'casemate'));
    let mantlet: number | undefined;
    if (gun && (pick.face.cls === 'front' || pick.face.cls === 'cheek')) {
      const cfg = slotConfig(d, onTurret ? body : 'casemate');
      if (cfg && lineDistance(local, originLocal(target, gun), dirLocal(gun)) <= MANTLET_RADIUS) mantlet = cfg.mantlet;
    }
    const opening = openingAt(d.parts.filter((p) => (onTurret ? p.mount.body === body : hullBody(p.mount.body))), at, pick.face.normal);
    const res = applyShell(
      d,
      state,
      { ...entry, face: pick.face, mantlet, opening: opening && partArmor(opening, state.open) },
      { ...shell, penetration },
      rng,
    );
    if (opening) {
      const name = partLabel(d, opening);
      struck ??= name;
      if (res.result === 'penetrated') {
        hitPart(state, opening.id, shell);
        damaged.push(name);
      }
    }
    damaged.push(...res.damaged);
    // Through a part but not the plate behind it: that plate was not penetrated, so it is not named.
    if (through && res.result !== 'penetrated') return event('penetrated');
    return event(res.result, pick.face.cls);
  }
  // Through a part and past everything else.
  return event('penetrated');
}

/** Shortest signed angle difference a - b in (-pi, pi]. */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const step = (cur: number, diff: number, max: number): number => cur + clamp(diff, -max, max);

const hullBody = (body: string): boolean => body === 'hull' || body === 'upper';

/** A turret's own traverse yaw (from its own heading); 0 if unknown. */
const ownYaw = (t: SimTank, id: string): number => t.turretYaws[id] ?? 0;

/** A turret frame's rotation relative to what it stands on: its mountYaw plus its traverse. */
const frameYaw = (t: SimTank, r: TurretRig): number => r.mountYaw + ownYaw(t, r.id);

/** Hull-local point -> the frame of the last of `rigs` (root first), each turned by `yawOf`. */
function toFrames(rigs: readonly TurretRig[], p: V3, yawOf: (id: string) => number): V3 {
  return rigs.reduce((q, r) => toTurretFrame(q, r.offset, yawOf(r.id)), p);
}
function fromFrames(rigs: readonly TurretRig[], p: V3, yawOf: (id: string) => number): V3 {
  return rigs.reduceRight((q, r) => fromTurretFrame(q, r.offset, yawOf(r.id)), p);
}

/** Hull-local point -> frame of turret `id`, through its parents; unchanged for an unknown id. */
export function toTurretChain(t: SimTank, id: string, p: V3): V3 {
  return toFrames(t.turretRigs.get(id)?.chain ?? [], p, (i) => frameYaw(t, t.turretRigs.get(i)!));
}

/** Frame of turret `id` -> hull-local point, through its parents; unchanged for an unknown id. */
export function fromTurretChain(t: SimTank, id: string, p: V3): V3 {
  return fromFrames(t.turretRigs.get(id)?.chain ?? [], p, (i) => frameYaw(t, t.turretRigs.get(i)!));
}

/** Hull-local point -> turret frame (origin at the pivot, rotating with yaw). */
export function toTurretFrame(p: V3, pivot: V3, yaw: number): V3 {
  const x = p[0] - pivot[0];
  const z = p[2] - pivot[2];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x * c - z * s, p[1] - pivot[1], x * s + z * c];
}

/** Turret-frame point -> hull-local point. */
export function fromTurretFrame(p: V3, pivot: V3, yaw: number): V3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [pivot[0] + p[0] * c + p[2] * s, pivot[1] + p[1], pivot[2] - p[0] * s + p[2] * c];
}

/** z of the front plate on the centreline at height y; falls back to the nose. */
function frontZ(solids: Solid[], y: number, x = 0): number {
  const hit = raySolids(solids, [x, y, 100], [x, y, -100]);
  if (hit) return hit.point[2];
  return Math.max(...solids.flatMap((s) => s.faces.flatMap((f) => f.verts.map((v) => v[2]))), 0);
}

/** `disabled` reads from the tank's damage (barrel destroyed, or the tank exploded). */
function gunState(t: SimTank, slot: GunSlot, mount: V3, heading = 0): GunState {
  return {
    slot,
    yaw: heading,
    pitch: 0,
    reload: 0,
    bears: true,
    mount,
    get disabled() {
      // A cupola machine gun goes with its cupola.
      const part = parseCupolaSlot(slot);
      if (part !== null && (t.damage.parts[part] ?? 0) <= 0) return true;
      return t.damage.exploded || (t.damage.guns[slot] ?? 0) <= 0;
    },
    set disabled(v: boolean) {
      if (slot in t.damage.guns) t.damage.guns[slot] = v ? 0 : HP.gun;
    },
  };
}

/** Builds the gun list of a freshly spawned tank. */
export function createGuns(t: SimTank): GunState[] {
  const out: GunState[] = [];
  const d = t.design;
  for (const turret of d.turrets) {
    const solid = t.turretRigs.get(turret.id)?.solid;
    if (!solid || !turret.gun) continue;
    const y = Number.isFinite(turret.gunY) ? turret.gunY : 0;
    const heading = (t.turretRigs.get(turret.id)?.chain ?? []).reduce((sum, r) => sum + r.mountYaw, 0);
    out.push(gunState(t, turretSlot(turret.id), [0, y, frontZ([solid], y)], heading));
  }
  if (d.casemate && t.hullSolids.length) {
    const y = Number.isFinite(d.casemate.y) ? d.casemate.y : 0;
    out.push(gunState(t, 'casemate', [0, y, frontZ(t.hullSolids, y)]));
  }
  for (const s of sponsonsOf(d)) {
    const box = boundsOf([sponsonSolid(d, s)]);
    if (!box) continue;
    const sign = s.side === 'left' ? 1 : -1;
    const slot = sponsonSlot(s.side);
    const g = gunState(t, slot, [sign * Math.max(Math.abs(box.min[0]), Math.abs(box.max[0])), (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2]);
    g.yaw = sponsonRest(slot);
    out.push(g);
  }
  // Machine guns with a slot of their own.
  if (d.bowGun && t.hullSolids.length) {
    const y = Number.isFinite(d.bowGun.y) ? d.bowGun.y : 0;
    out.push(gunState(t, bowSlot, [BOW_GUN_X, y, frontZ(t.hullSolids, y, BOW_GUN_X)]));
  }
  for (const turret of d.turrets) {
    const solid = t.turretRigs.get(turret.id)?.solid;
    if (!solid || !turret.coax) continue;
    const y = Number.isFinite(turret.gunY) ? turret.gunY : 0;
    const heading = (t.turretRigs.get(turret.id)?.chain ?? []).reduce((sum, r) => sum + r.mountYaw, 0);
    const g = gunState(t, coaxSlot(turret.id), [COAX_X, y, frontZ([solid], y, COAX_X)], heading);
    g.frame = turret.id;
    out.push(g);
  }
  for (const p of d.parts) {
    if (p.kind !== 'cupola' || !p.mg) continue;
    const body = p.mount.body;
    const turret = t.turretRigs.has(body);
    // On a turret, the pintle starts along that turret's heading.
    const heading = turret ? (t.turretRigs.get(body)?.chain ?? []).reduce((sum, r) => sum + r.mountYaw, 0) : 0;
    const g = gunState(t, cupolaSlot(p.id), turret ? [...p.mount.pos] : mountPoint(d, p.mount), heading);
    // Over the roof, not in it.
    g.mount = [g.mount[0], g.mount[1] + CUPOLA_LIFT, g.mount[2]];
    if (turret) g.frame = body;
      out.push(g);
  }
  return out;
}

/** Barrel base in hull-local coordinates. */
function originLocal(t: SimTank, g: GunState): V3 {
  return fromTurretChain(t, g.frame ?? g.slot, g.mount);
}

function dirLocal(g: GunState): V3 {
  const c = Math.cos(g.pitch);
  return [Math.sin(g.yaw) * c, Math.sin(g.pitch), Math.cos(g.yaw) * c];
}

function gunOf(t: SimTank, slot: GunSlot): GunState | undefined {
  return t.guns.find((g) => g.slot === slot);
}

export function muzzleOf(t: SimTank, slot: GunSlot): { pos: V3; dir: V3 } | null {
  const g = gunOf(t, slot);
  if (!g) return null;
  const gun = slotConfig(t.design, slot);
  if (!gun) return null;
  const reach = barrelOf(gun) + GUN.MUZZLE_OFFSET;
  const o = originLocal(t, g);
  const d = dirLocal(g);
  const pos = t.toWorld([o[0] + d[0] * reach, o[1] + d[1] * reach, o[2] + d[2] * reach]);
  const tip = t.toWorld([o[0] + d[0] * reach + d[0], o[1] + d[1] * reach + d[1], o[2] + d[2] * reach + d[2]]);
  return { pos, dir: [tip[0] - pos[0], tip[1] - pos[1], tip[2] - pos[2]] };
}

/** Rotates and elevates every gun toward the tank's aim point; all maths is in hull-local space. */
export function stepGuns(t: SimTank, h: number): void {
  for (const g of t.guns) {
    // A machine gun keeps up to one step of overshoot, so that its rate is not rounded to whole steps.
    const mg = slotConfig(t.design, g.slot);
    g.reload = Math.max(mg && isMg(mg) ? -h : 0, g.reload - h);
  }
  alignGuns(t, h);
}

/** Direct player control skips turn time without advancing reloads or bypassing movement limits. */
export function alignGuns(t: SimTank, h: number | null): void {
  if (!t.aimTarget) return;
  const target = t.aimTarget;
  const at = t.pose().pos;
  const distance = Math.hypot(target[0] - at[0], target[1] - at[1], target[2] - at[2]);
  // Parents turn before the turrets they carry.
  const order = [...t.guns].sort((p, q) => (t.turretRigs.get(p.slot)?.chain.length ?? 0) - (t.turretRigs.get(q.slot)?.chain.length ?? 0));
  for (const g of order) {
    // A coax follows its turret's gun; see below.
    if (parseCoaxSlot(g.slot) !== null) continue;
    if (g.disabled) continue;
    // The gun points above the aim point by as much as its shell drops on the way there.
    const cfg = slotConfig(t.design, g.slot);
    if (!cfg) continue;
    const aim = t.toLocal([target[0], target[1] + shellDrop(distance, muzzleSpeedOf(cfg)), target[2]]);
    let wantYaw: number;
    let wantPitch: number;
    let origin: V3;
    let lo: number = GUN.ELEV_MIN;
    let hi: number = GUN.ELEV_MAX;
    /** How far past its traverse arc the aim point lies (rad, 0 or less inside it). */
    let beyond = 0;
    const rig = t.turretRigs.get(g.slot);
    if (rig) {
      const parents = rig.chain.slice(0, -1);
      const yawOfRig = (i: string): number => frameYaw(t, t.turretRigs.get(i)!);
      // The bearing the parents give this turret's frame, then its own heading on top of that.
      const parentYaw = parents.reduce((sum, r) => sum + frameYaw(t, r), 0);
      const pivot = fromFrames(parents, rig.offset, yawOfRig);
      const dx = aim[0] - pivot[0];
      const dz = aim[2] - pivot[2];
      if (Math.hypot(dx, dz) < 1e-4) continue; // aim point on the turret axis: hold
      wantYaw = angleDiff(Math.atan2(dx, dz), parentYaw + rig.mountYaw);
      origin = fromFrames(rig.chain, g.mount, (i) => (i === rig.id ? rig.mountYaw + wantYaw : yawOfRig(i)));
      const own = ownYaw(t, rig.id);
      t.turretYaws[rig.id] = h === null ? wantYaw : step(own, angleDiff(wantYaw, own), rig.turnRate * (t.blanketState() === 'on' ? BLANKET.TRAVERSE : 1) * h);
      g.yaw = parentYaw + rig.mountYaw + t.turretYaws[rig.id];
    } else if (isSponsonSlot(g.slot)) {
      const dx = aim[0] - g.mount[0];
      const dz = aim[2] - g.mount[2];
      if (Math.hypot(dx, dz) < 1e-4) continue;
      const rest = sponsonRest(g.slot);
      const off = angleDiff(Math.atan2(dx, dz), rest);
      beyond = Math.abs(off) - GUN.SPONSON_ARC;
      wantYaw = rest + clamp(off, -GUN.SPONSON_ARC, GUN.SPONSON_ARC);
      origin = g.mount;
      g.yaw = h === null ? wantYaw : step(g.yaw, wantYaw - g.yaw, GUN.CASEMATE_RATE * h);
    } else if (parseCupolaSlot(g.slot) !== null) {
      // A pintle: all the way round, at its own rate; it stands in the frame of what carries it.
      origin = originLocal(t, g);
      const dx = aim[0] - origin[0];
      const dz = aim[2] - origin[2];
      if (Math.hypot(dx, dz) < 1e-4) continue;
      wantYaw = Math.atan2(dx, dz);
      g.yaw = h === null ? wantYaw : g.yaw + clamp(angleDiff(wantYaw, g.yaw), -GUN.CUPOLA_RATE * h, GUN.CUPOLA_RATE * h);
      lo = GUN.CUPOLA_ELEV_MIN;
      hi = GUN.CUPOLA_ELEV_MAX;
    } else {
      const dx = aim[0] - g.mount[0];
      const dz = aim[2] - g.mount[2];
      if (Math.hypot(dx, dz) < 1e-4) continue;
      const arc = g.slot === bowSlot ? GUN.BOW_ARC : GUN.CASEMATE_ARC;
      const off = angleDiff(Math.atan2(dx, dz), 0);
      beyond = Math.abs(off) - arc;
      wantYaw = clamp(off, -arc, arc);
      origin = g.mount;
      g.yaw = h === null ? wantYaw : step(g.yaw, wantYaw - g.yaw, GUN.CASEMATE_RATE * h);
    }
    const rawPitch = Math.atan2(aim[1] - origin[1], Math.hypot(aim[0] - origin[0], aim[2] - origin[2]));
    wantPitch = clamp(rawPitch, lo, hi);
    g.bears = Math.max(beyond, Math.abs(rawPitch - wantPitch)) <= GUN.BEAR_TOLERANCE;
    g.pitch = h === null ? wantPitch : step(g.pitch, wantPitch - g.pitch, GUN.ELEV_RATE * h);
  }
  // A coaxial gun points where its turret's main gun does.
  for (const g of t.guns) {
    const id = parseCoaxSlot(g.slot);
    if (id === null) continue;
    g.yaw = t.turretWorldYaw(id);
    const main = gunOf(t, id);
    if (main && !main.disabled) {
      g.pitch = main.pitch;
      g.bears = main.bears;
      continue;
    }
    // Without its main gun the turret no longer turns: the coax elevates on its own and bears only where the turret already points.
    const cfg = slotConfig(t.design, g.slot);
    if (!cfg) continue;
    const aim = t.toLocal([target[0], target[1] + shellDrop(distance, muzzleSpeedOf(cfg)), target[2]]);
    const origin = originLocal(t, g);
    const dx = aim[0] - origin[0];
    const dz = aim[2] - origin[2];
    if (Math.hypot(dx, dz) < 1e-4) continue;
    const rawPitch = Math.atan2(aim[1] - origin[1], Math.hypot(dx, dz));
    const wantPitch = clamp(rawPitch, GUN.ELEV_MIN, GUN.ELEV_MAX);
    g.pitch = h === null ? wantPitch : step(g.pitch, wantPitch - g.pitch, GUN.ELEV_RATE * h);
    const off = Math.abs(angleDiff(Math.atan2(dx, dz), g.yaw));
    g.bears = Math.max(off, Math.abs(rawPitch - wantPitch)) <= GUN.BEAR_TOLERANCE;
  }
}

/** Fires every turret gun that is ready; true if any fired. Each gun reloads on its own. */
export function fireTurrets(t: SimTank, spawn: (s: Shell) => void): boolean {
  let fired = false;
  for (const g of t.guns) if (t.turretRigs.has(g.slot)) fired = fireGun(t, g.slot, spawn) || fired;
  return fired;
}

/** Fires every sponson gun that is ready; true if any fired. Each gun reloads on its own. */
export function fireSponsons(t: SimTank, spawn: (s: Shell) => void): boolean {
  let fired = false;
  for (const g of t.guns) if (isSponsonSlot(g.slot)) fired = fireGun(t, g.slot, spawn) || fired;
  return fired;
}

/** Spreads a unit direction by a random angle of up to `degrees` about it. */
function spread(dir: V3, degrees: number, rng: () => number): V3 {
  const len = Math.hypot(...dir) || 1;
  const f: V3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  const side = Math.abs(f[1]) > 0.99 ? ([1, 0, 0] as V3) : ([0, 1, 0] as V3);
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const u = cross(f, side);
  const ul = Math.hypot(...u);
  const uu: V3 = [u[0] / ul, u[1] / ul, u[2] / ul];
  const v = cross(f, uu);
  const angle = rng() * 2 * Math.PI;
  const off = Math.tan(degrees * RAD * rng());
  const out: V3 = [f[0] + (uu[0] * Math.cos(angle) + v[0] * Math.sin(angle)) * off, f[1] + (uu[1] * Math.cos(angle) + v[1] * Math.sin(angle)) * off, f[2] + (uu[2] * Math.cos(angle) + v[2] * Math.sin(angle)) * off];
  const l = Math.hypot(...out);
  return [out[0] / l, out[1] / l, out[2] / l];
}

/**
 * Machine gun fire: while `held`, every machine gun (any slot) that is whole, has a round in the pool and
 * has cooled and bears on the aim point spawns one bullet per 1 / rate seconds. Released, it fires nothing. True if any fired.
 */
export function fireMgs(t: SimTank, held: boolean, spawn: (b: Bullet, slot: GunSlot) => void, rng: () => number): boolean {
  let fired = false;
  for (const g of t.guns) {
    const gun = slotConfig(t.design, g.slot);
    if (!gun || !isMg(gun)) continue;
    if (!held || !g.bears) {
      g.reload = Math.max(0, g.reload);
      continue;
    }
    if (g.disabled || g.reload > 1e-9 || t.damage.mgAmmo < 1) continue;
    const m = muzzleOf(t, g.slot);
    if (!m) continue;
    const spec = mgSpec(gun);
    const dir = spread(m.dir, spec.spread, rng);
    spawn({
      pos: [...m.pos],
      vel: [dir[0] * spec.bulletSpeed, dir[1] * spec.bulletSpeed, dir[2] * spec.bulletSpeed],
      owner: t.uid,
      team: t.team,
      spec,
      age: 0,
    }, g.slot);
    t.damage.mgAmmo -= 1;
    g.reload = Math.max(0, g.reload) + 1 / spec.rate;
    fired = true;
  }
  return fired;
}

export function fireGun(t: SimTank, slot: GunSlot, spawn: (s: Shell) => void): boolean {
  const g = gunOf(t, slot);
  if (!g || g.disabled || g.reload > 0 || t.ammo < 1) return false;
  const m = muzzleOf(t, slot);
  if (!m) return false;
  const gun = slotConfig(t.design, slot);
  // Machine guns fire on their own key (SimTank.fireMgs), with bullets.
  if (!gun || isMg(gun)) return false;
  const spec = gunSpec(gun);
  spawn({
    pos: [...m.pos],
    vel: [m.dir[0] * spec.shellSpeed, m.dir[1] * spec.shellSpeed, m.dir[2] * spec.shellSpeed],
    owner: t.uid,
    team: t.team,
    penetration: spec.penetration,
    damage: spec.damage,
    caliber: gun.caliber,
    age: 0,
  });
  t.ammo -= 1;
  g.reload = spec.reload;
  return true;
}

/** Parameter t in [0,1] where segment a->b first meets the ball (0 if it starts inside), or null. */
export function segmentSphere(a: V3, b: V3, center: V3, radius: number): number | null {
  const d = sub3(b, a);
  const from = sub3(a, center);
  const qa = dot3(d, d);
  const qb = dot3(from, d);
  const qc = dot3(from, from) - radius * radius;
  if (qc <= 0) return 0;
  const disc = qb * qb - qa * qc;
  if (qa < 1e-12 || disc < 0) return null;
  const t = (-qb - Math.sqrt(disc)) / qa;
  return t >= 0 && t <= 1 ? t : null;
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

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Parameter t in [0,1] where segment a->b first enters the upright cylinder from y0 to y1, or null. */
function segmentCylinder(a: V3, b: V3, x: number, z: number, r: number, y0: number, y1: number): number | null {
  let t0 = 0;
  let t1 = 1;
  const dy = b[1] - a[1];
  if (Math.abs(dy) < 1e-12) {
    if (a[1] < y0 || a[1] > y1) return null;
  } else {
    const ta = (y0 - a[1]) / dy;
    const tb = (y1 - a[1]) / dy;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  }
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const ox = a[0] - x;
  const oz = a[2] - z;
  const qa = dx * dx + dz * dz;
  const qb = ox * dx + oz * dz;
  const qc = ox * ox + oz * oz - r * r;
  if (qa < 1e-12) {
    if (qc > 0) return null;
  } else {
    const disc = qb * qb - qa * qc;
    if (disc < 0) return null;
    const root = Math.sqrt(disc);
    t0 = Math.max(t0, (-qb - root) / qa);
    t1 = Math.min(t1, (-qb + root) / qa);
  }
  return t0 <= t1 ? t0 : null;
}

/** Whether the ground-plane bounding box of a->b comes within r of (x, z); cheap, so props are sifted by it first. */
const nearSegment = (a: V3, b: V3, x: number, z: number, r: number): boolean =>
  x >= Math.min(a[0], b[0]) - r && x <= Math.max(a[0], b[0]) + r && z >= Math.min(a[2], b[2]) - r && z <= Math.max(a[2], b[2]) + r;

/**
 * Where segment a->b first meets the ground, a stone or an unrotated box obstacle, as a fraction of its
 * length; null if nothing is in the way.
 */
export function firstCover(cover: Cover, a: V3, b: V3, hit?: { prop?: Stone | StaticBoxInfo }): number | null {
  let stop = cover.terrain.raycastGround(a, b) ?? Infinity;
  for (const s of cover.stones) {
    if (!nearSegment(a, b, s.x, s.z, s.r)) continue;
    const ground = cover.terrain.heightAt(s.x, s.z);
    const u = segmentCylinder(a, b, s.x, s.z, s.r, ground - STONE_DEPTH, ground + s.h);
    if (u !== null && u < stop) {
      stop = u;
      if (hit) hit.prop = s;
    }
  }
  for (const o of cover.obstacles) {
    if (o.yaw !== 0 || o.pitch !== 0) continue;
    let u = segmentBox(
      a,
      b,
      [o.center[0] - o.half[0], o.center[1] - o.half[1], o.center[2] - o.half[2]],
      [o.center[0] + o.half[0], o.center[1] + o.half[1], o.center[2] + o.half[2]],
    );
    // Match the stepped gables drawn by settlement(), including hits above the eaves.
    if (o.roof && Math.max(a[1],b[1]) >= o.center[1]+o.half[1]) {
      const [x,y,z] = o.center;
      const [w,h,d] = o.half;
      for(let row = 0;row<7;row++){
        const hw = o.roof.across ? w : w*(1-row/7);
        const hd = o.roof.across ? d*(1-row/7) : d;
        const r = segmentBox(a,b,[x-hw,y+h,z-hd],[x+hw,y+h+o.roof.rise*(row+1)/7,z+hd]);
        if(r!==null && (u===null || r<u)) u=r;
      }
    }
    if (u !== null && u < stop) {
      stop = u;
      if (hit) hit.prop = o;
    }
  }
  return stop === Infinity ? null : stop;
}

/** Fells every standing tree whose trunk or crown the shell's move a->b passes through, along its path. */
function fellTrees(trees: SimTree[], terrain: Terrain, a: V3, b: V3): void {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const flat = Math.hypot(dx, dz);
  if (flat < 1e-9) return;
  for (const t of trees) {
    if (t.fallen || !nearSegment(a, b, t.x, t.z, CANOPY.radius)) continue;
    const ground = terrain.heightAt(t.x, t.z);
    const top = ground + t.h;
    const hit =
      segmentCylinder(a, b, t.x, t.z, t.r, ground - STONE_DEPTH, top) !== null ||
      segmentCylinder(a, b, t.x, t.z, CANOPY.radius, ground + CANOPY.from * t.h, top) !== null;
    if (hit) t.fallen = { x: dx / flat, z: dz / flat };
  }
}

/**
 * Advances every shell by one fixed sub-step h. Each move is an exact segment test against the
 * ground, stones, walls and enemy solids (no tunnelling at any speed). Trees it passes through fall
 * but do not stop it. Returns the surviving shells.
 */
export function stepShells(
  tanks: SimTank[],
  shells: Shell[],
  h: number,
  hits: HitEvent[],
  world: Cover & { trees: SimTree[]; bushes?: readonly Stone[];
    hitScenery?(prop: Stone | StaticBoxInfo, point: V3, player: boolean): void;
    onTrail?: (shell: Shell, from: V3, to: V3, ground: boolean) => void },
  rng: () => number,
): Shell[] {
  const alive: Shell[] = [];
  for (const s of shells) {
    const p0: V3 = [...s.pos];
    s.vel[1] -= GUN.GRAVITY * h;
    const p1: V3 = [p0[0] + s.vel[0] * h, p0[1] + s.vel[1] * h, p0[2] + s.vel[2] * h];
    s.age += h;
    if (!p1.every(Number.isFinite)) continue;

    // Where cover stops the shell. Tanks are only tested up to there: resolving a hit damages them.
    const hit: { prop?: Stone | StaticBoxInfo } = {};
    const stop = firstCover(world, p0, p1, hit);
    const end = stop === null ? p1 : lerp3(p0, p1, stop);

    let best: HitEvent | null = null;
    let bestDist = Infinity;
    for (const t of tanks) {
      if (stop === 0 || t.uid === s.owner || t.team === s.team) continue;
      const e = resolveHit(t, p0, end, s, rng);
      if (!e) continue;
      // Leaves knocked off on the way past do not stop the shell.
      if (e.result === 'clipped') {
        hits.push(e);
        continue;
      }
      const d = dist(p0, e.point);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    world.onTrail?.(s, p0, best ? best.point : end, !best && stop !== null);
    const finish = best ? best.point : end;
    fellTrees(world.trees, world.terrain, p0, finish);
    // Bushes break without stopping flight. Removal shortens the live array.
    if (world.bushes && world.hitScenery) {
      for (let i = world.bushes.length - 1; i >= 0; i--) {
        const b = world.bushes[i];
        if (!nearSegment(p0, finish, b.x, b.z, b.r)) continue;
        const y = world.terrain.heightAt(b.x, b.z);
        const u = segmentCylinder(p0, finish, b.x, b.z, b.r, y, y + b.h);
        if (u !== null) world.hitScenery(b, lerp3(p0, finish, u), s.team === 'player');
      }
    }
    if (!best && hit.prop) world.hitScenery?.(hit.prop, end, s.team === 'player');
    if (best) {
      hits.push(best);
      continue;
    }
    if (stop !== null) continue;
    if (s.age >= GUN.SHELL_LIFE) continue;
    if (Math.abs(p1[0]) > GUN.ARENA_LIMIT || Math.abs(p1[2]) > GUN.ARENA_LIMIT) continue;
    s.pos = p1;
    alive.push(s);
  }
  return alive;
}
