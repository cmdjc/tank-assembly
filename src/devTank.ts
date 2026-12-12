// Dev page (?dev=tank): the parametric builder and a free test drive.
import * as THREE from 'three';
import { buildDesignMesh, disposeObject } from './render/tankMesh';
import { createWorld, type SimTank } from './sim2/world';
import { scoutPreset } from './tank/presets';
import type { Design, V3 } from './tank/types';
import { mountBuilder } from './ui2/builder';
import { BuilderModel } from './ui2/builderModel';

interface DevHandle {
  model: BuilderModel;
  /** Set while test driving. */
  tank: SimTank | null;
}

export function startDevTank(app: HTMLElement): void {
  const model = new BuilderModel(scoutPreset());
  const dev: DevHandle = { model, tank: null };
  (window as unknown as { __dev: DevHandle }).__dev = dev;

  const build = (): void => {
    const builder = mountBuilder(app, {
      initial: model.design,
      model,
      onFight: () => builder.notify('Fights are not built yet. Try a test drive.'),
      onTestDrive: (d) => {
        builder.dispose();
        testDrive(app, d, dev, build).catch((e: unknown) => {
          app.textContent = `Error: ${e instanceof Error ? e.message : String(e)}`;
        });
      },
    });
  };
  build();
}

/** Marker posts and a few blocks, so speed and turning can be judged. */
const BLOCKS: { center: V3; half: V3; pitch?: number }[] = [
  ...[-30, -15, 0, 15, 30, 45, 60].flatMap((z) => [-9, 9].map((x) => ({ center: [x, 0.6, z] as V3, half: [0.15, 0.6, 0.15] as V3 }))),
  { center: [0, 0.2, 30], half: [3, 0.2, 3], pitch: 0.12 },
  { center: [-16, 1, 18], half: [2, 1, 2] },
  { center: [18, 1, -12], half: [2, 1, 2] },
];

async function testDrive(app: HTMLElement, design: Design, dev: DevHandle, back: () => void): Promise<void> {
  const keys = new Set<string>();
  let left = false;
  let stop = (): void => {};
  const leave = (): void => {
    left = true;
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', clear);
    stop();
    back();
  };
  const down = (e: KeyboardEvent): void => {
    if (e.code === 'Escape') leave();
    else keys.add(e.code);
  };
  const up = (e: KeyboardEvent): void => void keys.delete(e.code);
  const clear = (): void => keys.clear();
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', clear);

  const world = await createWorld();
  if (left) return void world.rapier.free();

  const visual = buildDesignMesh(design);
  const probe = world.spawnTank(design, [0, 0, 0], 'player');
  const rest = -Math.min(...probe.trackPoints().map((p) => p[1]));
  probe.setPose([0, rest + 0.05, 0], [0, 0, 0, 1]);
  dev.tank = probe;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  const wrap = document.createElement('div');
  wrap.dataset.testid = 'drive';
  wrap.style.cssText = 'position:absolute;inset:0';
  const hud = document.createElement('div');
  hud.dataset.testid = 'drive-hud';
  hud.style.cssText =
    'position:absolute;top:10px;left:10px;padding:8px 12px;border-radius:6px;background:#000a;color:#fff;font:14px system-ui,sans-serif;white-space:pre';
  wrap.append(renderer.domElement, hud);
  app.appendChild(wrap);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9db8cc);
  scene.fog = new THREE.Fog(0x9db8cc, 60, 180);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x556655, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(20, 40, 10);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x6b7f55 }));
  ground.rotation.x = -Math.PI / 2;
  const grid = new THREE.GridHelper(200, 40, 0x44553d, 0x55684a);
  grid.position.y = 0.01;
  scene.add(ground, grid, visual.root);
  for (const b of BLOCKS) {
    world.addStaticBox(b.center, b.half, 0, b.pitch ?? 0);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2 * b.half[0], 2 * b.half[1], 2 * b.half[2]),
      new THREE.MeshStandardMaterial({ color: 0xb5a27a }),
    );
    mesh.position.set(...b.center);
    mesh.rotation.x = -(b.pitch ?? 0);
    scene.add(mesh);
  }

  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
  const resize = (): void => {
    const w = app.clientWidth || window.innerWidth;
    const h = app.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const goal = new THREE.Vector3();
  let first = true;
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
    last = now;
    const held = (code: string): number => (keys.has(code) ? 1 : 0);
    // steer > 0 turns right.
    probe.setInput({ throttle: held('KeyW') - held('KeyS'), steer: held('KeyD') - held('KeyA') });
    world.step(dt);

    const p = probe.pose();
    visual.root.position.set(...p.pos);
    visual.root.quaternion.set(...p.quat);
    const speed = probe.speed();
    for (const wheel of visual.wheels) wheel.rotation.x += (speed * dt) / (wheel.userData.radius as number);

    const yaw = probe.headingYaw();
    goal.set(p.pos[0] - Math.sin(yaw) * 10, p.pos[1] + 4.5, p.pos[2] - Math.cos(yaw) * 10);
    if (first) camera.position.copy(goal);
    else camera.position.lerp(goal, 1 - Math.exp(-4 * dt));
    first = false;
    camera.lookAt(p.pos[0], p.pos[1] + 1, p.pos[2]);

    hud.textContent = `${design.name} · ${Math.abs(speed * 3.6).toFixed(0)} km/h · fuel ${probe.fuel.toFixed(0)} L${
      probe.fuel > 0 ? '' : ' (out of fuel)'
    }\nW/S drive · A/D steer · Esc back to the builder`;
    renderer.render(scene, camera);
  });

  stop = () => {
    renderer.setAnimationLoop(null);
    window.removeEventListener('resize', resize);
    disposeObject(scene);
    grid.geometry.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    wrap.remove();
    world.rapier.free();
    dev.tank = null;
  };
}
