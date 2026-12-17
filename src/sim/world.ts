import RAPIER from '@dimforge/rapier3d-compat';
import { firstTurretId, sponsonSlot, sponsonsOf, turretFrameChain, turretHeadingOf, turretOriginOf, turretsOf } from '../tank/turrets';
import { BLANKET, beamLeft, coverLeft, DECOY_SPECS, SMOKE_SPECS } from '../tank/camo';
import { BEAM } from '../tank/design';
import { concealment, CONCEALMENT, type Concealment } from '../tank/concealment';
import { computeStats, maxRoundSize, turretPivot, turretTurnRate, type Stats } from '../tank/design';
import { boundsOf, buildSolid, hullSolids, plateThickness, sponsonSolid, turretSolidById, turretSolidOf, type Solid } from '../tank/geometry';
import { createDamageState, status as damageStatus, stepDamage, trackBoxes, HP, type DamageState, type TankStatus, type TrackBox } from '../tank/damage';
import { AMBUSH_BONUS, AMBUSH_MIN_AMOUNT, AMBUSH_REARM, createGuns, fireGun, fireMgs, fireSponsons, fireTurrets, firstCover, fromTurretFrame, muzzleOf, stepGuns, stepShells, STONE_DEPTH, type GunSlot, type GunState, type HitEvent, type Shell, type TurretRig } from './combat';
import { ammoSpec, BOW_GUN_X, COAX_X, engineSpec, fuelSpec, gunSpec, isMg, mgBoxSpec, mgSpec } from '../tank/parts';
import { stepBullets, type Bullet, type MgHitEvent } from './bullets';
import { mulberry32 } from '../tank/scenery';
import { runningLayout, TRACK_THICKNESS } from '../tank/running';
import type { LevelDef } from '../tank/levels';
import { levelScenery, type Bush, type Prop, type Stone, type Tree } from '../tank/scenery';
import { mountPoint } from '../tank/mounting';
import { DECOY, type Decoy } from '../tank/decoy';
import { SMOKE, SMOKE_BEHAVIOUR, smokeBlocks, type SmokeCloud } from '../tank/smoke';
import { canSee, eyesOf, flashSeen, samplePoints, SPOTTING, type Eye } from '../tank/spotting';
import { engineNoise, hearRange, shotNoiseRange } from '../tank/noise';
import { GROUND_HALF, Terrain } from '../tank/terrain';
import type { Armor, Design, Gun, V3 } from '../tank/types';

type Q4 = [number, number, number, number];

export interface TankInput {
  throttle: number;
  steer: number;
}

export interface StaticBoxInfo {
  roof?: { rise: number; across: boolean };
  center: V3;
  half: V3;
  yaw: number;
  pitch: number;
}

export interface SceneryHit {
  prop: Prop | StaticBoxInfo;
  kind: 'rock' | 'building' | 'wall' | 'bush';
  point: V3;
  remaining: number;
  total: number;
  player: boolean;
  restored: boolean;
}

export interface SimTree extends Tree {
  /** Unit ground-plane direction the tree fell toward; null while it stands. */
  fallen: null | { x: number; z: number };
}

export const TUNING = {
  FIXED_DT: 1 / 60,
  /** Ray length below a wheel's bottom plus the part of it that is taken up at rest. */
  SUSP_TRAVEL: 0.35,
  /** Spring compression (m) at which the springs carry the static weight. */
  SUSP_REST_COMPRESSION: 0.2,
  /** Damping ratio of the suspension (1 = critical). */
  SUSP_DAMPING_RATIO: 0.6,
  /** Max total drive force = DRIVE_FRAC * engine W / topSpeed (above 1: low gears). */
  DRIVE_FRAC: 3,
  /** Speed error (m/s) at which the drive force saturates. */
  DRIVE_SAT_SPEED: 1.0,
  /** Lateral grip relative to the track grip. */
  LATERAL_GRIP_SCALE: 0.6,
  /** Fraction of lateral slip removed per step (impulse model). */
  LATERAL_STIFFNESS: 0.8,
  /** Lever arm of the lateral grip about the centre of mass; below 1 lets long hulls turn. */
  LATERAL_ARM: 0.4,
  /** Yaw rate (rad/s) that full steer asks the tracks for. */
  TURN_RATE: 1.8,
  /** Braking (m/s^2 equivalent) on a track that cannot drive. */
  ROLL_BRAKE: 0.3,
  ANGULAR_DAMPING: 1.2,
  LINEAR_DAMPING: 0.05,
  SPEED_CLAMP: 1.03,
  FLIP_UP_DOT: 0.2,
  FLIP_SECONDS: 3,
  /** Tanks are put back once they leave this. */
  ARENA_HALF: GROUND_HALF - 20,
  GROUND_HALF,
  /** A tank whose centre of mass is this far under the terrain has fallen through it. */
  SUNK_DEPTH: 0.2,
  /** A radian per second of turning counts as this many m/s of movement, for concealment. */
  TURN_MOTION: 2,
  /** Height above its design origin from which a tank is taken to look, for concealment (m). */
  LOOK_HEIGHT: 2,
  /** Above this speed (m/s) a tree falls the way the tank is moving, else away from its middle. */
  FELL_SPEED: 0.5,
  /** Natural frequency (rad/s) of the soft spring that keeps two tanks apart. */
  PUSH_OMEGA: 10,
  /** Damping ratio of that spring (applied while the tanks close in). */
  PUSH_DAMPING: 0.8,
} as const;

/**
 * Collision groups (membership in the high half, what it collides with in the low half). Tank hulls
 * collide with the ground and obstacles, never with each other (see SimWorld.pushApart). Stones touch
 * only each tank's bumper (see SimTank.addBumper).
 */
const GROUP_WORLD = 0x0001;
const GROUP_HULL = 0x0002;
const GROUP_STONE = 0x0004;
const GROUP_BUMPER = 0x0008;
const HULL_GROUPS = (GROUP_HULL << 16) | GROUP_WORLD;
const BUMPER_GROUPS = (GROUP_BUMPER << 16) | GROUP_STONE;
/** The ground and obstacles. */
const WORLD_GROUPS = (GROUP_WORLD << 16) | 0xffff;
const STONE_GROUPS = (GROUP_STONE << 16) | GROUP_BUMPER;
/** Suspension rays see the world only, not other tanks' hulls. */
const RAY_GROUPS = (0xffff << 16) | GROUP_WORLD;

/** What one tank knows of one enemy it has seen at least once. */
export interface Contact {
  /** The enemy's uid. */
  uid: string;
  /** Seen at the last look. */
  visible: boolean;
  /** World position of the enemy's design origin when last seen. */
  lastPos: V3;
  /** SimWorld.time of that look. */
  lastSeen: number;
  /** Not seen but heard: lastPos is only near the enemy (offset), never its true position. */
  heard?: boolean;
  /** A decoy lure (Task 5). */
  lure?: boolean;
  /** SimWorld.time of the last hearing update of this contact. */
  heardAt?: number;
}

/** How long a shot cancels sneaking (s), how long a heard contact stays worth following (s). */
export const SNEAK_BLOCK = 3;
export const HEARD_STALE = 15;
/** Least seconds between two hearing updates of one contact. */
const HEAR_INTERVAL = 2;

const T = TUNING;
/** Physics sub-steps between two looks of a tank. */
const LOOK_TICKS = Math.round(SPOTTING.INTERVAL / TUNING.FIXED_DT);
const STEEL = 7850; // kg/m3, as in tank/design.ts

function qRotate(q: Q4, v: V3): V3 {
  const [x, y, z, w] = q;
  // v' = v + 2w(q x v) + 2 q x (q x v)
  const cx = y * v[2] - z * v[1];
  const cy = z * v[0] - x * v[2];
  const cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx),
  ];
}
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
function yawQuat(yaw: number): Q4 {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}
const xyz = (v: V3) => ({ x: v[0], y: v[1], z: v[2] });

const gunMass = (g: Gun): number => (isMg(g) ? mgSpec(g).mass : gunSpec(g).mass);

