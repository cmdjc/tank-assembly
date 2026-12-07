import * as THREE from 'three';
import { createWorld, type SimTank, type SimWorld } from '../sim/world';
import { EnemyController } from '../sim/enemyController';
import { buildTankMesh, disposeObject } from '../render/partMeshes';
import { capabilities } from '../logic/damage';
import { getPart } from '../parts/catalog';
import type { TankDesign } from '../parts/types';
import type { LevelDef } from '../logic/levels';
import { createHud, type HudView } from './hud';
import { errMsg, showError } from './fatal';

const FIXED_DT = 1 / 60;
const END_DELAY = 1.5;
/** Player steer input is scaled by this (AI tanks are not). */
const PLAYER_STEER_SCALE = 0.6;
const MAX_SHELL_MESHES = 64;

export interface FightState {
  /** null while the fight is running. */
  won: boolean | null;
  /** Surviving part hp over total part hp of the player tank, 0..1. */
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

interface Puff {
  mesh: THREE.Mesh;
  age: number;
}

const alive = (t: SimTank): boolean => capabilities(t.state, t.design).alive;

function hpFraction(t: SimTank): number {
  let cur = 0;
  let max = 0;
  for (const p of t.design.parts) {
    const def = getPart(p.defId);
    if (!def) continue;
    max += def.hp;
    if (!t.state.destroyed.has(p.uid)) cur += Math.max(0, t.state.hp[p.uid] ?? 0);
  }
  return max > 0 ? cur / max : 0;
}

export function startFight(
  root: HTMLElement,
  opts: {
    design: TankDesign;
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
        playerHpFraction: player ? hpFraction(player) : 1,
        enemiesAlive: enemies.filter(alive).length,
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
      if (disposed) return;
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
    scene.background = new THREE.Color(0x87a7c0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x556655, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(20, 40, 10);
    scene.add(sun);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: 0x6b7f55, flatShading: true }),
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    const grid = new THREE.GridHelper(200, 100, 0x2d3a2a, 0x44553d);
    grid.position.y = 0.01;
    scene.add(grid);

    // Obstacles: physics + meshes.
    for (const o of level.obstacles) {
      const pitch = o.kind === 'ramp' ? (o.pitch ?? 0) : 0;
      w.addStaticBox(o.center, o.half, o.yaw ?? 0, pitch);
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(o.half[0] * 2, o.half[1] * 2, o.half[2] * 2),
        new THREE.MeshStandardMaterial({ color: o.kind === 'ramp' ? 0x8a7a55 : 0x7d7f84, flatShading: true }),
      );
      m.position.set(...o.center);
      m.rotation.set(-pitch, o.yaw ?? 0, 0, 'YXZ');
      scene.add(m);
    }

