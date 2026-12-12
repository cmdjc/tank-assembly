import * as THREE from 'three';
import { buildDesignMesh, disposeObject, type TankVisual } from '../render/tankMesh';
import { boundsOf, hullSolids } from '../tank/geometry';
import { casematePreset, leePreset, scoutPreset } from '../tank/presets';
import { runningLayout } from '../tank/running';
import { LIMITS, type Design, type Running } from '../tank/types';
import { BuilderModel, clampTo, type ShapeTarget } from './builderModel';
import { createShapeEditor, type EditorLink } from './shapeEditor';
import { createViewEdit } from './viewEdit';

const CSS = `
.tk-wrap { display:grid; grid-template-columns:minmax(0,1fr) 340px; grid-template-rows:minmax(0,1fr) 290px; width:100%; height:100%; background:#1b1f24; color:#e8e8e8; font:13px system-ui,sans-serif; user-select:none; }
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
.tk-editor line { stroke-width:1; }
.tk-editor .minor { stroke:#272d35; } .tk-editor .major { stroke:#333b45; } .tk-editor .axis { stroke:#56616e; }
.tk-editor text { font-size:10px; fill:#6f7c8a; pointer-events:none; }
.tk-editor .hint { fill:#9fb0c0; font-size:11px; }
.tk-editor .wheel { fill:#ffffff0a; stroke:#66707c; } .tk-editor .drive { stroke-dasharray:4 2; }
.tk-editor .shape { fill:#7c9a6040; stroke:#a9cc86; stroke-width:2; }
.tk-editor .ghost { fill:#7c9a601a; stroke:#7d8f6c; stroke-dasharray:5 3; }
.tk-editor line.barrel { stroke:#7d8f6c; stroke-width:3; }
.tk-editor .internal { fill:none; stroke:#8a7b52; stroke-dasharray:3 3; }
.tk-editor .internal.bad { stroke:#ff7b6b; fill:#ff7b6b22; }
.tk-editor .internal-name { fill:#8a7b52; } .tk-editor .internal-name.bad { fill:#ff9a8a; }
.tk-editor .handle { fill:#f2f5f0; stroke:#3f6a2a; stroke-width:2; }
.tk-editor .handle.hot { fill:#ffd35c; stroke:#fff; }
.tk-editor .handle-name { fill:#c3cdd7; }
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
.tk-tabs { display:flex; gap:2px; padding:4px 10px 0; border-bottom:1px solid #4a525c; }
.tk-panel .tk-tabs button { border-bottom:none; border-radius:4px 4px 0 0; }
.tk-scroll { flex:1; min-height:0; overflow-y:auto; padding:8px 10px; }
.tk-scroll h3 { margin:12px 0 5px; font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:#9fb0c0; }
.tk-slider { display:block; margin-bottom:5px; }
.tk-slider span { display:flex; justify-content:space-between; }
.tk-slider output { color:#ffd35c; font-variant-numeric:tabular-nums; }
.tk-slider input { width:100%; margin:2px 0 0; accent-color:#8fd16a; }
.tk-label { margin:6px 0 3px; }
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
];

/** One panel tab. `target` is the shape the bottom editors work on while it is open. */
interface Tab {
  id: string;
  label: string;
  target: ShapeTarget;
  /** Fills the tab body and returns a function that updates it from the design. */
  build(body: HTMLElement): () => void;
}

interface SliderSpec {
  id: string;
  label: string;
  range: [number, number];
  step: number;
  get(d: Design): number;
  set(d: Design, value: number): void;
  format(value: number): string;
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
  make('div', view, 'tk-tip', 'Drag empty space to orbit · wheel to zoom · drag a highlighted edge, barrel or end wheel to reshape · Ctrl+Z / Ctrl+Y undo, redo');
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
  scene.background = new THREE.Color(0x2b333d);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555560, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(5, 8, 4);
  scene.add(sun);
  const grid = new THREE.GridHelper(20, 20, 0x66727e, 0x424b55);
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
  function rebuildTank(): void {
    const d = model.design;
    if (d === drawn) return;
    drawn = d;
    if (tank) {
      scene.remove(tank);
      disposeObject(tank);
    }
    visual = buildDesignMesh(d);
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
    scene.add(tank);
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
    // A whole slider gesture is one undo step.
    input.addEventListener('input', () => {
      model.beginDrag();
      model.update((d) => spec.set(d, Number(input.value)));
      refresh();
    });
    const end = (): void => {
      model.endDrag();
      refresh();
    };
    for (const type of ['change', 'pointerup', 'blur']) input.addEventListener(type, end);
    return () => {
      const v = spec.get(model.design);
      input.value = String(v);
      output.textContent = spec.format(v);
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

  // Task 6 appends Turret, Hull gun and Internals tabs here.
  const tabs: Tab[] = [
    {
      id: 'hull',
      label: 'Hull',
      target: 'hull',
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
        make('h3', body, '', 'Armor plate thickness');
        const armor = (['front', 'side', 'rear', 'top'] as const).map((face) =>
          slider(body, {
            id: `armor-${face}`,
            label: { front: 'Front', side: 'Sides', rear: 'Rear', top: 'Top and bottom' }[face],
            range: LIMITS.armor,
            step: 1,
            get: (d) => d.hull.armor[face],
            set: (d, v) => void (d.hull.armor[face] = v),
            format: mm,
          }),
        );
        return all([width, ...armor]);
      },
    },
    {
      id: 'upper',
      label: 'Superstructure',
      target: 'upper',
      build(body) {
        make('h3', body, '', 'Raised block on top of the hull');
        const hint = make('p', body, '', 'A second shape that sits on the lower hull. Drag its edges in the 3D view or its points below. It uses the hull armor.');
        hint.style.color = '#9fb0c0';
        const toggle = button(body, 'toggle-upper', '', () => {
          model.setUpper(!model.design.hull.upper);
          refresh();
        });
        return () => {
          const on = model.design.hull.upper !== null;
          toggle.textContent = on ? 'Remove superstructure' : 'Add superstructure';
          toggle.classList.toggle('on', on);
        };
      },
    },
    {
      id: 'running',
      label: 'Running gear',
      target: 'hull',
      build(body) {
        make('h3', body, '', 'Wheels and tracks');
        return all([
          slider(body, {
            id: 'wheel-count',
            label: 'Road wheels per side',
            range: LIMITS.wheelCount,
            step: 1,
            get: (d) => d.running.wheelCount,
            set: (d, v) => void (d.running.wheelCount = v),
            format: String,
          }),
          slider(body, {
            id: 'wheel-radius',
            label: 'Wheel radius',
            range: LIMITS.wheelRadius,
            step: 0.01,
            get: (d) => d.running.wheelRadius,
            set: (d, v) => void (d.running.wheelRadius = v),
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
  ];

  let active = tabs[0];
  const views = tabs.map((tab) => {
    const body = make('div', scroll);
    const update = tab.build(body);
    const tabButton = button(tabBar, `tab-${tab.id}`, tab.label, () => {
      active = tab;
      scroll.scrollTop = 0;
      refresh();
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
  const drive = button(actions, 'test-drive', 'Test drive', () => opts.onTestDrive?.(structuredClone(model.design)));
  drive.hidden = !opts.onTestDrive;
  const fight = button(actions, 'fight', 'Fight!', () => opts.onFight(structuredClone(model.design)));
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
        g.slot === 'turret' ? 'Turret gun' : 'Hull gun',
        `${g.penetration.toFixed(0)} mm pen, ${g.reload.toFixed(1)} s reload`,
      ]),
      ['Ammunition', `${s.ammo} rounds`],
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
    editors.forEach((e) => e.render());
    dirty = true;
  }

  const onKey = (e: KeyboardEvent): void => {
    if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).matches?.('input[type=text]')) return;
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
      edit.dispose();
      if (tank) disposeObject(tank);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      wrap.remove();
    },
  };
}
