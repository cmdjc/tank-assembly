import * as THREE from 'three';
import { createWorld, type SimTank, type SimWorld } from '../sim/world';
import { firstCover, toTurretFrame, type Cover, type HitEvent } from '../sim/combat';
import { EnemyController } from '../sim/enemyController';
import { buildDesignMesh, disposeObject, type TankVisual } from '../render/tankMesh';
import { buildScenery } from '../render/scenery';
import { raySolid, raySolids } from '../tank/geometry';
import { gunSpec } from '../tank/parts';
import type { LevelDef } from '../tank/levels';
import type { Design, V3 } from '../tank/types';
import { createHud, type HudFeedLine, type HudView } from './hud';
import { componentRows, healthFraction } from './hudModel';
import { hitMessage } from './hitMessage';
import { errMsg, showError } from './fatal';

const FIXED_DT = 1 / 60;
const END_DELAY = 1.5;
/** Player steer input is scaled by this (AI tanks are not). */
const PLAYER_STEER_SCALE = 0.6;
const MAX_SHELL_MESHES = 64;
const MAX_PARTICLES = 400;
const FEED_LINES = 6;
const FEED_SECONDS = 7;
const FAR = 300;

export interface FightState {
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
  readonly player: SimTank | null;
  readonly enemies: SimTank[];
  state(): FightState;
  paused(): boolean;
  /** Simulated seconds stepped so far; stops advancing when paused or after the fight has ended. */
  simTime(): number;
}

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  /** Scale at the end of life, relative to the start. */
  grow: number;
  opacity: number;
  gravity: number;
}

interface View {
  tank: SimTank;
  visual: TankVisual;
  wrecked: boolean;
  exploded: boolean;
  smokeTimer: number;
}

/** First hit (0..1 along a->b) of a world segment with a tank's hull or turret solids. */
function rayTank(t: SimTank, a: V3, b: V3): number | null {
  const la = t.toLocal(a);
  const lb = t.toLocal(b);
  let best: number | null = null;
  const hull = raySolids(t.hullSolids, la, lb);
  if (hull) best = hull.t;
  const pivot = t.turretPivotLocal();
  if (t.turretSolid && pivot) {
    const hit = raySolid(t.turretSolid, toTurretFrame(la, pivot, t.turretYaw), toTurretFrame(lb, pivot, t.turretYaw));
    if (hit && (best === null || hit.t < best)) best = hit.t;
  }
  return best;
}

