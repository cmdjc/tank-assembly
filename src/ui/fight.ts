import { glass } from './glass';
import { isSponsonSlot, isTurretSlot } from '../tank/turrets';
import { rubble } from '../render/rubble';
import { tracks } from '../render/ruts';
import { mgFlash, mgTracer, puffTexture, tracers } from '../render/tracers';
import { LastChance, type Finish } from './lastChance';
import { precipitation, shadow } from '../render/effects';
import { detail, type Profile, type Region } from '../rivalry';
import { createRally, offCourse } from './rally';
import { audio, soundtrack } from './sound';
import * as THREE from 'three';
import { createWorld, type SimTank, type SimWorld } from '../sim/world';
import { alignGuns, firstCover, slotConfig, toTurretChain, type Cover, type HitEvent } from '../sim/combat';
import { EnemyController } from '../sim/enemyController';
import { buildDesignMesh, disposeObject, setMgAim, setPartsOpen, setSponsonAim, setTurretPitch, setTurretYaw, type TankVisual } from '../render/tankMesh';
import { buildScenery, VIEW_DISTANCE } from '../render/scenery';
import { hideCamo, setBlanket, smokeMuzzles } from '../render/camoMesh';
import { createSmokeView } from '../render/smokeMesh';
import { BLANKET, coverLeft } from '../tank/camo';
import { obscured } from '../tank/obstruction';
import { shellPosition } from '../tank/ballistics';
import { magnification, particleBoost, rayThrough, Zoom, ZOOM, type Look } from './zoom';
import { enemyShown, lastSeen } from './sighting';
import { noiseLabel } from '../tank/noise';
import { createDecoyView } from '../render/decoyMesh';
import { setAdaptiveFit } from '../render/paint';
import { CONCEALMENT } from '../tank/concealment';
import { createViewOverlay, type OverlayModel } from './viewOverlay';
import * as views from './views';
import { raySolid, raySolids } from '../tank/geometry';
import { GUN_TYPES, gunSpec, isMg } from '../tank/parts';
import type { LevelDef } from '../tank/levels';
import type { Design, V3 } from '../tank/types';
import { createHud, type HudFeedLine, type HudView } from './hud';
import { aimLimit, canFireSlot, componentRows, gunLabel, gunSlots, mgOutOfArc, ambushMessage, blanketStatus, decoyStatus, hasMgs, healthFraction, heardMarkers, noiseRow, leftClickFires, reloadOf, ringColor, ringScale, ringSpeed, smokeStatus } from './hudModel';
import { createFireKey, createThrottle, createTracerGate, mgAimOf, mgHitText } from './mgFire';
import { hitMessage } from './hitMessage';
import { errMsg, showError } from './fatal';

const FIXED_DT = 1 / 60;
const END_DELAY = 1.5;
/** Player steer input is scaled by this (AI tanks are not). */
const PLAYER_STEER_SCALE = 0.6;

const MAX_PARTICLES = 400;
const FEED_LINES = 6;
const FEED_SECONDS = 7;
/** How far the cursor and the aim markers reach: just past the diagonal of the map. */
const FAR = 1500;
/** Length of the straight pieces a shell's path is checked in. */
const PATH_STEP = 40;
/** Diameter of an aim marker on the screen, in CSS pixels. */
const MARKER_PIXELS = 18;
/** Width of the chevron over an enemy, which at long range is only a few pixels itself. */
const TAG_PIXELS = 12;
/** Size of a last-seen marker on the screen, in CSS pixels. */
const GHOST_PIXELS = 34;
const VIEW_NAMES: Record<views.ViewName, string> = { chase: 'Chase', driver: 'Driver', commander: 'Commander', gunner: 'Gunner' };
/** The chase camera looks this far ahead of the tank, so that the distance fills most of the view. */
const LOOK_AHEAD = 20;

export interface FightState {
  finish?: Finish;
  /** null while the fight is running. */
  won: boolean | null;
  playerAlive: boolean;
  /** Mean of the player's component fractions (engine, fuel, ammo, tracks, guns), 0..1. */
  playerHpFraction: number;
  enemiesAlive: number;
}

export interface FightHandle {
  dispose(): void;
  /** Resolves when the world is loaded and the fight is running (rejects never; errors are shown in the UI). */
  ready: Promise<void>;
  /** Available once `ready` has resolved, else null. */
  readonly world: SimWorld | null;
  /** The view's magnification, 1 when not zoomed. */
  zoom(): number;
  readonly player: SimTank | null;
  readonly enemies: SimTank[];
  state(): FightState;
  paused(): boolean;
  /** Whose eyes the screen shows, and whether that position can see anything. */
  view(): { name: views.ViewName; status: views.StationStatus };
  /** Per enemy, in the order of `enemies`: whether its tank is drawn, and whether a last-seen marker is. */
  sighting(): { shown: boolean; marker: boolean }[];
  /** Where a world point is on the screen, in client pixels (for pointing the real mouse at it); null while it is behind the camera or the fight is still loading. */
  project(p: V3): { x: number; y: number } | null;
  /** Simulated seconds stepped so far; stops advancing when paused or after the fight has ended. */
  simTime(): number;
}

interface Particle {
  mesh: THREE.Mesh;
  streak: boolean;
  /** Diameter now, before any drawing bigger than life. */
  size: number;
  vel: THREE.Vector3;
  age: number;
  life: number;
  /** Scale at the end of life, relative to the start. */
  grow: number;
  opacity: number;
  gravity: number;
}

interface Model {
  tank: SimTank;
  visual: TankVisual;
  wrecked: boolean;
  exploded: boolean;
  smokeTimer: number;
  /** Whether the model's hatches are drawn open. */
  open: boolean;
  /** How many of the pieces knocked off the tank have been hidden. */
  hidden: number;
  /** The blanket state last seen and the sim time it changed (for the throw animation). */
  blanketState: 'off' | 'deploying' | 'on' | 'lost';
  blanketAt: number;
}

/** What a crew position of this tank looks through, with what still hangs in front of it. */
const stationOf = (t: SimTank, choice: views.ViewChoice): views.Station =>
  views.station(t.design, t.damage.parts, t.damage.open, choice, coverLeft(t.design, t.damage.knocked));

/** First hit (0..1 along a->b) of a world segment with a tank's hull or turret solids. */
function rayTank(t: SimTank, a: V3, b: V3): number | null {
  const la = t.toLocal(a);
  const lb = t.toLocal(b);
  let best: number | null = null;
  const hull = raySolids(t.hullSolids, la, lb);
  if (hull) best = hull.t;
  for (const rig of t.turretRigs.values()) {
    if (!rig.solid) continue;
    const hit = raySolid(rig.solid, toTurretChain(t, rig.id, la), toTurretChain(t, rig.id, lb));
    if (hit && (best === null || hit.t < best)) best = hit.t;
  }
  return best;
}

/** The cover without the stones and walls that `p` is inside of; null if `p` is underground. */
function coverAround(cover: Cover, p: V3): Cover | null {
  if (p[1] <= cover.terrain.heightAt(p[0], p[2])) return null;
  return {
    terrain: cover.terrain,
    stones: cover.stones.filter((s) => Math.hypot(p[0] - s.x, p[2] - s.z) > s.r || p[1] > cover.terrain.heightAt(s.x, s.z) + s.h),
    obstacles: cover.obstacles.filter((o) => p.some((v, i) => Math.abs(v - o.center[i]) > o.half[i])),
  };
}

/**
 * The point a ray points at: the first enemy hull/turret solid, ground, stone or wall, else a far point.
 * Ground, stones and walls nearer than `near` along the ray are looked past, including any the ray is
 * still inside of there. `dir` is a unit vector.
 */
export function pickPoint(origin: V3, dir: V3, targets: SimTank[], cover: Cover, maxDist = FAR, near = 0): V3 {
  const along = (d: number): V3 => [origin[0] + dir[0] * d, origin[1] + dir[1] * d, origin[2] + dir[2] * d];
  const end = along(maxDist);
  let dist = maxDist;
  for (const t of targets) {
    const u = rayTank(t, origin, end);
    if (u !== null) dist = Math.min(dist, u * maxDist);
  }
  const from = along(near);
  // A ray that is underground at `near` has nothing left to show beyond it.
  const beyond = near > 0 ? coverAround(cover, from) : cover;
  const u = beyond && firstCover(beyond, from, end);
  if (u !== null) dist = Math.min(dist, near + u * (maxDist - near));
  return along(dist);
}