/** Mass-weighted centre of the components, hull-local. */
export function centreOfMass(d: Design, hull: Solid[], stats: Stats): V3 {
  const { min, max } = boundsOf(hull)!;
  const pivot = turretPivot(d) ?? [0, max[1], 0];
  let sum: V3 = [0, 0, 0];
  let total = 0;
  const put = (kg: number, at: V3): void => {
    sum = add(sum, scale(at, kg));
    total += kg;
  };
  const plates = (s: Solid | null, armor: Armor, offset: V3, heading = 0): void => {
    for (const f of s?.faces ?? []) {
      const centre = fromTurretFrame(scale(f.verts.reduce<V3>(add, [0, 0, 0]), 1 / f.verts.length), [0, 0, 0], heading);
      const mm = plateThickness(armor, f.cls);
      put(f.area * (mm / 1000) * STEEL, add(centre, offset));
    }
  };

  hull.forEach((solid, i) =>
    plates(
      i === 0 ? solid : { ...solid, faces: solid.faces.filter((f) => f.cls !== 'bottom') },
      d.hull.armor,
      [0, 0, 0],
    ),
  );
  for (const turret of turretsOf(d)) {
    const origin = turretOriginOf(d, turret.id);
    const heading = turretHeadingOf(d, turret.id);
    plates(turretSolidById(d, turret.id), turret.armor, origin, heading);
    put(gunMass(turret.gun), add(origin, [0, turret.gunY, 0]));
    if (turret.coax) put(gunMass(turret.coax), add(origin, fromTurretFrame([COAX_X, turret.gunY, 0], [0, 0, 0], heading)));
  }
  if (d.casemate) put(gunMass(d.casemate.gun), [0, d.casemate.y, max[2]]);
  if (d.bowGun) put(gunMass(d.bowGun.gun), [BOW_GUN_X, d.bowGun.y, max[2]]);
  for (const p of d.parts) if (p.kind === 'cupola' && p.mg) put(gunMass(p.mg), mountPoint(d, p.mount));
  for (const s of sponsonsOf(d)) {
    const box = sponsonSolid(d, s);
    const out = s.side === 'left' ? 1 : -1;
    plates({ ...box, faces: box.faces.filter((f) => f.normal[0] * out > -0.5) }, { front: s.armor, side: s.armor, rear: s.armor, top: s.armor }, [0, 0, 0]);
    const outer = boundsOf([box]);
    if (outer) put(gunMass(s.gun), [(s.side === 'left' ? 1 : -1) * Math.max(Math.abs(outer.min[0]), Math.abs(outer.max[0])), s.y, s.z]);
  }
  for (const i of d.internals) {
    const spec = i.kind === 'engine' ? engineSpec(i) : i.kind === 'fuel' ? fuelSpec(i) : i.kind === 'mgbox' ? mgBoxSpec(i) : ammoSpec(i, maxRoundSize(d));
    const onTurret = turretsOf(d).some((x) => x.id === i.mount);
    put(spec.mass, i.mount === 'hull' ? i.pos : add(onTurret ? fromTurretFrame(i.pos, [0, 0, 0], turretHeadingOf(d, i.mount)) : i.pos, onTurret ? turretOriginOf(d, i.mount) : pivot));
  }
  // What is left of the total is the running gear, level with the wheel centres.
  put(Math.max(0, stats.mass - total), [0, min[1], (min[2] + max[2]) / 2]);
  return scale(sum, 1 / total);
}

/** The chain of frames of every turret; ring centres are relative to what each turret stands on. */
function buildRigs(d: Design): Map<string, TurretRig> {
  const rigs = new Map<string, TurretRig>();
  for (const t of d.turrets) {
    const frames = turretFrameChain(d, t.id);
    const offset = frames[frames.length - 1]?.offset ?? [0, 0, 0];
    rigs.set(t.id, { id: t.id, parent: t.parent, offset, mountYaw: Number.isFinite(t.mountYaw) ? t.mountYaw : 0, solid: turretSolidById(d, t.id), turnRate: turretTurnRate(d, t.id), chain: [] });
  }
  for (const rig of rigs.values()) {
    const ids = turretFrameChain(d, rig.id).map((f) => f.turret.id);
    rig.chain = ids.map((id) => rigs.get(id)!);
  }
  return rigs;
}

interface Ray {
  /** This spring's share of the weight, relative to the average. */
  load: number;
  /** +1 is the left track (+x), -1 the right. */
  side: 1 | -1;
  /** Ray origin in design (= body) coordinates. */
  local: V3;
  length: number;
}

