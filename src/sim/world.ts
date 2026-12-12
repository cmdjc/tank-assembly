import RAPIER from '@dimforge/rapier3d-compat';
import { computeStats, maxCaliber, turretPivot, type Stats } from '../tank/design';
import { boundsOf, buildSolid, hullSolids, type Solid } from '../tank/geometry';
import { createDamageState, status as damageStatus, stepDamage, trackBoxes, HP, type DamageState, type TankStatus, type TrackBox } from '../tank/damage';
import { createGuns, fireGun, muzzleOf, stepGuns, stepShells, type GunSlot, type GunState, type HitEvent, type Shell } from './combat';
import { ammoSpec, engineSpec, fuelSpec, gunSpec } from '../tank/parts';
import { runningLayout, TRACK_THICKNESS } from '../tank/running';
import type { Armor, Design, V3 } from '../tank/types';

type Q4 = [number, number, number, number];

export interface TankInput {
  throttle: number;
  steer: number;
}

export interface StaticBoxInfo {
  center: V3;
  half: V3;
  yaw: number;
  pitch: number;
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
  ARENA_HALF: 95,
  GROUND_HALF: 100,
  /** Natural frequency (rad/s) of the soft spring that keeps two tanks apart. */
  PUSH_OMEGA: 10,
  /** Damping ratio of that spring (applied while the tanks close in). */
  PUSH_DAMPING: 0.8,
} as const;

/** Collision groups: tank hulls collide with the ground and obstacles, never with each other (see SimWorld.pushApart). */
const GROUP_WORLD = 0x0001;
const GROUP_HULL = 0x0002;
const HULL_GROUPS = (GROUP_HULL << 16) | GROUP_WORLD;
/** Suspension rays see the world only, not other tanks' hulls. */
const RAY_GROUPS = (0xffff << 16) | GROUP_WORLD;

const T = TUNING;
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