/** Follows a shell's path, drop and all: where it first strikes something, or the end of the path if it does not. */
function followShell(pos: V3, dir: V3, speed: number, targets: SimTank[], cover: Cover): { point: V3; struck: boolean } {
  const vel: V3 = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
  let from = pos;
  for (let d = PATH_STEP; d <= FAR; d += PATH_STEP) {
    const to = shellPosition(pos, vel, d / speed);
    const seg: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const len = Math.hypot(...seg);
    const hit = pickPoint(from, [seg[0] / len, seg[1] / len, seg[2] / len], targets, cover, len);
    if (Math.hypot(hit[0] - from[0], hit[1] - from[1], hit[2] - from[2]) < len - 1e-6) return { point: hit, struck: true };
    from = to;
  }
  return { point: from, struck: false };
}

/**
 * Where a shell leaving `pos` along unit `dir` at `speed` first strikes something, drop and all; the end
 * of its path if it strikes nothing.
 */
export function impactPoint(pos: V3, dir: V3, speed: number, targets: SimTank[], cover: Cover): V3 {
  return followShell(pos, dir, speed, targets, cover).point;
}

/**
 * The point under the cursor, for the guns to aim at: `eye` and `dir` are the camera's ray through it.
 * Cover between the camera and the player's tank is ignored, or the guns would swing back at it.
 */
export function cursorPoint(eye: V3, dir: V3, tank: V3, targets: SimTank[], cover: Cover): V3 {
  const near = (tank[0] - eye[0]) * dir[0] + (tank[1] - eye[1]) * dir[1] + (tank[2] - eye[2]) * dir[2];
  // A steep ray can hit the ground under the rear deck even past the
  // closest 3D point. Start beyond the tank's footprint in the top view.
  const dx = tank[0] - eye[0],
    dz = tank[2] - eye[2];
  const flat = dir[0] ** 2 + dir[2] ** 2;
  const along = dx * dir[0] + dz * dir[2];
  const lateralSq = (dx * dir[2] - dz * dir[0]) ** 2;
  const radius = 2;
  const exit =
    flat > 1e-6 && along > 0 && lateralSq <= radius ** 2 * flat ? (along + Math.sqrt(radius ** 2 * flat - lateralSq)) / flat : 0;
  return pickPoint(eye, dir, targets, cover, FAR, Math.max(0, near, exit));
}

/**
 * What a gun sight at `eye` marks: where a shell fired from `muzzle` as it is now laid would land, and how
 * far that is from the sight; a point far along its path and no range for open sky.
 */
export function sightMark(
  eye: V3,
  muzzle: { pos: V3; dir: V3 },
  speed: number,
  targets: SimTank[],
  cover: Cover,
): { point: V3; range: number | null } {
  const { point, struck } = followShell(muzzle.pos, muzzle.dir, speed, targets, cover);
  return { point, range: struck ? Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) : null };
}

export const rangeText = (metres: number | null): string => `${metres === null ? '---' : Math.round(metres)} m`;

/** Lowest height the camera may have at (x, z): a metre above the ground, and clear of stones and walls. */
export function cameraFloor(cover: Cover, x: number, z: number): number {
  let floor = cover.terrain.heightAt(x, z) + 1;
  for (const s of cover.stones) {
    if (Math.hypot(x - s.x, z - s.z) < s.r + 0.3) floor = Math.max(floor, cover.terrain.heightAt(s.x, s.z) + s.h + 0.5);
  }
  for (const o of cover.obstacles) {
    if (Math.abs(x - o.center[0]) < o.half[0] + 0.3 && Math.abs(z - o.center[2]) < o.half[2] + 0.3) {
      floor = Math.max(floor, o.center[1] + o.half[1] + (o.roof?.rise ?? 0) + 0.5);
    }
  }
  return floor;
}

/** Where the chase camera wants to be: behind and above the tank, higher if something would hide it. */
export function chasePosition(tank: V3, yaw: number, cover: Cover, distance = 10): V3 {
  const centre: V3 = [tank[0], tank[1] + 1.3, tank[2]];
  const x = centre[0] - Math.sin(yaw) * distance;
  const z = centre[2] - Math.cos(yaw) * distance;
  const at: V3 = [x, Math.max(centre[1] + 4.5, cameraFloor(cover, x, z)), z];
  const highest = at[1] + 7;
  while (at[1] < highest && firstCover(cover, centre, at) !== null) at[1] += 0.5;
  return at;
}