export class SimTank {
  surface: 'Dry' | 'Ice' | 'Mud' = 'Dry';
  stuck = 0;
  /** The single source of truth for damage; fuel, ammo, mobility and guns read from it. */
  readonly damage: DamageState;
  /** Hull-frame boxes round the drawn tracks. */
  readonly trackBoxes: TrackBox[];
  /** Working drive parts, derived from `damage` (writing false destroys the part, true repairs it). */
  readonly mobility: { engine: boolean; leftTrack: boolean; rightTrack: boolean } = (() => {
    const self = this;
    const engines = () => self.design.internals.filter((i) => i.kind === 'engine');
    return {
      get engine() {
        return !self.damage.exploded && engines().every((e) => self.damage.internals[e.id] > 0);
      },
      set engine(v: boolean) {
        for (const e of engines()) self.damage.internals[e.id] = v ? HP.engine : 0;
      },
      get leftTrack() {
        return self.damage.tracks.left > 0;
      },
      set leftTrack(v: boolean) {
        self.damage.tracks.left = v ? HP.track : 0;
      },
      get rightTrack() {
        return self.damage.tracks.right > 0;
      },
      set rightTrack(v: boolean) {
        self.damage.tracks.right = v ? HP.track : 0;
      },
    };
  })();
  /**
   * Each turret's TRAVERSE yaw (rad), by turret id: its turning from its own heading (mountYaw), which
   * is 0 at the start of a fight. The turret frame's rotation relative to what it stands on is
   * `mountYaw + turretYaws[id]` (TurretRig.mountYaw).
   */
  readonly turretYaws: Record<string, number> = {};
  /** The first turret's yaw (rad); 0 without a turret. */
  get turretYaw(): number {
    return this.turretYaws[firstTurretId(this.design)] ?? 0;
  }
  set turretYaw(v: number) {
    if (this.design.turrets.length) this.turretYaws[firstTurretId(this.design)] = v;
  }
  /** Every turret by id: its place in the chain, solid and turn rate. */
  readonly turretRigs: ReadonlyMap<string, TurretRig>;
  /** Litres left; no drive at 0. */
  get fuel(): number {
    return this.damage.fuel;
  }
  set fuel(v: number) {
    this.damage.fuel = v;
  }
  /** Rounds left, shared by all guns. */
  get ammo(): number {
    return this.damage.ammo;
  }
  set ammo(v: number) {
    this.damage.ammo = v;
  }
  /** Drive and gun state derived from the damage. */
  status(): TankStatus {
    return damageStatus(this.design, this.damage);
  }
  /** True once the tank is destroyed (ammo explosion, or it can neither move nor shoot). */
  get dead(): boolean {
    return !this.status().alive;
  }
  guns: GunState[];
  /** World point all guns try to point at. */
  aimTarget: V3 | null = null;
  /** Hull blocks, lower first. */
  readonly hullSolids: Solid[];
  /** The sponson boxes in the hull frame, with the gun slot each carries. */
  readonly sponsonSolids: { slot: GunSlot; solid: Solid }[];
  readonly turretSolid: Solid | null;
  /** rad/s */
  readonly turretTurnRate: number;
  /** SimWorld.time up to which a shot gives this tank away. */
  revealedUntil = -Infinity;
  /** Seconds standing still (decays twice as fast while moving), for adaptive paint. */
  stillFor = 0;
  /** Seconds since an enemy last saw this tank or it last fired; a fresh tank starts armed for an ambush. */
  unseenFor = AMBUSH_REARM;
  /** Sneaking: top speed halved, engine noise cut, still-concealment kept. */
  sneak = false;
  /** SimWorld.time until which a shot blocks sneaking. */
  sneakBlockedUntil = -Infinity;
  /** Set by SimWorld: the world clock (s). */
  clock: () => number = () => 0;
  sneaking(): boolean {
    return this.sneak;
  }
  /** Switches sneaking on or off; on does nothing while a recent shot blocks it. */
  setSneak(on: boolean): void {
    if (on && this.clock() < this.sneakBlockedUntil) return;
    this.sneak = on;
  }
  /** Seconds a shot of this tank gives it away. */
  get revealSeconds(): number {
    return this.design.flashHider ? 1.5 : SPOTTING.REVEAL_SECONDS;
  }
  /** Metres at which this tank's muzzle flash is noticed. */
  get flashRange(): number {
    return this.design.flashHider ? 400 : SPOTTING.FLASH_RANGE;
  }
  /** How loud the engine is now (see tank/noise.ts). */
  noise(): number {
    return engineNoise(this.design, this.stats, this.speed(), { sneak: this.sneak, engineAlive: this.mobility.engine && !this.dead });
  }
  private blanket: 'off' | 'deploying' | 'on' | 'lost' = 'off';
  private blanketTimer = 0;
  /** The blanket: `off`, being thrown (`deploying`), over the tank (`on`), or destroyed for the fight (`lost`). */
  blanketState(): 'off' | 'deploying' | 'on' | 'lost' {
    return this.blanket;
  }
  /** Starts throwing the blanket; needs one, a living tank standing still, and none already out or lost. */
  throwBlanket(): boolean {
    if (!this.design.blanket || this.dead || this.blanket !== 'off' || this.motion() >= CONCEALMENT.STILL_SPEED) return false;
    this.blanket = 'deploying';
    this.blanketTimer = BLANKET.DEPLOY;
    return true;
  }
  /** @internal A shell hit destroys the blanket for the rest of the fight. */
  loseBlanket(): void {
    if (this.design.blanket) this.blanket = 'lost';
  }
  /** Runs the blanket's timer; true while it holds the tank (deploying), whose input is then ignored. */
  private stepBlanket(dt: number): boolean {
    if (this.blanket !== 'deploying' && this.blanket !== 'on') return false;
    const { throttle, steer } = this.input;
    if (Math.abs(throttle) > 0.05 || Math.abs(steer) > 0.05 || this.motion() >= CONCEALMENT.STILL_SPEED) {
      this.blanket = 'off';
      return false;
    }
    if (this.blanket === 'on') return false;
    this.blanketTimer -= dt;
    if (this.blanketTimer <= 0) this.blanket = 'on';
    return this.blanket === 'deploying';
  }
  /** @internal A shot ends sneaking for SNEAK_BLOCK s, and takes the blanket off. */
  firedShot(): void {
    if (this.blanket === 'on' || this.blanket === 'deploying') this.blanket = 'off';
    this.sneak = false;
    this.sneakBlockedUntil = this.clock() + SNEAK_BLOCK;
  }
  /** SimWorld.time of the last shell that struck this tank or its foliage. */
  hitAt = -Infinity;
  /** Smoke salvos left. */
  smokeLeft: number;
  /** Seconds until the launchers can fire again. */
  smokeCooldown = 0;
  /** Decoys left, and seconds until the next can be dropped. */
  decoysLeft: number;
  decoyCooldown = 0;
  /** Set by SimWorld: a decoy dropped here goes into the world. */
  onDecoy?: (decoy: Decoy) => void;
  /** Set by SimWorld: registers a dropped decoy. */
  spawnDecoy: (pos: V3) => Decoy = (pos) => ({ id: 0, owner: this.uid, pos, age: 0 });
  /** Set by SimWorld: where fired smoke goes. */
  spawnSmoke: (pos: V3, radius: number, life: number) => void = () => {};
  /** Set by SimWorld: how long ago (s) a shell last struck this tank; Infinity if none has. */
  sinceHit: () => number = () => Infinity;
  /** @internal Sub-steps left before SimWorld looks round for this tank. */
  lookIn = 0;
  private readonly turretOrigin: V3;
  private readonly sightPoints: V3[];
  /** Set by SimWorld: where fired shells go. */
  spawnShell: (s: Shell) => void = () => {};
  /** Set by SimWorld: SimWorld.blocked, for the AI's line of fire. */
  lineBlocked: (from: V3, to: V3) => boolean = () => false;
  /** Set by SimWorld: SimWorld.contact for this tank, for the AI. */
  contactOf: (target: SimTank) => Readonly<Contact> | null = () => null;
  /** Set by SimWorld: the factor `target`'s concealment leaves of this tank's view range. */
  concealmentOf: (target: SimTank) => number = () => 1;

  private readonly world: RAPIER.World;
  private readonly hullBounds: { min: V3; max: V3 };
  private input: TankInput = { throttle: 0, steer: 0 };
  private rays: Ray[] = [];
  private stats: Stats;
  /** L/s at full input. */
  private burn: number;
  private springK: number;
  private springC: number;
  private driveCapPerRay: number;
  private flipTimer = 0;
  private lastGood: { pos: V3; quat: Q4 };

  /** @internal */
  readonly body: RAPIER.RigidBody;