    // Tanks.
    interface View {
      tank: SimTank;
      root: THREE.Group;
      parts: Map<string, THREE.Object3D>;
      turret: THREE.Group;
      hidden: Set<string>;
    }
    const views: View[] = [];
    const addTank = (design: TankDesign, pos: [number, number, number], team: 'player' | 'enemy', yaw = 0): SimTank => {
      const tank = w.spawnTank(design, pos, team);
      if (yaw !== 0) tank.setPose(pos, [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
      const m = buildTankMesh(tank.design);
      scene.add(m.root);
      views.push({ tank, ...m, hidden: new Set() });
      return tank;
    };
    const me = addTank(opts.design, level.playerStart, 'player');
    player = me;
    const controllers: EnemyController[] = [];
    for (const e of level.enemies) {
      const t = addTank(e.design, e.pos, 'enemy', e.yaw ?? Math.PI);
      enemies.push(t);
      controllers.push(
        new EnemyController(t, () => me, { inaccuracy: e.inaccuracy ?? 0, reaction: e.reaction ?? 0.4 }),
      );
    }

    // Shells and effects.
    const shellGeo = new THREE.SphereGeometry(0.15, 8, 6);
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xffee66 });
    const shellMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < MAX_SHELL_MESHES; i++) {
      const m = new THREE.Mesh(shellGeo, shellMat);
      m.visible = false;
      scene.add(m);
      shellMeshes.push(m);
    }
    const puffGeo = new THREE.SphereGeometry(0.5, 8, 6);
    const puffs: Puff[] = [];
    const spawnPuff = (at: THREE.Vector3): void => {
      const mesh = new THREE.Mesh(
        puffGeo,
        new THREE.MeshBasicMaterial({ color: 0xff9933, transparent: true, opacity: 0.9 }),
      );
      mesh.position.copy(at);
      scene.add(mesh);
      puffs.push({ mesh, age: 0 });
    };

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
    let firing = false;
    const mouse = new THREE.Vector2(0, 0);
    let mouseSeen = false;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') {
        if (!e.repeat) setPaused(!paused);
        return;
      }
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent): void => void keys.delete(e.code);
    const onBlur = (): void => {
      keys.clear();
      firing = false;
    };
    const canvas = renderer.domElement;
    const onMove = (e: MouseEvent): void => {
      const r = canvas.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      mouseSeen = true;
    };
    const onDown = (e: MouseEvent): void => {
      if (e.button === 0) firing = true;
    };
    const onUp = (e: MouseEvent): void => {
      if (e.button === 0) firing = false;
    };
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
    window.addEventListener('mouseup', onUp);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    const raycaster = new THREE.Raycaster();
    const aimPoint = new THREE.Vector3();
    let haveAim = false;
    const updateAim = (): void => {
      if (!mouseSeen) return;
      raycaster.setFromCamera(mouse, camera);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(me.turretPivot()[1] + 0.25));
      haveAim = raycaster.ray.intersectPlane(plane, aimPoint) !== null;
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
      // D = right = toward -x. Player-only scale: the raw pivot turn is fast.
      const steer = ((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)) * PLAYER_STEER_SCALE;
      me.setInput({ throttle, steer });
      if (haveAim) me.aimAt([aimPoint.x, aimPoint.y, aimPoint.z]);
      if (firing) me.fire();
      for (const c of controllers) c.update(FIXED_DT);
      w.step(FIXED_DT);
      w.stepCombat(FIXED_DT);
      simTime += FIXED_DT;
      if (!alive(me)) won = false;
      else if (enemies.every((t) => !alive(t))) won = true;
    };

    const camPos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    let firstFrame = true;
    let acc = 0;
    let last = performance.now();

    const sync = (dt: number): void => {
      for (const v of views) {
        const p = v.tank.pose();
        v.root.position.set(...p.pos);
        v.root.quaternion.set(...p.quat);
        v.turret.rotation.y = v.tank.turretYaw;
        for (const uid of v.tank.state.destroyed) {
          if (v.hidden.has(uid)) continue;
          v.hidden.add(uid);
          const mesh = v.parts.get(uid);
          if (!mesh) continue;
          v.root.updateMatrixWorld(true);
          spawnPuff(mesh.getWorldPosition(tmp.set(0, 0, 0)).clone());
          mesh.visible = false;
        }
      }
      // Shells.
      for (let i = 0; i < shellMeshes.length; i++) {
        const s = w.shells[i];
        const m = shellMeshes[i];
        m.visible = !!s;
        if (s) m.position.set(...s.pos);
      }
      // Puffs.
      for (let i = puffs.length - 1; i >= 0; i--) {
        const f = puffs[i];
        f.age += dt;
        const k = f.age / 0.5;
        if (k >= 1) {
          scene.remove(f.mesh);
          (f.mesh.material as THREE.Material).dispose();
          puffs.splice(i, 1);
          continue;
        }
        f.mesh.scale.setScalar(1 + k * 2);
        (f.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
      }
    };

    const updateCamera = (dt: number): void => {
      const yaw = me.headingYaw();
      const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const center = new THREE.Vector3(...me.turretPivot());
      const target = center.clone().addScaledVector(fwd, -10).add(new THREE.Vector3(0, 5, 0));
      if (firstFrame) camPos.copy(target);
      else camPos.lerp(target, 1 - Math.exp(-4 * dt));
      firstFrame = false;
      camera.position.copy(camPos);
      look.copy(center).addScaledVector(fwd, 4);
      camera.lookAt(look);
    };

    const hudView = (): HudView => {
      const parts = me.design.parts.map((p) => {
        const def = getPart(p.defId);
        const destroyed = me.state.destroyed.has(p.uid);
        return {
          name: def?.name ?? p.defId,
          hpFraction: destroyed || !def ? 0 : Math.max(0, (me.state.hp[p.uid] ?? 0) / def.hp),
          destroyed,
        };
      });
      const guns = me.design.parts.filter((p) => getPart(p.defId)?.kind === 'gun');
      const reloadTotal = Math.max(0, ...guns.map((g) => getPart(g.defId)?.reload ?? 0));
      return {
        hpFraction: hpFraction(me),
        reloadRemaining: me.reloadRemaining(),
        reloadTotal,
        enemiesAlive: enemies.filter(alive).length,
        enemiesTotal: enemies.length,
        parts,
      };
    };

    renderer.setAnimationLoop((now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (!paused) {
        acc += dt;
        while (acc >= FIXED_DT) {
          acc -= FIXED_DT;
          step();
        }
      }
      sync(paused ? 0 : dt);
      updateCamera(dt);
      updateAim();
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
      for (const v of views) disposeObject(v.root);
      shellGeo.dispose();
      shellMat.dispose();
      puffGeo.dispose();
      for (const f of puffs) (f.mesh.material as THREE.Material).dispose();
      scene.traverse((n) => {
        if (n instanceof THREE.Mesh || n instanceof THREE.GridHelper) {
          n.geometry.dispose();
          const m = n.material as THREE.Material | THREE.Material[];
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else if (n !== undefined) m.dispose();
        }
      });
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
