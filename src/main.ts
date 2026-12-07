import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

export function showFatal(msg: string): void {
  if (typeof document === 'undefined') return;
  const app = document.getElementById('app');
  if (!app) return;
  app.replaceChildren();
  const el = document.createElement('div');
  el.style.cssText = 'padding:2em;font:16px sans-serif;color:#ff8080;white-space:pre-wrap';
  el.textContent = `Error: ${msg}`;
  app.appendChild(el);
}

async function main(app: HTMLElement): Promise<void> {
  try {
    await RAPIER.init();
  } catch (e) {
    showFatal(`Failed to load the physics engine (${e instanceof Error ? e.message : String(e)}).`);
    return;
  }

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (e) {
    showFatal(`WebGL is unavailable in this browser (${e instanceof Error ? e.message : String(e)}).`);
    return;
  }
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(app.clientWidth || window.innerWidth, app.clientHeight || window.innerHeight);
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b1f24);
  const camera = new THREE.PerspectiveCamera(60, renderer.domElement.width / renderer.domElement.height, 0.1, 100);
  camera.position.set(0, 1.5, 4);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(3, 5, 2);
  scene.add(sun);

  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x6a8f3a, flatShading: true }),
  );
  scene.add(cube);

  window.addEventListener('resize', () => {
    const w = app.clientWidth || window.innerWidth;
    const h = app.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });

  renderer.setAnimationLoop((t) => {
    cube.rotation.x = t / 1000;
    cube.rotation.y = t / 1300;
    renderer.render(scene, camera);
  });
}

if (typeof document !== 'undefined') {
  const app = document.getElementById('app');
  if (app) {
    const dev = new URLSearchParams(location.search).get('dev');
    const fail = (e: unknown) => showFatal(e instanceof Error ? e.message : String(e));
    if (dev === 'builder') {
      import('./devBuilder').then((m) => m.startDevBuilder(app)).catch(fail);
    } else if (dev === 'drive') {
      import('./devDrive').then((m) => m.startDevDrive(app)).catch(fail);
    } else {
      void main(app);
    }
  }
}