/** The cover without the stones and walls that `p` is inside of; null if `p` is underground. */
function coverAround(cover: Cover, p: V3): Cover | null {
  if (p[1] <= cover.terrain.heightAt(p[0], p[2])) return null;
  return {
    terrain: cover.terrain,
    stones: cover.stones.filter(
      (s) => Math.hypot(p[0] - s.x, p[2] - s.z) > s.r || p[1] > cover.terrain.heightAt(s.x, s.z) + s.h,
    ),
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

/**
 * The point under the cursor, for the guns to aim at: `eye` and `dir` are the camera's ray through it.
 * Cover between the camera and the player's tank is ignored, or the guns would swing back at it.
 */
export function cursorPoint(eye: V3, dir: V3, tank: V3, targets: SimTank[], cover: Cover): V3 {
  const near = (tank[0] - eye[0]) * dir[0] + (tank[1] - eye[1]) * dir[1] + (tank[2] - eye[2]) * dir[2];
  return pickPoint(eye, dir, targets, cover, FAR, Math.max(0, near));
}

/** Lowest height the camera may have at (x, z): a metre above the ground, and clear of stones and walls. */
export function cameraFloor(cover: Cover, x: number, z: number): number {
  let floor = cover.terrain.heightAt(x, z) + 1;
  for (const s of cover.stones) {
    if (Math.hypot(x - s.x, z - s.z) < s.r + 0.3) floor = Math.max(floor, cover.terrain.heightAt(s.x, s.z) + s.h + 0.5);
  }
  for (const o of cover.obstacles) {
    if (Math.abs(x - o.center[0]) < o.half[0] + 0.3 && Math.abs(z - o.center[2]) < o.half[2] + 0.3) {
      floor = Math.max(floor, o.center[1] + o.half[1] + 0.5);
    }
  }
  return floor;
}

/** Where the chase camera wants to be: behind and above the tank, higher if something would hide it. */
export function chasePosition(tank: V3, yaw: number, cover: Cover): V3 {
  const centre: V3 = [tank[0], tank[1] + 1.3, tank[2]];
  const x = centre[0] - Math.sin(yaw) * 10;
  const z = centre[2] - Math.cos(yaw) * 10;
  const at: V3 = [x, Math.max(centre[1] + 4.5, cameraFloor(cover, x, z)), z];
  const highest = at[1] + 7;
  while (at[1] < highest && firstCover(cover, centre, at) !== null) at[1] += 0.5;
  return at;
}

export function startFight(
  root: HTMLElement,
  opts: {
    design: Design;
    level: LevelDef;
    onEnd(result: { won: boolean }): void;
    onExit(): void;
  },
): FightHandle {
  const container = document.createElement('div');
  container.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#1b1f24';
  root.appendChild(container);
  const loading = document.createElement('div');
  loading.textContent = 'Loading...';
  loading.dataset.testid = 'loading';
  loading.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:24px sans-serif;color:#ddd';
  container.appendChild(loading);

  let world: SimWorld | null = null;
  let player: SimTank | null = null;
  const enemies: SimTank[] = [];
  let disposed = false;
  let won: boolean | null = null;
  let paused = false;
  let simTime = 0;
  let cleanup: () => void = () => {};

  const handle: FightHandle = {
    ready: Promise.resolve(),
    get world() {
      return world;
    },
    get player() {
      return player;
    },
    enemies,
    state() {
      return {
        won,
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
    w.loadLevel(level);
    const scenery = buildScenery(w);
    scenery.apply(scene);

    // Tanks.
    const views: View[] = [];
    const addTank = (design: Design, pos: V3, team: 'player' | 'enemy', yaw = 0): SimTank => {
      const tank = w.spawnOnGround(design, pos, team, yaw);
      const visual = buildDesignMesh(tank.design);
      scene.add(visual.root);
      views.push({ tank, visual, wrecked: false, exploded: false, smokeTimer: 0 });
      return tank;
    };
    const me = addTank(opts.design, level.playerStart, 'player');
    player = me;
    const controllers: EnemyController[] = [];
    for (const e of level.enemies) {
      const t = addTank(e.design, e.pos, 'enemy', e.yaw ?? Math.PI);
      enemies.push(t);
      controllers.push(new EnemyController(t, () => me, { inaccuracy: e.inaccuracy ?? 0, reaction: e.reaction ?? 0.4 }));
    }

    // Shells.
    const shellGeo = new THREE.BoxGeometry(0.1, 0.1, 0.7);
    const shellMats = { player: new THREE.MeshBasicMaterial({ color: 0xffee66 }), enemy: new THREE.MeshBasicMaterial({ color: 0xff7a4a }) };
    const shellMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < MAX_SHELL_MESHES; i++) {
      const m = new THREE.Mesh(shellGeo, shellMats.player);
      m.visible = false;
      scene.add(m);
      shellMeshes.push(m);
    }

    // Particles: puffs, sparks, smoke, fire, explosions.
    const particleGeo = new THREE.SphereGeometry(0.5, 8, 6);
    const particles: Particle[] = [];
    const spawn = (
      at: THREE.Vector3,
      o: { color: number; size: number; life: number; grow?: number; vel?: THREE.Vector3; opacity?: number; gravity?: number },
    ): void => {
      if (particles.length >= MAX_PARTICLES) return;
      const opacity = o.opacity ?? 0.9;
      const mesh = new THREE.Mesh(particleGeo, new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity, depthWrite: false }));
      mesh.position.copy(at);
      mesh.scale.setScalar(o.size);
      scene.add(mesh);
      particles.push({ mesh, vel: o.vel ?? new THREE.Vector3(), age: 0, life: o.life, grow: o.grow ?? 1, opacity, gravity: o.gravity ?? 0 });
    };
    const rnd = (s: number): number => (Math.random() - 0.5) * 2 * s;
    const sparks = (at: THREE.Vector3, n: number, color: number, speed: number): void => {
      for (let i = 0; i < n; i++) {
        spawn(at, { color, size: 0.06, life: 0.35, vel: new THREE.Vector3(rnd(speed), Math.random() * speed, rnd(speed)), gravity: 9, opacity: 1 });
      }
    };
    const hitEffect = (e: HitEvent): void => {
      const at = new THREE.Vector3(...e.point);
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
        default:
          spawn(at, { color: 0xff9933, size: 0.35, life: 0.4, grow: 2.5 });
          sparks(at, 6, 0xffaa44, 4);
      }
    };
    const explosion = (at: THREE.Vector3): void => {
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

    // Aim markers: one per player gun, drawn on top of everything.
    const markerGeo = new THREE.SphereGeometry(0.5, 12, 8);
    const markers = me.guns.map((g) => {
      const m = new THREE.Mesh(
        markerGeo,
        new THREE.MeshBasicMaterial({ color: g.slot === 'turret' ? 0xffa030 : 0x40d0ff, transparent: true, opacity: 0.85, depthTest: false }),
      );
      m.renderOrder = 999;
      m.name = `marker-${g.slot}`;
      scene.add(m);
      return { slot: g.slot, mesh: m };
    });

    const camera = new THREE.PerspectiveCamera(60, size().w / size().h, 0.1, 500);
    const hud = createHud(container, {
      onResume: () => setPaused(false),
      onQuit: () => opts.onExit(),
    });
    const setPaused = (p: boolean): void => {
      if (won !== null) return;
      paused = p;
      hud.setPaused(p);
    };

    // Input.
    const keys = new Set<string>();
    let fireMain = false;
    let fireHull = false;
    const mouse = new THREE.Vector2(0, 0);
    let mouseSeen = false;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') {
        if (!e.repeat) setPaused(!paused);
        return;
      }
      if (e.code === 'Space') e.preventDefault();
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent): void => void keys.delete(e.code);
    const onBlur = (): void => {
      keys.clear();
      fireMain = false;
      fireHull = false;
    };
    const canvas = renderer.domElement;
    const onMove = (e: MouseEvent): void => {
      const r = canvas.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      mouseSeen = true;
    };
    const onDown = (e: MouseEvent): void => {
      if (e.button === 0) fireMain = true;
      else if (e.button === 2) fireHull = true;
    };
    const onUp = (e: MouseEvent): void => {
      if (e.button === 0) fireMain = false;
      else if (e.button === 2) fireHull = false;
    };
    const onContext = (e: Event): void => e.preventDefault();
    const onResize = (): void => {
      const s = size();
      renderer.setSize(s.w, s.h);
      camera.aspect = s.w / s.h;
      camera.updateProjectionMatrix();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onResize);
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mousedown', onDown);
    canvas.addEventListener('contextmenu', onContext);
    window.addEventListener('mouseup', onUp);

    const raycaster = new THREE.Raycaster();
    const aimPoint: V3 = [0, 0, 0];
    let haveAim = false;
    /** Picks the 3D point under the cursor and hands it to every gun. */
    const updateAim = (): void => {
      if (!mouseSeen) return;
      raycaster.setFromCamera(mouse, camera);
      const o = raycaster.ray.origin;
      const d = raycaster.ray.direction;
      const [x, y, z] = me.pose().pos;
      const p = cursorPoint([o.x, o.y, o.z], [d.x, d.y, d.z], [x, y + 1.3, z], enemies, w);
      aimPoint[0] = p[0];
      aimPoint[1] = p[1];
      aimPoint[2] = p[2];
      haveAim = true;
      if (won === null && !paused) me.aimAt(aimPoint);
    };

    const updateMarkers = (): void => {
      for (const mk of markers) {
        const m = me.muzzle(mk.slot);
        mk.mesh.visible = !!m && !me.dead;
        if (!m) continue;
        const p = pickPoint(m.pos, m.dir, enemies, w);
        mk.mesh.position.set(...p);
        const dist = Math.hypot(p[0] - m.pos[0], p[1] - m.pos[1], p[2] - m.pos[2]);
        mk.mesh.scale.setScalar(Math.max(0.12, dist * 0.008));
      }
    };

    const feed: (HudFeedLine & { at: number })[] = [];
    const onHits = (hits: HitEvent[]): void => {
      for (const e of hits) {
        hitEffect(e);
        if (e.shooter === me.uid) feed.push({ text: hitMessage(e), side: 'dealt', at: simTime });
        else if (e.target === me.uid) feed.push({ text: hitMessage(e), side: 'taken', at: simTime });
      }
      while (feed.length > FEED_LINES) feed.shift();
    };

    let endTimer = 0;
    let endNotified = false;
    const step = (): void => {
      if (won !== null) {
        // Fight is over: freeze the simulation (no AI, no combat, no physics); only rendering continues.
        endTimer += FIXED_DT;
        if (endTimer >= END_DELAY && !endNotified) {
          endNotified = true;
          opts.onEnd({ won });
        }
        return;
      }
      const throttle = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      // D steers right. Player-only scale: the raw pivot turn is fast.
      const steer = ((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)) * PLAYER_STEER_SCALE;
      me.setInput({ throttle, steer });
      if (fireMain) me.fire(me.design.turret ? 'turret' : 'casemate');
      if (fireHull || keys.has('Space')) me.fire('casemate');
      for (const c of controllers) c.update(FIXED_DT);
      w.step(FIXED_DT);
      onHits(w.stepCombat(FIXED_DT));
      simTime += FIXED_DT;
      if (me.dead) won = false;
      else if (enemies.every((t) => t.dead)) won = true;
    };

    const camPos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    let firstFrame = true;
    let acc = 0;
    let last = performance.now();

    const darken = (v: View): void => {
      v.visual.root.traverse((n) => {
        if (!(n instanceof THREE.Mesh)) return;
        const old = n.material as THREE.MeshStandardMaterial;
        const m = old.clone();
        m.color.multiplyScalar(0.22);
        n.material = m;
        old.dispose();
      });
    };

    const sync = (dt: number): void => {
      for (const v of views) {
        const p = v.tank.pose();
        const vis = v.visual;
        vis.root.position.set(...p.pos);
        vis.root.quaternion.set(...p.quat);
        if (vis.turret) vis.turret.rotation.y = v.tank.turretYaw;
        for (const g of v.tank.guns) {
          if (g.slot === 'turret' && vis.turretGun) vis.turretGun.rotation.x = -g.pitch;
          if (g.slot === 'casemate' && vis.casemateGun) {
            vis.casemateGun.rotation.y = g.yaw;
            vis.casemateGun.rotation.x = -g.pitch;
          }
        }
        const speed = v.tank.speed();
        for (const wheel of vis.wheels) wheel.rotation.x += (speed * dt) / ((wheel.userData.radius as number) || 0.4);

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
        if ((burning || v.wrecked) && dt > 0) {
          v.smokeTimer -= dt;
          if (v.smokeTimer <= 0) {
            v.smokeTimer = burning ? 0.07 : 0.2;
            const at = centre.clone().add(new THREE.Vector3(rnd(0.5), 0.4, rnd(0.5)));
            if (burning) spawn(at, { color: 0xff8a1a, size: 0.35, life: 0.5, grow: 0.4, vel: new THREE.Vector3(0, 2, 0), opacity: 0.85 });
            spawn(at, { color: burning ? 0x222222 : 0x3a3a3a, size: 0.5, life: 2, grow: 3.5, vel: new THREE.Vector3(rnd(0.3), 2.2, rnd(0.3)), opacity: 0.55 });
          }
        }
      }
      scenery.update(dt, camera.position);
      // Shells.
      for (let i = 0; i < shellMeshes.length; i++) {
        const s = w.shells[i];
        const m = shellMeshes[i];
        m.visible = !!s;
        if (s) {
          m.position.set(...s.pos);
          m.material = s.team === 'player' ? shellMats.player : shellMats.enemy;
          m.lookAt(s.pos[0] + s.vel[0], s.pos[1] + s.vel[1], s.pos[2] + s.vel[2]);
        }
      }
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
        if (f.grow !== 1) f.mesh.scale.multiplyScalar(1 + (f.grow - 1) * (dt / f.life));
        (f.mesh.material as THREE.MeshBasicMaterial).opacity = f.opacity * (1 - k);
      }
    };

    const updateCamera = (dt: number): void => {
      const yaw = me.headingYaw();
      const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const pos = me.pose().pos;
      const centre = new THREE.Vector3(...pos).add(new THREE.Vector3(0, 1.3, 0));
      const target = tmp.set(...chasePosition(pos, yaw, w));
      if (firstFrame) camPos.copy(target);
      else camPos.lerp(target, 1 - Math.exp(-4 * dt));
      firstFrame = false;
      // Easing toward the target must not cut through a crest or a stone.
      camPos.y = Math.max(camPos.y, cameraFloor(w, camPos.x, camPos.z));
      camera.position.copy(camPos);
      look.copy(centre).addScaledVector(fwd, 5);
      camera.lookAt(look);
    };

    const hudView = (): HudView => {
      const st = me.status();
      const guns = me.guns.map((g) => {
        const cfg = g.slot === 'turret' ? me.design.turret?.gun : me.design.casemate?.gun;
        return {
          label: g.slot === 'turret' ? 'Turret gun' : 'Hull gun',
          reload: Math.max(0, g.reload),
          reloadTotal: cfg ? gunSpec(cfg).reload : 0,
          usable: st.canFire[g.slot],
        };
      });
      const reasons = st.reasons.filter((r) => !/gun destroyed|track destroyed/i.test(r));
      return {
        guns,
        speed: Math.abs(me.speed()) * 3.6,
        enemiesAlive: enemies.filter((t) => !t.dead).length,
        enemiesTotal: enemies.length,
        rows: componentRows(me.design, me.damage),
        feed: feed.filter((f) => simTime - f.at < FEED_SECONDS),
        status: reasons.join(' | '),
      };
    };

    renderer.setAnimationLoop((now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      updateAim();
      if (!paused) {
        acc += dt;
        while (acc >= FIXED_DT) {
          acc -= FIXED_DT;
          step();
        }
      }
      sync(paused ? 0 : dt);
      updateCamera(dt);
      updateMarkers();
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
      hud.dispose();
      for (const v of views) disposeObject(v.visual.root);
      shellGeo.dispose();
      shellMats.player.dispose();
      shellMats.enemy.dispose();
      particleGeo.dispose();
      markerGeo.dispose();
      for (const f of particles) (f.mesh.material as THREE.Material).dispose();
      for (const mk of markers) (mk.mesh.material as THREE.Material).dispose();
      scenery.dispose();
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