/** Mass-weighted centre of the components, hull-local. */
function centreOfMass(d: Design, hull: Solid[], stats: Stats): V3 {
  const { min, max } = boundsOf(hull)!;
  const pivot = turretPivot(d) ?? [0, max[1], 0];
  let sum: V3 = [0, 0, 0];
  let total = 0;
  const put = (kg: number, at: V3): void => {
    sum = add(sum, scale(at, kg));
    total += kg;
  };
  const plates = (s: Solid | null, armor: Armor, offset: V3): void => {
    for (const f of s?.faces ?? []) {
      const centre = scale(f.verts.reduce<V3>(add, [0, 0, 0]), 1 / f.verts.length);
      const mm = armor[f.cls === 'bottom' ? 'top' : f.cls];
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
  if (d.turret) {
    plates(buildSolid(d.turret.shape), d.turret.armor, pivot);
    put(gunSpec(d.turret.gun).mass, add(pivot, [0, d.turret.gunY, 0]));
  }
  if (d.casemate) put(gunSpec(d.casemate.gun).mass, [0, d.casemate.y, max[2]]);
  for (const i of d.internals) {
    const spec = i.kind === 'engine' ? engineSpec(i) : i.kind === 'fuel' ? fuelSpec(i) : ammoSpec(i, maxCaliber(d));
    put(spec.mass, i.mount === 'turret' ? add(i.pos, pivot) : i.pos);
  }
  // What is left of the total is the running gear, level with the wheel centres.
  put(Math.max(0, stats.mass - total), [0, min[1], (min[2] + max[2]) / 2]);
  return scale(sum, 1 / total);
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
  /** Turret angle relative to the hull (rad); the turret gun's yaw. */
  turretYaw = 0;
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
  readonly turretSolid: Solid | null;
  /** rad/s */
  readonly turretTurnRate: number;
  /** Set by SimWorld: where fired shells go. */
  spawnShell: (s: Shell) => void = () => {};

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
  ) {
    const solids = hullSolids(design);
    if (!buildSolid(design.hull.shape)) throw new Error('Cannot spawn a tank: the hull shape is not a solid.');
    this.stats = computeStats(design);
    this.damage = createDamageState(design);
    this.trackBoxes = trackBoxes(design);
    this.turretTurnRate = this.stats.turretTurnRate;
    this.hullSolids = solids;
    this.turretSolid = design.turret ? buildSolid(design.turret.shape) : null;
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
    this.world = world;
    this.guns = createGuns(this);

    const n = this.rays.length;
    this.springK = (m * 9.81) / (n * T.SUSP_REST_COMPRESSION);
    this.springC = 2 * T.SUSP_DAMPING_RATIO * Math.sqrt(this.springK * (m / n));
    this.driveCapPerRay = (T.DRIVE_FRAC * this.stats.power * 1000) / Math.max(this.stats.topSpeed, 1) / n;
  }

  /** Turret ring centre, hull-local; null without a turret that sits on a deck. */
  turretPivotLocal(): V3 | null {
    return turretPivot(this.design);
  }

  /** Points every gun at a world point (turret yaw, elevation, casemate within its arc). */
  aimAt(world: V3): void {
    if (world.every(Number.isFinite)) this.aimTarget = [...world];
  }

  /** Fires one gun if it exists, is ready and there is ammo. */
  fire(slot: GunSlot): boolean {
    return fireGun(this, slot, this.spawnShell);
  }

  /** Barrel tip and unit direction in world coordinates; null if the slot has no gun. */
  muzzle(slot: GunSlot): { pos: V3; dir: V3 } | null {
    return muzzleOf(this, slot);
  }

  /** Where the drawn tracks meet the ground at rest (hull-local), one per road wheel. */
  trackPoints(): V3[] {
    return runningLayout(this.design.running, this.hullBounds.min, this.hullBounds.max).contacts;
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
    const { throttle, steer } = this.input;
    if (powered) {
      const load = Math.max(Math.abs(throttle), Math.abs(steer));
      this.fuel = Math.max(0, this.fuel - this.burn * load * dt);
    }
    // steer > 0 turns toward -x, so the +x track speeds up and the -x track slows down.
    const top = this.stats.topSpeed;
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
      const mu = this.stats.grip;
      const track = ray.side > 0 ? this.mobility.leftTrack : this.mobility.rightTrack;
      let fd: number;
      if (powered && track) {
        const err = (ray.side > 0 ? targetPlus : targetMinus) - vf;
        const gain = this.driveCapPerRay / T.DRIVE_SAT_SPEED;
        fd = clamp(gain * err, -this.driveCapPerRay, this.driveCapPerRay);
      } else {
        // Cannot drive: only rolling resistance.
        fd = clamp((-vf * share) / dt, -T.ROLL_BRAKE * share, T.ROLL_BRAKE * share);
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
    if (bad || p.pos[1] < -5) {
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
        this.setPose([p.pos[0], p.pos[1] + 1, p.pos[2]], yawQuat(yaw));
        return;
      }
    } else {
      this.flipTimer = 0;
    }

    if (Math.abs(p.pos[0]) < T.ARENA_HALF && Math.abs(p.pos[2]) < T.ARENA_HALF && p.pos[1] > -1) {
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
  /** Called for every hit stepCombat returns. */
  onHit: ((e: HitEvent) => void) | null = null;
  /** Random source for hit resolution (Task 8); replace for deterministic tests. */
  rng: () => number = Math.random;
  private combatAcc = 0;

  constructor() {
    this.rapier = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.rapier.timestep = T.FIXED_DT;
    const ground = this.rapier.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.rapier.createCollider(
      RAPIER.ColliderDesc.cuboid(T.GROUND_HALF, 0.5, T.GROUND_HALF)
        .setTranslation(0, -0.5, 0)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );
  }

  /**
   * Adds a fixed cuboid (half extents, meters). Rotation is yaw about y applied after pitch;
   * positive pitch raises the +z end (a ramp that a tank facing +z drives up at yaw 0).
   */
  addStaticBox(center: V3, half: V3, yaw = 0, pitch = 0): void {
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
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min),
      body,
    );
    this.obstacles.push({ center: [...center], half: [...half], yaw, pitch });
  }

  spawnTank(d: Design, pos: V3, team: 'player' | 'enemy'): SimTank {
    const t = new SimTank(this.rapier, `tank-${this.nextId++}`, d, pos, team);
    t.spawnShell = (s) => this.shells.push(s);
    this.tanks.push(t);
    return t;
  }

  removeTank(t: SimTank): void {
    const i = this.tanks.indexOf(t);
    if (i < 0) return;
    this.tanks.splice(i, 1);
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
      this.shells = stepShells(this.tanks, this.shells, h, hits, this.obstacles, this.rng);
    }
    for (const e of hits) this.onHit?.(e);
    return hits;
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
    }
  }
}

let initPromise: Promise<void> | null = null;

export async function createWorld(): Promise<SimWorld> {
  initPromise ??= RAPIER.init();
  await initPromise;
  return new SimWorld();
}
