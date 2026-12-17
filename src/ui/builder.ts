import * as THREE from 'three';
import { isTurretSlot, parentChain, sponsonsOf, turretsOf } from '../tank/turrets';
import { buildDesignMesh, disposeObject, setPartsOpen, type TankVisual } from '../render/tankMesh';
import { BEAM, maxCaliber } from '../tank/design';
import { boundsOf, hullSolids, plateThickness } from '../tank/geometry';
import { CUPOLA_SPECS, DRIVER_SPECS, SIGHT_SPECS, type PartSpec } from '../tank/optics';
import { GUN_TYPES, ammoSpec, engineSpec, fuelSpec, gunRanges, gunSpec, isMg, mgBoxSpec, mgSpec } from '../tank/parts';
import { casematePreset, leePreset, markVFemalePreset, markVPreset, scoutPreset } from '../tank/presets';
import { runningLayout } from '../tank/running';
import { listDesigns, loadDesign, saveDesign, SLOT_COUNT } from '../tank/storage';
import { DECOY_SPECS, MAX_FOLIAGE, MAX_PAINT_COLORS, MUFFLER_SPECS, netParts, SMOKE_SPECS } from '../tank/camo';
import { LIMITS, MAX_TURRETS, type Armor, type DecoyType, type Design, type Gun, type GunType, type Internal, type Muffler, type NetCover, type PaintPattern, type Part, type Running, type Sponson, type SmokeType } from '../tank/types';
import { describeBlanket, describeDecoy, describeFlashHider, describeFoliage, describeMud, describeMuffler, describeNets, describeObstruction, describeObstructions, describePaintPattern, describeSilencer, describeSkirts, describeSmoke, PAINT_PRESETS, PATTERN_NAMES } from './camoText';
import { BuilderModel, cheekOf, clampTo, headingDegrees, headingFromDegrees, partIn, shapeOf, wheelControlsActive, type PartSlot, type ShapeTarget, type UiGun } from './builderModel';
import { createInternalsView, KIND_NAME, type InternalsLink } from './internalsView';
import { plateName } from './partDrag';
import { describePart } from './partText';
import { createShapeEditor, type EditorLink } from './shapeEditor';
import { createViewEdit } from './viewEdit';

const CSS = `
.tk-wrap { display:grid; grid-template-columns:minmax(0,1fr) 380px; grid-template-rows:minmax(0,1fr) 290px; width:100%; height:100%; background:#1b1f24; color:#e8e8e8; font:13px system-ui,sans-serif; user-select:none; }
.tk-view { position:relative; min-width:0; min-height:0; }
.tk-view canvas { position:absolute; inset:0; width:100%; height:100%; cursor:default; touch-action:none; }
.tk-readout { position:absolute; left:10px; bottom:10px; max-width:70%; background:#1b1f24d9; border:1px solid #4a525c; border-radius:4px; padding:5px 10px; color:#ffd35c; font-size:12px; pointer-events:none; opacity:0; transition:opacity .12s; }
.tk-tip { position:absolute; left:10px; top:8px; color:#aab6c2; font-size:12px; pointer-events:none; }
.tk-toast { position:absolute; left:50%; bottom:10px; transform:translateX(-50%); background:#5a2f2a; border:1px solid #a5564a; border-radius:4px; padding:6px 12px; white-space:nowrap; pointer-events:none; opacity:0; transition:opacity .2s; }
.tk-toast.on { opacity:1; }
.tk-editors { grid-column:1; display:grid; grid-template-columns:1fr 1fr; gap:1px; background:#3a4048; border-top:1px solid #3a4048; min-height:0; }
.tk-editor { display:flex; flex-direction:column; min-width:0; min-height:0; background:#20252c; }
.tk-editor-head { display:flex; gap:10px; align-items:baseline; padding:5px 8px; white-space:nowrap; overflow:hidden; }
.tk-editor-head span { color:#8d9aa8; font-size:11px; overflow:hidden; text-overflow:ellipsis; }
.tk-editor svg { flex:1; width:100%; min-height:0; touch-action:none; }
.tk-editor[hidden] { display:none; }
.tk-editor line { stroke-width:1; }
.tk-editor .shape.upper { fill:#7c9a6026; stroke-dasharray:6 3; }
.tk-editor rect.internal { stroke-dasharray:none; stroke-width:1.5; cursor:grab; }
.tk-editor rect.k-engine { fill:#b04a3a66; stroke:#e0836f; }
.tk-editor rect.k-fuel { fill:#d9a03266; stroke:#f0c565; }
.tk-editor rect.k-ammo { fill:#c9b45866; stroke:#e6d58a; }
.tk-editor rect.internal.sel { stroke:#fff; stroke-width:2.5; }
.tk-editor rect.internal.bad { stroke:#ff4a3a; fill:#ff4a3a55; stroke-dasharray:5 3; }
.tk-editor .internal-name { fill:#e8e0c0; font-size:10px; }
.tk-editor .internal-name.bad { fill:#ffb0a4; }
.tk-editor .minor { stroke:#272d35; } .tk-editor .major { stroke:#333b45; } .tk-editor .axis { stroke:#56616e; }
.tk-editor text { font-size:10px; fill:#6f7c8a; pointer-events:none; }
.tk-editor .hint { fill:#9fb0c0; font-size:11px; }
.tk-editor .wheel { fill:#ffffff0a; stroke:#66707c; } .tk-editor .drive { stroke-dasharray:4 2; }
.tk-editor .shape { fill:#7c9a6040; stroke:#a9cc86; stroke-width:2; }
.tk-editor .ring { fill:none; stroke:#9aa88a; stroke-width:1.5; cursor:grab; pointer-events:none; }
.tk-editor .ring.on { stroke:#e0c060; stroke-width:2.5; }
.tk-editor .ring-heading { stroke:#9aa88a; stroke-width:2; pointer-events:none; }
.tk-editor .ring-heading.on { stroke:#e0c060; stroke-width:3; }
.tk-editor .ghost { fill:#7c9a601a; stroke:#7d8f6c; stroke-dasharray:5 3; }
.tk-editor line.barrel { stroke:#7d8f6c; stroke-width:3; }
.tk-editor .internal { fill:none; stroke:#8a7b52; stroke-dasharray:3 3; }
.tk-editor .internal.bad { stroke:#ff7b6b; fill:#ff7b6b22; }
.tk-editor .internal-name { fill:#8a7b52; } .tk-editor .internal-name.bad { fill:#ff9a8a; }
.tk-editor .handle { fill:#f2f5f0; stroke:#3f6a2a; stroke-width:2; }
.tk-editor .handle.hot { fill:#ffd35c; stroke:#fff; }
.tk-editor .handle-name { fill:#c3cdd7; }
.tk-editor .uncut { fill:none; stroke:#7d8f6c; stroke-dasharray:4 3; }
.tk-editor .cheek-handle { fill:#8fd16a; stroke:#1b1f24; stroke-width:1.5; }
.tk-editor .cheek-handle.hot { fill:#ffd35c; stroke:#fff; }
.tk-editor line.leader { stroke:#8fd16a; stroke-dasharray:2 2; }
.tk-panel { grid-column:2; grid-row:1 / span 2; display:flex; flex-direction:column; min-height:0; background:#252a31; border-left:1px solid #3a4048; }
.tk-panel button, .tk-panel input[type=text] { font:inherit; color:inherit; background:#38404a; border:1px solid #4a525c; border-radius:4px; padding:5px 8px; }
.tk-panel button { cursor:pointer; }
.tk-panel button:hover:not(:disabled) { background:#46505c; }
.tk-panel button:disabled { opacity:.45; cursor:not-allowed; }
.tk-panel button.on { background:#3d4f33; border-color:#8fd16a; }
.tk-head { padding:10px 10px 0; }
.tk-row { display:flex; gap:6px; margin-bottom:6px; align-items:center; }
.tk-row > * { flex:1; min-width:0; }
.tk-row > .tk-narrow { flex:none; }
.tk-tabs { display:flex; flex-wrap:wrap; gap:2px; padding:4px 10px 0; border-bottom:1px solid #4a525c; }
.tk-tabs button { padding:4px 7px !important; font-size:12px; }
.tk-panel .tk-tabs button { border-bottom:none; border-radius:4px 4px 0 0; }
.tk-scroll { flex:1; min-height:0; overflow-y:auto; padding:8px 10px; }
.tk-scroll h3 { margin:12px 0 5px; font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:#9fb0c0; }
.tk-slider { display:block; margin-bottom:5px; }
.tk-slider[hidden] { display:none; }
.tk-slider span { display:flex; justify-content:space-between; }
.tk-slider output { color:#ffd35c; font-variant-numeric:tabular-nums; }
.tk-slider input { width:100%; margin:2px 0 0; accent-color:#8fd16a; }
.tk-label { margin:6px 0 3px; }
.tk-note { margin:4px 0 8px; color:#9fb0c0; font-size:12px; line-height:1.4; }
.tk-note.warn { color:#ff9a8a; }
.tk-list { display:flex; flex-direction:column; gap:3px; margin-bottom:6px; }
.tk-list button { text-align:left; display:flex; justify-content:space-between; gap:8px; }
.tk-list button.bad { border-color:#ff6b5a; color:#ffb0a4; }
.tk-list button.on { background:#3d4f33; border-color:#8fd16a; color:#e8e8e8; }
.tk-list button.bad.on { background:#5a2f2a; border-color:#ff6b5a; }
.tk-choices { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:6px; }
.tk-choices button { flex:1 0 30%; padding:4px 6px !important; font-size:12px; }
.tk-colours { display:flex; gap:10px; align-items:center; margin:4px 0 8px; }
.tk-colours label { display:flex; flex-direction:column; gap:2px; font-size:11px; color:#9fb0c0; }
.tk-colours input { width:52px; height:28px; padding:1px; background:#38404a; border:1px solid #4a525c; border-radius:4px; cursor:pointer; }
.tk-colours label[hidden] { display:none; }
.tk-swatch { display:inline-block; width:8px; height:10px; margin-left:1px; }
.tk-slot { flex:none !important; width:34px; padding:5px 0 !important; text-align:center; }
.tk-slot.full { border-color:#8fd16a; }
.tk-check { display:flex; gap:8px; align-items:center; margin:2px 0 6px; }
.tk-check input { flex:none; }
.tk-stats { display:grid; grid-template-columns:auto 1fr; gap:2px 10px; margin:0; }
.tk-stats dt { color:#9aa6b2; } .tk-stats dd { margin:0; text-align:right; font-variant-numeric:tabular-nums; }
.tk-stats dd.over { color:#ff9a8a; }
.tk-errors { margin:0; padding-left:16px; color:#ff9a8a; }
.tk-ok { color:#8fd16a; }
.tk-actions { display:flex; gap:8px; padding:10px; border-top:1px solid #3a4048; }
.tk-actions button { flex:1; padding:10px; font-size:15px; }
.tk-panel .tk-actions .tk-go { background:#4a7a35; }
`;

