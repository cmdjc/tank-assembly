import * as THREE from 'three';
import { CATALOG, getPart } from '../parts/catalog';
import type { PlacedPart, TankDesign } from '../parts/types';
import { BuilderModel } from '../logic/builderModel';
import { makeStarterDesign } from '../logic/design';
import { listDesigns, loadDesign, saveDesign } from '../logic/storage';
import type { Progress } from '../logic/storage';
import { buildPartMesh, disposeObject } from '../render/partMeshes';

const CELL = 0.5;
const GRID_CELLS = 24;
const SLOTS = 5;
const DRAG_PX = 4;

const CSS = `
.tb-wrap { display:flex; width:100%; height:100%; background:#1b1f24; color:#e8e8e8; font:13px sans-serif; }
.tb-view { flex:1; position:relative; min-width:0; }
.tb-view canvas { display:block; width:100%; height:100%; }
.tb-hint { position:absolute; left:8px; bottom:8px; color:#9aa; font-size:12px; pointer-events:none; }
.tb-panel { width:300px; display:flex; flex-direction:column; overflow:hidden; padding:10px; box-sizing:border-box; background:#252a31; border-left:1px solid #3a4048; }
.tb-scroll { flex:1; min-height:0; overflow-y:auto; }
.tb-panel h3 { margin:12px 0 6px; font-size:13px; text-transform:uppercase; letter-spacing:.05em; color:#9fb0c0; }
.tb-panel button { font:inherit; color:inherit; background:#38404a; border:1px solid #4a525c; border-radius:3px; padding:4px 8px; cursor:pointer; }
.tb-panel button:hover:not(:disabled) { background:#46505c; }
.tb-panel button:disabled { opacity:.45; cursor:not-allowed; }
.tb-part { display:block; width:100%; text-align:left; margin-bottom:4px; }
.tb-part.sel { border-color:#8fd16a; background:#3d4f33; }
.tb-part small { display:block; color:#aab; }
.tb-part.locked { color:#777; }
.tb-stats { display:grid; grid-template-columns:auto auto; gap:2px 10px; margin:0; }
.tb-stats dt { color:#9aa; } .tb-stats dd { margin:0; text-align:right; }
.tb-errors { margin:0; padding-left:16px; color:#ff9a8a; }
.tb-ok { color:#8fd16a; }
.tb-slot { display:flex; gap:4px; align-items:center; margin-bottom:4px; }
.tb-slot span { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tb-row { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
.tb-fight { flex:none; width:100%; margin-top:8px; padding:10px !important; font-size:16px !important; background:#4a7a35 !important; }
.tb-name { width:100%; box-sizing:border-box; background:#1b1f24; color:inherit; border:1px solid #4a525c; padding:4px; }
`;

type Cell3 = [number, number, number];

function fmt(n: number, d = 1): string {
  return Number.isFinite(n) ? n.toFixed(d) : '0';
}

function deepCopy(d: TankDesign): TankDesign {
  return JSON.parse(JSON.stringify(d)) as TankDesign;
}

