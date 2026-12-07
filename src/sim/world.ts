import RAPIER from '@dimforge/rapier3d-compat';
import { getPart } from '../parts/catalog';
import type { PlacedPart, TankDesign } from '../parts/types';
import { cellsOf, computeStats } from '../logic/design';
import { capabilities, createTankState, type TankState } from '../logic/damage';
import {
  aimTank,
  fireTank,
  muzzlesOf,
  stepShells,
  stepTurret,
  type HitEvent,
  type Shell,
  type StaticBoxInfo,
} from './combat';

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

export interface TankInput {
  throttle: number;
  steer: number;
}

/** Tuned constants (see report). */
export const TUNING = {
  FIXED_DT: 1 / 60,
  CELL_M: 0.5,
  /** Ray length below the track mid-height, beyond half the track height. */
  SUSP_TRAVEL: 0.35,
  /** Spring compression (m) at which the springs carry the static weight. */
  SUSP_REST_COMPRESSION: 0.2,
  /** Damping ratio of the suspension (1 = critical). */
  SUSP_DAMPING_RATIO: 0.6,
  /** Spacing of suspension rays along a track (m). */
  RAY_SPACING: 1.0,
  /** Max total drive force = DRIVE_FRAC * engine W / topSpeed. */
  DRIVE_FRAC: 0.6,
  /** Speed error (m/s) at which the drive force saturates. */
  DRIVE_SAT_SPEED: 1.0,
  /** Lateral grip relative to the track grip. */
  LATERAL_GRIP_SCALE: 0.6,
  /** Fraction of lateral slip removed per step (impulse model). */
  LATERAL_STIFFNESS: 0.8,
  /** Braking (m/s^2 equivalent) when the tank cannot drive. */
  ROLL_BRAKE: 0.3,
  ANGULAR_DAMPING: 1.2,
  LINEAR_DAMPING: 0.05,
  SPEED_CLAMP: 1.03,
  FLIP_UP_DOT: 0.2,
  FLIP_SECONDS: 3,
  ARENA_HALF: 95,
  GROUND_HALF: 100,
} as const;

const T = TUNING;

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
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
function yawQuat(yaw: number): Q4 {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

interface Ray {
  uid: string;
  /** +1 for tracks on the +x side of the hull, -1 otherwise. */
  side: 1 | -1;
  /** Ray origin in design (= body) coordinates, meters. */
  local: V3;
  length: number;
  grip: number;
}

function boundsOf(p: PlacedPart): { min: V3; max: V3 } | null {
  const cells = cellsOf(p);
  if (!cells.length) return null;
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const c of cells)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], c[a]);
      max[a] = Math.max(max[a], c[a] + 1);
    }
  return { min: min.map((v) => v * T.CELL_M) as V3, max: max.map((v) => v * T.CELL_M) as V3 };
}

export class SimTank {
  uid: string;
  team: 'player' | 'enemy';
  design: TankDesign;
  state: TankState;

  private input: TankInput = { throttle: 0, steer: 0 };
  private colliders = new Map<string, RAPIER.Collider>();
  private rays: Ray[] = [];
  private stats: ReturnType<typeof computeStats>;
  private springK: number;
  private springC: number;
  private driveCapPerRay: number;
  private flipTimer = 0;
  private lastGood: { pos: V3; quat: Q4 };

  /** Turret yaw relative to the hull (rad, 0 = +z, atan2(x,z) convention). */
  turretYaw = 0;
  /** @internal combat state, driven by combat.ts */
  aimTarget: V3 | null = null;
  /** @internal seconds until the guns are loaded */
  reload = 0;
  /** @internal set by SimWorld so fire() can spawn shells */
  shellSink: (s: Shell) => void = () => {};

  /** @internal */
  readonly body: RAPIER.RigidBody;