const PRESETS = [
  { id: 'scout', label: 'Scout', make: scoutPreset },
  { id: 'casemate', label: 'Assault gun', make: casematePreset },
  { id: 'lee', label: 'Lee', make: leePreset },
  { id: 'markv', label: 'Mark V', make: markVPreset },
  { id: 'markv-female', label: 'Mark V (female)', make: markVFemalePreset },
];

/** The places a part can be fitted, with the types that go in each. */
const PART_SLOTS: { slot: PartSlot; label: string; specs: Record<string, PartSpec> }[] = [
  { slot: 'driver', label: "Driver's viewport", specs: DRIVER_SPECS },
  { slot: 'cupola', label: "Commander's cupola", specs: CUPOLA_SPECS },
  { slot: 'turret', label: 'Turret gun sight', specs: SIGHT_SPECS },
  { slot: 'casemate', label: 'Hull gun sight', specs: SIGHT_SPECS },
];

/** One panel tab. `target` is the shape the bottom editors work on while it is open. */
interface Tab {
  id: string;
  label: string;
  target: ShapeTarget;
  /** The bottom views show the internals instead of the shape. */
  internals?: boolean;
  /** The 3D view shows the cheek handles of the target. */
  cheeks?: boolean;
  /** Fills the tab body and returns a function that updates it from the design. */
  build(body: HTMLElement): () => void;
}

interface SliderSpec {
  id: string;
  label: string;
  range: [number, number];
  /** An upper end that follows the design, in place of the range's. */
  max?(d: Design): number;
  /** A lower end that follows the design, in place of the range's. */
  min?(d: Design): number;
  step: number;
  get(d: Design): number;
  set(d: Design, value: number): void;
  /** Used instead of `set` when the model has its own rules for the value. */
  apply?(value: number): void;
  /** True while the slider has no effect and cannot be moved. */
  disabled?(d: Design): boolean;
  format(value: number, d: Design): string;
}