export function mountBuilder(
  root: HTMLElement,
  opts: { progress: Progress; onFight(d: TankDesign): void; store?: Storage; initial?: TankDesign },
): {
  dispose(): void;
  model: BuilderModel;
  /** Test hook: orbit camera angles (theta around y, phi from vertical in rad) and distance in m. */
  setCamera(theta: number, phi: number, dist: number): void;
  /** Test hook: projects a world point (metres) to page (client) coordinates. */
  project(p: [number, number, number]): { x: number; y: number };
} {
  const unlocked = opts.progress.levelsCompleted;
  const model = new BuilderModel(unlocked, opts.initial);

  const wrap = document.createElement('div');
  wrap.className = 'tb-wrap';
  const style = document.createElement('style');
  style.textContent = CSS;
  wrap.appendChild(style);
  const view = document.createElement('div');
  view.className = 'tb-view';
  const panel = document.createElement('div');
  panel.className = 'tb-panel';
  wrap.append(view, panel);
  root.appendChild(wrap);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (e) {
    wrap.remove();
    throw new Error(`WebGL is unavailable in this browser (${e instanceof Error ? e.message : String(e)}).`);
  }
  renderer.setPixelRatio(window.devicePixelRatio);
  const canvas = renderer.domElement;
  view.appendChild(canvas);
  const hint = document.createElement('div');
  hint.className = 'tb-hint';
  hint.textContent = 'Left click: place | Right click / Del: remove | R: rotate | Drag: orbit | Wheel: zoom | Ctrl+Z / Ctrl+Y: undo / redo';
  view.appendChild(hint);

  // ---- scene ----
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2b3138);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(4, 8, 3);
  scene.add(sun);

  const gridSize = GRID_CELLS * CELL;
  const grid = new THREE.GridHelper(gridSize, GRID_CELLS, 0x7a8590, 0x4a525c);
  scene.add(grid);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(gridSize, gridSize).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x20252b }),
  );
  ground.position.y = -0.002;
  scene.add(ground);

  const partsGroup = new THREE.Group();
  scene.add(partsGroup);
  let ghost: THREE.Object3D | null = null;
  let ghostKey = '';

  // ---- camera (orbit) ----
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  const target = new THREE.Vector3(1, 0.6, 1);
  let theta = 0.7;
  let phi = 1.0;
  let dist = 9;
  const updateCamera = (): void => {
    phi = Math.min(Math.max(phi, 0.1), Math.PI / 2 - 0.02);
    dist = Math.min(Math.max(dist, 2), 25);
    camera.position.set(
      target.x + dist * Math.sin(phi) * Math.sin(theta),
      target.y + dist * Math.cos(phi),
      target.z + dist * Math.sin(phi) * Math.cos(theta),
    );
    camera.lookAt(target);
  };
  updateCamera();

  const resize = (): void => {
    const w = view.clientWidth || 800;
    const h = view.clientHeight || 600;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(view);
  resize();

  // ---- part meshes ----
  /** Base box mesh per part group; used for raycasting. */
  let pickMeshes: THREE.Mesh[] = [];
  let hoveredUid: string | null = null;

  function rebuildParts(): void {
    for (const c of [...partsGroup.children]) {
      partsGroup.remove(c);
      disposeObject(c);
    }
    pickMeshes = [];
    for (const p of model.design.parts) {
      if (!getPart(p.defId)) continue;
      const m = buildPartMesh(p);
      partsGroup.add(m);
      const base = m.children[0];
      if (base instanceof THREE.Mesh) pickMeshes.push(base);
    }
    applyHover();
  }

  function applyHover(): void {
    for (const m of pickMeshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      const hot = m.parent?.userData.uid === hoveredUid;
      mat.emissive.setHex(hot ? 0x553322 : 0x000000);
    }
  }

  // ---- picking ----
  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let pointer: { x: number; y: number } | null = null;
  let hoverCell: Cell3 | null = null;

  function pick(): { cell: Cell3 | null; uid: string | null } {
    if (!pointer) return { cell: null, uid: null };
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((pointer.x - rect.left) / rect.width) * 2 - 1,
      -((pointer.y - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(pickMeshes, false);
    const gp = new THREE.Vector3();
    const gHit = raycaster.ray.intersectPlane(groundPlane, gp);
    const partHit = hits[0];
    if (partHit && (!gHit || partHit.distance <= raycaster.ray.origin.distanceTo(gp))) {
      const uid = (partHit.object.parent?.userData.uid as string | undefined) ?? null;
      const n = partHit.face ? partHit.face.normal.clone().transformDirection(partHit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
      const q = partHit.point.clone().addScaledVector(n, CELL / 2);
      return { cell: [Math.floor(q.x / CELL), Math.floor(q.y / CELL), Math.floor(q.z / CELL)], uid };
    }
    if (gHit && Math.abs(gp.x) < gridSize / 2 && Math.abs(gp.z) < gridSize / 2) {
      return { cell: [Math.floor(gp.x / CELL), 0, Math.floor(gp.z / CELL)], uid: null };
    }
    return { cell: null, uid: null };
  }

  /** Min-corner position so the selected part's footprint is centered on the hovered cell. */
  function anchorFor(defId: string, cell: Cell3): Cell3 {
    const def = getPart(defId)!;
    const odd = model.rot % 2 === 1;
    const w = odd ? def.size[2] : def.size[0];
    const d = odd ? def.size[0] : def.size[2];
    return [cell[0] - Math.floor((w - 1) / 2), cell[1], cell[2] - Math.floor((d - 1) / 2)];
  }

  function updateGhost(): void {
    let key = '';
    let next: THREE.Object3D | null = null;
    if (model.selected && hoverCell) {
      const pos = anchorFor(model.selected, hoverCell);
      const ok = model.canPlace(model.selected, pos);
      key = `${model.selected}|${model.rot}|${pos.join(',')}|${ok}`;
      if (key === ghostKey) return;
      const fake: PlacedPart = { uid: 'ghost', defId: model.selected, pos, rot: model.rot };
      next = buildPartMesh(fake);
      const gm = new THREE.MeshBasicMaterial({ color: ok ? 0x44ff66 : 0xff4444, transparent: true, opacity: 0.5, depthWrite: false });
      next.traverse((n) => {
        if (n instanceof THREE.Mesh) {
          (n.material as THREE.Material).dispose();
          n.material = gm;
        }
      });
    } else if (ghostKey === '') {
      return;
    }
    if (ghost) {
      scene.remove(ghost);
      disposeObject(ghost);
    }
    ghost = next;
    ghostKey = key;
    if (ghost) scene.add(ghost);
  }

  function refreshHover(): void {
    const p = pick();
    hoverCell = p.cell;
    if (p.uid !== hoveredUid) {
      hoveredUid = p.uid;
      applyHover();
    }
    updateGhost();
  }

  // ---- panel DOM ----
  const nameInput = document.createElement('input');
  nameInput.className = 'tb-name';
  nameInput.value = model.design.name;
  nameInput.addEventListener('input', () => {
    model.design.name = nameInput.value;
  });

  const paletteBox = document.createElement('div');
  const statsBox = document.createElement('dl');
  statsBox.className = 'tb-stats';
  const errorsBox = document.createElement('div');
  const slotsBox = document.createElement('div');
  const actionsBox = document.createElement('div');
  actionsBox.className = 'tb-row';
  const fightBtn = document.createElement('button');
  fightBtn.className = 'tb-fight';
  fightBtn.textContent = 'Fight!';
  fightBtn.addEventListener('click', () => {
    if (model.validation().valid) opts.onFight(deepCopy(model.design));
  });

  const heading = (t: string): HTMLElement => {
    const h = document.createElement('h3');
    h.textContent = t;
    return h;
  };
  const scroll = document.createElement('div');
  scroll.className = 'tb-scroll';
  panel.append(scroll, fightBtn);
  scroll.append(
    heading('Name'), nameInput,
    heading('Parts'), paletteBox,
    heading('Stats'), statsBox,
    heading('Validation'), errorsBox,
    heading('Save slots'), slotsBox,
    heading('Actions'), actionsBox,
  );

  const partButtons = new Map<string, HTMLButtonElement>();
  for (const def of CATALOG) {
    const b = document.createElement('button');
    b.className = 'tb-part';
    b.dataset.part = def.id;
    const locked = def.unlockedAfter > unlocked;
    const title = document.createElement('span');
    title.textContent = `${def.name} (${def.size.join('x')})`;
    const sub = document.createElement('small');
    sub.textContent = locked
      ? `unlocks after level ${def.unlockedAfter}`
      : `${def.mass} kg, ${def.hp} HP`;
    b.append(title, sub);
    if (locked) {
      b.classList.add('locked');
      b.disabled = true;
    }
    b.addEventListener('click', () => {
      model.select(model.selected === def.id ? null : def.id);
      render();
      refreshHover();
    });
    partButtons.set(def.id, b);
    paletteBox.appendChild(b);
  }

  const mkBtn = (label: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  };
  const starter = makeStarterDesign();
  const starterOk = starter.parts.every((p) => (getPart(p.defId)?.unlockedAfter ?? 99) <= unlocked);
  const starterBtn = mkBtn('Load starter', () => {
    model.load(starter);
    nameInput.value = model.design.name;
    changed();
  });
  starterBtn.disabled = !starterOk;
  if (!starterOk) starterBtn.title = 'Some starter parts are not unlocked';
  const undoBtn = mkBtn('Undo', () => {
    if (model.undo()) changed();
  });
  const redoBtn = mkBtn('Redo', () => {
    if (model.redo()) changed();
  });
  const rotBtn = mkBtn('Rotate (R)', () => {
    model.rotate();
    render();
    refreshHover();
  });
  const clearBtn = mkBtn('Clear', () => {
    model.clear();
    changed();
  });
  actionsBox.append(starterBtn, rotBtn, undoBtn, redoBtn, clearBtn);

  function renderSlots(): void {
    slotsBox.replaceChildren();
    const saved = listDesigns(opts.store);
    for (let i = 0; i < SLOTS; i++) {
      const row = document.createElement('div');
      row.className = 'tb-slot';
      const label = document.createElement('span');
      const d = saved[i];
      label.textContent = `${i + 1}. ${d ? `${d.name} (${d.parts.length} parts)` : 'empty'}`;
      const save = mkBtn('Save', () => {
        saveDesign(i, deepCopy(model.design), opts.store);
        renderSlots();
      });
      const load = mkBtn('Load', () => {
        const ld = loadDesign(i, opts.store);
        if (!ld) return;
        ld.parts = ld.parts.filter((p) => (getPart(p.defId)?.unlockedAfter ?? 99) <= unlocked);
        model.load(ld);
        nameInput.value = model.design.name;
        changed();
      });
      load.disabled = !d;
      row.append(label, save, load);
      slotsBox.appendChild(row);
    }
  }

  function render(): void {
    for (const [id, b] of partButtons) b.classList.toggle('sel', model.selected === id);
    const s = model.stats();
    const rows: [string, string][] = [
      ['Mass', `${fmt(s.mass, 0)} kg`],
      ['COG', `${fmt(s.cog[0], 2)}, ${fmt(s.cog[1], 2)}, ${fmt(s.cog[2], 2)} m`],
      ['HP', fmt(s.hp, 0)],
      ['Power/weight', `${fmt(s.powerToWeight, 3)} kW/kg`],
      ['Top speed', `${fmt(s.topSpeed)} m/s`],
      ['DPS', fmt(s.dps)],
      ['Reload', `${fmt(s.reload)} s`],
      ['Rotation', `${model.rot * 90} deg`],
    ];
    statsBox.replaceChildren();
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      statsBox.append(dt, dd);
    }
    const v = model.validation();
    errorsBox.replaceChildren();
    if (v.valid) {
      const ok = document.createElement('div');
      ok.className = 'tb-ok';
      ok.textContent = 'Design is valid.';
      errorsBox.appendChild(ok);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'tb-errors';
      for (const e of v.errors) {
        const li = document.createElement('li');
        li.textContent = e;
        ul.appendChild(li);
      }
      errorsBox.appendChild(ul);
    }
    fightBtn.disabled = !v.valid;
    undoBtn.disabled = !model.canUndo();
    redoBtn.disabled = !model.canRedo();
  }

  function changed(): void {
    hoveredUid = null;
    ghostKey = '\u0000'; // force ghost rebuild
    rebuildParts();
    render();
    refreshHover();
  }

  // ---- input ----
  let down: { x: number; y: number; button: number; moved: boolean } | null = null;
  let lastX = 0;
  let lastY = 0;

  const onPointerDown = (e: PointerEvent): void => {
    down = { x: e.clientX, y: e.clientY, button: e.button, moved: false };
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent): void => {
    pointer = { x: e.clientX, y: e.clientY };
    if (down) {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_PX) down.moved = true;
      if (down.moved && down.button === 0) {
        theta -= (e.clientX - lastX) * 0.008;
        phi -= (e.clientY - lastY) * 0.008;
        updateCamera();
      }
      lastX = e.clientX;
      lastY = e.clientY;
    }
    refreshHover();
  };
  const onPointerUp = (e: PointerEvent): void => {
    const d = down;
    down = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (!d || d.moved) return;
    pointer = { x: e.clientX, y: e.clientY };
    const p = pick();
    if (d.button === 0 && model.selected && p.cell) {
      if (model.place(model.selected, anchorFor(model.selected, p.cell))) changed();
    } else if (d.button === 2 && p.uid) {
      model.remove(p.uid);
      changed();
    }
  };
  const onPointerLeave = (): void => {
    if (down) return;
    pointer = null;
    refreshHover();
  };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    dist *= Math.exp(e.deltaY * 0.001);
    updateCamera();
  };
  const onContext = (e: Event): void => e.preventDefault();
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') {
      e.preventDefault();
      if (e.shiftKey ? model.redo() : model.undo()) changed();
    } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
      e.preventDefault();
      if (model.redo()) changed();
    } else if (!e.ctrlKey && !e.metaKey && k === 'r') {
      model.rotate();
      render();
      refreshHover();
    } else if (k === 'delete' || k === 'backspace') {
      if (hoveredUid) {
        model.remove(hoveredUid);
        changed();
      }
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContext);
  window.addEventListener('keydown', onKey);

  renderer.setAnimationLoop(() => renderer.render(scene, camera));

  rebuildParts();
  render();
  renderSlots();

  let disposed = false;
  return {
    model,
    setCamera(t: number, p: number, d: number): void {
      theta = t;
      phi = p;
      dist = d;
      updateCamera();
      camera.updateMatrixWorld(true);
    },
    project(p: [number, number, number]): { x: number; y: number } {
      camera.updateMatrixWorld(true);
      const v = new THREE.Vector3(...p).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      renderer.setAnimationLoop(null);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContext);
      window.removeEventListener('keydown', onKey);
      ro.disconnect();
      for (const c of [...partsGroup.children]) disposeObject(c);
      if (ghost) disposeObject(ghost);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      renderer.dispose();
      wrap.remove();
    },
  };
}
