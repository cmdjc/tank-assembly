// Direct editing in the 3D preview: hover highlights, then drag a hull edge, a gun barrel or a
// track end wheel. All design changes go through BuilderModel.
import { turretById, turretOriginOf } from '../tank/turrets';
import { gunGroupFor, turretDrawn } from './turretPick';
import * as THREE from 'three';
import type { TankVisual } from '../render/tankMesh';
import { internalBox } from '../tank/design';
import { foliageSphere } from '../tank/camo';
import { boundsOf, buildSolid, clipToCheeks, hullSolids, type Solid } from '../tank/geometry';
import { allowedBodies, mountPoint } from '../tank/mounting';
import { partSpec } from '../tank/optics';
import { ammoSpec, engineSpec, fuelSpec, gunSpec } from '../tank/parts';
import { runningLayout, trackLength } from '../tank/running';
import { LIMITS, type Design, type Gun, type Mount, type Mountable, type V3 } from '../tank/types';
import { cheekOf, mountable, shapeOf, type BuilderModel, type ShapeTarget } from './builderModel';
import { cheekHandle, cheekInfo, dragCheek, edgeSegment, edgesOf, plateInfo, type Edge } from './edgeDrag';
import { armorHit, plateName } from './partDrag';

type Slot = 'turret' | 'casemate';

type Hover =
  | { kind: 'edge'; body: ShapeTarget; edge: Edge; side: 1 | -1; vertex: number | null }
  | { kind: 'cheek'; body: ShapeTarget; side: 1 | -1 }
  | { kind: 'barrel'; slot: Slot; turret: string | null }
  | { kind: 'end'; which: 'front' | 'rear' }
  | { kind: 'internal'; id: string }
  | { kind: 'part'; id: string };

interface DragState {
  hover: Hover;
  /** Hit point on the drag plane (or the axis parameter) when the drag began, design frame. */
  hit0: THREE.Vector3;
  s0: number;
  /** Grab offsets so nothing jumps under the pointer. */
  d0: [number, number];
  widths0: number[];
  barrel0: number;
  /** Start position of a dragged internal. */
  p0: V3;
  /** Cheek sizes when a cheek drag began. */
  cheek0: { depth: number; width: number };
  /** Where a dragged viewport, cupola, sight or bunch was mounted. */
  mount0: Mount | null;
  /** The pointer when the drag began, and from it to the part's mount point on screen. */
  from: [number, number];
}

const EDGE_PX = 9;
const HANDLE_PX = 11;
const SNAP = 0.01;
/** A pointer back this close to where a part was picked up puts the part back exactly. */
const HOME_PX = 3;
const YELLOW = 0xffd23c;
const ORANGE = 0xff8a1f;
const snap = (v: number): number => Math.round(v / SNAP) * SNAP;
const edgeCache = new WeakMap<object, Edge[]>();
const edgesCached = (shape: NonNullable<Design['hull']['upper']>): Edge[] => {
  let e = edgeCache.get(shape);
  if (!e) edgeCache.set(shape, (e = edgesOf(shape)));
  return e;
};

export interface ViewEdit {
  readonly active: boolean;
  pointerDown(e: PointerEvent): boolean;
  pointerMove(e: PointerEvent): void;
  pointerUp(): void;
  /** The tank was rebuilt or the design changed. */
  refresh(): void;
  leave(): void;
  dispose(): void;
}