  /** Throws if the hull shape is not a solid. */
  constructor(
    world: RAPIER.World,
    readonly uid: string,
    readonly design: Design,
    pos: V3,
    readonly team: 'player' | 'enemy',
    private readonly ground: () => Terrain,
  ) {
    const solids = hullSolids(design);
    if (!buildSolid(design.hull.shape)) throw new Error('Cannot spawn a tank: the hull shape is not a solid.');
    this.stats = computeStats(design);
    this.damage = createDamageState(design);
    this.smokeLeft = SMOKE_SPECS[design.smoke].salvos;
    this.decoysLeft = DECOY_SPECS[design.decoy ?? 'none'].uses;
    this.trackBoxes = trackBoxes(design);
    this.turretTurnRate = this.stats.turretTurnRate;
    this.turretRigs = buildRigs(design);
    for (const t of design.turrets) this.turretYaws[t.id] = 0;
    this.hullSolids = solids;
    this.sponsonSolids = sponsonsOf(design).map((s) => ({ slot: sponsonSlot(s.side), solid: sponsonSolid(design, s) }));
    this.turretSolid = turretSolidOf(design);
    this.turretOrigin = mountPoint(design, { body: firstTurretId(design), pos: [0, 0, 0], normal: [0, 0, 1] });
    this.sightPoints = samplePoints(design, this.turretOrigin);
    this.burn = design.internals.reduce((sum, i) => sum + (i.kind === 'engine' ? engineSpec(i).burn : 0), 0);

    this.hullBounds = boundsOf(solids)!;
    const { min, max } = this.hullBounds;
    const { wheelRadius, trackWidth } = design.running;
    const length = max[2] - min[2];

    const lift = T.SUSP_TRAVEL - T.SUSP_REST_COMPRESSION; // so the tracks touch the ground at rest
    // Stiffer springs toward the heavy end, so the tank rests level.
    const com = centreOfMass(design, solids, this.stats);
    const points = this.trackPoints();
    const mean = points.reduce((sum, p) => sum + p[2], 0) / points.length;
    const variance = points.reduce((sum, p) => sum + (p[2] - mean) ** 2, 0) / points.length;
    const tilt = variance > 0 ? (com[2] - mean) / variance : 0;
    for (const [x, y, z] of points) {
      this.rays.push({
        load: clamp(1 + tilt * (z - mean), 0.25, 1.75),
        side: x > 0 ? 1 : -1,
        local: [x, y + wheelRadius + TRACK_THICKNESS + lift, z],
        length: wheelRadius + TRACK_THICKNESS + T.SUSP_TRAVEL,
      });
    }

    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos[0], pos[1], pos[2])
        .setAngularDamping(T.ANGULAR_DAMPING)
        .setLinearDamping(T.LINEAR_DAMPING)
        .setCanSleep(false),
    );
    this.lastGood = { pos: [...pos], quat: [0, 0, 0, 1] };

    // Inertia of a uniform box spanning the hull, tracks and wheels.
    const m = this.stats.mass;
    const w = 2 * (max[0] + trackWidth);
    const h = max[1] - min[1] + wheelRadius;
    // One convex collider per block; the first carries all the mass.
    solids.forEach((solid, index) => {
      const corners = solid.faces.flatMap((f) => f.verts.flat());
      let collider = RAPIER.ColliderDesc.convexHull(new Float32Array(corners))!;
      collider =
        index === 0
          ? collider.setMassProperties(
              m,
              xyz(com),
              xyz(scale([h * h + length * length, w * w + length * length, w * w + h * h], m / 12)),
              { x: 0, y: 0, z: 0, w: 1 },
            )
          : collider.setDensity(0);
      world.createCollider(
        collider
          .setFriction(0)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setRestitution(0)
          .setCollisionGroups(HULL_GROUPS),
        this.body,
      );
    });
    this.addBumper(world, com);
    this.world = world;
    this.guns = createGuns(this);

    const n = this.rays.length;
    this.springK = (m * 9.81) / (n * T.SUSP_REST_COMPRESSION);
    this.springC = 2 * T.SUSP_DAMPING_RATIO * Math.sqrt(this.springK * (m / n));
    this.driveCapPerRay = (T.DRIVE_FRAC * this.stats.power * 1000) / Math.max(this.stats.topSpeed, 1) / n;
  }

  /**
   * The one collider stones touch: a massless upright box round the hull and the drawn tracks, which
   * stick out beyond the hull's sides. The hull's own sloped plates would ride up a stone and rear the
   * tank; this box has vertical faces and is centred on the height of the centre of mass, so a blow from
   * a stone does not pitch it. It reaches down to the underside of the tracks.
   */
  private addBumper(world: RAPIER.World, com: V3): void {
    const boxes = [this.hullBounds, ...this.trackBoxes];
    const lo = (axis: number): number => Math.min(...boxes.map((b) => b.min[axis]));
    const hi = (axis: number): number => Math.max(...boxes.map((b) => b.max[axis]));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid((hi(0) - lo(0)) / 2, com[1] - lo(1), (hi(2) - lo(2)) / 2)
        .setTranslation((lo(0) + hi(0)) / 2, com[1], (lo(2) + hi(2)) / 2)
        .setDensity(0)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0)
        .setCollisionGroups(BUMPER_GROUPS),
      this.body,
    );
  }

  /** Turret ring centre, hull-local; null without a turret that sits on a deck. */
  turretPivotLocal(): V3 | null {
    return turretPivot(this.design);
  }

  /** Points every gun at a world point (turret yaw, elevation, casemate within its arc). */
  aimAt(world: V3): void {
    if (world.every(Number.isFinite)) this.aimTarget = [...world];
  }

  /** Opens or closes hatches, visors and armoured optics. */
  setOpen(open: boolean): void {
    this.damage.open = open;
  }

  /** Returns whether they are now open. */
  toggleOpen(): boolean {
    this.setOpen(!this.damage.open);
    return this.damage.open;
  }

  /** The places the crew can look from, hatches as they are or as given; none once destroyed. */
  eyes(open: boolean = this.damage.open): Eye[] {
    if (this.dead) return [];
    return eyesOf({
      design: this.design,
      parts: this.damage.parts,
      open,
      turretYaw: this.turretYaw,
      turretYaws: this.turretYaws,
      turretOrigin: this.turretOrigin,
      guns: this.guns,
      toWorld: (p) => this.toWorld(p),
      cover: coverLeft(this.design, this.damage.knocked),
      ...(this.blanket === 'on' && { blanketLoss: BLANKET.OBSTRUCTION }),
    });
  }

  /** World points of this tank that another may catch sight of. */
  visiblePoints(): V3[] {
    return this.sightPoints.map((p) => this.toWorld(p));
  }

  /** Whether the optics, with hatches open or closed, show `target` as things stand. */
  wouldSee(target: SimTank, open: boolean): boolean {
    return canSee(this.eyes(open), target.visiblePoints(), this.lineBlocked, this.concealmentOf(target));
  }

  /**
   * A turret's bearing relative to the hull: the mountYaw and traverse yaw of it and of the turrets
   * under it, summed (the way its gun points); 0 for an unknown id.
   */
  turretWorldYaw(id: string): number {
    return (this.turretRigs.get(id)?.chain ?? []).reduce((sum, r) => sum + r.mountYaw + (this.turretYaws[r.id] ?? 0), 0);
  }

  /** Fires every ready turret gun at once (each reloads on its own); true if any fired. */
  fireTurrets(): boolean {
    return fireTurrets(this, this.spawnShell);
  }

  /** The hull gun input: the hull gun and every sponson gun that is ready; true if any fired. */
  fireHull(): boolean {
    const sponsons = fireSponsons(this, this.spawnShell);
    return fireGun(this, 'casemate', this.spawnShell) || sponsons;
  }

  /** Set by SimWorld: where fired machine gun bullets go. */
  /** `slot` is the gun that fired. */
  spawnBullet: (b: Bullet, slot: GunSlot) => void = () => {};
  /** Random source for bullet spread; seeded, so a fight replays. */
  mgRng: () => number = mulberry32(1);

  /**
   * The machine gun input, called every step with the state of the key: while held, every machine gun
   * that is whole, has a round in the pool and has cooled fires a bullet. True if any fired.
   */
  fireMgs(held: boolean, spawn: (b: Bullet, slot: GunSlot) => void = this.spawnBullet): boolean {
    return fireMgs(this, held && !this.dead, spawn, this.mgRng);
  }

  /** Fires one gun if it exists, is ready and there is ammo. */
  fire(slot: GunSlot): boolean {
    return fireGun(this, slot, this.spawnShell);
  }

  /** The way the launchers fire, as a ground-plane heading: the turret's, or the hull's without one. */
  smokeHeading(): number {
    const yaw = turretsOf(this.design)[0] ? this.turretWorldYaw(firstTurretId(this.design)) : 0;
    const [from, to] = [this.toWorld([0, 0, 0]), this.toWorld([Math.sin(yaw), 0, Math.cos(yaw)])];
    return Math.atan2(to[0] - from[0], to[2] - from[2]);
  }

  /** Fires a smoke salvo if there is one left and the launchers are ready. */
  fireSmoke(): boolean {
    if (this.dead || this.smokeLeft < 1 || this.smokeCooldown > 0) return false;
    const b = SMOKE_BEHAVIOUR[this.design.smoke];
    // Behind the hull (negative distance) is opposite the hull heading, whatever the turret does.
    const yaw = b.distance < 0 ? this.hullHeading() : this.smokeHeading();
    const [x, , z] = this.pose().pos;
    const at: V3 = [x + Math.sin(yaw) * b.distance, 0, z + Math.cos(yaw) * b.distance];
    at[1] = this.ground().heightAt(at[0], at[2]) + SMOKE.RISE;
    this.smokeLeft -= 1;
    this.smokeCooldown = b.cooldown;
    this.spawnSmoke(at, b.radius, b.life);
    return true;
  }

  /** The hull's heading as a ground-plane yaw. */
  hullHeading(): number {
    const [from, to] = [this.toWorld([0, 0, 0]), this.toWorld([0, 0, 1])];
    return Math.atan2(to[0] - from[0], to[2] - from[2]);
  }

  /** Drops a decoy ahead of the hull if one is left and the last has had time to settle. */
  deployDecoy(): boolean {
    if (this.dead || this.decoysLeft < 1 || this.decoyCooldown > 0) return false;
    const yaw = this.hullHeading();
    const [x, , z] = this.pose().pos;
    const at: V3 = [x + Math.sin(yaw) * DECOY.DISTANCE, 0, z + Math.cos(yaw) * DECOY.DISTANCE];
    at[1] = this.ground().heightAt(at[0], at[2]);
    this.decoysLeft -= 1;
    this.decoyCooldown = DECOY.COOLDOWN;
    const decoy = this.spawnDecoy(at);
    this.onDecoy?.(decoy);
    return true;
  }

  /** Barrel tip and unit direction in world coordinates; null if the slot has no gun. */
  muzzle(slot: GunSlot): { pos: V3; dir: V3 } | null {
    return muzzleOf(this, slot);
  }

  /** Where the drawn tracks meet the ground at rest (hull-local), one per road wheel. */
  trackPoints(): V3[] {
    return runningLayout(this.design.running, this.hullBounds.min, this.hullBounds.max, this.design.hull.shape).contacts;
  }

  setInput(i: TankInput): void {
    const f = (v: number) => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);
    this.input = { throttle: f(i.throttle), steer: f(i.steer) };
  }

  toWorld(l: V3): V3 {
    const { pos, quat } = this.pose();
    return add(pos, qRotate(quat, l));
  }

  toLocal(w: V3): V3 {
    const { pos, quat } = this.pose();
    return qRotate([-quat[0], -quat[1], -quat[2], quat[3]], sub(w, pos));
  }

  mass(): number {
    return this.stats.mass;
  }

  /** How fast the tank is moving over the ground, turning on the spot included (m/s). */
  motion(): number {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.z) + T.TURN_MOTION * Math.abs(this.body.angvel().y);
  }

  /** In world coordinates; valid after the first step. */
  centerOfMass(): V3 {
    const c = this.body.worldCom();
    return [c.x, c.y, c.z];
  }

  /** Pose of the design origin. */
  pose(): { pos: V3; quat: Q4 } {
    const t = this.body.translation();
    const r = this.body.rotation();
    return { pos: [t.x, t.y, t.z], quat: [r.x, r.y, r.z, r.w] };
  }

  /** Teleport (also used for respawn); zeroes velocities. */
  setPose(pos: V3, quat: Q4): void {
    this.body.setTranslation(xyz(pos), true);
    this.body.setRotation({ x: quat[0], y: quat[1], z: quat[2], w: quat[3] }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /** Ground-plane box under the hull and tracks: centre, forward and right unit vectors, half extents. */
  footprint(): { c: [number, number]; f: [number, number]; r: [number, number]; hf: number; hr: number } | null {
    const { pos, quat } = this.pose();
    const f = qRotate(quat, [0, 0, 1]);
    const len = Math.hypot(f[0], f[2]);
    if (len < 0.3) return null;
    const fx = f[0] / len;
    const fz = f[2] / len;
    const { min, max } = this.hullBounds;
    const halfW = max[0] + this.design.running.trackWidth + 0.03;
    const mid = (min[2] + max[2]) / 2;
    return {
      c: [pos[0] + fx * mid, pos[2] + fz * mid],
      f: [fx, fz],
      r: [fz, -fx],
      hf: (max[2] - min[2]) / 2,
      hr: halfW,
    };
  }

  /** True while the tank still carries its unditching beam. */
  hasBeam(): boolean {
    return beamLeft(this.design, this.damage.knocked);
  }

  /**
   * Bogs the tank down for `seconds`; the beam halves that. Only soft ground bogs a tank (marsh skis
   * keep `surface` at 'Dry'), so on dry ground this does nothing. Returns the stuck time set.
   */
  bog(seconds: number): number {
    if (this.surface !== 'Mud') return 0;
    this.stuck = this.hasBeam() ? seconds * BEAM.stuckFactor : seconds;
    return this.stuck;
  }

  /** @internal Adds a horizontal impulse at the centre of mass. */
  push(x: number, z: number): void {
    this.body.applyImpulse({ x, y: 0, z }, true);
  }

  private forward(): V3 {
    return qRotate(this.pose().quat, [0, 0, 1]);
  }

  /** Forward speed in m/s along the tank's +z. */
  speed(): number {
    const v = this.body.linvel();
    return dot([v.x, v.y, v.z], this.forward());
  }

  /** Yaw of the forward vector: forward = (sin yaw, 0, cos yaw). */
  headingYaw(): number {
    const f = this.forward();
    return Math.atan2(f[0], f[2]);
  }

  /** @internal called by SimWorld before each physics step. */
  applyForces(dt: number): void {
    this.smokeCooldown = Math.max(0, this.smokeCooldown - dt);
    this.decoyCooldown = Math.max(0, this.decoyCooldown - dt);
    this.stillFor = this.motion() < CONCEALMENT.STILL_SPEED ? this.stillFor + dt : Math.max(0, this.stillFor - 2 * dt);
    const body = this.body;
    const { pos, quat } = this.pose();
    const lv = body.linvel();
    const av = body.angvel();
    const com = this.centerOfMass();
    const lin: V3 = [lv.x, lv.y, lv.z];
    const ang: V3 = [av.x, av.y, av.z];
    const fwd = qRotate(quat, [0, 0, 1]);
    const share = body.mass() / this.rays.length;

    const powered = this.mobility.engine && this.fuel > 0 && !this.dead;
    const held = this.stepBlanket(dt);
    const throttle = held ? 0 : this.input.throttle;
    const steer = held ? 0 : this.input.steer;
    if (powered) {
      const load = Math.max(Math.abs(throttle), Math.abs(steer));
      this.fuel = Math.max(0, this.fuel - this.burn * load * dt);
    }
    // steer > 0 turns toward -x, so the +x track speeds up and the -x track slows down.
    this.stuck = Math.max(0, this.stuck - dt);
    const top = this.stuck ? 0 : this.stats.topSpeed * (this.surface === 'Mud' ? .64 : 1) * (this.sneak ? 0.5 : 1);
    const turn = steer * Math.min(top, T.TURN_RATE * Math.abs(this.rays[0].local[0]));
    const targetPlus = clamp(top * throttle + turn, -top, top);
    const targetMinus = clamp(top * throttle - turn, -top, top);

    for (const ray of this.rays) {
      const origin = add(pos, qRotate(quat, ray.local));
      const hit = this.world.castRayAndGetNormal(
        new RAPIER.Ray(xyz(origin), { x: 0, y: -1, z: 0 }),
        ray.length,
        true,
        undefined,
        RAY_GROUPS,
        undefined,
        body,
      );
      if (!hit) continue;
      const compression = ray.length - hit.timeOfImpact;
      if (compression <= 0) continue;
      const n: V3 = [hit.normal.x, hit.normal.y, hit.normal.z];
      const contact: V3 = [origin[0], origin[1] - hit.timeOfImpact, origin[2]];
      const pv = add(lin, cross(ang, sub(contact, com)));

      // Suspension.
      const fs = Math.max(0, ray.load * this.springK * compression - this.springC * dot(pv, n));

      // Ground-plane axes.
      const f = norm(sub(fwd, scale(n, dot(fwd, n))));
      const s = norm(cross(n, f));
      const vf = dot(pv, f);
      const vs = dot(pv, s);

      // Drive.
      const mu = this.stats.grip * (this.surface === 'Ice' ? .24 : 1);
      const track = ray.side > 0 ? this.mobility.leftTrack : this.mobility.rightTrack;
      let fd: number;
      // What it takes to hold this spring's share of the weight on the grade (zero on flat ground).
      const hold = share * 9.81 * f[1];
      if (powered && track) {
        const err = (ray.side > 0 ? targetPlus : targetMinus) - vf;
        const gain = this.driveCapPerRay / T.DRIVE_SAT_SPEED;
        fd = clamp(gain * err + hold, -this.driveCapPerRay, this.driveCapPerRay);
      } else {
        // Cannot drive: only rolling resistance, enough to stand still on a slope.
        const brake = T.ROLL_BRAKE * share + Math.abs(hold);
        fd = clamp((-vf * share) / dt + hold, -brake, brake);
      }
      fd = clamp(fd, -mu * fs, mu * fs);

      // Lateral friction (impulse that removes a fraction of the slip, capped by grip).
      const latCap = mu * T.LATERAL_GRIP_SCALE * fs;
      const fl = clamp((-vs * share * T.LATERAL_STIFFNESS) / dt, -latCap, latCap);

      body.applyImpulseAtPoint(xyz(scale(add(scale(n, fs), scale(f, fd)), dt)), xyz(contact), true);
      const arm = sub(contact, scale(f, dot(sub(contact, com), f) * (1 - T.LATERAL_ARM)));
      body.applyImpulseAtPoint(xyz(scale(s, fl * dt)), xyz(arm), true);
    }
  }

  /** @internal called by SimWorld after each physics step. */
  postStep(dt: number): void {
    const p = this.pose();
    const lv = this.body.linvel();
    const av = this.body.angvel();
    const bad = [...p.pos, ...p.quat, lv.x, lv.y, lv.z, av.x, av.y, av.z].some((v) => !Number.isFinite(v));
    const ground = this.ground();
    const com = this.centerOfMass();
    // Over the ground, a tank is lost when it is under it; past the edge there is nothing to be under,
    // and one falls until y < -5. (The ground itself goes deeper than that in level 2's valley.)
    const over = Math.abs(com[0]) < T.GROUND_HALF && Math.abs(com[2]) < T.GROUND_HALF;
    const lost = over ? com[1] < ground.heightAt(com[0], com[2]) - T.SUNK_DEPTH : p.pos[1] < -5;
    if (bad || lost) {
      this.setPose(this.lastGood.pos, this.lastGood.quat);
      this.flipTimer = 0;
      return;
    }

    // Soft speed cap along the tank's forward direction.
    const cap = this.stats.topSpeed * T.SPEED_CLAMP;
    const sp = this.speed();
    if (cap > 0 && Math.abs(sp) > cap) {
      const f = this.forward();
      const d = sp - Math.sign(sp) * cap;
      this.body.setLinvel({ x: lv.x - f[0] * d, y: lv.y - f[1] * d, z: lv.z - f[2] * d }, true);
    }

    const up = qRotate(p.quat, [0, 1, 0]);
    if (up[1] < T.FLIP_UP_DOT) {
      this.flipTimer += dt;
      if (this.flipTimer >= T.FLIP_SECONDS) {
        this.flipTimer = 0;
        let yaw = this.headingYaw();
        const f = this.forward();
        if (Math.hypot(f[0], f[2]) < 0.2) {
          const r = qRotate(p.quat, [1, 0, 0]);
          yaw = Math.atan2(r[2], -r[0]);
        }
        this.setPose([p.pos[0], Math.max(p.pos[1], ground.heightAt(p.pos[0], p.pos[2])) + 1, p.pos[2]], yawQuat(yaw));
        return;
      }
    } else {
      this.flipTimer = 0;
    }

    if (Math.abs(p.pos[0]) < T.ARENA_HALF && Math.abs(p.pos[2]) < T.ARENA_HALF && p.pos[1] > ground.heightAt(p.pos[0], p.pos[2]) - 1) {
      this.lastGood = { pos: p.pos, quat: p.quat };
    }
  }
}

export class SimWorld {
  tanks: SimTank[] = [];
  readonly rapier: RAPIER.World;
  private nextId = 1;
  private acc = 0;
  /** Static obstacles added via addStaticBox (read-only view). */
  readonly obstacles: StaticBoxInfo[] = [];
  shells: Shell[] = [];
  /** Machine gun bullets in flight: plain points, no physics bodies. */
  bullets: Bullet[] = [];
  /** Every bullet strike so far (Task 4 turns them into damage). */
  mgHits: MgHitEvent[] = [];
  /** Smoke clouds in the air: they cut sight lines, not shells. */
  smoke: SmokeCloud[] = [];
  private nextCloud = 1;
  /** Decoys in the field: they lure, they are no target and block nothing. */
  decoys: Decoy[] = [];
  private nextDecoy = 1;
  onTrail?: (shell: Shell, from: V3, to: V3, ground: boolean) => void;
  /** Called for every hit stepCombat returns. */
  onHit: ((e: HitEvent) => void) | null = null;
  /** Random source for hit resolution (Task 8); replace for deterministic tests. */
  rng: () => number = Math.random;
  private combatAcc = 0;
  /** Seconds of physics simulated by step(). */
  time = 0;
  /** By observer uid, then by enemy uid. */
  private readonly known = new Map<string, Map<string, Contact>>();
  /** The ground; flat until a level or other terrain is set. */
  terrain = new Terrain();
  readonly stones: Stone[] = [];
  readonly trees: SimTree[] = [];
  /** Hide tanks; block nothing. */
  readonly bushes: Bush[] = [];
  private readonly groundBody: RAPIER.RigidBody;
  private groundColliders: RAPIER.Collider[] = [];

  constructor() {
    this.rapier = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.rapier.timestep = T.FIXED_DT;
    this.groundBody = this.rapier.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.groundColliders = [this.addGround(RAPIER.ColliderDesc.cuboid(T.GROUND_HALF, 0.5, T.GROUND_HALF).setTranslation(0, -0.5, 0))];
  }

  private addGround(desc: RAPIER.ColliderDesc): RAPIER.Collider {
    return this.rapier.createCollider(
      desc.setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setCollisionGroups(WORLD_GROUPS),
      this.groundBody,
    );
  }

  /** Replaces the ground. Must be called before spawning tanks. */
  setTerrain(terrain: Terrain): void {
    this.requireNoTanks();
    this.terrain = terrain;
    for (const c of this.groundColliders) this.rapier.removeCollider(c, false);
    let lowest = 0;
    let flat = true;
    for (let i = 1; i < terrain.vertices.length; i += 3) {
      lowest = Math.min(lowest, terrain.vertices[i]);
      flat &&= terrain.vertices[i] === 0;
    }
    // A slab under the whole ground: the ground itself when flat, else a backstop below the mesh.
    const top = flat ? 0 : lowest - 0.5;
    this.groundColliders = [this.addGround(RAPIER.ColliderDesc.cuboid(T.GROUND_HALF, 0.5, T.GROUND_HALF).setTranslation(0, top - 0.5, 0))];
    if (!flat) {
      this.groundColliders.push(
        this.addGround(RAPIER.ColliderDesc.trimesh(terrain.vertices, terrain.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)),
      );
    }
  }

  private requireNoTanks(): void {
    if (this.tanks.length) throw new Error('The level must be loaded before tanks are spawned.');
  }

  /** Sets up a level's ground, obstacles, stones, trees and bushes. Must be called before spawning tanks. */
  loadLevel(level: LevelDef, include?: (prop: Prop) => boolean): void {
    const scenery = levelScenery(level);
    this.setTerrain(scenery.terrain);
    for (const o of level.obstacles) this.addStaticBox(o.center, o.half, o.yaw ?? 0, o.kind === 'ramp' ? (o.pitch ?? 0) : 0, o.roof);
    for (const s of scenery.stones) if (!include || include(s)) this.addStone(s);
    for (const t of scenery.trees) if (!include || include(t)) this.addTree(t);
    for (const b of scenery.bushes) if (!include || include(b)) this.addBush(b);
  }

  // Keys refer to the original seeded layout, never to a shortened array.
  private readonly breakables = new Map<Prop | StaticBoxInfo, {
    key: string; kind: SceneryHit['kind']; total: number; remaining: number; remove(): void;
  }>();
  readonly ruins: string[] = [];
  onSceneryHit?: (event: SceneryHit) => void;

  restoreRuins(keys: readonly string[]) {
    const removed = new Set(keys);
    for (const [prop, state] of this.breakables) {
      if (removed.has(state.key)) this.hitScenery(prop, [0,0,0], false, true);
    }
  }

  hitScenery(prop: Prop | StaticBoxInfo, point: V3, player: boolean, restored = false) {
    const state = this.breakables.get(prop);
    if (!state) return;
    const { kind, total } = state;
    const remaining = state.remaining = restored ? 0 : state.remaining - 1;
    if (!remaining) {
      state.remove();
      this.breakables.delete(prop);
      if (!restored) this.ruins.push(state.key);
    }
    this.onSceneryHit?.({prop, kind, point, total, remaining, restored, player});
  }

  addBush(b: Bush): void {
    const bush = {...b};
    this.breakables.set(bush, {
      key: 'b' + this.bushes.length, kind:'bush', total:1, remaining:1,
      remove: () => this.bushes.splice(this.bushes.indexOf(bush), 1),
    });
    this.bushes.push(bush);
  }

  /** Adds a fixed cylinder that blocks tanks and shells; suspension rays pass through it. */
  addStone(s: Stone): void {
    const ground = this.terrain.heightAt(s.x, s.z);
    const half = (s.h + STONE_DEPTH) / 2;
    const collider = this.rapier.createCollider(
      RAPIER.ColliderDesc.cylinder(half, s.r)
        .setTranslation(s.x, ground + s.h - half, s.z)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0)
        .setCollisionGroups(STONE_GROUPS),
      this.groundBody,
    );
    const stone = {...s};
    const total = s.r < 1 ? 2 : s.r < 1.5 ? 3 : 4;
    this.breakables.set(stone, {
      key: 'r' + this.stones.length, kind:'rock', total, remaining:total,
      remove: () => {
        this.rapier.removeCollider(collider, true);
        this.stones.splice(this.stones.indexOf(stone), 1);
      },
    });
    this.stones.push(stone);
  }

  /** Adds a standing tree. */
  addTree(t: Tree): void {
    this.trees.push({ ...t, fallen: null });
  }

  /**
   * Adds a fixed cuboid (half extents, meters). Rotation is yaw about y applied after pitch;
   * positive pitch raises the +z end (a ramp that a tank facing +z drives up at yaw 0).
   */
  addStaticBox(center: V3, half: V3, yaw = 0, pitch = 0, roof?: StaticBoxInfo['roof']): void {
    const qy = yawQuat(yaw);
    const sp = Math.sin(-pitch / 2);
    const cp = Math.cos(-pitch / 2);
    // q = qy * qx(-pitch)
    const [ax, ay, az, aw] = qy;
    const q: Q4 = [aw * sp + ax * cp, ay * cp + az * sp, az * cp - ay * sp, aw * cp - ax * sp];
    const body = this.rapier.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(center[0], center[1], center[2])
        .setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }),
    );
    this.rapier.createCollider(
      RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    );
    const box: StaticBoxInfo = { center: [...center], half: [...half], yaw, pitch };
    if (roof) box.roof = roof;
    const building = half[1] >= 1.8 && Math.min(half[0], half[2]) >= 4;
    const total = building ? (half[1] < 5 ? 3 : 5 + Math.floor((half[1] - 5) / 4)) : 2;
    this.breakables.set(box, {
      key: 'w' + this.obstacles.length, kind:building ? 'building' : 'wall', total, remaining:total,
      remove: () => {
        this.rapier.removeRigidBody(body);
        this.obstacles.splice(this.obstacles.indexOf(box), 1);
      },
    });
    this.obstacles.push(box);
  }

  spawnTank(d: Design, pos: V3, team: 'player' | 'enemy'): SimTank {
    const t = new SimTank(this.rapier, `tank-${this.nextId++}`, d, pos, team, () => this.terrain);
    t.spawnShell = (s) => {
      // An ambush is judged before this shot gives the tank away.
      if (this.ambushes(t)) {
        s.damage *= AMBUSH_BONUS;
        s.ambush = true;
      }
      t.unseenFor = 0;
      this.shells.push(s);
      t.revealedUntil = this.time + t.revealSeconds;
      t.firedShot();
      this.noteShot(t, 'cannon');
    };
    t.spawnBullet = (b) => {
      t.unseenFor = 0;
      this.bullets.push(b);
      t.revealedUntil = this.time + t.revealSeconds;
      t.firedShot();
      this.noteShot(t, 'mg');
    };
    t.clock = () => this.time;
    // Tanks take turns, so that their sight lines are not all traced in the same step.
    t.lookIn = this.tanks.length % LOOK_TICKS;
    t.lineBlocked = (from, to) => this.blocked(from, to);
    t.contactOf = (target) => this.contact(t, target);
    t.concealmentOf = (target) => this.concealment(target, t).factor;
    t.spawnSmoke = (at, radius, life) => this.smoke.push({ id: this.nextCloud++, pos: at, age: 0, radius, life });
    t.spawnDecoy = (pos) => {
      const d: Decoy = { id: this.nextDecoy++, owner: t.uid, pos, age: 0 };
      this.decoys.push(d);
      return d;
    };
    t.sinceHit = () => this.time - t.hitAt;
    this.tanks.push(t);
    return t;
  }

  /**
   * Spawns a tank at (pos.x, pos.z) facing `yaw` with its tracks just above the ground there; pos.y is
   * ignored.
   */
  spawnOnGround(d: Design, pos: V3, team: 'player' | 'enemy', yaw = 0): SimTank {
    const t = this.spawnTank(d, pos, team);
    const points = t.trackPoints();
    const rest = -Math.min(...points.map((p) => p[1]));
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    // The highest ground under any wheel, so that a tank on a slope starts above it.
    const ground = Math.max(...points.map(([x, , z]) => this.terrain.heightAt(pos[0] + x * cos + z * sin, pos[2] - x * sin + z * cos)));
    t.setPose([pos[0], ground + rest + 0.05, pos[2]], yawQuat(yaw));
    return t;
  }

  removeTank(t: SimTank): void {
    const i = this.tanks.indexOf(t);
    if (i < 0) return;
    this.tanks.splice(i, 1);
    this.known.delete(t.uid);
    for (const contacts of this.known.values()) contacts.delete(t.uid);
    this.rapier.removeRigidBody(t.body);
  }

  /**
   * Advances guns and shells by dt seconds in fixed 1/60 s sub-steps and returns the hits.
   * Call it next to step(); it does not move tanks.
   */
  stepCombat(dt: number): HitEvent[] {
    this.combatAcc = Math.min(this.combatAcc + Math.max(0, dt), 0.25);
    const h = T.FIXED_DT;
    const hits: HitEvent[] = [];
    while (this.combatAcc >= h - 1e-9) {
      this.combatAcc -= h;
      for (const t of this.tanks) {
        stepGuns(t, h);
        stepDamage(t.design, t.damage, h);
      }
      this.shells = stepShells(this.tanks, this.shells, h, hits, this, this.rng);
      stepBullets(this, h);
    }
    for (const e of hits) {
      const target = this.tanks.find((t) => t.uid === e.target);
      if (target) target.hitAt = this.time;
      this.onHit?.(e);
    }
    return hits;
  }

  /**
   * True if the ground, a stone, an unrotated box obstacle or smoke cuts the line of sight from `from` to
   * `to`. Shells go by firstCover, which smoke is no part of.
   */
  blocked(from: V3, to: V3): boolean {
    return firstCover(this, from, to) !== null || smokeBlocks(this.smoke, from, to);
  }

  /**
   * How concealed `target` is from `observer`; without one, all round, which is what the fight screen can
   * show without giving an enemy's position away.
   */
  /** Whether a shell `shooter` fires now is an ambush (see AMBUSH_BONUS). */
  private ambushes(shooter: SimTank): boolean {
    if (this.time < shooter.revealedUntil || shooter.unseenFor < AMBUSH_REARM) return false;
    if (this.tanks.some((e) => e.team !== shooter.team && !e.dead && this.sees(e, shooter))) return false;
    return this.concealment(shooter).amount >= AMBUSH_MIN_AMOUNT;
  }

  concealment(target: SimTank, observer?: SimTank): Concealment {
    let eye: V3 | null = null;
    if (observer) {
      const [x, y, z] = observer.pose().pos;
      eye = [x, y + T.LOOK_HEIGHT, z];
    }
    return concealment(
      {
        design: target.design,
        pos: target.pose().pos,
        motion: target.motion(),
        revealed: this.time < target.revealedUntil,
        sneak: target.sneaking(),
        blanket: target.blanketState(),
        stillFor: target.stillFor,
        knocked: target.damage.knocked,
        ...coverLeft(target.design, target.damage.knocked),
      },
      eye,
      this,
      (x, z) => this.terrain.heightAt(x, z),
    );
  }

  /**
   * Brings `observer`'s contacts up to date now. step() does this for every tank each
   * SPOTTING.INTERVAL seconds.
   */
  look(observer: SimTank): void {
    let contacts = this.known.get(observer.uid);
    if (!contacts) this.known.set(observer.uid, (contacts = new Map()));
    const alive = !observer.dead;
    const eyes = observer.eyes();
    const at = observer.pose().pos;
    const blocked = (from: V3, to: V3): boolean => this.blocked(from, to);
    for (const target of this.tanks) {
      if (target.team === observer.team) continue;
      const pos = target.pose().pos;
      let visible = alive && Math.hypot(pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]) <= SPOTTING.NOTICE_RANGE;
      if (!visible && eyes.length) {
        const points = target.visiblePoints();
        // Concealment is 1 while a shot gives the target away, so it costs the flash nothing.
        visible =
          canSee(eyes, points, blocked, this.concealment(target, observer).factor) ||
          (this.time < target.revealedUntil && flashSeen(eyes, points, blocked, target.flashRange));
      }
      const contact = contacts.get(target.uid);
      if (visible) {
        const seen = { uid: target.uid, visible, lastPos: pos, lastSeen: this.time, heard: false, lure: false };
        if (contact) Object.assign(contact, seen);
        else contacts.set(target.uid, seen);
      } else if (contact) contact.visible = false;
    }
  }

  /** Gives `observer` a heard contact on `target`, offset from its true position; false if limited. */
  private hearContact(observer: SimTank, target: SimTank, force: boolean): void {
    if (observer.dead || target.dead || observer.team === target.team) return;
    let contacts = this.known.get(observer.uid);
    if (!contacts) this.known.set(observer.uid, (contacts = new Map()));
    const contact = contacts.get(target.uid);
    if (contact?.visible) return;
    if (!force && contact?.heardAt !== undefined && this.time - contact.heardAt < HEAR_INTERVAL) return;
    const pos = target.pose().pos;
    const at = observer.pose().pos;
    const d = Math.hypot(pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]);
    const r = Math.max(10, 0.15 * d);
    const a = this.rng() * Math.PI * 2;
    const lastPos: V3 = [pos[0] + Math.cos(a) * r, pos[1], pos[2] + Math.sin(a) * r];
    const heard = { uid: target.uid, visible: false, lastPos, lastSeen: this.time, heard: true, heardAt: this.time };
    if (contact) Object.assign(contact, heard);
    else contacts.set(target.uid, heard);
  }

  /** Engine noise: every enemy within hearing range of a target it does not see hears it, through walls. */
  hear(observer: SimTank): void {
    if (observer.dead) return;
    const at = observer.pose().pos;
    for (const target of this.tanks) {
      if (target.team === observer.team || target.dead) continue;
      if (this.sees(observer, target)) continue;
      const pos = target.pose().pos;
      if (Math.hypot(pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]) <= hearRange(target.noise())) this.hearContact(observer, target, false);
    }
    this.lure(observer);
  }

  /** Decoys: every living enemy of a decoy's living owner with an eye and a clear line within range is lured. */
  private lure(observer: SimTank): void {
    if (observer.dead || !this.decoys.length) return;
    const eyes = observer.eyes();
    if (!eyes.length) return;
    const eye = eyes[0]!.pos;
    for (const d of this.decoys) {
      const owner = this.tanks.find((t) => t.uid === d.owner);
      if (!owner || owner.dead || owner.team === observer.team) continue;
      if (Math.hypot(d.pos[0] - eye[0], d.pos[1] - eye[1], d.pos[2] - eye[2]) > DECOY.RANGE) continue;
      if (this.blocked(eye, [d.pos[0], d.pos[1] + 1, d.pos[2]])) continue;
      let contacts = this.known.get(observer.uid);
      if (!contacts) this.known.set(observer.uid, (contacts = new Map()));
      const contact = contacts.get(owner.uid);
      if (contact?.visible) continue;
      const lure = { uid: owner.uid, visible: false, lastPos: [...d.pos] as V3, lastSeen: this.time, heard: false, lure: true };
      if (contact) Object.assign(contact, lure);
      else contacts.set(owner.uid, lure);
    }
  }

  /** A shot by `tank`: every living enemy within the shot's noise range hears it (cannon: always, MG: at most every 2 s). */
  noteShot(tank: SimTank, kind: 'cannon' | 'mg'): void {
    const range = shotNoiseRange(tank.design, kind);
    const at = tank.pose().pos;
    for (const o of this.tanks) {
      if (o.team === tank.team || o.dead) continue;
      const p = o.pose().pos;
      if (Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) <= range) this.hearContact(o, tank, kind === 'cannon');
    }
  }

  /** What `observer` knows of `target`; null if it has never seen it. */
  contact(observer: SimTank, target: SimTank): Readonly<Contact> | null {
    return this.known.get(observer.uid)?.get(target.uid) ?? null;
  }

  /** Every enemy `observer` has seen so far, visible now or not. */
  contacts(observer: SimTank): Readonly<Contact>[] {
    return [...(this.known.get(observer.uid)?.values() ?? [])];
  }

  /** Whether `observer` saw `target` at its last look. */
  sees(observer: SimTank, target: SimTank): boolean {
    return this.contact(observer, target)?.visible ?? false;
  }

  /** Fells every standing tree a tank has driven into, the way the tank is moving (or away from it). */
  private fellTrees(): void {
    for (const tank of this.tanks) {
      const box = tank.footprint();
      if (!box) continue;
      const { c, f, r, hf, hr } = box;
      for (const tree of this.trees) {
        if (tree.fallen) continue;
        const dx = tree.x - c[0];
        const dz = tree.z - c[1];
        const along = Math.max(0, Math.abs(dx * f[0] + dz * f[1]) - hf);
        const across = Math.max(0, Math.abs(dx * r[0] + dz * r[1]) - hr);
        if (Math.hypot(along, across) > tree.r) continue;
        const v = tank.body.linvel();
        const moving = Math.hypot(v.x, v.z) > T.FELL_SPEED;
        const [x, z] = moving ? [v.x, v.z] : [dx, dz];
        const len = Math.hypot(x, z) || 1;
        tree.fallen = { x: x / len, z: z / len };
      }
    }
  }

  /**
   * Tank hulls do not collide with each other in Rapier: two convex hulls ride up each other and launch
   * a tank. Instead a soft spring pushes overlapping ground footprints apart, so tanks block each other
   * (a full-throttle shove settles at a few centimetres of overlap) without a violent contact.
   */
  private pushApart(dt: number): void {
    const n = this.tanks.length;
    for (let i = 0; i < n; i++) {
      const a = this.tanks[i];
      const fa = a.footprint();
      if (!fa) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.tanks[j];
        const fb = b.footprint();
        if (!fb) continue;
        const dx = fb.c[0] - fa.c[0];
        const dz = fb.c[1] - fa.c[1];
        let depth = Infinity;
        let axis: [number, number] = [0, 0];
        for (const u of [fa.f, fa.r, fb.f, fb.r]) {
          const sep = Math.abs(dx * u[0] + dz * u[1]);
          const reach = (f: typeof fa): number =>
            f.hf * Math.abs(f.f[0] * u[0] + f.f[1] * u[1]) + f.hr * Math.abs(f.r[0] * u[0] + f.r[1] * u[1]);
          const overlap = reach(fa) + reach(fb) - sep;
          if (overlap <= 0) {
            depth = 0;
            break;
          }
          if (overlap < depth) {
            depth = overlap;
            axis = dx * u[0] + dz * u[1] >= 0 ? [u[0], u[1]] : [-u[0], -u[1]];
          }
        }
        if (depth <= 0 || !Number.isFinite(depth)) continue;
        const va = a.body.linvel();
        const vb = b.body.linvel();
        const closing = (va.x - vb.x) * axis[0] + (va.z - vb.z) * axis[1];
        const mu = (a.mass() * b.mass()) / (a.mass() + b.mass());
        const w = T.PUSH_OMEGA;
        const force = mu * w * w * Math.min(depth, 1) + 2 * T.PUSH_DAMPING * mu * w * Math.max(0, closing);
        const j2 = force * dt;
        a.push(-axis[0] * j2, -axis[1] * j2);
        b.push(axis[0] * j2, axis[1] * j2);
      }
    }
  }

  /** Advances the simulation by dt seconds in fixed 1/60 s sub-steps. */
  step(dt: number): void {
    this.acc = Math.min(this.acc + Math.max(0, dt), 0.25);
    const h = T.FIXED_DT;
    while (this.acc >= h - 1e-9) {
      this.acc -= h;
      for (const t of this.tanks) t.applyForces(h);
      this.pushApart(h);
      this.rapier.step();
      for (const t of [...this.tanks]) t.postStep(h);
      this.fellTrees();
      this.time += h;
      for (const c of this.smoke) c.age += h;
      this.smoke = this.smoke.filter((c) => c.age < c.life);
      for (const d of this.decoys) d.age += h;
      this.decoys = this.decoys.filter((d) => d.age < DECOY.LIFE);
      for (const t of this.tanks) {
        const seen = this.tanks.some((e) => e.team !== t.team && !e.dead && this.sees(e, t));
        t.unseenFor = seen ? 0 : t.unseenFor + h;
      }
      for (const t of this.tanks) {
        if (t.lookIn-- > 0) continue;
        t.lookIn = LOOK_TICKS - 1;
        this.look(t);
        this.hear(t);
      }
    }
  }
}

let initPromise: Promise<void> | null = null;

export async function createWorld(): Promise<SimWorld> {
  initPromise ??= RAPIER.init();
  await initPromise;
  return new SimWorld();
}