/** A dashed ring with a question mark, pointing down at the spot; the heard one is amber, open and thinner. */
function lastSeenTexture(heard = false): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  if (g) {
    const ink = heard ? '#ffc060' : '#f4f4f4';
    g.lineWidth = heard ? 6 : 9;
    g.strokeStyle = ink;
    g.fillStyle = heard ? 'rgba(20,24,28,0.3)' : 'rgba(20,24,28,0.65)';
    g.beginPath();
    g.arc(64, 52, 44, 0, 2 * Math.PI);
    g.fill();
    g.setLineDash(heard ? [8, 12] : [18, 10]);
    g.stroke();
    g.fillStyle = ink;
    g.font = 'bold 62px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('?', 64, 55);
    g.beginPath();
    g.moveTo(48, 106);
    g.lineTo(80, 106);
    g.lineTo(64, 126);
    g.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function startFight(
  root: HTMLElement,
  opts: {
    design: Design;
    level: LevelDef;
    rally?: boolean;
    store?: Storage;
    profile?: Profile;
    region?: Region;
    onMenu(): void;
    restart?(): void;
    onEnd(result: {
      won: boolean;
      finish?: Finish;
      summary?: string;
      seen: number;
      otherSeen: number;
      ruins: string[];
      fallen: number[];
    }): void;
    onExit(): void;
  },
): FightHandle {
  const container = document.createElement('div');
  container.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#1b1f24';
  root.appendChild(container);
  const loading = document.createElement('div');
  loading.textContent = 'Loading...';
  loading.dataset.testid = 'loading';
  loading.style.cssText =
    'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:24px sans-serif;color:#ddd';
  container.appendChild(loading);

  let world: SimWorld | null = null;
  let player: SimTank | null = null;
  const enemies: SimTank[] = [];
  let disposed = false;
  let won: boolean | null = null;
  let finish: Finish | undefined;
  const lastChance = new LastChance();
  let paused = false;
  let simTime = 0;
  let cleanup: () => void = () => {};
  const zoom = new Zoom();
  let choice: views.ViewChoice = { name: 'chase', sight: 0 };
  /** The player's enemies as the screen has them this frame. */
  let sighting: { shown: boolean; marker: boolean }[] = [];
  /** Set once the camera exists; see `FightHandle.project`. */
  let projector: ((p: V3) => { x: number; y: number } | null) | null = null;

  const handle: FightHandle = {
    ready: Promise.resolve(),
    get world() {
      return world;
    },
    get player() {
      return player;
    },
    enemies,
    zoom: () => zoom.level,
    view: () => ({
      name: choice.name,
      status: choice.name === 'chase' || !player ? 'ok' : stationOf(player, choice).status,
    }),
    sighting: () => sighting.map((s) => ({ ...s })),
    project: (p) => projector?.(p) ?? null,
    state() {
      return {
        won,
        finish,
        playerAlive: player ? !player.dead : true,
        playerHpFraction: player ? (player.dead ? 0 : healthFraction(player.design, player.damage)) : 1,
        enemiesAlive: enemies.filter((t) => !t.dead).length,
      };
    },
    paused: () => paused,
    simTime: () => simTime,
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanup();
      container.remove();
    },
  };

  handle.ready = (async () => {
    try {
      const w = await createWorld();
      if (disposed) {
        w.rapier.free();
        return;
      }
      world = w;
      loading.remove();
      run(w);
    } catch (e) {
      if (!disposed) showError(container, `Could not start the fight (${errMsg(e)}).`);
    }
  })();

  function run(w: SimWorld): void {
    const { level } = opts;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
      showError(container, `WebGL is unavailable in this browser (${errMsg(e)}).`);
      return;
    }
    const size = () => ({ w: container.clientWidth || window.innerWidth, h: container.clientHeight || window.innerHeight });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(size().w, size().h);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    // Ground, obstacles, stones and trees in the simulation, then everything that draws them.
    const { profile } = opts;
    const region = profile?.region ?? opts.region;
    const sound = soundtrack();
    let seen = 0,
      otherSeen = 0;
    const feed: (HudFeedLine & { at: number })[] = [];
    const report = (side: HudFeedLine['side'], text: string) => {
      feed.push({ text, side, at: simTime });
      if (feed.length > FEED_LINES) feed.shift();
    };
    const notice = document.createElement('div');
    notice.className = 'notice';
    container.append(notice);
    let until = 0;
    const flash = (message: string) => {
      notice.textContent = message;
      until = simTime + 1.7;
    };
    w.loadLevel(level, opts.rally ? offCourse : undefined);
    if (region === 'Desert' || region === 'Dense urban') {
      w.trees.length = 0;
      w.bushes.length = 0;
    }
    const cleared = new Set(profile?.clearings.flat());
    const forest = w.trees.slice();
    if (cleared.size) {
      w.trees.length = 0;
      forest.forEach((tree, i) => {
        if (!cleared.has(i)) w.trees.push(tree);
      });
    }
    const rally = opts.rally ? createRally(container, scene, w.terrain, opts.store) : null;
    const scenery = buildScenery(
      w,
      7,
      profile ?? (region ? { region, weather: 'Clear', surface: 'Dry', wins: 0, losses: 0, draws: 0 } : undefined),
    );
    scenery.apply(scene);
    const rain = profile && profile.weather !== 'Clear' ? precipitation(scene, profile.weather) : null;
    const shade = shadow(scene, w.terrain);

    // Tanks.
    const models: Model[] = [];
    const tracerGate = createTracerGate(3);
    const burstReady = createThrottle(0.12);
    const addTank = (design: Design, pos: V3, team: 'player' | 'enemy', yaw = 0): SimTank => {
      const tank = w.spawnOnGround(design, pos, team, yaw);
      const kit = team === 'player' ? profile?.kit : profile?.rivalKit;
      if (profile && kit !== 'Marsh skis') tank.surface = profile.surface;
      const visual = buildDesignMesh(tank.design);
      scene.add(visual.root);
      const model: Model = { tank, visual, wrecked: false, exploded: false, smokeTimer: 0, open: false, hidden: 0, blanketState: 'off', blanketAt: 0 };
      models.push(model);
      // The salvo leaving the tubes, on its way to where the cloud forms.
      const spawnSmoke = tank.spawnSmoke;
      tank.spawnSmoke = (at, radius, life) => {
        spawnSmoke(at, radius, life);
        if (team !== 'player' && !shown(tank)) return;
        report(team === 'player' ? 'dealt' : 'taken', 'Smoke deployed');
        model.visual.root.updateMatrixWorld(true);
        for (const m of smokeMuzzles(model.visual)) {
          spawn(m.pos, {
            color: 0xd8d8d2,
            size: 0.3,
            life: 0.7,
            grow: 4,
            vel: m.dir.clone().multiplyScalar(14),
            gravity: 9,
            opacity: 0.9,
          });
        }
      };
      // A flash at the muzzle, which shows where an unseen gun is.
      const spawnShell = tank.spawnShell;
      tank.spawnShell = (s) => {
        if (profile && kit !== 'Lucky dice' && Math.random() < 0.055) {
          if (team === 'player') flash('Misfire');
          return;
        }
        spawnShell(s);
        sound.boom(s.caliber, team !== 'player');
        if (team === 'player' && !reduced) kick = Math.min(0.12, 0.055 + s.caliber * 0.0005);
        // Behind optics your own flash would fill the picture; from outside it is a small one.
        if (team !== 'player') muzzleFlash(new THREE.Vector3(...s.pos), 1);
        else if (choice.name === 'chase') muzzleFlash(new THREE.Vector3(...s.pos), 0.86);
      };
      // A tracer for every 3rd bullet of each gun, and a small flash with it; the rest are not drawn.
      const spawnBullet = tank.spawnBullet;
      tank.spawnBullet = (b, slot) => {
        spawnBullet(b, slot);
        if (team !== 'player' && !shown(tank)) return;
        if (tracerGate(`${tank.uid}:${slot}`)) {
          const to: V3 = [b.pos[0] + b.vel[0] * 0.04, b.pos[1] + b.vel[1] * 0.04, b.pos[2] + b.vel[2] * 0.04];
          mgTracer(scene, b.pos, to);
          mgFlash(scene, b.pos);
        }
        if (burstReady(w.time)) sound.burst(team !== 'player');
      };
      return tank;
    };
    const me = addTank(opts.design, level.playerStart, 'player');
    player = me;
    const prints = tracks(scene, w.terrain, me.trackPoints()[0][0], me.design.running.trackWidth, profile?.surface);
    if (!opts.rally && !me.smokeLeft) me.smokeLeft = 1;
    const controllers: EnemyController[] = [];
    for (const e of level.enemies) {
      const t = addTank(e.design, e.pos, 'enemy', e.yaw ?? Math.PI);
      enemies.push(t);
      controllers.push(new EnemyController(t, () => me, { inaccuracy: e.inaccuracy ?? 0, reaction: e.reaction ?? 0.4 }));
    }

    const smokeView = createSmokeView();
    scene.add(smokeView.group);

    const trails = tracers(scene);
    const smokeMap = puffTexture(false),
      glowMap = puffTexture(true);
    const particleGeo = new THREE.PlaneGeometry(1, 1);
    const streakGeo = new THREE.OctahedronGeometry(0.5);
    const light = new THREE.PointLight(0xffa43c, 0, 18);
    scene.add(light);
    let kick = 0,
      shock = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const illuminate = (at: THREE.Vector3, power: number) => {
      light.position.copy(at);
      light.intensity = power;
    };
    const particles: Particle[] = [];
    const spawn = (
      at: THREE.Vector3,
      o: {
        streak?: boolean;
        glow?: boolean;
        color: number;
        size: number;
        life: number;
        grow?: number;
        vel?: THREE.Vector3;
        opacity?: number;
        gravity?: number;
      },
    ): void => {
      if (particles.length >= MAX_PARTICLES) return;
      const opacity = o.opacity ?? 0.9;
      const mesh = new THREE.Mesh(
        o.streak ? streakGeo : particleGeo,
        new THREE.MeshBasicMaterial({
          color: o.color,
          map: o.streak ? null : o.glow ? glowMap : smokeMap,
          blending: o.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
          transparent: true,
          opacity,
          depthWrite: false,
        }),
      );
      mesh.position.copy(at);
      mesh.scale.setScalar(o.size * boost(mesh.position));
      scene.add(mesh);
      particles.push({
        mesh,
        streak: !!o.streak,
        size: o.size,
        vel: o.vel ?? new THREE.Vector3(),
        age: 0,
        life: o.life,
        grow: o.grow ?? 1,
        opacity,
        gravity: o.gravity ?? 0,
      });
    };
    /** Worked out each frame, so that a puff does not swell when the view zooms in on it. */
    const boost = (at: THREE.Vector3): number => particleBoost(camera.position.distanceTo(at), THREE.MathUtils.degToRad(camera.fov));
    const rnd = (s: number): number => (Math.random() - 0.5) * 2 * s;
    const sparks = (at: THREE.Vector3, n: number, color: number, speed: number): void => {
      for (let i = 0; i < n; i++) {
        spawn(at, {
          color,
          streak: true,
          size: 0.085,
          life: 0.34 + Math.random() * 0.47,
          vel: new THREE.Vector3(rnd(speed), Math.random() * speed, rnd(speed)),
          gravity: 14,
          opacity: 1,
        });
      }
    };
    const fragments = rubble(scene, w.terrain);
    w.onSceneryHit = (hit) => {
      scenery.damage(hit);
      fragments.scatter(hit);
      if (hit.restored) return;
      const { kind, remaining, prop } = hit;
      const at = new THREE.Vector3(...hit.point);
      if (kind === 'bush') {
        sparks(at, 8, 0x8f9e4c, 3);
        return;
      }
      if (hit.player) {
        const label = kind === 'building' ? 'Building' : kind === 'rock' ? 'Rock' : 'Wall';
        report(
          'dealt',
          remaining ? label + ' · ' + remaining + ' hit' + (remaining === 1 ? '' : 's') + ' left' : label + ' destroyed',
        );
      }
      if (remaining) return;
      const large = 'center' in prop;
      sound.impact(large ? 'wreck' : 'earth', at.distanceTo(camera.position));
      const width = large ? prop.half[0] : prop.r;
      const depth = large ? prop.half[2] : prop.r;
      const x = large ? prop.center[0] : prop.x;
      const z = large ? prop.center[2] : prop.z;
      for (let i = 0; i < (large ? 30 : 10); i++) {
        const point = new THREE.Vector3(x + rnd(width), w.terrain.heightAt(x, z) + 0.5, z + rnd(depth));
        spawn(point, {
          color: i % 2 ? 0xb49c7c : 0x85796c,
          size: large ? 4 : 1.1,
          life: 1.25 + Math.random(),
          grow: 2.7,
          vel: new THREE.Vector3(rnd(2), 1 + Math.random() * (large ? 6 : 2), rnd(2)),
          gravity: 1.7,
          opacity: 0.84,
        });
      }
    };
    if (profile?.ruins) w.restoreRuins(profile.ruins.flat());
    w.onTrail = (shell, from, to, ground) => {
      trails.trace(shell, from, to);
      if (!ground) return;
      const point = new THREE.Vector3(...to);
      sound.impact('earth', point.distanceTo(camera.position));
      spawn(point, { glow: true, color: 0xffb142, size: 3, life: 0.32, grow: 2 });
      sparks(point, 14, 0xe9af62, 7);
      for (let i = 0; i < 9; i++)
        spawn(point, {
          color: i % 2 ? 0x947560 : 0xccab80,
          size: 1.2,
          life: 0.8 + Math.random(),
          grow: 3,
          vel: new THREE.Vector3(rnd(2), 1 + Math.random() * 5, rnd(2)),
          gravity: 3,
          opacity: 0.77,
        });
    };
    const hitEffect = (e: HitEvent): void => {
      const at = new THREE.Vector3(...e.point);
      if (e.result !== 'clipped') {
        sound.impact('metal', at.distanceTo(camera.position));
        if (e.target === me.uid) {
          const strong = e.result === 'penetrated' || e.killed || e.damaged.length > 0;
          lens.impact(strong);
          if (!reduced) shock = strong ? 0.43 : 0.18;
        }
        spawn(at, { color: 0xffd87a, glow: true, size: 5, life: 0.34, grow: 2, opacity: 1 });
        sparks(at, 20, 0xffac3e, 10);
      }
      // Leaves and cord flying.
      if (e.knocked) for (let i = 0; i < 4; i++) sparks(at, 3, i % 2 ? 0x567f33 : 0x6b5a36, 3);
      switch (e.result) {
        case 'penetrated':
          spawn(at, { color: 0xff9933, size: 0.5, life: 0.5, grow: 3 });
          spawn(at, { color: 0x444444, size: 0.4, life: 1.2, grow: 3, vel: new THREE.Vector3(0, 1.5, 0), opacity: 0.6 });
          sparks(at, 8, 0xffcc55, 4);
          break;
        case 'bounced':
          spawn(at, { color: 0xdddddd, size: 0.25, life: 0.3, grow: 2 });
          sparks(at, 6, 0xffee99, 5);
          break;
        case 'ricochet':
          sparks(at, 10, 0xffffcc, 7);
          break;
        case 'clipped':
          break;
        default:
          spawn(at, { color: 0xff9933, size: 0.35, life: 0.4, grow: 2.5 });
          sparks(at, 6, 0xffaa44, 4);
      }
    };
    const muzzleFlash = (at: THREE.Vector3, size: number): void => {
      illuminate(at, 190 * size);
      spawn(at, { glow: true, color: 0xff9626, size: 6 * size, life: 0.31, grow: 1.4, opacity: 1 });
      spawn(at, { glow: true, color: 0xffffce, size: 3.2 * size, life: 0.23, grow: 1.4, opacity: 1 });
      sparks(at, 14, 0xffc044, 6);
      for (let i = 0; i < 6; i++)
        spawn(at, {
          color: 0xcfc3ab,
          size: 0.85 * size,
          life: 0.85 + Math.random(),
          grow: 2.3,
          vel: new THREE.Vector3(rnd(2.6), Math.random() * 1.4, rnd(1)),
          opacity: 0.5,
        });
      spawn(at, { color: 0xd8d4c8, size: 1.6 * size, life: 2.5, grow: 2.5, vel: new THREE.Vector3(0, 0.8, 0), opacity: 0.65 });
    };
    const shown = (t: SimTank): boolean => enemyShown(t.dead, w.contact(me, t));
    const shownEnemies = (): SimTank[] => enemies.filter(shown);
    const explosion = (at: THREE.Vector3): void => {
      sound.impact('wreck', at.distanceTo(camera.position));
      illuminate(at, 440);
      sparks(at, 54, 0xffb639, 14);
      spawn(at, { glow: true, color: 0xff8830, size: 11, life: 0.64, grow: 1.6, opacity: 1 });
      spawn(at, { color: 0xffe9a0, size: 0.9, life: 0.3, grow: 3, opacity: 0.8 });
      spawn(at, { color: 0xff7a1a, size: 1.0, life: 0.8, grow: 3, opacity: 0.7 });
      for (let i = 0; i < 14; i++) {
        spawn(at, {
          color: i % 3 ? 0xff9933 : 0x333333,
          size: 0.5 + Math.random() * 0.5,
          life: 1.2 + Math.random(),
          grow: 3,
          vel: new THREE.Vector3(rnd(6), 2 + Math.random() * 6, rnd(6)),
          gravity: 4,
          opacity: 0.85,
        });
      }
    };

    // Aim markers: one ring per player gun where its shell would land, drawn on top of everything and the
    // same size on the screen at any range, so that the target shows through it.
    const markerGeo = new THREE.RingGeometry(0.36, 0.5, 24);
    const markers = me.guns.map((g) => {
      const m = new THREE.Mesh(
        markerGeo,
        new THREE.MeshBasicMaterial({
          color: ringColor(me.design, g.slot),
          transparent: true,
          opacity: 0.95,
          depthTest: false,
          fog: false,
          side: THREE.DoubleSide,
        }),
      );
      m.renderOrder = 999;
      m.name = `marker-${g.slot}`;
      scene.add(m);
      return { slot: g.slot, mesh: m };
    });

    // A chevron over each enemy that is still alive.
    const tagGeo = new THREE.BufferGeometry();
    tagGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 1.5, 0, 0, 0.8, 0, 0.5, 1.5, 0], 3));
    const tagMat = new THREE.MeshBasicMaterial({ color: 0xff4030, depthTest: false, fog: false, side: THREE.DoubleSide });
    const tags = enemies.map((tank) => {
      const m = new THREE.Mesh(tagGeo, tagMat);
      m.renderOrder = 998;
      m.name = 'enemy-tag';
      scene.add(m);
      return { tank, mesh: m };
    });

    // Where an enemy the player has lost was last seen.
    const ghostTexture = lastSeenTexture();
    const ghostGeo = new THREE.PlaneGeometry(1, 1);
    const ghosts = enemies.map((tank) => {
      const m = new THREE.Mesh(
        ghostGeo,
        new THREE.MeshBasicMaterial({ map: ghostTexture, transparent: true, depthTest: false, depthWrite: false, fog: false }),
      );
      m.renderOrder = 997;
      m.name = 'last-seen';
      m.visible = false;
      scene.add(m);
      return { tank, mesh: m };
    });

    // Where an enemy is only heard (or lured by a decoy): the sim's fuzzed position, never the true one.
    const heardTexture = lastSeenTexture(true);
    const heardGhosts = enemies.map((tank) => {
      const m = new THREE.Mesh(
        ghostGeo,
        new THREE.MeshBasicMaterial({ map: heardTexture, transparent: true, depthTest: false, depthWrite: false, fog: false }),
      );
      m.renderOrder = 997;
      m.name = 'heard';
      m.visible = false;
      scene.add(m);
      return { tank, mesh: m };
    });
    const decoyView = createDecoyView(scene);

    const camera = new THREE.PerspectiveCamera(ZOOM.FOV, size().w / size().h, 0.5, VIEW_DISTANCE);
    const lens = glass(container, reduced);
    const overlay = createViewOverlay(container);
    const smokeAction = () => {
      if (paused || won !== null || rally) return;
      sound.resume();
      if (me.fireSmoke()) {
        flash('Your smoke can block your view too');
        sound.hiss();
      } else flash(!me.smokeLeft ? 'Smoke used up' : 'Smoke ready in ' + Math.ceil(me.smokeCooldown) + ' s');
    };
    const decoyAction = () => {
      if (paused || won !== null || rally) return;
      sound.resume();
      if (me.deployDecoy()) {
        flash('Decoy dropped');
        sound.click();
      } else flash(me.decoysLeft < 1 ? 'No decoys left' : 'Decoy ready in ' + Math.ceil(me.decoyCooldown) + ' s');
    };
    const blanketAction = () => {
      if (paused || won !== null || rally || !me.design.blanket) return;
      sound.resume();
      const state = me.blanketState();
      if (state === 'off') {
        if (me.throwBlanket()) {
          flash('Throwing the blanket: stand still');
          sound.click();
        } else flash('Stop moving first');
      } else if (state === 'lost') flash('Blanket destroyed');
      else flash(state === 'on' ? 'Blanket is on: drive or fire to take it off' : 'Throwing...');
    };
    const sneakAction = () => {
      if (paused || won !== null || rally) return;
      sound.resume();
      const want = !me.sneaking();
      me.setSneak(want);
      if (want && !me.sneaking()) flash("Can't sneak right after firing");
      else sound.click();
    };
    const hud = createHud(container, {
      onPause: () => setPaused(true),
      onSmoke: rally ? undefined : smokeAction,
      onDecoy: rally ? undefined : decoyAction,
      decoy: !rally && me.design.decoy !== undefined && me.design.decoy !== 'none',
      blanket: !rally && !!me.design.blanket,
      mgs: !rally && hasMgs(opts.design),
      onSurrender: rally
        ? undefined
        : () => {
            if (won !== null) return;
            setPaused(false);
            finish = 'surrender';
            won = false;
          },
      daily: !!profile,
      onResume: () => setPaused(false),
      onQuit: () => opts.onExit(),
      onMenu: opts.onMenu,
    });
    const setPaused = (p: boolean): void => {
      if (won !== null) return;
      if (p) onBlur();
      paused = p;
      hud.setPaused(p);
    };

    // Input.
    const keys = new Set<string>();
    const fireKey = createFireKey();
    let fireMain = false;
    let fireHull = false;
    // Keep short taps until one simulation step, even if release arrives first.
    let hullTap = false;
    const hullRequested = () => hullTap || fireHull || keys.has('Space');
    const mouse = new THREE.Vector2(0, 0);
    let mouseSeen = false;
    const onKeyDown = (e: KeyboardEvent): void => {
      sound.resume();
      if (!e.repeat && e.code === 'KeyM') flash(audio.toggle() ? 'Sound on' : 'Sound off');
      if (rally && !e.repeat && e.code === 'KeyR' && !paused && won === null) {
        opts.restart?.();
        return;
      }
      if (e.code === 'Escape') {
        if (!e.repeat) setPaused(!paused);
        return;
      }
      if (paused || won !== null) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat && !rally) hullTap = true;
      }
      keys.add(e.code);
      fireKey.down(e);
      if (e.repeat) return;
      if (e.code === 'KeyV') {
        lens.wipe();
        flash('Glass wiped');
        return;
      }
      if (rally) return;
      if (e.code === 'KeyH') me.toggleOpen();
      else if (e.code === 'KeyG') smokeAction();
      else if (e.code === 'KeyC') sneakAction();
      else if (e.code === 'KeyX') decoyAction();
      else if (e.code === 'KeyB') blanketAction();
      else setView(views.chooseView(choice, e.code, me.design));
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      keys.delete(e.code);
      fireKey.up(e);
    };
    const onBlur = (): void => {
      keys.clear();
      fireKey.blur();
      fireMain = false;
      fireHull = hullTap = false;
    };
    const canvas = renderer.domElement;
    projector = (p) => {
      const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
      if (v.z < -1 || v.z > 1) return null;
      const r = canvas.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    };
    // The system cursor moves independently of the WebGL frame rate.
    if (!rally) canvas.style.cursor = 'crosshair';
    const pointer = new THREE.Vector2();
    const positionMouse = (): void => {
      const r = canvas.getBoundingClientRect();
      mouse.set(((pointer.x - r.left) / r.width) * 2 - 1, -((pointer.y - r.top) / r.height) * 2 + 1);
    };
    const onMove = (e: MouseEvent): void => {
      if (paused || rally || won !== null) return;
      pointer.set(e.clientX, e.clientY);
      positionMouse();
      mouseSeen = true;
    };
    const onDown = (e: MouseEvent): void => {
      sound.resume();
      if (rally || paused || won !== null) return;
      onMove(e);
      if (e.button === 0) fireMain = true;
      else if (e.button === 2) fireHull = hullTap = true;
    };
    const onUp = (e: MouseEvent): void => {
      if (e.button === 0) fireMain = false;
      else if (e.button === 2) fireHull = false;
    };
    const onContext = (e: Event): void => e.preventDefault();
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      if (!paused) zoom.wheel(e.deltaY);
    };
    const onResize = (): void => {
      const s = size();
      renderer.setSize(s.w, s.h);
      if (mouseSeen) positionMouse();
      camera.aspect = s.w / s.h;
      camera.updateProjectionMatrix();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onResize);
    // Track across HUD controls, but only accept fire clicks on the canvas.
    container.addEventListener('pointermove', onMove, true);
    canvas.addEventListener('mousedown', onDown);
    canvas.addEventListener('contextmenu', onContext);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('mouseup', onUp);

    /** The crew view's turn from its part's facing, or a sight's heading in the world. */
    let look: Look = { yaw: 0, pitch: 0 };
    /** The part `look` belongs to. */
    let lookPart = '';
    /** The field of view `look` was last shown with. */
    let lookFov = 0;
    const setView = (next: views.ViewChoice): void => {
      if (next.name === choice.name && next.sight === choice.sight) return;
      choice = next;
      lookPart = '';
      zoom.reset();
      // Behind optics the zoom only leans in a little, except through a telescope.
      const st = station();
      const limits = !st
        ? { max: ZOOM.MAX, held: ZOOM.HELD }
        : st.part && st.view
          ? views.zoomLimits(st.part, st.view)
          : { max: 1, held: 1 };
      zoom.max = limits.max;
      zoom.held = limits.held;
      // The chase camera jumps back behind the tank instead of sweeping there.
      firstFrame = true;
    };
    /** What the current crew position looks through; null in the chase view. */
    const station = (): views.Station | null => (choice.name === 'chase' ? null : stationOf(me, choice));

    const raycaster = new THREE.Raycaster();
    /** Picks the 3D point under the cursor and hands it to every gun. */
    const updateAim = (): void => {
      const st = station();
      // With nothing to see through there is nothing to point at: the guns stay as they were laid.
      if (paused || won !== null || !mouseSeen || (st && st.status !== 'ok')) return;
      raycaster.setFromCamera(mouse, camera);
      const o = raycaster.ray.origin;
      const d = raycaster.ray.direction;
      const [x, y, z] = me.pose().pos;
      // Only what is drawn can be pointed at, or the aim would find unseen tanks.
      const p = st
        ? pickPoint([o.x, o.y, o.z], [d.x, d.y, d.z], shownEnemies(), w)
        : cursorPoint([o.x, o.y, o.z], [d.x, d.y, d.z], [x, y + 1.3, z], shownEnemies(), w);
      me.aimAt(p);
      if (choice.name !== 'gunner') alignGuns(me, null);
    };

    const updateMarkers = (): void => {
      // World size per metre of depth of MARKER_PIXELS on the screen.
      const scale = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * MARKER_PIXELS) / size().h;
      const contacts = enemies.map((t) => ({ t, c: t.dead ? null : w.contact(me, t) }));
      const visibleUids = new Set(contacts.filter((x) => x.c?.visible).map((x) => x.t.uid));
      const heard = new Map(heardMarkers(contacts.flatMap((x) => (x.c ? [x.c] : [])), visibleUids, w.time).map((m) => [m.uid, m.pos]));
      for (const { tank, mesh } of heardGhosts) {
        const pos = heard.get(tank.uid);
        mesh.visible = !!pos;
        if (pos) {
          mesh.position.set(pos[0], pos[1] + 2.5, pos[2]);
          mesh.scale.setScalar(mesh.position.distanceTo(camera.position) * ((scale * GHOST_PIXELS) / MARKER_PIXELS));
          mesh.quaternion.copy(camera.quaternion);
        }
      }
      sighting = ghosts.map(({ tank, mesh }) => {
        const contact = w.contact(me, tank);
        // A heard contact gets the dashed amber marker above, not the solid last-seen one.
        const mark = contact?.heard || contact?.lure ? null : lastSeen(tank.dead, contact, w.time);
        mesh.visible = !!mark;
        if (mark) {
          mesh.position.set(mark.pos[0], mark.pos[1] + 2.5, mark.pos[2]);
          mesh.scale.setScalar(mesh.position.distanceTo(camera.position) * ((scale * GHOST_PIXELS) / MARKER_PIXELS));
          mesh.quaternion.copy(camera.quaternion);
          mesh.material.opacity = 0.2 + 0.65 * mark.fade;
        }
        return { shown: shown(tank), marker: !!mark || heard.has(tank.uid) };
      });
      for (const tag of tags) {
        tag.mesh.visible = !tag.tank.dead && shown(tag.tank);
        const [x, y, z] = tag.tank.pose().pos;
        tag.mesh.position.set(x, y + 2.5, z);
        const depth = tag.mesh.position.distanceTo(camera.position);
        tag.mesh.scale.setScalar(depth * ((scale * TAG_PIXELS) / MARKER_PIXELS));
        tag.mesh.quaternion.copy(camera.quaternion);
      }
      const sight = station();
      for (const mk of markers) {
        const m = me.muzzle(mk.slot);
        // Through a gun sight the reticle marks the impact; only a rangefinder adds the ring to it.
        const predicted =
          choice.name !== 'gunner' ||
          (sight?.status === 'ok' && sight.part?.kind === 'sight' && sight.part.type === 'rangefinder' && sight.part.gun === mk.slot);
        const laid = me.guns.find((g) => g.slot === mk.slot);
        mk.mesh.visible = !!m && !me.dead && predicted && !(laid && mgOutOfArc(me.design, laid));
        const gun = slotConfig(me.design, mk.slot);
        if (!m || !gun) continue;
        mk.mesh.position.set(...impactPoint(m.pos, m.dir, ringSpeed(me.design, mk.slot) ?? gunSpec(gun).shellSpeed, shownEnemies(), w));
        mk.mesh.scale.setScalar(mk.mesh.position.distanceTo(camera.position) * scale * ringScale(me.design, mk.slot));
        mk.mesh.quaternion.copy(camera.quaternion);
      }
    };

    const onHits = (hits: HitEvent[]): void => {
      for (const e of hits) {
        hitEffect(e);
        if (e.shooter === me.uid) {
          report('dealt', hitMessage(e));
          const ambush = ambushMessage(e, me.uid);
          if (ambush) report('dealt', ambush);
        }
        else if (e.target === me.uid) report('taken', hitMessage(e));
      }
    };

    // Machine gun strikes: a few sparks, and a feed line now and then; the world's list is emptied each step.
    const mgFeedReady = createThrottle(0.8);
    const onMgHits = (): void => {
      for (const e of w.mgHits) {
        const at = new THREE.Vector3(...e.point);
        if (e.shooter !== me.uid && e.target !== me.uid && !shownEnemies().some((t) => t.uid === e.target)) continue;
        sparks(at, e.bounced ? 3 : 6, 0xffee99, 4);
        const text = mgHitText(e);
        if (text && (e.shooter === me.uid || e.target === me.uid) && mgFeedReady(simTime)) report(e.shooter === me.uid ? 'dealt' : 'taken', text);
      }
      w.mgHits.length = 0;
    };

    let endTimer = 0;
    let endNotified = false;
    const step = (): void => {
      if (won !== null) {
        // Fight is over: freeze the simulation (no AI, no combat, no physics); only rendering continues.
        endTimer += FIXED_DT;
        if ((finish || endTimer >= END_DELAY) && !endNotified) {
          endNotified = true;
          const fallen = profile ? forest.flatMap((tree, i) => (tree.fallen ? [i] : [])) : [];
          opts.onEnd({ won, finish, seen, otherSeen, fallen, ruins: w.ruins, summary: won ? rally?.finish() : undefined });
        }
        return;
      }
      const throttle = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      // D steers right. Player-only scale: the raw pivot turn is fast.
      const steer = ((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)) * PLAYER_STEER_SCALE;
      me.setInput({ throttle, steer });
      if (fireMain && !rally) {
        if (leftClickFires(me.design) === 'turrets') me.fireTurrets();
        else me.fireHull();
      }
      if (!rally && hullRequested()) me.fireHull();
      hullTap = false;
      // The machine guns fire while F is held; a pause or the end of the fight has already cleared it.
      me.fireMgs(!rally && fireKey.held);
      for (const c of controllers) c.update(FIXED_DT);
      w.step(FIXED_DT);
      onHits(w.stepCombat(FIXED_DT));
      onMgHits();
      simTime += FIXED_DT;
      if (profile) {
        const foe = enemies[0];
        const [x, , z] = me.pose().pos,
          [fx, , fz] = foe.pose().pos;
        const dist = Math.hypot(x - fx, z - fz);
        if (w.contact(me, foe)?.visible) seen = Math.max(seen, detail(me.design, profile.kit, dist));
        if (w.contact(foe, me)?.visible) otherSeen = Math.max(otherSeen, detail(foe.design, profile.rivalKit, dist));
        for (const t of [me, foe]) {
          if (t.surface === 'Mud' && !t.stuck && Math.abs(t.speed()) > 1 && Math.random() < FIXED_DT * 0.07) {
            t.bog(1.4);
            if (t === me) flash('Stuck in mud');
          }
        }
      }
      if (me.dead) won = false;
      else if (rally) {
        const [x, , z] = me.pose().pos;
        if (rally.race.step(x, z, !!(throttle || steer), FIXED_DT)) {
          sound.chime(rally.race.done ? 6 : 2);
          if (rally.race.done) won = true;
        }
      } else if (enemies.every((t) => t.dead)) won = true;
      else {
        finish = lastChance.step(me, enemies, w.shells.length > 0, FIXED_DT);
        if (finish) won = finish === 'enemy-surrender';
        if (lastChance.recovered) flash(lastChance.message);
      }
      if (won === null && profile && simTime >= 150) {
        const rival = enemies[0];
        const difference = healthFraction(me.design, me.damage) - healthFraction(rival.design, rival.damage);
        won = difference === 0 ? me.pose().pos[2] >= -rival.pose().pos[2] : difference > 0;
      }
    };

    const camPos = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    let firstFrame = true;
    let acc = 0;
    let last = performance.now();

    const darken = (v: Model): void => {
      v.visual.root.traverse((n) => {
        if (!(n instanceof THREE.Mesh)) return;
        const old = n.material as THREE.MeshStandardMaterial;
        const m = old.clone();
        m.color.multiplyScalar(0.22);
        n.material = m;
        old.dispose();
      });
    };

    let dust = 0,
      debris = 0;
    const sync = (dt: number): void => {
      debris -= dt;
      if (dt && debris <= 0 && choice.name === 'chase' && !reduced && won === null) {
        debris = 0.22 + Math.random() * 0.34;
        const at = new THREE.Vector3(...me.toWorld([rnd(10), 0, 5 + Math.random() * 14]));
        at.y = w.terrain.heightAt(at.x, at.z) + 0.14;
        const sand = region === 'Desert';
        spawn(at, {
          color: sand ? 0xffc67c : 0xc4924e,
          size: sand ? 0.48 : 0.11,
          life: 2.1,
          opacity: sand ? 0.48 : 0.92,
          streak: !sand,
          vel: new THREE.Vector3(1.6 + rnd(0.6), 1 + rnd(0.25), 0.35),
          gravity: 1,
        });
      }
      dust -= dt;
      if (dt && dust <= 0 && Math.abs(me.speed()) > 2 && choice.name === 'chase' && won === null) {
        dust = 0.075;
        for (const side of [-1, 1]) {
          const at = new THREE.Vector3(...me.toWorld([side, 0, -1.5]));
          spawn(at, {
            color: profile?.surface === 'Mud' ? 0x695039 : 0xffda97,
            size: 0.46,
            life: 0.85,
            grow: 1.8,
            opacity: 0.35,
            vel: new THREE.Vector3(side * 0.4, 0.55, 0),
          });
          spawn(at, {
            color: profile?.surface === 'Mud' ? 0x432918 : 0x847354,
            streak: true,
            size: 0.073,
            life: 0.54,
            vel: new THREE.Vector3(rnd(2), 1.85 + rnd(0.7), rnd(1.8)),
            gravity: 9,
          });
        }
      }
      for (const v of models) {
        if (v.tank.damage.open !== v.open) {
          v.open = v.tank.damage.open;
          setPartsOpen(v.visual, v.open);
        }
        // Your own tank would get in the way of its crew's eyes; an unseen enemy is not drawn.
        v.visual.root.visible = v.tank === me ? choice.name === 'chase' : shown(v.tank);
        const p = v.tank.pose();
        const vis = v.visual;
        vis.root.position.set(...p.pos);
        vis.root.quaternion.set(...p.quat);
        for (const [id, yaw] of Object.entries(v.tank.turretYaws)) setTurretYaw(vis, id, yaw);
        if (v.tank.design.paint.pattern === 'adaptive') setAdaptiveFit(vis, Math.min(1, v.tank.stillFor / CONCEALMENT.ADAPT_SECONDS));
        for (const g of v.tank.guns) {
          if (isTurretSlot(g.slot)) setTurretPitch(vis, g.slot, g.pitch);
          if (isSponsonSlot(g.slot)) setSponsonAim(vis, g.slot, g.yaw, g.pitch);
          if (g.slot === 'casemate' && vis.casemateGun) {
            vis.casemateGun.rotation.y = g.yaw;
            vis.casemateGun.rotation.x = -g.pitch;
          }
        }
        // Every machine gun mesh, in the frame of what carries it.
        for (const g of v.tank.guns) {
          if (!vis.mgGuns.has(g.slot)) continue;
          const aim = mgAimOf(v.tank, g);
          setMgAim(vis, g.slot, aim.yaw, aim.pitch);
        }
        const speed = v.tank.speed();
        for (const wheel of vis.wheels) wheel.rotation.x += (speed * dt) / ((wheel.userData.radius as number) || 0.4);

        // The blanket over a tank that carries one; a sentry's only when seen.
        if (vis.blanket && (v.tank === me || shown(v.tank))) {
          const state = v.tank.blanketState();
          if (state !== v.blanketState) {
            v.blanketState = state;
            v.blanketAt = simTime;
          }
          setBlanket(vis, state, (simTime - v.blanketAt) / BLANKET.DEPLOY);
        } else if (vis.blanket) setBlanket(vis, 'off', 0);

        // Foliage and nets that hits have taken off.
        const { knocked } = v.tank.damage;
        for (; v.hidden < knocked.length; v.hidden++) hideCamo(vis, knocked[v.hidden]);

        const centre = tmp.set(p.pos[0], p.pos[1] + 1, p.pos[2]);
        if (v.tank.damage.exploded && !v.exploded) {
          v.exploded = true;
          explosion(centre.clone());
        }
        if (v.tank.dead && !v.wrecked) {
          v.wrecked = true;
          darken(v);
        }
        const burning = v.tank.damage.fire > 0;
        // Smoke and flames would give an unseen tank away.
        if ((burning || v.wrecked) && dt > 0 && (v.tank === me || shown(v.tank))) {
          v.smokeTimer -= dt;
          if (v.smokeTimer <= 0) {
            v.smokeTimer = burning ? 0.07 : 0.2;
            const at = centre.clone().add(new THREE.Vector3(rnd(0.5), 0.4, rnd(0.5)));
            if (burning)
              spawn(at, { color: 0xff8a1a, size: 0.35, life: 0.5, grow: 0.4, vel: new THREE.Vector3(0, 2, 0), opacity: 0.85 });
            spawn(at, {
              color: burning ? 0x222222 : 0x3a3a3a,
              size: 0.5,
              life: 2,
              grow: 3.5,
              vel: new THREE.Vector3(rnd(0.3), 2.2, rnd(0.3)),
              opacity: 0.55,
            });
          }
        }
      }

      smokeView.update(w.smoke);
      decoyView.update(w.decoys);
      trails.update(dt, camera);
      light.intensity *= Math.exp(-dt * 9);
      // Particles.
      for (let i = particles.length - 1; i >= 0; i--) {
        const f = particles[i];
        f.age += dt;
        const k = f.age / f.life;
        if (k >= 1) {
          scene.remove(f.mesh);
          (f.mesh.material as THREE.Material).dispose();
          particles.splice(i, 1);
          continue;
        }
        f.vel.y -= f.gravity * dt;
        f.mesh.position.addScaledVector(f.vel, dt);
        const width = f.size * (1 + (f.grow - 1) * k) * boost(f.mesh.position);
        f.mesh.scale.setScalar(width);
        if (f.streak) {
          f.mesh.lookAt(tmp.copy(f.mesh.position).add(f.vel));
          f.mesh.scale.z *= Math.max(1.4, f.vel.length() * 0.78);
        } else f.mesh.quaternion.copy(camera.quaternion);
        (f.mesh.material as THREE.MeshBasicMaterial).opacity = f.opacity * (1 - k);
      }
    };

    const setFov = (fov: number): void => {
      if (camera.fov === THREE.MathUtils.radToDeg(fov)) return;
      camera.fov = THREE.MathUtils.radToDeg(fov);
      camera.updateProjectionMatrix();
    };

    const chaseCamera = (dt: number): void => {
      const yaw = me.headingYaw();
      const pos = me.pose().pos;
      const target = tmp.set(...chasePosition(pos, yaw, w, 11.8));
      if (firstFrame) camPos.copy(target);
      else camPos.lerp(target, 1 - Math.exp(-4 * dt));
      firstFrame = false;
      // Easing toward the target must not cut through a crest or a stone.
      camPos.y = Math.max(camPos.y, cameraFloor(w, camPos.x, camPos.z));
      camera.position.copy(camPos);
      camera.up.set(0, 1, 0);
      // The chase view looks past the tank; zooming turns and narrows it toward the cursor.
      const dx = pos[0] + Math.sin(yaw) * LOOK_AHEAD - camPos.x;
      const dy = pos[1] + 1.3 - camPos.y;
      const dz = pos[2] + Math.cos(yaw) * LOOK_AHEAD - camPos.z;
      const chase = { yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
      zoom.update(paused ? 0 : dt, keys.has('KeyZ'), mouse.x, mouse.y, chase, camera.aspect);
      setFov(zoom.fov);
      const d = rayThrough(zoom.look(chase), zoom.fov, camera.aspect, 0, 0);
      camera.lookAt(camPos.x + d[0], camPos.y + d[1], camPos.z + d[2]);
      camera.updateMatrixWorld();
    };

    /** Puts the camera at the crew member's part and returns what its mask and reticle should show. */
    const crewView = (dt: number, st: views.Station): OverlayModel => {
      zoom.update(paused ? 0 : dt, keys.has('KeyZ'), 0, 0, { yaw: 0, pitch: 0 }, camera.aspect);
      const model: OverlayModel = {
        status: st.status,
        mask: st.part ? views.maskKind(st.part, me.damage.open) : 'slit',
        window: { shape: 'full', halfW: 1, halfH: 1 },
        title: st.title,
        message: st.message,
        pillars: [],
        reticle: null,
        range: null,
        magnification: null,
      };
      const part = st.part;
      const eye = part && me.eyes().find((e) => e.partId === part.id);
      if (st.status !== 'ok' || !part || !st.view || !eye) {
        lookPart = '';
        return model;
      }
      const fov = views.crewFov(part, st.view, zoom.level);
      // Whatever hangs in front of the part closes in its window and its arcs.
      const frame = views.narrowed(views.viewWindow(part, me.damage.open, st.view, fov, camera.aspect), st.loss);
      model.window = frame;
      const fresh = lookPart !== part.id;
      lookPart = part.id;
      const turning = mouseSeen && !paused;
      camera.position.set(...eye.pos);
      let forward: V3;
      if (part.kind === 'sight') {
        // A sight's view holds still in the world while the gun is laid within it, and is never far from it.
        const gun = views.lookOf(eye.forward);
        if (fresh || !mouseSeen) look = gun;
        else if (turning) {
          // A telescope zooms far enough to lose the target, and the aim with it, unless it closes in on the cursor.
          if (part.type === 'telescopic' && fov !== lookFov)
            look = views.zoomAbout(look, lookFov, fov, camera.aspect, mouse.x, mouse.y);
          look = views.pan(look, mouse.x, mouse.y, frame, camera.aspect, fov, dt);
        }
        lookFov = fov;
        if (part.type === 'telescopic') model.magnification = `x${magnification(fov).toFixed(1)}`;
        look = views.keepNear(look, gun, views.sightLimits(frame, fov, camera.aspect));
        forward = views.lookDir(look);
        camera.up.set(0, 1, 0);
      } else {
        if (fresh) look = { yaw: 0, pitch: 0 };
        else if (turning) look = views.pan(look, mouse.x, mouse.y, frame, camera.aspect, fov, dt);
        look = views.keepNear(look, { yaw: 0, pitch: 0 }, views.panLimits(obscured(st.view, st.loss), frame, fov, camera.aspect));
        const c = views.crewCamera(eye, look);
        forward = c.forward;
        camera.up.set(...c.up);
        model.pillars = views.mullions(look.yaw, fov, camera.aspect, 6);
      }
      setFov(fov);
      camera.lookAt(eye.pos[0] + forward[0], eye.pos[1] + forward[1], eye.pos[2] + forward[2]);
      camera.updateMatrixWorld();
      const muzzle = part.kind === 'sight' ? me.muzzle(part.gun) : null;
      const gun = part.kind === 'sight' ? slotConfig(me.design, part.gun) : undefined;
      if (muzzle && gun) {
        // The reticle is where a shot would go now, so it trails the cursor while the gun is still turning.
        const mark = sightMark(eye.pos, muzzle, (part.kind === 'sight' ? ringSpeed(me.design, part.gun) : null) ?? gunSpec(gun).shellSpeed, shownEnemies(), w);
        const p = tmp.set(...mark.point).project(camera);
        if (p.z < 1) model.reticle = { x: p.x, y: p.y };
        if (part.kind === 'sight' && part.type === 'rangefinder') model.range = `RANGE ${rangeText(mark.range)}`;
      }
      return model;
    };

    const updateCamera = (dt: number): void => {
      const st = station();
      if (!st) chaseCamera(dt);
      const frame = st && crewView(dt, st);
      overlay.update(frame);
      lens.update(paused || won !== null ? 0 : dt, profile?.surface === 'Mud' ? Math.abs(me.speed()) : 0, frame?.window);
    };

    const telescope = (): boolean => {
      const part = station()?.part;
      return part?.kind === 'sight' && part.type === 'telescopic';
    };
    const hudView = (): HudView => {
      const st = me.status();
      const guns = me.guns.map((g) => {
        const cfg = slotConfig(me.design, g.slot);
        return {
          label: gunLabel(me.design, g.slot),
          typeLabel: cfg && !isMg(cfg) ? GUN_TYPES[cfg.type ?? 'cannon']?.label : undefined,
          reload: Math.max(0, g.reload),
          reloadTotal: cfg ? reloadOf(me.design, g.slot) : 0,
          usable: canFireSlot(st, g.slot),
          outOfArc: mgOutOfArc(me.design, g),
        };
      });
      const active = station()?.part;
      const selected = active?.kind === 'sight' ? active.gun : gunSlots(me.design)[0] ?? 'casemate';
      const limit = mouseSeen && !rally ? aimLimit(me.design, me.guns, selected, active?.kind !== 'sight') : '';
      const reasons = st.reasons.filter((r) => !/gun destroyed|track destroyed/i.test(r));
      return {
        guns,
        speed: Math.abs(me.speed()) * 3.6,
        enemiesAlive: enemies.filter((t) => !t.dead).length,
        enemiesTotal: enemies.length,
        rows: componentRows(me.design, me.damage),
        feed: feed.filter((f) => simTime - f.at < FEED_SECONDS),
        status: lastChance.message || reasons.join(' | ') || limit,
        // The telescopic sight shows its own figure in the picture.
        zoom: choice.name === 'gunner' && telescope() ? 1 : zoom.level,
        view: VIEW_NAMES[choice.name],
        open: me.damage.open,
        smoke:
          me.design.smoke === 'none'
            ? me.smokeLeft
              ? 'Smoke · 1 use (G)'
              : 'Smoke used up'
            : smokeStatus(me.design.smoke, me.smokeLeft, me.smokeCooldown),
        noise: noiseRow(noiseLabel(me.noise()), me.sneaking()),
        decoy: decoyStatus(me.design.decoy ?? 'none', me.decoysLeft, me.decoyCooldown),
        blanket: blanketStatus(me.blanketState(), !!me.design.blanket),
      };
    };

    renderer.setAnimationLoop((now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      // A click uses the picture that was on screen when the player clicked.
      if (!rally && (choice.name === 'gunner' || fireMain || hullRequested())) updateAim();
      if (!paused) {
        acc += dt;
        while (acc >= FIXED_DT) {
          acc -= FIXED_DT;
          step();
        }
      }
      // Losing the tank brings the view back outside, to see it.
      if (me.dead) setView({ name: 'chase', sight: 0 });
      updateCamera(dt);
      // Re-pick after movement, panning and zoom, before drawing the tank and rings.
      if (!rally && choice.name !== 'gunner') updateAim();
      sync(paused ? 0 : dt);
      if (!paused && kick > 0.001 && choice.name === 'chase') {
        camera.position.y += kick * Math.sin(kick * 74);
        camera.translateZ(kick * 2);
        camera.updateMatrixWorld();
      }
      if (!paused) kick *= Math.exp(-dt * 10);
      fragments.update(paused ? 0 : dt);
      scenery.update(paused ? 0 : dt, camera.position, zoom.level);
      if (shock > 0) {
        if (!paused) shock = Math.max(0, shock - dt);
        const strength = (shock * shock) / Math.max(1, zoom.level);
        camera.rotateZ(strength * 0.14 * Math.sin(shock * 65));
        camera.rotateX(strength * 0.105 * Math.sin(shock * 87));
        camera.updateMatrixWorld();
      }
      rain?.update(paused ? 0 : dt, camera.position);
      const [px, , pz] = me.pose().pos;
      prints.stamp(px, pz, me.headingYaw());
      shade.update(px, pz, me.headingYaw(), choice.name === 'chase');
      if (!rally) updateMarkers();
      else {
        for (const m of markers) m.mesh.visible = false;
        const [x, , z] = me.pose().pos;
        rally.update(x, z, me.headingYaw());
      }
      sound.drive(Math.abs(me.speed()), paused || won !== null, keys.has('KeyA') !== keys.has('KeyD'));
      if (simTime >= until)
        notice.textContent = profile
          ? 'Day ' +
            (profile.wins + profile.losses + profile.draws + 1) +
            '   /   ' +
            profile.surface +
            '   /   Intel ' +
            seen +
            '/3   /   ' +
            Math.max(0, Math.ceil(150 - simTime)) +
            ' s'
          : '';
      hud.update(hudView());
      renderer.render(scene, camera);
    });

    cleanup = () => {
      renderer.setAnimationLoop(null);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mouseup', onUp);
      container.removeEventListener('pointermove', onMove, true);
      canvas.removeEventListener('wheel', onWheel);
      rain?.dispose();
      fragments.dispose();
      prints.dispose();
      shade.dispose();
      sound.dispose();
      rally?.dispose();
      hud.dispose();
      lens.dispose();
      overlay.dispose();
      ghostGeo.dispose();
      ghostTexture.dispose();
      for (const g of ghosts) g.mesh.material.dispose();
      for (const v of models) disposeObject(v.visual.root);
      trails.dispose();
      smokeMap.dispose();
      glowMap.dispose();
      streakGeo.dispose();
      particleGeo.dispose();
      markerGeo.dispose();
      tagGeo.dispose();
      tagMat.dispose();
      for (const f of particles) (f.mesh.material as THREE.Material).dispose();
      for (const mk of markers) (mk.mesh.material as THREE.Material).dispose();
      scenery.dispose();
      smokeView.dispose();
      decoyView.dispose();
      heardTexture.dispose();
      for (const g of heardGhosts) g.mesh.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      try {
        w.rapier.free();
      } catch {
        // ignore
      }
    };
  }

  return handle;
}
