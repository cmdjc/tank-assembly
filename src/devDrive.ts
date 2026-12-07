import * as THREE from 'three';
import { createWorld } from './sim/world';
import { makeStarterDesign } from './logic/design';
import { buildTankMesh } from './render/partMeshes';

/** Dev page (?dev=drive): drive the starter tank with WASD on flat ground. */
export async function startDevDrive(app: HTMLElement): Promise<void> {
  const world = await createWorld();
  const tank = world.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(app.clientWidth || window.innerWidth, app.clientHeight || window.innerHeight);
  app.appendChild(renderer.domElement);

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

  const { root } = buildTankMesh(tank.design);
  scene.add(root);

  const camera = new THREE.PerspectiveCamera(
    60,
    (app.clientWidth || window.innerWidth) / (app.clientHeight || window.innerHeight),
    0.1,
    500,
  );
  window.addEventListener('resize', () => {
    const w = app.clientWidth || window.innerWidth;
    const h = app.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });

  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;top:8px;left:8px;color:#fff;font:14px monospace;text-shadow:0 0 3px #000';
  app.appendChild(hud);

  const keys = new Set<string>();
  window.addEventListener('keydown', (e) => keys.add(e.code));
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  (window as unknown as { __tank: unknown }).__tank = tank;
  (window as unknown as { __keys: Set<string> }).__keys = keys;

  const camPos = new THREE.Vector3();
  const look = new THREE.Vector3();
  let last = performance.now();
  let first = true;

  renderer.setAnimationLoop((now) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    const throttle = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const steer = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0); // D = right = toward -x
    tank.setInput({ throttle, steer });
    world.step(dt);

    const p = tank.pose();
    root.position.set(...p.pos);
    root.quaternion.set(...p.quat);

    const yaw = tank.headingYaw();
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    root.updateMatrixWorld();
    const center = root.localToWorld(new THREE.Vector3(1, 0.5, 1.5)); // near tank center
    const target = center.clone().addScaledVector(fwd, -9).add(new THREE.Vector3(0, 4, 0));
    if (first) camPos.copy(target);
    else camPos.lerp(target, 1 - Math.exp(-4 * dt));
    first = false;
    camera.position.copy(camPos);
    look.copy(center).addScaledVector(fwd, 3);
    camera.lookAt(look);

    hud.textContent = `W/S throttle, A/D steer | speed ${tank.speed().toFixed(1)} m/s | yaw ${yaw.toFixed(2)}`;
    renderer.render(scene, camera);
  });
}