export function createViewEdit(opts: {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  model: BuilderModel;
  visual(): TankVisual | null;
  /** Height the tank group is lifted by, so the tracks stand on the grid. */
  tankY(): number;
  readout: HTMLElement;
  notify(message: string): void;
  /** The design changed. */
  onChange(): void;
  /** Redraw the 3D view. */
  redraw(): void;
  /** X-ray on: internals can be picked, and the armor does not hide edges. */
  xray(): boolean;
  /** The body whose cheek handles are shown; null for none. */
  cheekTarget(): ShapeTarget | null;
  /** Id of the internal selected in the panel. */
  selected(): string | null;
  onSelect(id: string): void;
  /** Id of the viewport, cupola, sight or bunch of foliage selected in the panel. */
  selectedPart(): string | null;
  onSelectPart(id: string): void;
}): ViewEdit {
  const { canvas, camera, scene, model } = opts;
  const raycaster = new THREE.Raycaster();
  const overlay = new THREE.Group();
  scene.add(overlay);
  let hover: Hover | null = null;
  let drag: DragState | null = null;

  type Pointer = { clientX: number; clientY: number };
  const rayAt = (e: Pointer): THREE.Ray => {
    const r = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    return raycaster.ray.clone();
  };
  /** The pointer ray in the design frame (without the lift). */
  const designRay = (e: Pointer): THREE.Ray => {
    const ray = rayAt(e);
    ray.origin.y -= opts.tankY();
    return ray;
  };

  /** Where a body's frame starts in the design frame: 'turret' is the selected turret, else a turret id or the hull. */
  const offsetOf = (body: string): V3 => {
    const id = body === 'turret' ? model.selectedTurretId : body === 'hull' || body === 'upper' ? null : body;
    return id && turretDrawn(opts.visual(), id) ? turretOriginOf(model.design, id) : [0, 0, 0];
  };
  /** Shape coordinates of a body to the design frame. */
  const design = (body: string, v: V3): THREE.Vector3 => {
    const o = offsetOf(body);
    return new THREE.Vector3(v[0] + o[0], v[1] + o[1], v[2] + o[2]);
  };
  const world = (v: THREE.Vector3): THREE.Vector3 => v.clone().add(new THREE.Vector3(0, opts.tankY(), 0));

  const toScreen = (w: THREE.Vector3): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const p = w.clone().project(camera);
    return [((p.x + 1) / 2) * r.width, ((1 - p.y) / 2) * r.height];
  };

  const cheekSides = [1, -1] as const;
  const cheekCache = new WeakMap<object, Solid | null>();
  /** The body's solid with its cheeks cut (cached per shape array, which every edit replaces). */
  const trimmed = (d: Design, body: ShapeTarget): Solid | null => {
    const shape = shapeOf(d, body, model.selectedTurretId)!;
    if (!cheekCache.has(shape)) cheekCache.set(shape, buildSolid(shape, cheekOf(d, body, model.selectedTurretId)));
    return cheekCache.get(shape)!;
  };
  /** An edge's line in shape coordinates, cut back to where a cheek leaves it; null if none is left. */
  const drawnEdge = (d: Design, body: ShapeTarget, edge: Edge, side: 1 | -1): [V3, V3] | null => {
    const [a, b] = edgeSegment(shapeOf(d, body, model.selectedTurretId)!, edge, side);
    const solid = trimmed(d, body);
    return solid ? clipToCheeks(solid, a, b) : [a, b];
  };

  /** Handle positions in the design frame, for the body being edited. */
  function cheekHandles(): { body: ShapeTarget; side: 1 | -1; at: THREE.Vector3 }[] {
    const body = opts.cheekTarget();
    const d = model.design;
    const shape = body && shapeOf(d, body, model.selectedTurretId);
    if (!body || !shape || (body === 'turret' && !turretDrawn(opts.visual(), model.selectedTurretId))) return [];
    return cheekSides.flatMap((side) => {
      const at = cheekHandle(shape, cheekOf(d, body, model.selectedTurretId), side);
      return at ? [{ body, side, at: design(body, at) }] : [];
    });
  }

  /** True if nothing solid is clearly nearer to the camera than the design point. */
  function visible(at: THREE.Vector3): boolean {
    const origin = camera.position.clone();
    const dir = world(at).sub(origin);
    const distance = dir.length();
    raycaster.set(origin, dir.normalize());
    const first = raycaster.intersectObjects(occluders(), true)[0];
    return !first || first.distance > distance - 0.05;
  }

  function pickCheek(e: PointerEvent): Hover | null {
    const r = canvas.getBoundingClientRect();
    const near = cheekHandles()
      .map((h) => {
        const [x, y] = toScreen(world(h.at));
        return { ...h, dist: Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top)) };
      })
      .filter((h) => h.dist <= HANDLE_PX && visible(h.at))
      .sort((a, b) => a.dist - b.dist)[0];
    return near ? { kind: 'cheek', body: near.body, side: near.side } : null;
  }

  // ---- picking ----
  const occluders = (): THREE.Object3D[] => {
    const v = opts.visual();
    if (!v || opts.xray()) return [];
    return ['hull', 'upper', 'turretHull'].flatMap((n) => {
      const o = v.root.getObjectByName(n);
      return o ? [o] : [];
    });
  };

  const gunOf = (d: Design, slot: Slot, turretId: string | null = model.selectedTurretId): Gun | null =>
    (slot === 'turret' ? (turretId ? turretById(d, turretId)?.gun : undefined) : d.casemate?.gun) ?? null;
  const gunGroup = (slot: Slot, turretId: string | null = model.selectedTurretId): THREE.Group | null => {
    return gunGroupFor(opts.visual(), slot, turretId);
  };

  function pickObject(e: PointerEvent): Hover | null {
    const v = opts.visual();
    if (!v) return null;
    rayAt(e);
    const owners = new Map<THREE.Object3D, Hover>();
    const targets: THREE.Object3D[] = [...occluders()];
    const guns: { slot: Slot; turret: string | null }[] = [
      ...model.design.turrets.map((t) => ({ slot: 'turret' as const, turret: t.id })),
      { slot: 'casemate', turret: null },
    ];
    for (const { slot, turret } of guns) {
      const g = gunGroup(slot, turret);
      for (const n of ['barrel', 'muzzleBrake']) {
        const o = g?.getObjectByName(n);
        if (o) {
          targets.push(o);
          owners.set(o, { kind: 'barrel', slot, turret });
        }
      }
    }
    for (const [id, mesh] of v.internals) {
      targets.push(mesh);
      owners.set(mesh, { kind: 'internal', id });
    }
    const layout = layoutOf(model.design);
    for (const w of v.wheels) {
      if (w.name !== 'sprocket' && w.name !== 'idler') continue;
      targets.push(w);
      const front = layout ? (w.name === 'sprocket' ? model.design.running.sprocket === 'front' : model.design.running.sprocket === 'rear') : w.position.z > 0;
      owners.set(w, { kind: 'end', which: front ? 'front' : 'rear' });
    }
    // Parts are see-through and not for dragging in x-ray.
    if (!opts.xray()) {
      for (const [id, group] of [...v.parts, ...v.foliage]) {
        targets.push(group);
        owners.set(group, { kind: 'part', id });
      }
    }
    const hit = raycaster.intersectObjects(targets, true).find((x) => x.object.visible);
    if (!hit) return null;
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      const h = owners.get(o);
      if (h) return h;
    }
    return null; // the hull is in front
  }

  function pickEdge(e: PointerEvent): Hover | null {
    const d = model.design;
    const r = canvas.getBoundingClientRect();
    const mouse: [number, number] = [e.clientX - r.left, e.clientY - r.top];
    const candidates: { dist: number; t: number; hover: Hover; at: THREE.Vector3 }[] = [];
    for (const body of ['hull', 'upper', 'turret'] as const) {
      const shape = shapeOf(d, body, model.selectedTurretId);
      if (!shape || (body === 'turret' && !turretDrawn(opts.visual(), model.selectedTurretId))) continue;
      for (const edge of edgesCached(shape)) {
        for (const side of edge.kind === 'cross' ? ([1] as const) : ([1, -1] as const)) {
          const line = drawnEdge(d, body, edge, side);
          if (!line) continue;
          const [a, b] = line.map((p) => design(body, p));
          const [pa, pb] = [toScreen(world(a)), toScreen(world(b))];
          const len2 = (pb[0] - pa[0]) ** 2 + (pb[1] - pa[1]) ** 2;
          const t = len2 > 0 ? Math.min(Math.max(((mouse[0] - pa[0]) * (pb[0] - pa[0]) + (mouse[1] - pa[1]) * (pb[1] - pa[1])) / len2, 0), 1) : 0;
          const dist = Math.hypot(pa[0] + (pb[0] - pa[0]) * t - mouse[0], pa[1] + (pb[1] - pa[1]) * t - mouse[1]);
          if (dist > EDGE_PX) continue;
          const vertex = edge.kind === 'side' ? (t < 0.18 ? edge.points[0] : t > 0.82 ? edge.points[1] : null) : null;
          candidates.push({ dist, t, hover: { kind: 'edge', body, edge, side, vertex }, at: a.clone().lerp(b, t) });
        }
      }
    }
    candidates.sort((p, q) => p.dist - q.dist);
    return candidates.find((c) => visible(c.at))?.hover ?? null;
  }

  /** The mount point of a part on screen, relative to the canvas. */
  const mountOnScreen = (part: Mountable): [number, number] =>
    toScreen(world(new THREE.Vector3(...mountPoint(model.design, part.mount))));

  /** Small parts are thin targets: being near the point they are bolted to is enough. */
  function pickNearPart(e: PointerEvent): Hover | null {
    if (opts.xray()) return null;
    const r = canvas.getBoundingClientRect();
    const near = [...model.design.parts, ...model.design.foliage]
      .map((part) => {
        const [x, y] = mountOnScreen(part);
        return { part, dist: Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top)) };
      })
      .filter(({ part, dist }) => {
        const at = new THREE.Vector3(...mountPoint(model.design, part.mount)).addScaledVector(new THREE.Vector3(...part.mount.normal), 0.05);
        return dist <= HANDLE_PX && visible(at);
      })
      .sort((a, b) => a.dist - b.dist)[0];
    return near ? { kind: 'part', id: near.part.id } : null;
  }

  const pick = (e: PointerEvent): Hover | null => pickCheek(e) ?? pickObject(e) ?? pickNearPart(e) ?? pickEdge(e);

  // ---- overlay ----
  function clearOverlay(): void {
    for (const c of [...overlay.children]) {
      overlay.remove(c);
      if (c instanceof THREE.Mesh) {
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      }
    }
  }
  const glow = (color: number, opacity: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
  function tube(a: THREE.Vector3, b: THREE.Vector3, radius: number, color: number): void {
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 8), glow(color, 0.95));
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    m.renderOrder = 20;
    overlay.add(m);
    for (const p of [a, b]) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.2, 10, 8), glow(color, 0.95));
      s.position.copy(p);
      s.renderOrder = 20;
      overlay.add(s);
    }
  }
  function dot(at: THREE.Vector3, radius: number, color: number, opacity: number): void {
    const s = new THREE.Mesh(new THREE.OctahedronGeometry(radius), glow(color, opacity));
    s.position.copy(world(at));
    s.renderOrder = 21;
    overlay.add(s);
  }

  function drawOverlay(): void {
    clearOverlay();
    const h = drag?.hover ?? hover;
    const d = model.design;
    const v = opts.visual();
    // The cheek handles of the body being edited are always there to be grabbed.
    if (v) {
      for (const c of cheekHandles()) {
        const hot = h?.kind === 'cheek' && h.side === c.side;
        dot(c.at, hot ? 0.11 : 0.07, hot ? YELLOW : 0xf2f5f0, hot ? 1 : 0.75);
      }
    }
    if (h && v) {
      if (h.kind === 'cheek') {
        // Outline both plates: they change together.
        const plates = shapeOf(d, h.body, model.selectedTurretId) ? (trimmed(d, h.body)?.faces.filter((f) => f.cls === 'cheek') ?? []) : [];
        for (const f of plates) {
          f.verts.forEach((a, i) => {
            const b = f.verts[(i + 1) % f.verts.length];
            tube(world(design(h.body, a)), world(design(h.body, b)), 0.02, YELLOW);
          });
        }
      } else if (h.kind === 'edge') {
        const shape = shapeOf(d, h.body, model.selectedTurretId);
        if (shape && edgesCached(shape).some((x) => x.kind === h.edge.kind && x.points.join() === h.edge.points.join())) {
          const line = drawnEdge(d, h.body, h.edge, h.side);
          if (line) {
            const [a, b] = line.map((p) => world(design(h.body, p)));
            tube(a, b, 0.035, YELLOW);
          }
          if (h.vertex !== null) {
            const p = shape[h.vertex];
            const s = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), glow(0xffffff, 0.95));
            s.position.copy(world(design(h.body, [h.side * p.w, p.y, p.z])));
            s.renderOrder = 21;
            overlay.add(s);
          }
        }
      } else if (h.kind === 'internal') {
        highlightInternal(h.id, YELLOW, 0.55);
      } else if (h.kind === 'part') {
        highlightPart(h.id, YELLOW, 0.6);
      } else if (h.kind === 'barrel') {
        const g = gunOf(d, h.slot, h.turret);
        const group = gunGroup(h.slot, h.turret);
        if (g && group) {
          group.updateWorldMatrix(true, false);
          const barrel = gunSpec(g).barrel;
          const radius = (g.caliber / 1000) * 0.8 + 0.01;
          const geo = new THREE.CylinderGeometry(radius * 1.5, radius * 1.5, barrel, 12);
          geo.rotateX(Math.PI / 2).translate(0, 0, barrel / 2);
          const m = new THREE.Mesh(geo, glow(YELLOW, 0.5));
          group.getWorldPosition(m.position);
          m.renderOrder = 20;
          overlay.add(m);
        }
      } else {
        const layout = layoutOf(d);
        if (layout) {
          const wheel = (h.which === 'front') === (d.running.sprocket === 'front') ? layout.sprocket : layout.idler;
          for (const side of [1, -1]) {
            const geo = new THREE.CylinderGeometry(wheel.r * 1.12, wheel.r * 1.12, layout.trackWidth * 0.8, 28);
            geo.rotateZ(Math.PI / 2);
            const m = new THREE.Mesh(geo, glow(ORANGE, 0.55));
            m.position.copy(world(new THREE.Vector3(side * layout.x, wheel.y, wheel.z)));
            m.renderOrder = 20;
            overlay.add(m);
          }
        }
      }
    }
    const selectedPart = opts.selectedPart();
    if (selectedPart && !(h?.kind === 'part' && h.id === selectedPart)) highlightPart(selectedPart, 0xffffff, 0.12);
    if (opts.xray()) {
      const errors = model.errors();
      for (const i of d.internals) {
        if (errors.some((e) => e.includes(`"${i.id}"`))) highlightInternal(i.id, 0xff3b2a, 0.45);
      }
      const sel = opts.selected();
      if (sel && !(h?.kind === 'internal' && h.id === sel)) highlightInternal(sel, 0xffffff, 0.18);
    }
    opts.redraw();
  }

  /** A glowing copy of a part's model, seen through whatever is in front. */
  function highlightPart(id: string, color: number, opacity: number): void {
    const v = opts.visual();
    const group = v?.parts.get(id) ?? v?.foliage.get(id);
    if (!group) return;
    group.updateWorldMatrix(true, true);
    group.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const m = new THREE.Mesh((o.geometry as THREE.BufferGeometry).clone(), glow(color, opacity));
      o.matrixWorld.decompose(m.position, m.quaternion, m.scale);
      m.renderOrder = 20;
      overlay.add(m);
    });
  }

  /** A translucent box around an internal, in the design frame. */
  function highlightInternal(id: string, color: number, opacity: number): void {
    const d = model.design;
    const part = d.internals.find((i) => i.id === id);
    if (!part) return;
    const b = internalBox(part, d);
    if (![...b.min, ...b.max].every(Number.isFinite)) return;
    const size = new THREE.Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]).addScalar(0.06);
    const m = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), glow(color, opacity));
    m.position.copy(world(design(part.mount, [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2])));
    m.renderOrder = 19;
    overlay.add(m);
  }

  function layoutOf(d: Design) {
    const box = boundsOf(hullSolids(d));
    return box ? runningLayout(d.running, box.min, box.max, d.hull.shape) : null;
  }

  // ---- text ----
  function describe(): string {
    const h = drag?.hover ?? hover;
    const d = model.design;
    if (!h) return '';
    if (h.kind === 'part') {
      const part = mountable(d, h.id);
      if (!part) return '';
      const [x, y, z] = mountPoint(d, part.mount);
      const at = `x ${x.toFixed(2)} y ${y.toFixed(2)} z ${z.toFixed(2)} m`;
      const name = part.kind === 'foliage' ? 'Foliage' : partSpec(part).name;
      const figure = part.kind === 'foliage' ? `${(2 * foliageSphere(part).radius).toFixed(2)} m across` : `${partSpec(part).armor} mm`;
      return `${name} · on the ${plateName(part.mount)} · ${at} · ${figure}${drag ? '' : ' · drag over the armor'}`;
    }
    if (h.kind === 'cheek') {
      const shape = shapeOf(d, h.body, model.selectedTurretId);
      if (!shape) return '';
      const name = { hull: 'Hull', upper: 'Superstructure', turret: 'Turret' }[h.body];
      const cheek = cheekOf(d, h.body, model.selectedTurretId);
      const info = cheekInfo(shape, cheek, h.body === 'turret' ? model.turretIn(d)!.armor : d.hull.armor);
      if (!info) return `${name} front corner · drag inward and back to cut a cheek`;
      const ricochet = info.angle > 70 ? 'shells from ahead ricochet' : `${info.effective.toFixed(0)} mm effective`;
      return `${name} cheek ${cheek.depth.toFixed(2)} m deep, ${cheek.width.toFixed(2)} m wide · ${info.angle.toFixed(0)}° from head-on, ${info.thickness} mm → ${ricochet}`;
    }
    if (h.kind === 'edge') {
      const shape = shapeOf(d, h.body, model.selectedTurretId);
      if (!shape) return '';
      if (!drag) {
        return h.edge.kind === 'cross'
          ? 'Drag to angle the plate · Shift: raise or lower the edge'
          : h.vertex !== null
            ? 'Drag sideways to move this corner in or out'
            : 'Drag sideways to widen or narrow';
      }
      const armor = d.hull.armor;
      const parts = plateInfo(shape, h.edge, h.body === 'turret' ? model.turretIn(d)!.armor : armor).map(
        (p) => `${p.cls} plate ${p.angle.toFixed(0)}° from vertical, ${(p.cls === 'front' ? armor.front : p.cls === 'rear' ? armor.rear : armor.side)} mm`,
      );
      const eff = plateInfo(shape, h.edge, h.body === 'turret' ? model.turretIn(d)!.armor : armor).map((p) => `${p.effective.toFixed(0)} mm effective`);
      if (h.edge.kind === 'side') {
        const w = shape[h.edge.points[0]].w;
        return `Width ${(2 * w).toFixed(2)} m`;
      }
      return parts.map((p, i) => `${p} → ${eff[i]}`).join(' · ') || 'Nearly flat: counts as top armor';
    }
    if (h.kind === 'internal') {
      const i = d.internals.find((x) => x.id === h.id);
      if (!i) return '';
      const what =
        i.kind === 'engine'
          ? `${engineSpec(i).power.toFixed(0)} kW, ${engineSpec(i).litres.toFixed(1)} L`
          : i.kind === 'fuel'
            ? `${fuelSpec(i).litres.toFixed(0)} L`
            : `${i.rounds} rounds, ${ammoSpec(i, 75).mass.toFixed(0)} kg at 75 mm`;
      const problem = model.errors().find((e) => e.includes(`"${i.id}"`));
      const pos = `x ${i.pos[0].toFixed(2)} y ${i.pos[1].toFixed(2)} z ${i.pos[2].toFixed(2)} m`;
      return `${i.kind} "${i.id}" · ${what} · ${pos}${problem ? ` · ${problem}` : ''}${drag ? '' : ' · drag to move, Shift: raise or lower'}`;
    }
    if (h.kind === 'barrel') {
      const g = gunOf(d, h.slot, h.turret);
      if (!g) return '';
      const spec = gunSpec(g);
      const s = model.stats();
      return `${h.slot === 'turret' ? 'Turret' : 'Hull'} gun: ${g.length.toFixed(0)} calibers, ${spec.barrel.toFixed(2)} m · ${spec.penetration.toFixed(0)} mm penetration · ${spec.mass.toFixed(0)} kg · tank cost ${s.cost}${drag ? '' : ' · drag the muzzle to resize'}`;
    }
    const layout = layoutOf(d);
    const e = d.running.ends[h.which];
    const s = model.stats();
    return `Track ${h.which} end: ${e.z >= 0 ? '+' : ''}${e.z.toFixed(2)} m out, ${e.y >= 0 ? '+' : ''}${e.y.toFixed(2)} m up${layout ? ` · track ${trackLength(layout).toFixed(1)} m` : ''} · tank cost ${s.cost}${drag ? '' : ' · drag to move'}`;
  }
  function showText(): void {
    const t = describe();
    opts.readout.textContent = t;
    opts.readout.style.opacity = t ? '1' : '0';
  }

  const setHover = (h: Hover | null): void => {
    const key = (x: Hover | null): string => (x ? JSON.stringify(x) : '');
    if (key(h) === key(hover)) return;
    hover = h;
    canvas.style.cursor = h ? 'grab' : 'default';
    drawOverlay();
    showText();
  };

  // ---- dragging ----
  const planeHit = (ray: THREE.Ray, plane: THREE.Plane): THREE.Vector3 | null => ray.intersectPlane(plane, new THREE.Vector3());

  /** Tries the target, then halfway to it and so on, so the pointer can slide along a limit. */
  function approach(apply: (t: number) => boolean): void {
    for (const t of [1, 0.5, 0.25, 0.125, 0.06]) if (apply(t)) return;
  }

  function begin(h: Hover, e: PointerEvent): DragState | null {
    const d = model.design;
    const ray = designRay(e);
    const base = { hover: h, hit0: new THREE.Vector3(), s0: 0, d0: [0, 0] as [number, number], widths0: [] as number[], barrel0: 0, p0: [0, 0, 0] as V3, cheek0: { depth: 0, width: 0 }, mount0: null as Mount | null, from: [e.clientX, e.clientY] as [number, number] };
    if (h.kind === 'part') {
      const part = mountable(d, h.id);
      if (!part) return null;
      const r = canvas.getBoundingClientRect();
      const [x, y] = mountOnScreen(part);
      return { ...base, mount0: part.mount, d0: [x - (e.clientX - r.left), y - (e.clientY - r.top)] };
    }
    if (h.kind === 'cheek') {
      const at = cheekHandles().find((c) => c.side === h.side)?.at;
      // Drag in the level plane through the handle.
      const hit = at && planeHit(ray, new THREE.Plane(new THREE.Vector3(0, 1, 0), -at.y));
      return hit ? { ...base, hit0: hit, s0: at.y, cheek0: cheekOf(d, h.body, model.selectedTurretId) } : null;
    }
    if (h.kind === 'internal') {
      const part = d.internals.find((i) => i.id === h.id);
      if (!part) return null;
      const off = offsetOf(part.mount);
      const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(0, 1, 0), -(part.pos[1] + off[1])));
      const y0 = lineParam(ray, new THREE.Vector3(part.pos[0] + off[0], 0, part.pos[2] + off[2]), new THREE.Vector3(0, 1, 0));
      if (!hit) return null;
      return { ...base, hit0: hit, p0: part.pos, d0: [part.pos[0] - (hit.x - off[0]), part.pos[2] - (hit.z - off[2])], s0: y0 ?? part.pos[1] + off[1] };
    }
    if (h.kind === 'edge') {
      const shape = shapeOf(d, h.body, model.selectedTurretId)!;
      const off = offsetOf(h.body);
      if (h.edge.kind === 'cross') {
        // Drag in the plane through the point of the edge under the pointer, so the edge stays under it.
        const p = shape[h.edge.points[0]];
        const x = lineParam(ray, new THREE.Vector3(0, p.y + off[1], p.z + off[2]), new THREE.Vector3(1, 0, 0)) ?? 0;
        const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(1, 0, 0), -x));
        if (!hit) return null;
        return { ...base, hit0: hit, d0: [p.z - (hit.z - off[2]), p.y - (hit.y - off[1])], s0: x };
      }
      const [a, b] = edgeSegment(shape, h.edge, h.side);
      const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(0, 1, 0), -(a[1] + b[1]) / 2 - off[1]));
      if (!hit) return null;
      const idx = h.vertex !== null ? [h.vertex] : h.edge.points;
      return { ...base, hit0: hit, widths0: idx.map((i) => shape[i].w) };
    }
    if (h.kind === 'barrel') {
      // The barrel drawn and picked is the one the edit acts on.
      if (h.turret) model.selectTurret(h.turret);
      const g = gunOf(d, h.slot, h.turret);
      const group = gunGroup(h.slot, h.turret);
      if (!g || !group) return null;
      const s = axisParam(ray, group);
      return s === null ? null : { ...base, s0: s, barrel0: gunSpec(g).barrel };
    }
    const layout = layoutOf(d);
    if (!layout) return null;
    const wheel = (h.which === 'front') === (d.running.sprocket === 'front') ? layout.sprocket : layout.idler;
    const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(1, 0, 0), -layout.x));
    return hit ? { ...base, hit0: hit, d0: [wheel.z - hit.z, wheel.y - hit.y] } : null;
  }

  /** Parameter along the barrel axis (design z) of the point nearest the pointer ray. */
  function axisParam(ray: THREE.Ray, group: THREE.Group): number | null {
    group.updateWorldMatrix(true, false);
    const o = group.getWorldPosition(new THREE.Vector3());
    o.y -= opts.tankY();
    return lineParam(ray, o, new THREE.Vector3(0, 0, 1));
  }

  /** Parameter s of the point o + s * u on the line that is nearest the pointer ray; null if parallel. */
  function lineParam(ray: THREE.Ray, o: THREE.Vector3, u: THREE.Vector3): number | null {
    const w0 = o.clone().sub(ray.origin);
    const b = u.dot(ray.direction);
    const denom = 1 - b * b;
    if (denom < 0.03) return null; // looking straight along the line
    return (b * w0.dot(ray.direction) - u.dot(w0)) / denom;
  }

  function move(e: PointerEvent): void {
    if (!drag) return;
    const h = drag.hover;
    const d = model.design;
    const ray = designRay(e);
    if (h.kind === 'part') {
      const part = mountable(d, h.id);
      if (!part || !drag.mount0) return;
      if (Math.hypot(e.clientX - drag.from[0], e.clientY - drag.from[1]) <= HOME_PX) {
        model.setPartMount(part.id, drag.mount0);
      } else {
        // The pointer carries the point the part stands on; off the armor, the part stays put.
        const on = designRay({ clientX: e.clientX + drag.d0[0], clientY: e.clientY + drag.d0[1] });
        const hit = armorHit(d, allowedBodies(d, part), on.origin.toArray(), on.direction.toArray());
        if (hit) model.movePart(part.id, hit.point.map(snap) as V3, hit.normal);
      }
    } else if (h.kind === 'internal') {
      const part = d.internals.find((i) => i.id === h.id);
      if (!part) return;
      const off = offsetOf(part.mount);
      const snap5 = (v: number): number => Math.round(v * 20) / 20;
      if (e.shiftKey) {
        const yNow = lineParam(ray, new THREE.Vector3(part.pos[0] + off[0], 0, part.pos[2] + off[2]), new THREE.Vector3(0, 1, 0));
        if (yNow !== null) model.moveInternal(part.id, [part.pos[0], snap5(drag.p0[1] + (yNow - drag.s0)), part.pos[2]]);
      } else {
        const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(0, 1, 0), -(part.pos[1] + off[1])));
        if (hit) model.moveInternal(part.id, [snap5(hit.x - off[0] + drag.d0[0]), part.pos[1], snap5(hit.z - off[2] + drag.d0[1])]);
      }
    } else if (h.kind === 'cheek') {
      const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(0, 1, 0), -drag.s0));
      if (!hit) return;
      model.setCheek(h.body, dragCheek(drag.cheek0, h.side * (hit.x - drag.hit0.x), hit.z - drag.hit0.z));
    } else if (h.kind === 'edge') {
      const shape = shapeOf(d, h.body, model.selectedTurretId);
      if (!shape) return;
      const off = offsetOf(h.body);
      if (h.edge.kind === 'cross') {
        const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(1, 0, 0), -drag.s0));
        if (!hit) return;
        const i = h.edge.points[0];
        const cur = shape[i];
        const z = snap(hit.z - off[2] + drag.d0[0]);
        const y = snap(hit.y - off[1] + drag.d0[1]);
        approach((t) =>
          model.movePoint(h.body, i, e.shiftKey ? { y: cur.y + (y - cur.y) * t } : { z: cur.z + (z - cur.z) * t }),
        );
      } else {
        const [a, b] = edgeSegment(shape, h.edge, h.side);
        const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(0, 1, 0), -(a[1] + b[1]) / 2 - off[1]));
        if (!hit) return;
        const idx = h.vertex !== null ? [h.vertex] : h.edge.points;
        const delta = h.side * (hit.x - drag.hit0.x);
        const now = idx.map((i) => shape[i].w);
        const target = drag.widths0.map((w) => snap(w + delta));
        approach((t) => model.setWidths(h.body, idx, target.map((w, k) => now[k] + (w - now[k]) * t)));
      }
    } else if (h.kind === 'barrel') {
      const g = gunOf(d, h.slot, h.turret);
      const group = gunGroup(h.slot, h.turret);
      if (!g || !group) return;
      const s = axisParam(ray, group);
      if (s === null) return;
      model.setGunLength(h.slot, ((drag.barrel0 + (s - drag.s0)) * 1000) / g.caliber);
    } else {
      const layout = layoutOf(d);
      if (!layout) return;
      const hit = planeHit(ray, new THREE.Plane(new THREE.Vector3(1, 0, 0), -layout.x));
      if (!hit) return;
      // Automatic place of this end wheel, from a layout with no offsets.
      const zero = { z: 0, y: 0 };
      const auto = runningLayout({ ...d.running, ends: { front: zero, rear: zero } }, ...(() => {
        const b = boundsOf(hullSolids(d))!;
        return [b.min, b.max] as const;
      })());
      const isSprocket = (h.which === 'front') === (d.running.sprocket === 'front');
      const home = isSprocket ? auto.sprocket : auto.idler;
      const dir = h.which === 'front' ? 1 : -1;
      const cur = d.running.ends[h.which];
      const tz = snap(dir * (hit.z + drag.d0[0] - home.z));
      const ty = snap(hit.y + drag.d0[1] - home.y);
      const [lz, ly] = [LIMITS.endZ, LIMITS.endY];
      const [cz, cy] = [Math.min(Math.max(tz, lz[0]), lz[1]), Math.min(Math.max(ty, ly[0]), ly[1])];
      approach((t) => model.setTrackEnd(h.which, cur.z + (cz - cur.z) * t, cur.y + (cy - cur.y) * t));
    }
    opts.onChange();
    showText();
  }

  return {
    get active() {
      return drag !== null;
    },
    pointerDown(e) {
      if (e.button !== 0) return false;
      const h = pick(e);
      if (!h) return false;
      const state = begin(h, e);
      if (!state) return false;
      if (h.kind === 'internal') opts.onSelect(h.id);
      if (h.kind === 'part') opts.onSelectPart(h.id);
      drag = state;
      hover = h;
      model.beginDrag();
      canvas.style.cursor = 'grabbing';
      drawOverlay();
      showText();
      return true;
    },
    pointerMove(e) {
      if (drag) return move(e);
      setHover(pick(e));
    },
    pointerUp() {
      if (!drag) return;
      drag = null;
      model.endDrag();
      canvas.style.cursor = hover ? 'grab' : 'default';
      opts.onChange();
      drawOverlay();
      showText();
    },
    refresh() {
      if (!drag && hover?.kind === 'edge') {
        const shape = shapeOf(model.design, hover.body, model.selectedTurretId);
        const still = shape && edgesCached(shape).some((x) => x.kind === (hover as { edge: Edge }).edge.kind && x.points.join() === (hover as { edge: Edge }).edge.points.join());
        if (!still) hover = null;
      }
      if (!drag && hover?.kind === 'part' && !mountable(model.design, hover.id)) hover = null;
      drawOverlay();
      showText();
    },
    leave() {
      if (!drag) setHover(null);
    },
    dispose() {
      clearOverlay();
      scene.remove(overlay);
    },
  };
}