export function mountBuilder(
  root: HTMLElement,
  opts: {
    initial: Design;
    /** Reuse a model (and its undo history) instead of starting from `initial`. */
    model?: BuilderModel;
    store?: Storage;
    budget?: number;
    onFight(d: Design): void;
    rivalry?: boolean;
    onMenu?(d: Design): void;
    onRally?(d: Design): void;
    onTestDrive?(d: Design): void;
  },
): { dispose(): void; model: BuilderModel; notify(message: string): void } {
  const model = opts.model ?? new BuilderModel(opts.initial);

  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    parent: HTMLElement,
    className = '',
    text = '',
  ): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  const button = (parent: HTMLElement, testid: string, label: string, onClick: () => void): HTMLButtonElement => {
    const b = make('button', parent, '', label);
    b.type = 'button';
    b.dataset.testid = testid;
    b.addEventListener('click', onClick);
    return b;
  };

  /** A row of choice buttons named `testid-value`, and the function that lights the current one. */
  function choiceRow<T extends string>(parent: HTMLElement, testid: string, options: [T, string][], current: () => T, choose: (v: T) => void): () => void {
    const row = make('div', parent, 'tk-choices');
    const buttons = options.map(([value, label]) => ({
      value,
      b: button(row, `${testid}-${value}`, label, () => {
        choose(value);
        refresh();
      }),
    }));
    return () => buttons.forEach(({ value, b }) => b.classList.toggle('on', current() === value));
  }

  /** A checkbox row with an info line; returns the function that syncs it with the design. */
  const gearToggle = (parent: HTMLElement, testid: string, label: string, info: string, get: () => boolean, set: (on: boolean) => void): (() => void) => {
    const row = make('label', parent, 'tk-check');
    const box = make('input', row);
    box.type = 'checkbox';
    box.dataset.testid = testid;
    make('span', row, '', label);
    make('p', parent, 'tk-note', info);
    box.addEventListener('change', () => {
      set(box.checked);
      refresh();
    });
    return () => void (box.checked = get());
  };

  const wrap = make('div', root, 'tk-wrap');
  make('style', wrap).textContent = CSS;

  // ---- 3D preview ----
  const view = make('div', wrap, 'tk-view');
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
  make('div', view, 'tk-tip', 'Drag empty space to orbit · wheel to zoom · drag a highlighted edge, cheek diamond, barrel, end wheel, viewport, cupola, sight, foliage or (in x-ray) internal part · Ctrl+Z / Ctrl+Y undo, redo');
  const readout = make('div', view, 'tk-readout');
  readout.dataset.testid = 'readout';
  const toast = make('div', view, 'tk-toast');
  toast.dataset.testid = 'toast';
  let toastTimer = 0;
  const notify = (message: string): void => {
    toast.textContent = message;
    toast.classList.add('on');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('on'), 2500);
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x203942);
  scene.add(new THREE.HemisphereLight(0xfff5dc, 0x90aece, 1.4));
  const sun = new THREE.DirectionalLight(0xffd69e, 2.55);
  sun.position.set(5, 8, 4);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x7edfff, 2.3);
  rim.position.set(-4, 2, -4);
  scene.add(rim);
  scene.fog = new THREE.Fog(0x203942, 10, 21);
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(3.55,3.65,.22,64),new THREE.MeshStandardMaterial({color:0x233337}));
  pad.position.y = -.125;
  scene.add(pad);
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.3,3.34,96),new THREE.MeshBasicMaterial({color:0xffaa43}));
  ring.rotation.x = -Math.PI/2;
  ring.position.y=-.01;
  scene.add(ring);
  renderer.shadowMap.enabled = true;
  sun.castShadow = pad.receiveShadow = true;
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.normalBias = .015;
  const grid = new THREE.GridHelper(20, 20, 0x496776, 0x2e4c54);
  grid.position.y = -.35;
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  const target = new THREE.Vector3(0, 0.6, 0);
  let theta = 0.95;
  let phi = 1.2;
  let distance = 8.5;
  let dirty = true;
  const updateCamera = (): void => {
    phi = Math.min(Math.max(phi, 0.15), Math.PI / 2 - 0.02);
    distance = Math.min(Math.max(distance, 4), 25);
    camera.position.set(
      target.x + distance * Math.sin(phi) * Math.sin(theta),
      target.y + distance * Math.cos(phi),
      target.z + distance * Math.sin(phi) * Math.cos(theta),
    );
    camera.lookAt(target);
    dirty = true;
  };

  let tank: THREE.Group | null = null;
  let visual: TankVisual | null = null;
  let drawn: Design | null = null;
  let drawnXray = false;
  let xrayOn = true;
  const ilink: InternalsLink = { selected: null, dragging: false };
  /** X-ray shows the internals; it is on while the Internals tab is open. */
  const xrayNow = (): boolean => active.internals === true && xrayOn;
  /** The Optics tab: the part last picked, and whether to show everything open. */
  let selectedPart: string | null = null;
  /** The Camouflage tab: the bunch last picked. */
  let selectedBunch: string | null = null;
  let previewOpen = false;
  const showOpen = (): void => {
    if (visual) setPartsOpen(visual, previewOpen && active.id === 'optics');
  };
  function rebuildTank(): void {
    const d = model.design;
    if (d === drawn && drawnXray === xrayNow()) return;
    drawn = d;
    drawnXray = xrayNow();
    if (tank) {
      scene.remove(tank);
      disposeObject(tank);
    }
    visual = buildDesignMesh(d, { xray: drawnXray });
    tank = visual.root;
    // Stand the tracks on the grid; hold still while dragging so the model does not slide under the pointer.
    const box = boundsOf(hullSolids(d));
    if (edit.active) tank.position.y = liftY;
    else if (box) {
      const { min, max } = box;
      liftY = -(runningLayout(d.running, min, max).contacts[0]?.[1] ?? 0);
      tank.position.y = liftY;
      target.y = liftY + (min[1] + max[1]) / 2;
    }
    tank.traverse(n => { n.castShadow = true; });
    scene.add(tank);
    showOpen();
    tank.updateMatrixWorld(true);
    updateCamera();
    edit.refresh();
  }
  let liftY = 0;
  const edit = createViewEdit({
    canvas,
    camera,
    scene,
    model,
    visual: () => visual,
    tankY: () => liftY,
    readout,
    notify,
    onChange: () => refresh(),
    redraw: () => (dirty = true),
    xray: () => drawnXray,
    cheekTarget: () => (active.cheeks ? active.target : null),
    selected: () => (xrayNow() ? ilink.selected : null),
    onSelect: (id) => {
      ilink.selected = id;
      const mount = model.design.internals.find((i) => i.id === id)?.mount;
      if (mount && mount !== 'hull') model.selectTurret(mount);
      refresh();
    },
    selectedPart: () => (active.id === 'optics' ? selectedPart : active.id === 'camo' ? selectedBunch : null),
    onSelectPart: (id) => {
      if (model.design.foliage.some((f) => f.id === id)) selectedBunch = id;
      else selectedPart = id;
      const picked = model.design.parts.find((p) => p.id === id);
      if (picked?.kind === 'sight' && picked.gun !== 'casemate') model.selectTurret(picked.gun);
      refresh();
    },
  });

  let orbit: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (edit.pointerDown(e)) return;
    orbit = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', () => edit.pointerUp());
  canvas.addEventListener('pointerleave', () => edit.leave());
  canvas.addEventListener('pointermove', (e) => {
    if (edit.active) return edit.pointerMove(e);
    if (!orbit) return edit.pointerMove(e);
    theta -= (e.clientX - orbit.x) * 0.008;
    phi -= (e.clientY - orbit.y) * 0.008;
    orbit = { x: e.clientX, y: e.clientY };
    updateCamera();
  });
  canvas.addEventListener('lostpointercapture', () => {
    orbit = null;
    edit.pointerUp();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      distance *= Math.exp(e.deltaY * 0.001);
      updateCamera();
    },
    { passive: false },
  );
  const resizes = new ResizeObserver(() => {
    const w = view.clientWidth || 800;
    const h = view.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  });
  resizes.observe(view);

  // ---- panel ----
  const panel = make('div', wrap, 'tk-panel');
  const head = make('div', panel, 'tk-head');
  const nameRow = make('div', head, 'tk-row');
  const nameInput = make('input', nameRow);
  nameInput.type = 'text';
  nameInput.dataset.testid = 'name';
  nameInput.setAttribute('aria-label', 'Tank name');
  nameInput.addEventListener('change', () => {
    model.update((d) => void (d.name = nameInput.value));
    refresh();
  });
  const undo = button(nameRow, 'undo', 'Undo', () => {
    model.undo();
    refresh();
  });
  const redo = button(nameRow, 'redo', 'Redo', () => {
    model.redo();
    refresh();
  });
  undo.className = redo.className = 'tk-narrow';
  const presetRow = make('div', head, 'tk-row');
  make('span', presetRow, 'tk-narrow', 'Start from');
  for (const p of PRESETS) {
    button(presetRow, `preset-${p.id}`, p.label, () => {
      model.load(p.make());
      refresh();
    });
  }

  // Save slots: pick one, then Save or Load.
  const slotRow = make('div', head, 'tk-row');
  make('span', slotRow, 'tk-narrow', 'Save slot');
  let slot = 0;
  let saved = listDesigns(opts.store);
  const slotButtons = Array.from({ length: SLOT_COUNT }, (_, i) => {
    const b = button(slotRow, `slot-${i}`, String(i + 1), () => {
      slot = i;
      refresh();
    });
    b.className = 'tk-slot';
    return b;
  });
  const slotActions = make('div', head, 'tk-row');
  const saveButton = button(slotActions, 'save-slot', 'Save', () => {
    if (saveDesign(slot, model.design, opts.store)) {
      saved = listDesigns(opts.store);
      notify(`Saved "${model.design.name}" in slot ${slot + 1}.`);
    } else {
      notify('Could not save: the browser is blocking or has filled its storage.');
    }
    refresh();
  });
  const loadButton = button(slotActions, 'load-slot', 'Load', () => {
    const d = loadDesign(slot, opts.store);
    saved = listDesigns(opts.store);
    if (d) {
      model.load(d);
      notify(`Loaded "${d.name}" from slot ${slot + 1}.`);
    } else {
      notify(`Slot ${slot + 1} is empty or its data is damaged.`);
    }
    refresh();
  });
  const slotStatus = make('span', slotActions, 'tk-note');
  slotStatus.dataset.testid = 'slot-status';
  slotStatus.style.margin = '0';

  const tabBar = make('div', panel, 'tk-tabs');
  const scroll = make('div', panel, 'tk-scroll');

  function slider(parent: HTMLElement, spec: SliderSpec): () => void {
    const label = make('label', parent, 'tk-slider');
    const text = make('span', label);
    make('span', text, '', spec.label);
    const output = make('output', text);
    const input = make('input', label);
    input.type = 'range';
    input.dataset.testid = `slider-${spec.id}`;
    [input.min, input.max] = spec.range.map(String);
    input.step = String(spec.step);
    // A whole slider gesture is one undo step. A focused slider also blurs when a drag starts
    // elsewhere, so it only ends a gesture it began.
    let sliding = false;
    input.addEventListener('input', () => {
      sliding = true;
      model.beginDrag();
      const value = Number(input.value);
      if (spec.apply) spec.apply(value);
      else model.update((d) => spec.set(d, value));
      refresh();
    });
    const end = (): void => {
      if (!sliding) return;
      sliding = false;
      model.endDrag();
      refresh();
    };
    for (const type of ['change', 'pointerup', 'blur']) input.addEventListener(type, end);
    return () => {
      const v = spec.get(model.design);
      if (spec.min) input.min = String(spec.min(model.design));
      if (spec.max) input.max = String(spec.max(model.design));
      input.value = String(v);
      input.disabled = spec.disabled?.(model.design) ?? false;
      output.textContent = spec.format(v, model.design);
    };
  }

  function choice<K extends 'wheelStyle' | 'sprocket'>(
    parent: HTMLElement,
    label: string,
    id: string,
    key: K,
    options: [Running[K], string][],
  ): () => void {
    make('div', parent, 'tk-label', label);
    const row = make('div', parent, 'tk-row');
    const buttons = options.map(([value, text]) => ({
      value,
      b: button(row, `${id}-${value}`, text, () => {
        model.update((d) => void (d.running[key] = value));
        refresh();
      }),
    }));
    return () => buttons.forEach(({ value, b }) => b.classList.toggle('on', model.design.running[key] === value));
  }

  const mm = (v: number): string => `${v} mm`;
  const metres = (v: number): string => `${v.toFixed(2)} m`;
  const all = (updates: (() => void)[]) => () => updates.forEach((u) => u());

  const mm1 = (v: number): string => `${v.toFixed(1)} mm`;

  /** A Cannon / Machine gun choice; `testid` may change with the design (set `select.dataset.testid` in the update). */
  function classSelect(parent: HTMLElement, label: string, choose: (cls: 'cannon' | 'mg') => void): { select: HTMLSelectElement; update(gun: Gun | undefined, testid: string): void } {
    const row = make('label', parent, 'tk-slider');
    make('span', row, '', label);
    const select = make('select', row);
    for (const [value, text] of [['cannon', 'Cannon'], ['mg', 'Machine gun']]) {
      const o = make('option', select, '', text);
      o.value = value;
    }
    select.addEventListener('change', () => {
      choose(select.value as 'cannon' | 'mg');
      refresh();
    });
    return {
      select,
      update(gun, testid) {
        select.dataset.testid = testid;
        select.value = gun && isMg(gun) ? 'mg' : 'cannon';
      },
    };
  }

  /** The derived numbers of a machine gun, in a sentence. */
  const mgNote = (g: Gun): string => {
    const spec = mgSpec(g);
    return `Machine gun: ${spec.rate.toFixed(1)} rounds/s · cannot penetrate armor, it strips open hatches, slits, optics, camouflage and tracks · weighs ${spec.mass.toFixed(1)} kg · fired with the F key`;
  };

  /** Class, caliber, barrel length and mantlet sliders for a gun, with its derived numbers underneath. */
  function gunControls(parent: HTMLElement, slot: UiGun): () => void {
    const gun = (d: Design) => (slot === 'turret' ? model.turretIn(d)! : d.casemate!).gun;
    const cls = classSelect(parent, slot === 'turret' ? 'Gun class' : 'Hull gun class', (c) => {
      if (slot === 'turret') {
        const id = model.selectedTurretId;
        if (id !== null) model.setTurretClass(id, c);
      } else model.setCasemateClass(c);
    });
    const cannon = make('div', parent);
    const mg = make('div', parent);
    make('div', cannon, 'tk-label', 'Gun type');
    const typeRow = make('div', cannon, 'tk-row');
    const types = (Object.keys(GUN_TYPES) as GunType[]).map((type) => ({
      type,
      b: button(typeRow, `${slot}-type-${type}`, GUN_TYPES[type].label, () => {
        const message = model.setGunType(slot, type);
        if (message) notify(message);
        refresh();
      }),
    }));
    const updates = [
      slider(cannon, {
        id: `${slot}-caliber`,
        label: 'Caliber (shell diameter)',
        range: LIMITS.caliber,
        min: (d) => gunRanges(gun(d).type).caliber[0],
        max: (d) => gunRanges(gun(d).type).caliber[1],
        step: 1,
        get: (d) => (isMg(gun(d)) ? LIMITS.caliber[0] : gun(d).caliber),
        set: (d, v) => void (gun(d).caliber = v),
        format: mm,
      }),
      slider(cannon, {
        id: `${slot}-length`,
        label: 'Barrel length',
        range: LIMITS.gunLength,
        min: (d) => gunRanges(gun(d).type).length[0],
        max: (d) => gunRanges(gun(d).type).length[1],
        step: 1,
        get: (d) => gun(d).length,
        set: (d, v) => void (gun(d).length = v),
        format: (v, d) => `${v} calibers, ${((v * gun(d).caliber) / 1000).toFixed(2)} m`,
      }),
      slider(cannon, {
        id: `${slot}-mantlet`,
        label: 'Mantlet (armor around the gun)',
        range: LIMITS.mantlet,
        step: 1,
        get: (d) => gun(d).mantlet,
        set: (d, v) => void (gun(d).mantlet = v),
        format: mm,
      }),
    ];
    const mgCaliber = slider(mg, {
      id: `${slot}-mg-caliber`,
      label: 'Machine gun caliber',
      range: LIMITS.mgCaliber,
      step: 0.1,
      get: (d) => (isMg(gun(d)) ? gun(d).caliber : LIMITS.mgCaliber[0]),
      set: (d, v) => void (gun(d).caliber = v),
      format: mm1,
    });
    const note = make('p', parent, 'tk-note');
    note.dataset.testid = `${slot}-gun-stats`;
    return () => {
      const g = gun(model.design);
      cls.update(g, slot === 'turret' ? `turret-class-${model.selectedTurretId}` : 'mg-class-casemate');
      cannon.hidden = isMg(g);
      mg.hidden = !isMg(g);
      if (isMg(g)) mgCaliber();
      else updates.forEach((u) => u());
      if (isMg(g)) {
        note.textContent = mgNote(g);
        return;
      }
      types.forEach(({ type, b }) => b.classList.toggle('on', g.type === type));
      const spec = gunSpec(g);
      note.textContent = `${GUN_TYPES[g.type ?? 'cannon']?.label ?? 'Cannon'} · Penetrates ${spec.penetration.toFixed(0)} mm of armor · reload ${spec.reload.toFixed(1)} s · shell speed ${spec.shellSpeed.toFixed(0)} m/s · gun weighs ${spec.mass.toFixed(0)} kg`;
    };
  }

  /** Sponsons: a side gun in a box on each side of the hull, with its own sliders. */
  function buildSponsons(body: HTMLElement): () => void {
    make('h3', body, '', 'Sponsons');
    make('p', body, 'tk-note', 'A gun in a box on the side of the hull, that sticks out past the track and swings 180 degrees, from straight ahead through sideways to straight astern. It fires with the hull gun button. One per side.');
    const sides = (['left', 'right'] as const).map((side) => {
      const name = side === 'left' ? 'Left' : 'Right';
      const section = make('div', body);
      const head = make('div', section, 'tk-row');
      const add = button(head, `sponson-add-${side}`, `Add ${side} sponson`, () => {
        if (!model.addSponson(side)) notify(`There is no room for a ${side} sponson on this hull.`);
        refresh();
      });
      const remove = button(head, `sponson-remove-${side}`, `Remove ${side} sponson`, () => {
        model.removeSponson(side);
        refresh();
      });
      const cls = classSelect(section, `${name} sponson class`, (c) => void model.setSponsonClass(side, c));
      const controls = make('div', section);
      const of = (d: Design) => sponsonsOf(d).find((s) => s.side === side);
      const one = (id: string, label: string, range: [number, number], step: number, get: (s: Sponson) => number, patch: (v: number) => Parameters<BuilderModel['setSponson']>[1], format: (v: number, s: Sponson) => string) =>
        slider(controls, {
          id: `sponson-${side}-${id}`,
          label: `${name} sponson: ${label}`,
          range,
          step,
          get: (d) => { const s = of(d); return s ? get(s) : range[0]; },
          set: () => {},
          apply: (v) => void model.setSponson(side, patch(v)),
          format: (v, d) => { const s = of(d); return s ? format(v, s) : ''; },
        });
      const cannonOnly: HTMLElement[] = [];
      const mgOnly: HTMLElement[] = [];
      const tagged = (list: HTMLElement[], u: () => void): (() => void) => {
        list.push(controls.lastElementChild as HTMLElement);
        return u;
      };
      const updates = [
        one('z', 'position along the hull', LIMITS.sponsonZ, 0.05, (s) => s.z, (v) => ({ z: v }), (v) => metres(v)),
        one('y', 'height', LIMITS.sponsonY, 0.05, (s) => s.y, (v) => ({ y: v }), (v) => metres(v)),
        one('bulge', 'bulge', LIMITS.sponsonBulge, 0.05, (s) => s.bulge, (v) => ({ bulge: v }), (v) => metres(v)),
        tagged(cannonOnly, one('caliber', 'caliber', LIMITS.caliber, 1, (s) => (isMg(s.gun) ? LIMITS.caliber[0] : s.gun.caliber), (v) => ({ gun: { caliber: v } }), (v) => mm(v))),
        tagged(cannonOnly, one('length', 'barrel length', LIMITS.gunLength, 1, (s) => s.gun.length, (v) => ({ gun: { length: v } }), (v, s) => `${v} calibers, ${((v * s.gun.caliber) / 1000).toFixed(2)} m`)),
        tagged(mgOnly, one('mg-caliber', 'machine gun caliber', LIMITS.mgCaliber, 0.1, (s) => (isMg(s.gun) ? s.gun.caliber : LIMITS.mgCaliber[0]), (v) => ({ gun: { caliber: v } }), (v) => mm1(v))),
        one('armor', 'armor', LIMITS.armor, 1, (s) => s.armor, (v) => ({ armor: v }), (v) => mm(v)),
      ];
      return () => {
        const s = of(model.design);
        add.hidden = s !== undefined;
        remove.hidden = s === undefined;
        cls.select.parentElement!.hidden = s === undefined;
        controls.hidden = s === undefined;
        if (!s) return;
        cls.update(s.gun, `mg-class-sponson-${side}`);
        cannonOnly.forEach((e) => (e.hidden = isMg(s.gun)));
        mgOnly.forEach((e) => (e.hidden = !isMg(s.gun)));
        updates.forEach((u) => u());
      };
    });
    return all(sides);
  }

  /** Machine guns: the bow gun in the hull front, with its caliber and height. */
  function buildBowGun(body: HTMLElement): () => void {
    make('h3', body, '', 'Machine guns');
    make('p', body, 'tk-note', 'Machine guns cannot penetrate armor. They strip open hatches, slits, optics, camouflage and tracks, and are fired with the F key from an MG ammo box (Internals tab). More can go on a sponson, a cupola, beside a turret gun, or in place of a turret gun.');
    const head = make('div', body, 'tk-row');
    const add = button(head, 'bow-add', 'Add a bow machine gun', () => {
      if (!model.addBowGun()) notify('There is no room for a bow machine gun on this hull.');
      refresh();
    });
    const remove = button(head, 'bow-remove', 'Remove the bow machine gun', () => {
      model.removeBowGun();
      refresh();
    });
    const controls = make('div', body);
    const updates = [
      slider(controls, {
        id: 'bow-caliber',
        label: 'Bow machine gun caliber',
        range: LIMITS.mgCaliber,
        step: 0.1,
        get: (d) => d.bowGun?.gun.caliber ?? LIMITS.mgCaliber[0],
        set: () => {},
        apply: (v) => void model.setBowGun({ gun: { caliber: v } }),
        format: mm1,
      }),
      slider(controls, {
        id: 'bow-y',
        label: 'Bow machine gun height on the front plate',
        range: LIMITS.hullY,
        step: 0.01,
        get: (d) => d.bowGun?.y ?? 0,
        set: () => {},
        apply: (v) => void model.setBowGun({ y: v }),
        format: metres,
      }),
    ];
    return () => {
      const on = model.design.bowGun !== undefined;
      add.hidden = on;
      remove.hidden = !on;
      controls.hidden = !on;
      if (on) updates.forEach((u) => u());
    };
  }

  /** Depth and width sliders for one body's cheeks. */
  function cheekControls(parent: HTMLElement, target: ShapeTarget, prefix: string): () => void {
    make('h3', parent, '', 'Cheeks (angled front corners)');
    const span = (d: Design, key: 'z' | 'w'): number => {
      const values = shapeOf(d, target)?.map((p) => p[key]) ?? [0];
      return key === 'w' ? Math.max(...values) : Math.max(...values) - Math.min(...values);
    };
    const one = (field: 'depth' | 'width', label: string): (() => void) =>
      slider(parent, {
        id: `${prefix}cheek-${field}`,
        label,
        range: field === 'depth' ? LIMITS.cheekDepth : LIMITS.cheekWidth,
        max: (d) => Math.round(span(d, field === 'depth' ? 'z' : 'w') * 1000) / 1000,
        step: 0.01,
        get: (d) => cheekOf(d, target)[field],
        set: () => {},
        apply: (v) => void model.setCheek(target, { [field]: v }),
        format: (v) => (v > 0 ? metres(v) : 'none'),
      });
    const updates = [one('depth', 'Cheek depth (how far back)'), one('width', 'Cheek width (in from the side)')];
    return all(updates);
  }

  /** One thickness slider per plate class of the hull or the turret. */
  function armorControls(parent: HTMLElement, prefix: string, of: (d: Design) => Armor, topLabel: string): (() => void)[] {
    const labels = { front: 'Front', cheek: 'Cheeks', side: 'Sides', rear: 'Rear', top: topLabel };
    return (['front', 'cheek', 'side', 'rear', 'top'] as const).map((face) =>
      slider(parent, {
        id: `${prefix}armor-${face}`,
        label: labels[face],
        range: LIMITS.armor,
        step: 1,
        get: (d) => plateThickness(of(d), face),
        set: (d, v) => void (of(d)[face] = v),
        format: (v, d) => (face === 'cheek' && of(d).cheek === undefined ? `${mm(v)} (as front)` : mm(v)),
      }),
    );
  }

  /** Internals tab: add parts, pick one from the list, and adjust it. */
  function buildInternalsTab(body: HTMLElement): () => void {
    const check = make('label', body, 'tk-check');
    const xray = make('input', check);
    xray.type = 'checkbox';
    xray.checked = true;
    xray.dataset.testid = 'xray';
    make('span', check, '', 'X-ray view: see through the armor and the wheels');
    xray.addEventListener('change', () => {
      xrayOn = xray.checked;
      refresh();
    });

    make('h3', body, '', 'Add a part');
    const addRow = make('div', body, 'tk-row');
    const add = (kind: Internal['kind'], label: string, testid: string): HTMLButtonElement =>
      button(addRow, testid, label, () => {
        const id = model.addInternal(kind, 'hull');
        if (id === null) notify(`There is no free spot for another ${KIND_NAME[kind].toLowerCase()} in the hull. Make room first.`);
        else ilink.selected = id;
        refresh();
      });
    add('engine', '+ Engine', 'add-engine');
    add('fuel', '+ Fuel tank', 'add-fuel');
    add('ammo', '+ Ammo rack', 'add-ammo');
    add('mgbox', '+ MG ammo box', 'mgbox-add');
    make('h3', body, '', 'Engine noise');
    const muffler = choiceRow(
      body,
      'muffler',
      (Object.keys(MUFFLER_SPECS) as Muffler[]).map((t): [Muffler, string] => [t, MUFFLER_SPECS[t].name]),
      () => model.design.muffler ?? 'none',
      (t) => void model.setMuffler(t),
    );
    const mufflerInfo = make('p', body, 'tk-note');
    mufflerInfo.dataset.testid = 'muffler-info';
    const pickRow = make('div', body, 'tk-choices');
    pickRow.dataset.testid = 'internals-turret-pick';
    let pickBuilt = '';
    const turretRow = make('div', body, 'tk-row');
    const turretAdd = button(turretRow, 'add-ammo-turret', '+ Ammo rack in the turret', () => {
      const id = model.addInternal('ammo', 'turret');
      if (id === null) notify(`There is no free spot in turret ${model.selectedTurretId}.`);
      else ilink.selected = id;
      refresh();
    });

    make('h3', body, '', 'Parts (click one, or click it in a view)');
    const list = make('div', body, 'tk-list');
    list.dataset.testid = 'internal-list';
    const details = make('div', body);
    details.dataset.testid = 'internal-details';
    let built = '';
    let detailUpdates: (() => void)[] = [];
    let info: HTMLElement | null = null;
    let problems: HTMLElement | null = null;

    const part = (d: Design): Internal | undefined => d.internals.find((i) => i.id === ilink.selected);

    function buildDetails(i: Internal): void {
      details.replaceChildren();
      const id = i.id;
      const mine = (d: Design): Internal => d.internals.find((x) => x.id === id)!;
      const field = (d: Design, key: string): number => (mine(d) as unknown as Record<string, number>)[key];
      const setField = (d: Design, key: string, v: number): void => void ((mine(d) as unknown as Record<string, number>)[key] = v);
      const num = (key: string, label: string, range: [number, number], step: number, unit: string, digits = 0) =>
        slider(details, {
          id: `internal-${key}`,
          label,
          range,
          step,
          get: (d) => field(d, key),
          set: (d, v) => setField(d, key, v),
          format: (v) => `${v.toFixed(digits)} ${unit}`.trim(),
        });
      make('h3', details, '', `${KIND_NAME[i.kind]} "${i.id}"${i.mount !== 'hull' ? (model.design.turrets.length > 1 ? ` (in turret ${i.mount})` : ' (in the turret)') : ''}`);
      if ((i.kind === 'ammo' || i.kind === 'mgbox') && model.design.turrets.length) {
        make('div', details, 'tk-label', 'Mounted in');
        const mountRow = make('div', details, 'tk-choices');
        for (const where of ['hull', ...model.design.turrets.map((t) => t.id)]) {
          const b = button(mountRow, `internal-mount-${where}`, where === 'hull' ? 'Hull' : `Turret ${where}`, () => {
            if (!model.setInternalMount(id, where)) notify('There is no free spot for it there.');
            else if (where !== 'hull') model.selectTurret(where);
            refresh();
          });
          b.classList.toggle('on', where === i.mount);
        }
      }
      detailUpdates = [];
      if (i.kind === 'engine') {
        detailUpdates.push(num('cylinders', 'Cylinders', LIMITS.cylinders, 1, ''));
        detailUpdates.push(num('bore', 'Bore (cylinder width)', LIMITS.bore, 1, 'mm'));
        detailUpdates.push(num('stroke', 'Stroke (piston travel)', LIMITS.stroke, 1, 'mm'));
      } else if (i.kind === 'fuel') {
        detailUpdates.push(num('length', 'Tank length', LIMITS.fuelLength, 0.05, 'm', 2));
        detailUpdates.push(num('radius', 'Tank radius', LIMITS.fuelRadius, 0.01, 'm', 2));
      } else if (i.kind === 'mgbox') {
        detailUpdates.push(
          slider(details, {
            id: 'internal-mg-rounds',
            label: 'Rounds',
            range: LIMITS.mgRounds,
            step: 50,
            get: (d) => field(d, 'rounds'),
            set: () => {},
            apply: (v) => void model.setMgBoxRounds(id, v),
            format: (v) => `${v.toFixed(0)}`,
          }),
        );
      } else {
        detailUpdates.push(num('rounds', 'Rounds', LIMITS.rounds, 1, ''));
      }
      info = make('p', details, 'tk-note');
      info.dataset.testid = 'internal-info';
      problems = make('p', details, 'tk-note warn');
      problems.dataset.testid = 'internal-problems';

      make('h3', details, '', 'Position (centre, metres)');
      const turret = i.mount !== 'hull';
      const ranges: [number, number][] = turret
        ? [[-LIMITS.turretW[1], LIMITS.turretW[1]], [0, LIMITS.turretY[1]], LIMITS.turretZ]
        : [[-LIMITS.hullW[1], LIMITS.hullW[1]], LIMITS.hullY, LIMITS.hullZ];
      (['x', 'y', 'z'] as const).forEach((axis, k) => {
        detailUpdates.push(
          slider(details, {
            id: `internal-${axis}`,
            label: { x: 'Left (+) / right (-)', y: 'Height', z: 'Along the hull (front is +)' }[axis],
            range: ranges[k],
            step: 0.05,
            get: (d) => mine(d).pos[k],
            set: (d, v) => void (mine(d).pos[k] = v),
            format: metres,
          }),
        );
      });
      const row = make('div', details, 'tk-row');
      button(row, 'rotate-internal', 'Turn 90°', () => {
        model.rotateInternal(id);
        refresh();
      });
      button(row, 'remove-internal', 'Remove', () => {
        model.removeInternal(id);
        ilink.selected = null;
        refresh();
      });
    }

    return () => {
      const d = model.design;
      muffler();
      mufflerInfo.textContent = describeMuffler(d.muffler ?? 'none');
      turretAdd.hidden = !turretsOf(d)[0];
      turretRow.hidden = !turretsOf(d)[0];
      turretAdd.textContent = d.turrets.length > 1 ? `+ Ammo rack in turret ${model.selectedTurretId}` : '+ Ammo rack in the turret';
      const pickKey = d.turrets.map((t) => t.id).join();
      if (pickKey !== pickBuilt) {
        pickBuilt = pickKey;
        pickRow.replaceChildren();
        if (d.turrets.length > 1) {
          for (const t of d.turrets) {
            button(pickRow, `internals-turret-${t.id}`, `Turret ${t.id}`, () => {
              model.selectTurret(t.id);
              refresh();
            });
          }
        }
      }
      pickRow.hidden = d.turrets.length < 2;
      [...pickRow.children].forEach((c, i) => c.classList.toggle('on', d.turrets[i]?.id === model.selectedTurretId));
      xray.checked = xrayOn;
      if (!part(d)) ilink.selected = d.internals[0]?.id ?? null;
      const errors = model.errors();
      const fault = (id: string): string[] => errors.filter((e) => e.includes(`"${id}"`));

      list.replaceChildren();
      if (!d.internals.length) make('p', list, 'tk-note', 'No parts yet. A tank needs an engine, a fuel tank and an ammo rack.');
      for (const i of d.internals) {
        const b = button(list, `internal-${i.id}`, `${KIND_NAME[i.kind]} "${i.id}"`, () => {
          ilink.selected = i.id;
          refresh();
        });
        b.classList.toggle('on', i.id === ilink.selected);
        b.classList.toggle('bad', fault(i.id).length > 0);
        make('span', b, '', i.mount !== 'hull' ? (d.turrets.length > 1 ? `turret ${i.mount}` : 'turret') : fault(i.id).length ? 'does not fit' : '');
      }

      const sel = part(d);
      const key = sel ? `${sel.id}:${sel.kind}:${sel.mount}:${d.turrets.length}` : '';
      if (key !== built) {
        built = key;
        details.replaceChildren();
        info = problems = null;
        detailUpdates = [];
        if (sel) buildDetails(sel);
      }
      if (!sel) return;
      detailUpdates.forEach((u) => u());
      if (info) {
        info.textContent =
          sel.kind === 'engine'
            ? `${engineSpec(sel).power.toFixed(0)} kW · ${engineSpec(sel).litres.toFixed(1)} L · burns ${engineSpec(sel).burn.toFixed(2)} L/s flat out · weighs ${engineSpec(sel).mass.toFixed(0)} kg`
            : sel.kind === 'fuel'
              ? `Holds ${fuelSpec(sel).litres.toFixed(0)} L · weighs ${fuelSpec(sel).mass.toFixed(0)} kg`
              : sel.kind === 'mgbox'
                ? `${sel.rounds} machine gun rounds, fed to every machine gun on the tank · weighs ${mgBoxSpec(sel).mass.toFixed(0)} kg`
                : `${sel.rounds} rounds for the biggest gun (${maxCaliber(d)} mm) · weighs ${ammoSpec(sel, maxCaliber(d)).mass.toFixed(0)} kg`;
      }
      if (problems) problems.textContent = fault(sel.id).join(' ');
    };
  }

  /** A pintle machine gun on the commander's cupola: a toggle and its caliber. Returns an update given the cupola's id. */
  function buildCupolaMg(parent: HTMLElement): (partId: string) => void {
    const box = make('div', parent);
    make('h3', box, '', 'Cupola machine gun');
    make('p', box, 'tk-note', 'A pintle gun that turns right round, fired with the F key. It needs an MG ammo box (Internals tab).');
    let id = '';
    const toggle = button(box, 'cupola-mg', '', () => {
      const has = (model.design.parts.find((p) => p.id === id) as { mg?: unknown } | undefined)?.mg !== undefined;
      if (has) model.removeCupolaMg(id);
      else model.addCupolaMg(id);
      refresh();
    });
    const caliber = slider(box, {
      id: 'cupola-mg-caliber',
      label: 'Cupola machine gun caliber',
      range: LIMITS.mgCaliber,
      step: 0.1,
      get: (d) => (d.parts.find((p) => p.id === id) as { mg?: Gun } | undefined)?.mg?.caliber ?? LIMITS.mgCaliber[0],
      set: () => {},
      apply: (v) => void model.setCupolaMg(id, { caliber: v }),
      format: mm1,
    });
    const sliderRow = box.lastElementChild as HTMLElement;
    return (partId) => {
      id = partId;
      const mg = (model.design.parts.find((p) => p.id === id) as { mg?: Gun } | undefined)?.mg;
      toggle.dataset.testid = `cupola-mg-${id}`;
      toggle.textContent = mg ? 'Remove cupola machine gun' : 'Add a cupola machine gun';
      toggle.classList.toggle('on', mg !== undefined);
      sliderRow.hidden = !mg;
      if (mg) caliber();
    };
  }

  /** Optics tab: a type for each viewport, cupola and sight, with its size and trade-offs. */
  function buildOpticsTab(body: HTMLElement): () => void {
    make('p', body, 'tk-note', 'What the crew sees through. Enemies are only spotted through these, and they can be shot off. Drag them on the 3D tank to move them over the armor.');
    const check = make('label', body, 'tk-check');
    const preview = make('input', check);
    preview.type = 'checkbox';
    preview.dataset.testid = 'optics-open';
    make('span', check, '', 'Show hatches, visors and shutters open');
    preview.addEventListener('change', () => {
      previewOpen = preview.checked;
      showOpen();
      edit.refresh();
      dirty = true;
    });

    return all(
      PART_SLOTS.map(({ slot, label, specs }) => {
        const section = make('div', body);
        section.dataset.testid = `optics-${slot}`;
        const heading = make('h3', section, '', label);
        // Which turret's sight this is, when the tank has several.
        const whose = make('div', section, 'tk-choices');
        whose.dataset.testid = 'optics-turret-pick';
        let whoseKey = '';
        const row = make('div', section, 'tk-choices');
        const options: [Part['type'] | null, string][] = [
          ...(slot === 'driver' ? [] : [[null, 'None'] as [null, string]]),
          ...Object.entries(specs).map(([type, spec]): [Part['type'], string] => [type as Part['type'], spec.name]),
        ];
        const buttons = options.map(([type, name]) => ({
          type,
          b: button(row, `part-${slot}-${type ?? 'none'}`, name, () => {
            model.setPart(slot, type);
            selectedPart = model.partFor(slot)?.id ?? null;
            refresh();
          }),
        }));
        const fitted = make('div', section);
        const size = slider(fitted, {
          id: `optics-${slot}-scale`,
          label: 'Size (bigger sees further, weighs more)',
          range: LIMITS.partScale,
          step: 0.05,
          get: (d) => partIn(d, slot, model.selectedTurretId)!.scale,
          set: () => {},
          apply: (v) => void model.setPartScale(slot, v),
          format: (v) => `${Math.round(v * 100)} %`,
        });
        const zoom =
          slot === 'turret' || slot === 'casemate'
            ? slider(fitted, {
                id: `optics-${slot}-magnification`,
                label: 'Magnification (further, but narrower)',
                range: LIMITS.magnification,
                step: 0.5,
                get: (d) => (partIn(d, slot, model.selectedTurretId) as Extract<Part, { kind: 'sight' }>).magnification,
                set: () => {},
                apply: (v) => void model.setMagnification(slot, v),
                format: (v) => `${v}x`,
              })
            : null;
        const zoomRow = zoom ? (fitted.lastElementChild as HTMLElement) : null;
        const cupolaMg = slot === 'cupola' ? buildCupolaMg(fitted) : null;
        const info = make('div', fitted);
        info.dataset.testid = `optics-${slot}-info`;
        return () => {
          const d = model.design;
          preview.checked = previewOpen;
          section.hidden = (slot === 'turret' && !turretsOf(d)[0]) || (slot === 'casemate' && !d.casemate);
          if (section.hidden) return;
          if (slot === 'turret') {
            const many = d.turrets.length > 1;
            heading.textContent = many ? `${label} (turret ${model.selectedTurretId})` : label;
            const key = d.turrets.map((t) => t.id).join();
            if (key !== whoseKey) {
              whoseKey = key;
              whose.replaceChildren();
              if (many) {
                for (const t of d.turrets) {
                  button(whose, `optics-turret-${t.id}`, `Turret ${t.id}`, () => {
                    model.selectTurret(t.id);
                    selectedPart = model.partFor('turret')?.id ?? null;
                    refresh();
                  });
                }
              }
            }
            whose.hidden = !many;
            [...whose.children].forEach((c, i) => c.classList.toggle('on', d.turrets[i]?.id === model.selectedTurretId));
          } else {
            whose.hidden = true;
          }
          const part = partIn(d, slot, model.selectedTurretId);
          for (const { type, b } of buttons) b.classList.toggle('on', (part?.type ?? null) === type);
          fitted.hidden = !part;
          if (!part) return;
          size();
          const magnifies = part.kind === 'sight' && part.type === 'telescopic';
          if (zoomRow) zoomRow.hidden = !magnifies;
          if (magnifies) zoom!();
          cupolaMg?.(part.id);
          info.replaceChildren();
          for (const line of describePart(part)) make('p', info, 'tk-note', line);
          const taken = describeObstruction(part, d);
          if (taken) make('p', info, 'tk-note warn', `View obstructed: ${taken}. See the Camouflage tab.`);
        };
      }),
    );
  }

  /** Camouflage tab: paint, foliage, nets and smoke launchers. */
  function buildCamoTab(body: HTMLElement): () => void {
    const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
    const choices = <T extends string>(testid: string, options: [T, string][], current: () => T, choose: (v: T) => void): (() => void) => choiceRow(body, testid, options, current, choose);

    make('p', body, 'tk-note', 'What makes a still tank harder to spot, for your crew and the enemy\'s alike: a pattern in colours that match the ground, nets, foliage and bushes. A small, low shape adds a little.');

    make('h3', body, '', 'Paint (free)');
    const pattern = choices(
      'paint-pattern',
      Object.entries(PATTERN_NAMES) as [PaintPattern, string][],
      () => model.design.paint.pattern,
      (p) => void model.setPattern(p),
    );
    const patternInfo = make('p', body, 'tk-note');
    patternInfo.dataset.testid = 'paint-pattern-info';
    make('div', body, 'tk-label', 'Ready colours');
    const presetRow = make('div', body, 'tk-choices');
    const presets = PAINT_PRESETS.map((p) => {
      const b = button(presetRow, `paint-preset-${p.id}`, `${p.label} `, () => {
        // A solid paint takes all three, ready for when a pattern is picked.
        const { pattern, colors } = model.design.paint;
        model.setPaintColors(p.colors.slice(0, pattern === 'solid' ? MAX_PAINT_COLORS : colors.length));
        refresh();
      });
      b.style.flexBasis = '45%';
      for (const c of p.colors) make('span', b, 'tk-swatch').style.background = hex(c);
      return { p, b };
    });
    const colourRow = make('div', body, 'tk-colours');
    const pickers = Array.from({ length: MAX_PAINT_COLORS }, (_, i) => {
      const label = make('label', colourRow, '', ['Base', 'Second', 'Third'][i]);
      const input = make('input', label);
      input.type = 'color';
      input.dataset.testid = `paint-color-${i}`;
      // Picking in the colour dialog is one undo step.
      let picking = false;
      input.addEventListener('input', () => {
        picking = true;
        model.beginDrag();
        model.setPaintColor(i, parseInt(input.value.slice(1), 16));
        refresh();
      });
      const end = (): void => {
        if (!picking) return;
        picking = false;
        model.endDrag();
        refresh();
      };
      for (const type of ['change', 'blur']) input.addEventListener(type, end);
      return { label, input };
    });
    const third = button(colourRow, 'paint-third', '', () => {
      if (!model.removePaintColor()) model.setPaintColor(2, PAINT_PRESETS[0].colors[2]);
      refresh();
    });
    const scale = slider(body, {
      id: 'paint-scale',
      label: 'Pattern size',
      range: LIMITS.paintScale,
      step: 0.1,
      get: (d) => d.paint.scale,
      set: () => {},
      apply: (v) => void model.setPaintScale(v),
      format: (v) => `${Math.round(v * 100)} %`,
    });
    const scaleRow = body.lastElementChild as HTMLElement;

    make('h3', body, '', 'Foliage');
    make('p', body, 'tk-note', 'Bunches of branches break up the outline. Drag them over the armor on the 3D tank. Hits can knock them off, and one over a viewport or sight narrows its view.');
    const add = button(body, 'foliage-add', '+ Add a bunch', () => {
      const id = model.addFoliage();
      if (id === null) notify('There is no room for another bunch.');
      else selectedBunch = id;
      refresh();
    });
    add.style.marginBottom = '6px';
    const list = make('div', body, 'tk-list');
    list.dataset.testid = 'foliage-list';
    const bunch = make('div', body);
    const size = slider(bunch, {
      id: 'foliage-scale',
      label: 'Size of the chosen bunch',
      range: LIMITS.foliageScale,
      step: 0.05,
      get: (d) => d.foliage.find((f) => f.id === selectedBunch)?.scale ?? 1,
      set: () => {},
      apply: (v) => void (selectedBunch && model.setFoliageScale(selectedBunch, v)),
      format: (v) => `${Math.round(v * 100)} %`,
    });
    button(bunch, 'foliage-remove', 'Remove this bunch', () => {
      if (selectedBunch) model.removeFoliage(selectedBunch);
      selectedBunch = null;
      refresh();
    });
    const foliageInfo = make('p', body, 'tk-note');
    foliageInfo.dataset.testid = 'foliage-info';

    make('h3', body, '', 'Camouflage nets');
    make('p', body, 'tk-note', 'A net hung with scraps hides the shape of what it covers. Hits can tear it off.');
    const netNames: [NetCover, string][] = [['none', 'None'], ['hull', 'Hull'], ['turret', 'Turret'], ['both', 'Both']];
    const nets = choices('nets', netNames, () => model.design.nets, (n) => void model.setNets(n));
    const netButtons = body.lastElementChild!.querySelectorAll('button');
    const netInfo = make('p', body, 'tk-note');
    netInfo.dataset.testid = 'nets-info';
    const obstructed = make('p', body, 'tk-note warn');
    obstructed.dataset.testid = 'obstruction-warning';

    make('h3', body, '', 'Smoke launchers');
    make('p', body, 'tk-note', 'Press G in a fight to lay a smoke cloud. It blocks sight for about 15 seconds, not shells.');
    const smoke = choices(
      'smoke',
      (Object.keys(SMOKE_SPECS) as SmokeType[]).map((t): [SmokeType, string] => [t, t === 'none' ? 'None' : SMOKE_SPECS[t].name.replace(' launchers', '')]),
      () => model.design.smoke,
      (t) => void model.setSmoke(t),
    );
    const smokeInfo = make('p', body, 'tk-note');
    smokeInfo.dataset.testid = 'smoke-info';

    make('h3', body, '', 'Mud and dust');
    const mud = gearToggle(body, 'mud', 'Coat the tank in mud and dust', describeMud(), () => !!model.design.mud, (on) => void model.setMud(on));

    make('h3', body, '', 'Blanket');
    const blanket = gearToggle(body, 'blanket', 'Carry a camouflage blanket', describeBlanket(), () => !!model.design.blanket, (on) => void model.setBlanket(on));

    make('h3', body, '', 'Decoys');
    make('p', body, 'tk-note', 'Press X in a fight to drop a dummy tank ahead of you. Enemies that can see it come to investigate it instead of you; it is not a target and does not last long.');
    const decoy = choices(
      'decoy',
      (Object.keys(DECOY_SPECS) as DecoyType[]).map((t): [DecoyType, string] => [t, DECOY_SPECS[t].name]),
      () => model.design.decoy ?? 'none',
      (t) => void model.setDecoy(t),
    );
    const decoyInfo = make('p', body, 'tk-note');
    decoyInfo.dataset.testid = 'decoy-info';

    make('h3', body, '', 'Unditching beam');
    make('p', body, 'tk-note', `A log on the roof that gets a bogged tank out in half the time (${BEAM.mass} kg, ${BEAM.cost} credits). A hit on the hull knocks it off.`);
    const beamCheck = make('label', body, 'tk-check');
    const beamBox = make('input', beamCheck);
    beamBox.type = 'checkbox';
    beamBox.dataset.testid = 'beam';
    make('span', beamCheck, '', 'Carry an unditching beam');
    beamBox.addEventListener('change', () => {
      model.setBeam(beamBox.checked);
      refresh();
    });

    return () => {
      beamBox.checked = !!model.design.beam;
      const d = model.design;
      mud();
      blanket();
      decoy();
      decoyInfo.textContent = describeDecoy(d.decoy ?? 'none');
      patternInfo.textContent = describePaintPattern(d.paint.pattern);
      patternInfo.hidden = !patternInfo.textContent;
      const { colors } = d.paint;
      const solid = d.paint.pattern === 'solid';
      pattern();
      for (const { p, b } of presets) b.classList.toggle('on', colors.every((c, i) => (solid && i > 0) || c === p.colors[i]));
      pickers.forEach(({ label, input }, i) => {
        label.hidden = i >= (solid ? 1 : colors.length);
        input.value = hex(colors[i] ?? colors[0]);
      });
      third.hidden = solid;
      third.textContent = colors.length < MAX_PAINT_COLORS ? '+ Third colour' : 'Two colours only';
      scale();
      scaleRow.hidden = solid;

      if (!d.foliage.some((f) => f.id === selectedBunch)) selectedBunch = d.foliage[d.foliage.length - 1]?.id ?? null;
      add.disabled = d.foliage.length >= MAX_FOLIAGE;
      list.replaceChildren();
      d.foliage.forEach((f, i) => {
        const b = button(list, `foliage-${f.id}`, `Bunch ${i + 1}`, () => {
          selectedBunch = f.id;
          refresh();
          edit.refresh();
        });
        b.classList.toggle('on', f.id === selectedBunch);
        make('span', b, '', plateName(f.mount));
      });
      bunch.hidden = !selectedBunch;
      if (selectedBunch) size();
      foliageInfo.textContent = describeFoliage(d.foliage);

      nets();
      netButtons.forEach((b, i) => (b.disabled = !turretsOf(d)[0] && netParts(netNames[i][0]).includes('turret')));
      netInfo.textContent = describeNets(d.nets);
      obstructed.textContent = describeObstructions(d);
      obstructed.hidden = !obstructed.textContent;
      smoke();
      smokeInfo.textContent = describeSmoke(d.smoke);
    };
  }

  const tabs: Tab[] = [
    {
      id: 'hull',
      label: 'Hull',
      target: 'hull',
      cheeks: true,
      build(body) {
        make('h3', body, '', 'Shape');
        const width = slider(body, {
          id: 'hull-width',
          label: 'Overall width',
          range: [2 * LIMITS.hullW[0], 2 * LIMITS.hullW[1]],
          step: 0.05,
          get: (d) => 2 * Math.max(...d.hull.shape.map((p) => p.w)),
          set: (d, v) => {
            const k = v / (2 * Math.max(...d.hull.shape.map((p) => p.w)));
            for (const p of d.hull.shape) p.w = clampTo(p.w * k, 'hullW');
          },
          format: metres,
        });
        const cheeks = cheekControls(body, 'hull', '');
        make('h3', body, '', 'Armor plate thickness');
        const armor = armorControls(body, '', (d) => d.hull.armor, 'Top and bottom');
        return all([width, cheeks, ...armor]);
      },
    },
    {
      id: 'upper',
      label: 'Superstructure',
      target: 'upper',
      cheeks: true,
      build(body) {
        make('h3', body, '', 'Raised block on top of the hull');
        const hint = make('p', body, '', 'A second shape that sits on the lower hull. Drag its edges in the 3D view or its points below. It uses the hull armor.');
        hint.style.color = '#9fb0c0';
        const toggle = button(body, 'toggle-upper', '', () => {
          model.setUpper(!model.design.hull.upper);
          refresh();
        });
        const section = make('div', body);
        const cheeks = cheekControls(section, 'upper', 'upper-');
        make('p', section, 'tk-note', 'The cheek plates use the hull cheek armor thickness.');
        return () => {
          const on = model.design.hull.upper !== null;
          toggle.textContent = on ? 'Remove superstructure' : 'Add superstructure';
          toggle.classList.toggle('on', on);
          section.hidden = !on;
          if (on) cheeks();
        };
      },
    },
    {
      id: 'running',
      label: 'Running gear',
      target: 'hull',
      build(body) {
        make('h3', body, '', 'Wheels and tracks');
        make('div', body, 'tk-label', 'Tracks');
        const styleRow = make('div', body, 'tk-row');
        const styleButtons = (['wheels', 'wrap'] as const).map((value) => ({
          value,
          b: button(styleRow, `track-style-${value}`, value === 'wheels' ? 'Wheels' : 'Wrap', () => {
            model.setRunningStyle(value);
            refresh();
          }),
        }));
        const noWheels = (d: Design): boolean => !wheelControlsActive(d.running);
        const skirts = gearToggle(body, 'skirts', 'Track skirts', describeSkirts(), () => !!model.design.skirts, (on) => void model.setSkirts(on));
        return all([
          skirts,
          () => styleButtons.forEach(({ value, b }) => b.classList.toggle('on', (value === 'wrap') === !wheelControlsActive(model.design.running))),
          slider(body, {
            id: 'wheel-count',
            label: 'Road wheels per side',
            range: LIMITS.wheelCount,
            step: 1,
            get: (d) => d.running.wheelCount,
            set: (d, v) => void (d.running.wheelCount = v),
            disabled: noWheels,
            format: String,
          }),
          slider(body, {
            id: 'wheel-radius',
            label: 'Wheel radius',
            range: LIMITS.wheelRadius,
            step: 0.01,
            get: (d) => d.running.wheelRadius,
            set: (d, v) => void (d.running.wheelRadius = v),
            disabled: noWheels,
            format: metres,
          }),
          slider(body, {
            id: 'track-width',
            label: 'Track width (grip against weight)',
            range: LIMITS.trackWidth,
            step: 0.01,
            get: (d) => d.running.trackWidth,
            set: (d, v) => void (d.running.trackWidth = v),
            format: metres,
          }),
          choice(body, 'Wheel style', 'wheel-style', 'wheelStyle', [
            ['large', 'Large'],
            ['bogie', 'Bogie'],
            ['interleaved', 'Interleaved'],
          ]),
          choice(body, 'Drive sprocket', 'sprocket', 'sprocket', [
            ['front', 'Front'],
            ['rear', 'Rear'],
          ]),
        ]);
      },
    },
    {
      id: 'turret',
      label: 'Turret',
      target: 'turret',
      cheeks: true,
      build(body) {
        const toggle = button(body, 'toggle-turret', 'Add a turret', () => {
          model.setTurret(true);
          refresh();
        });
        const section = make('div', body);
        make('h3', section, '', 'Turrets');
        const list = make('div', section, 'tk-choices');
        list.dataset.testid = 'turret-list';
        const listRow = make('div', section, 'tk-row');
        const addTurret = button(listRow, 'turret-add', '+ Add turret', () => {
          // A new turret stands on the hull, or on the selected one when the deck is full.
          const id = model.addTurret(null) ?? model.addTurret(model.selectedTurretId);
          if (id === null) notify('There is no room for another turret.');
          refresh();
        });
        const removeTurret = button(listRow, 'turret-remove', 'Remove selected turret', () => {
          const id = model.selectedTurretId;
          const message = id === null ? null : model.removeTurret(id);
          if (message) notify(message);
          refresh();
        });
        const mountedNote = make('div', section, 'tk-label', 'Mounted on');
        const mountedRow = make('div', section, 'tk-choices');
        mountedRow.dataset.testid = 'turret-parent';
        let listKey = '';
        let parentKey = '';
        make('p', section, 'tk-note', 'Each turret turns on a ring on the hull deck, or on the roof of another turret. Drag its points in the views below, or its barrel in the 3D view. Ammo racks can be placed inside it on the Internals tab.');
        make('h3', section, '', 'Ring');
        const place = (change: { x?: number; z?: number; yaw?: number }): void => {
          const message = model.placeTurret(change);
          if (message) notify(message);
        };
        const ring = [
          slider(section, {
            id: 'turret-x',
            label: 'Position X (m, sideways)',
            range: LIMITS.turretX,
            step: 0.05,
            get: (d) => model.turretIn(d)!.ringX,
            set: (d, v) => void (model.turretIn(d)!.ringX = v),
            apply: (v) => place({ x: v }),
            format: metres,
          }),
          slider(section, {
            id: 'turret-heading',
            label: 'Heading (deg, 0 forward, 180 rear)',
            range: [-180, 180],
            step: 1,
            get: (d) => headingDegrees(model.turretIn(d)!.mountYaw),
            set: (d, v) => void (model.turretIn(d)!.mountYaw = headingFromDegrees(v)),
            apply: (v) => place({ yaw: headingFromDegrees(v) }),
            format: (v) => `${v}°`,
          }),
          slider(section, {
            id: 'turret-ring-z',
            label: 'Ring position along the hull',
            range: LIMITS.turretZ,
            step: 0.05,
            get: (d) => model.turretIn(d)!.ringZ,
            set: (d, v) => void (model.turretIn(d)!.ringZ = v),
            apply: (v) => place({ z: v }),
            format: metres,
          }),
          slider(section, {
            id: 'turret-ring-radius',
            label: 'Ring radius',
            range: LIMITS.ringRadius,
            step: 0.01,
            get: (d) => model.turretIn(d)!.ringRadius,
            set: (d, v) => void (model.turretIn(d)!.ringRadius = v),
            format: metres,
          }),
        ];
        const cheeks = cheekControls(section, 'turret', 'turret-');
        make('h3', section, '', 'Gun');
        const gun = gunControls(section, 'turret');
        const height = slider(section, {
          id: 'turret-gun-y',
          label: 'Gun height above the turret base',
          range: [0, LIMITS.turretY[1]],
          step: 0.01,
          get: (d) => model.turretIn(d)!.gunY,
          set: (d, v) => void (model.turretIn(d)!.gunY = v),
          format: metres,
        });
        make('h3', section, '', 'Turret armor plate thickness');
        const armor = armorControls(section, 'turret-', (d) => model.turretIn(d)!.armor, 'Top');
        make('h3', section, '', 'Coaxial machine gun');
        make('p', section, 'tk-note', 'A machine gun beside the main gun that aims wherever it does, fired with the F key.');
        const coaxToggle = button(section, 'coax', '', () => {
          const id = model.selectedTurretId;
          if (id !== null) model.setCoax(id, model.turretIn()?.coax === undefined);
          refresh();
        });
        const coaxCaliber = slider(section, {
          id: 'coax-caliber',
          label: 'Coaxial machine gun caliber',
          range: LIMITS.mgCaliber,
          step: 0.1,
          get: (d) => model.turretIn(d)?.coax?.caliber ?? LIMITS.mgCaliber[0],
          set: () => {},
          apply: (v) => void (model.selectedTurretId !== null && model.setCoaxCaliber(model.selectedTurretId, v)),
          format: mm1,
        });
        const coaxCaliberRow = section.lastElementChild as HTMLElement;
        const updates = [...ring, cheeks, gun, height, ...armor];
        return () => {
          const d = model.design;
          const on = d.turrets.length > 0;
          toggle.hidden = on;
          section.hidden = !on;
          if (!on) return;
          const selected = model.selectedTurretId;
          const key = d.turrets.map((t) => t.id).join() + `|${selected}`;
          if (key !== listKey) {
            listKey = key;
            list.replaceChildren();
            for (const t of d.turrets) {
              const b = button(list, `turret-select-${t.id}`, `Turret ${t.id}`, () => {
                model.selectTurret(t.id);
                refresh();
              });
              b.classList.toggle('on', t.id === selected);
            }
          }
          addTurret.disabled = d.turrets.length >= MAX_TURRETS;
          addTurret.title = addTurret.disabled ? `A tank can have at most ${MAX_TURRETS} turrets.` : '';
          const current = model.turretIn(d)!;
          // Anything but the turret itself and the turrets standing on it.
          const options: [string | null, string][] = [
            [null, 'Hull'],
            ...d.turrets.filter((t) => t.id !== current.id && !parentChain(d, t.id).some((a) => a.id === current.id)).map((t): [string, string] => [t.id, `Turret ${t.id}`]),
          ];
          const pkey = `${current.id}|${options.map((o) => o[0]).join()}`;
          if (pkey !== parentKey) {
            parentKey = pkey;
            mountedRow.replaceChildren();
            for (const [id, label] of options) {
              button(mountedRow, `turret-parent-${id ?? 'hull'}`, label, () => {
                if (!model.setTurretParent(current.id, id)) notify(`Turret ${current.id} does not fit there. Move its ring or shrink it first.`);
                refresh();
              });
            }
          }
          mountedNote.hidden = options.length < 2;
          mountedRow.hidden = options.length < 2;
          [...mountedRow.children].forEach((c, i) => c.classList.toggle('on', options[i]?.[0] === current.parent));
          [...list.children].forEach((c, i) => c.classList.toggle('on', d.turrets[i]?.id === selected));
          updates.forEach((u) => u());
          const coax = current.coax;
          coaxToggle.dataset.testid = `coax-${current.id}`;
          coaxToggle.textContent = coax ? 'Remove coaxial machine gun' : 'Add a coaxial machine gun';
          coaxToggle.classList.toggle('on', coax !== undefined);
          coaxCaliberRow.hidden = !coax;
          if (coax) coaxCaliber();
        };
      },
    },
    {
      id: 'casemate',
      label: 'Hull gun',
      target: 'hull',
      build(body) {
        const toggle = button(body, 'toggle-casemate', '', () => {
          model.setCasemate(!model.design.casemate);
          refresh();
        });
        const section = make('div', body);
        make('p', section, 'tk-note', 'A gun fixed in the front plate. It can only swing a few degrees, so the whole tank turns to aim it.');
        make('h3', section, '', 'Gun');
        const gun = gunControls(section, 'casemate');
        const height = slider(section, {
          id: 'casemate-y',
          label: 'Mounting height on the front plate',
          range: LIMITS.hullY,
          step: 0.01,
          get: (d) => d.casemate!.y,
          set: (d, v) => void (d.casemate!.y = v),
          format: metres,
        });
        const sponsons = buildSponsons(body);
        const bow = buildBowGun(body);
        make('h3', body, '', 'Muzzle gear (every gun on the tank)');
        make('p', body, 'tk-note', 'These fit the whole tank: the hull gun, the turret guns and the machine guns all get them.');
        const flash = gearToggle(body, 'flash-hider', 'Flash hider', describeFlashHider(), () => !!model.design.flashHider, (on) => void model.setFlashHider(on));
        const silencer = gearToggle(body, 'silencer', 'Silencer', describeSilencer(), () => !!model.design.silencer, (on) => void model.setSilencer(on));
        return () => {
          flash();
          silencer();
          const on = model.design.casemate !== null;
          toggle.textContent = on ? 'Remove hull gun' : 'Add a hull gun';
          toggle.classList.toggle('on', on);
          section.hidden = !on;
          if (on) [gun, height].forEach((u) => u());
          sponsons();
          bow();
        };
      },
    },
    { id: 'optics', label: 'Optics', target: 'hull', build: buildOpticsTab },
    { id: 'camo', label: 'Camouflage', target: 'hull', build: buildCamoTab },
    {
      id: 'internals',
      label: 'Internals',
      target: 'hull',
      internals: true,
      build: buildInternalsTab,
    },
  ];

  let active = tabs[0];
  const views = tabs.map((tab) => {
    const body = make('div', scroll);
    const update = tab.build(body);
    const tabButton = button(tabBar, `tab-${tab.id}`, tab.label, () => {
      active = tab;
      scroll.scrollTop = 0;
      refresh();
      showOpen();
      edit.refresh();
    });
    return { tab, body, update, button: tabButton };
  });

  make('h3', scroll, '', 'Performance');
  const statList = make('dl', scroll, 'tk-stats');
  statList.dataset.testid = 'stats';
  make('h3', scroll, '', 'Check');
  const errorBox = make('div', scroll);
  errorBox.dataset.testid = 'errors';

  const actions = make('div', panel, 'tk-actions');
  if (opts.onMenu) button(actions,'menu',opts.rivalry?'Cancel':'Menu',()=>opts.onMenu?.(structuredClone(model.design)));
  const rally = opts.onRally && button(actions,'race-design','Rally',()=>opts.onRally?.(structuredClone(model.design)));
  const drive = button(actions, 'test-drive', 'Test drive', () => opts.onTestDrive?.(structuredClone(model.design)));
  drive.hidden = !opts.onTestDrive;
  const fight = button(actions, 'fight', opts.rivalry?'Save changes':'Fight!', () => opts.onFight(structuredClone(model.design)));
  fight.className = 'tk-go';

  // ---- shape editors ----
  const editorRow = make('div', wrap, 'tk-editors');
  const link: EditorLink = { hover: null, dragging: false };
  const editors = (['side', 'top'] as const).map((v) =>
    createShapeEditor(editorRow, {
      view: v,
      model,
      link,
      target: () => active.target,
      onChange: () => refresh(),
      notify,
    }),
  );

  const internalViews = (['side', 'top'] as const).map((v) =>
    createInternalsView(editorRow, { view: v, model, link: ilink, onChange: () => refresh() }),
  );

  function renderStats(errors: string[]): void {
    const s = model.stats();
    const overBudget = opts.budget !== undefined && s.cost > opts.budget;
    const rows: [string, string, boolean?][] = [
      ['Cost', opts.budget === undefined ? `${s.cost}` : `${s.cost} / ${opts.budget}`, overBudget],
      ['Weight', `${(s.mass / 1000).toFixed(1)} t`],
      ['Engine power', `${s.power.toFixed(0)} kW`],
      ['Power to weight', `${(s.powerToWeight * 1000).toFixed(1)} kW/t`],
      ['Top speed', `${(s.topSpeed * 3.6).toFixed(0)} km/h`],
      ['Range', `${(s.range / 1000).toFixed(1)} km on ${s.fuel.toFixed(0)} L`],
      ['Armor front / side / rear', `${[s.armor.front, s.armor.side, s.armor.rear].map((a) => (a > 0 ? Math.round(a) : 'none')).join(' / ')} mm`],
      ...s.guns.map((g): [string, string] => [
        g.slot === 'bow' || g.slot.startsWith('cupola:') || g.slot.startsWith('coax:') ? 'Machine gun' : isTurretSlot(g.slot) ? 'Turret gun' : 'Hull gun',
        `${g.penetration.toFixed(0)} mm pen, ${g.reload.toFixed(1)} s reload`,
      ]),
      ...(s.turretTurnRate > 0 ? [['Turret turn rate', `${((s.turretTurnRate * 180) / Math.PI).toFixed(0)}° per second`] as [string, string]] : []),
      ['Ammunition', `${s.ammo} rounds`],
      ...(s.mgRounds > 0 ? [['Machine gun ammunition', `${s.mgRounds} rounds`] as [string, string]] : []),
    ];
    statList.replaceChildren();
    for (const [key, text, over] of rows) {
      make('dt', statList, '', key);
      make('dd', statList, over ? 'over' : '', text);
    }

    errorBox.replaceChildren();
    if (!errors.length) {
      make('div', errorBox, 'tk-ok', 'Design is ready.');
    } else {
      const list = make('ul', errorBox, 'tk-errors');
      for (const e of errors) make('li', list, '', e);
    }
    if (rally) rally.disabled = errors.length > 0;
    drive.disabled = errors.length > 0;
    fight.disabled = errors.length > 0 || overBudget;
    drive.title = errors[0] ?? 'Drive this tank on open ground';
    fight.title = errors[0] ?? (overBudget ? 'This design is over budget' : '');
  }

  function refresh(): void {
    for (const v of views) {
      const on = v.tab === active;
      v.body.hidden = !on;
      v.button.classList.toggle('on', on);
      if (on) v.update();
    }
    if (document.activeElement !== nameInput) nameInput.value = model.design.name;
    undo.disabled = !model.canUndo;
    redo.disabled = !model.canRedo;
    renderStats(model.errors());
    editors.forEach((e) => {
      e.el.hidden = active.internals === true;
      if (!e.el.hidden) e.render();
    });
    internalViews.forEach((v) => {
      v.el.hidden = active.internals !== true;
      if (!v.el.hidden) v.render();
    });
    slotButtons.forEach((b, i) => {
      b.classList.toggle('on', i === slot);
      b.classList.toggle('full', saved[i] !== null);
      b.title = saved[i] ? `Slot ${i + 1}: ${saved[i]!.name}` : `Slot ${i + 1}: empty`;
    });
    slotStatus.textContent = saved[slot] ? `Slot ${slot + 1}: ${saved[slot]!.name}` : `Slot ${slot + 1}: empty`;
    loadButton.disabled = saved[slot] === null;
    saveButton.title = `Save this design in slot ${slot + 1}`;
    dirty = true;
  }

  const onKey = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement).matches?.('input[type=text]')) return;
    if (e.key === 'Delete' && active.internals && ilink.selected) {
      model.removeInternal(ilink.selected);
      ilink.selected = null;
      refresh();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) model.redo();
    else model.undo();
    refresh();
  };
  window.addEventListener('keydown', onKey);

  refresh();
  renderer.setAnimationLoop(() => {
    rebuildTank();
    if (!dirty) return;
    dirty = false;
    renderer.render(scene, camera);
  });

  return {
    model,
    notify,
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(toastTimer);
      resizes.disconnect();
      editors.forEach((e) => e.dispose());
      internalViews.forEach((v) => v.dispose());
      edit.dispose();
      if (tank) disposeObject(tank);
      disposeObject(pad);
      disposeObject(ring);
      sun.shadow.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      wrap.remove();
    },
  };
}