  constructor(
    private world: RAPIER.World,
    uid: string,
    d: TankDesign,
    pos: V3,
    team: 'player' | 'enemy',
  ) {
    this.uid = uid;
    this.team = team;
    this.design = d;
    this.state = createTankState(d);
    this.stats = computeStats(d);

    // Body origin = design origin; Rapier derives the center of mass from the colliders.
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos[0], pos[1], pos[2])
        .setAngularDamping(T.ANGULAR_DAMPING)
        .setLinearDamping(T.LINEAR_DAMPING)
        .setCanSleep(false),
    );
    this.lastGood = { pos: [...pos], quat: [0, 0, 0, 1] };

    let hullCx: number | null = null;
    for (const p of d.parts) {
      const def = getPart(p.defId);
      const b = boundsOf(p);
      if (!def || !b) continue;
      if (def.kind === 'hull' && hullCx === null) hullCx = (b.min[0] + b.max[0]) / 2;
      const hx = (b.max[0] - b.min[0]) / 2;
      const hy = (b.max[1] - b.min[1]) / 2;
      const hz = (b.max[2] - b.min[2]) / 2;
      const col = world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2)
          .setMass(def.mass)
          .setFriction(0)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setRestitution(0),
        this.body,
      );
      this.colliders.set(p.uid, col);
    }
    const centerX = hullCx ?? this.stats.cog[0];

    for (const p of d.parts) {
      const def = getPart(p.defId);
      const b = boundsOf(p);
      if (!def || !b || def.kind !== 'track') continue;
      const ex = b.max[0] - b.min[0];
      const ez = b.max[2] - b.min[2];
      const h = b.max[1] - b.min[1];
      const alongZ = ez >= ex;
      const len = alongZ ? ez : ex;
      const n = Math.max(2, Math.round(len / T.RAY_SPACING));
      const cx = (b.min[0] + b.max[0]) / 2;
      const side: 1 | -1 = cx > centerX ? 1 : -1;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const local: V3 = alongZ
          ? [cx, b.min[1] + h / 2, b.min[2] + t * ez]
          : [b.min[0] + t * ex, b.min[1] + h / 2, (b.min[2] + b.max[2]) / 2];
        this.rays.push({ uid: p.uid, side, local, length: h / 2 + T.SUSP_TRAVEL, grip: def.grip ?? 0.5 });
      }
    }

    const n0 = Math.max(1, this.rays.length);
    const m = this.stats.mass;
    this.springK = (m * 9.81) / (n0 * T.SUSP_REST_COMPRESSION);
    this.springC = 2 * T.SUSP_DAMPING_RATIO * Math.sqrt(this.springK * (m / n0));
    const vtop = Math.max(this.stats.topSpeed, 1);
    this.driveCapPerRay = (T.DRIVE_FRAC * this.stats.power * 1000) / vtop / n0;
  }

  setInput(i: TankInput): void {
    const f = (v: number) => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);
    this.input = { throttle: f(i.throttle), steer: f(i.steer) };
  }

  removePart(uid: string): void {
    const col = this.colliders.get(uid);
    if (!col) return;
    // Rapier recomputes mass and center of mass from the remaining colliders; the body origin
    // (the design origin) does not move, so the pose cannot jump.
    this.world.removeCollider(col, true);
    this.colliders.delete(uid);
    this.rays = this.rays.filter((r) => r.uid !== uid);
  }

  aimAt(point: V3): void {
    aimTank(this, point);
  }

  fire(): boolean {
    return fireTank(this, (s) => this.shellSink(s));
  }

  reloadRemaining(): number {
    return this.reload;
  }

  muzzlePoses(): { pos: V3; dir: V3 }[] {
    return muzzlesOf(this);
  }

  /** Turret ring pivot (ring center x/z, ring base y) in hull-local meters; origin if no ring. */
  turretPivotLocal(): V3 {
    const ring = this.design.parts.find((p) => getPart(p.defId)?.kind === 'turretRing');
    const b = ring && boundsOf(ring);
    return b ? [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2] : [0, 0, 0];
  }

  /** Turret ring pivot in world coordinates. */
  turretPivot(): V3 {
    return this.toWorld(this.turretPivotLocal());
  }

  /** @internal hull-local box of a part (meters). */
  partBox(uid: string): { min: V3; max: V3 } | null {
    const p = this.design.parts.find((x) => x.uid === uid);
    return p ? boundsOf(p) : null;
  }

  /** @internal true while the part's collider exists (not yet removed). */
  hasCollider(uid: string): boolean {
    return this.colliders.has(uid);
  }

  /** @internal */
  toWorld(l: V3): V3 {
    const t = this.body.translation();
    const r = this.body.rotation();
    const v = qRotate([r.x, r.y, r.z, r.w], l);
    return [t.x + v[0], t.y + v[1], t.z + v[2]];
  }

  /** @internal */
  toLocal(w: V3): V3 {
    const t = this.body.translation();
    const r = this.body.rotation();
    return qRotate([-r.x, -r.y, -r.z, r.w], [w[0] - t.x, w[1] - t.y, w[2] - t.z]);
  }

  mass(): number {
    // Sum of live part masses (Rapier's own mass() only refreshes on the next step).
    let m = 0;
    for (const uid of this.colliders.keys()) {
      const p = this.design.parts.find((x) => x.uid === uid);
      m += (p && getPart(p.defId)?.mass) || 0;
    }
    return m;
  }

  /** Pose of the design origin. */
  pose(): { pos: V3; quat: Q4 } {
    const t = this.body.translation();
    const r = this.body.rotation();
    return { pos: [t.x, t.y, t.z], quat: [r.x, r.y, r.z, r.w] };
  }

  /** Teleport (also used for respawn); zeroes velocities. */
  setPose(pos: V3, quat: Q4): void {
    this.body.setTranslation({ x: pos[0], y: pos[1], z: pos[2] }, true);
    this.body.setRotation({ x: quat[0], y: quat[1], z: quat[2], w: quat[3] }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  private forward(): V3 {
    const r = this.body.rotation();
    return qRotate([r.x, r.y, r.z, r.w], [0, 0, 1]);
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
    const caps = capabilities(this.state, this.design);
    const rot = body.rotation();
    const q: Q4 = [rot.x, rot.y, rot.z, rot.w];
    const tr = body.translation();
    const org: V3 = [tr.x, tr.y, tr.z];
    const lv = body.linvel();
    const av = body.angvel();
    const wc = body.worldCom();
    const com: V3 = [wc.x, wc.y, wc.z];
    const lin: V3 = [lv.x, lv.y, lv.z];
    const ang: V3 = [av.x, av.y, av.z];
    const fwd = qRotate(q, [0, 0, 1]);
    const mass = body.mass();
    const n0 = Math.max(1, this.rays.length);

    const pf = caps.canDrive ? caps.powerFraction : 0;
    const { throttle, steer } = this.input;
    // steer > 0 turns toward -x, so the +x tracks speed up and the -x tracks slow down.
    const cmdPlus = clamp(throttle + steer, -1, 1);
    const cmdMinus = clamp(throttle - steer, -1, 1);
    const vtop = this.stats.topSpeed * pf;

    for (const ray of this.rays) {
      if (this.state.destroyed.has(ray.uid)) continue;
      const o = qRotate(q, ray.local);
      const origin: V3 = [org[0] + o[0], org[1] + o[1], org[2] + o[2]];
      const hit = this.world.castRayAndGetNormal(
        new RAPIER.Ray({ x: origin[0], y: origin[1], z: origin[2] }, { x: 0, y: -1, z: 0 }),
        ray.length,
        true,
        undefined,
        undefined,
        undefined,
        body,
      );
      if (!hit) continue;
      const compression = ray.length - hit.timeOfImpact;
      if (compression <= 0) continue;
      const n: V3 = [hit.normal.x, hit.normal.y, hit.normal.z];
      const contact: V3 = [origin[0], origin[1] - hit.timeOfImpact, origin[2]];
      const pv: V3 = (() => {
        const w = cross(ang, sub(contact, com));
        return [lin[0] + w[0], lin[1] + w[1], lin[2] + w[2]];
      })();

      // Suspension.
      const fs = Math.max(0, this.springK * compression - this.springC * dot(pv, n));
      let force: V3 = [n[0] * fs, n[1] * fs, n[2] * fs];

      // Ground-plane axes.
      const f = norm(sub(fwd, [n[0] * dot(fwd, n), n[1] * dot(fwd, n), n[2] * dot(fwd, n)]));
      const s = norm(cross(n, f));
      const vf = dot(pv, f);
      const vs = dot(pv, s);

      // Drive.
      const mu = ray.grip;
      const maxTraction = mu * fs;
      let fd: number;
      if (pf > 0) {
        const cmd = ray.side > 0 ? cmdPlus : cmdMinus;
        const err = vtop * cmd - vf;
        const gain = this.driveCapPerRay / T.DRIVE_SAT_SPEED;
        fd = clamp(gain * err, -this.driveCapPerRay * pf, this.driveCapPerRay * pf);
      } else {
        // Cannot drive: only rolling resistance.
        fd = clamp(-vf * (mass / n0) / dt, -T.ROLL_BRAKE * (mass / n0), T.ROLL_BRAKE * (mass / n0));
      }
      fd = clamp(fd, -maxTraction, maxTraction);

      // Lateral friction (impulse that removes a fraction of the slip, capped by grip).
      const latCap = mu * T.LATERAL_GRIP_SCALE * fs;
      const fl = clamp((-vs * (mass / n0) * T.LATERAL_STIFFNESS) / dt, -latCap, latCap);

      force = [
        force[0] + f[0] * fd + s[0] * fl,
        force[1] + f[1] * fd + s[1] * fl,
        force[2] + f[2] * fd + s[2] * fl,
      ];
      body.applyImpulseAtPoint(
        { x: force[0] * dt, y: force[1] * dt, z: force[2] * dt },
        { x: contact[0], y: contact[1], z: contact[2] },
        true,
      );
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
          yaw = Math.atan2(r[2], -r[0]) ;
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
  private combatAcc = 0;
  /** Live shells (read-only view for rendering). */
  shells: Shell[] = [];
  /** Static obstacles added via addStaticBox (read-only view). */
  readonly obstacles: StaticBoxInfo[] = [];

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
   * Only boxes with yaw 0 and pitch 0 block shells.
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

  spawnTank(d: TankDesign, pos: V3, team: 'player' | 'enemy'): SimTank {
    const t = new SimTank(this.rapier, `tank-${this.nextId++}`, d, pos, team);
    t.shellSink = (s) => this.shells.push(s);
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
   * Advances turrets, reload timers and shells by dt in fixed 1/60 s sub-steps and returns the
   * hits that happened in this call. Call it after step(dt) each frame.
   */
  stepCombat(dt: number): HitEvent[] {
    this.combatAcc = Math.min(this.combatAcc + Math.max(0, dt), 0.25);
    const h = T.FIXED_DT;
    const hits: HitEvent[] = [];
    while (this.combatAcc >= h - 1e-9) {
      this.combatAcc -= h;
      for (const t of this.tanks) stepTurret(t, h);
      this.shells = stepShells(this.tanks, this.shells, h, hits, this.obstacles);
    }
    return hits;
  }

  /** Advances the simulation by dt seconds in fixed 1/60 s sub-steps. */
  step(dt: number): void {
    this.acc = Math.min(this.acc + Math.max(0, dt), 0.25);
    const h = T.FIXED_DT;
    while (this.acc >= h - 1e-9) {
      this.acc -= h;
      for (const t of this.tanks) t.applyForces(h);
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
