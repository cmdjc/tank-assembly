// One SVG view of the active shape: side (z, y) or top (z, half width). Front is to the right.
import { turretHeadingOf, turretOriginOf, turretsOf } from '../tank/turrets';
import { internalBox, deckY } from '../tank/design';
import { boundsOf, buildSolid, cheekSpan, hullSolids } from '../tank/geometry';
import { gunSpec } from '../tank/parts';
import { runningLayout, TRACK_THICKNESS, wrapLoop } from '../tank/running';
import type { Cheek, Design, ShapePoint } from '../tank/types';
import { cheekOf, edgeInsertCandidates, hullOutline, planToRingOffset, shapeOf, type BuilderModel, type ShapeTarget } from './builderModel';

const SNAP = 0.05;
const GRAB_PX = 12;
const EDGE_PX = 10;
/** The cheek handles sit this far outside the outline, clear of the shape points. */
const CHEEK_OFF_PX = 16;

interface CheekHandle {
  field: keyof Cheek;
  /** +1 is the tank's left (up in the top view). */
  mirror: 1 | -1;
  /** On the outline, and where the handle is drawn. */
  on: XY;
  at: XY;
}

/** Shared by the two views so they stay in step. */
export interface EditorLink {
  /** Index of the shape point under the pointer or being dragged. */
  hover: number | null;
  dragging: boolean;
}

export interface ShapeEditor {
  el: HTMLElement;
  render(): void;
  dispose(): void;
}

type XY = [number, number];

const snap = (v: number): number => Math.round(Math.round(v / SNAP) * SNAP * 1000) / 1000;

export function createShapeEditor(
  host: HTMLElement,
  opts: {
    view: 'side' | 'top';
    model: BuilderModel;
    link: EditorLink;
    target(): ShapeTarget;
    /** The model or the hover state changed: redraw. */
    onChange(): void;
    notify(message: string): void;
  },
): ShapeEditor {
  const { view, model, link } = opts;
  const side = view === 'side';

  const box = document.createElement('div');
  box.className = 'tk-editor';
  const head = document.createElement('div');
  head.className = 'tk-editor-head';
  const title = document.createElement('b');
  const readout = document.createElement('span');
  head.append(title, readout);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('data-testid', `editor-${view}`);
  box.append(head, svg);
  host.appendChild(box);

  // Screen mapping: px = cx + z * scale, py = cy - v * scale (v = y or half width).
  let scale = 60;
  let cx = 0;
  let cy = 0;
  let halfZ = 3;
  let halfW = 1.8;
  let drag: { index: number; dz: number; dv: number } | null = null;
  /** A cheek handle being dragged: the sizes and the pointer position (m) when it began. */
  let cheekDrag: { handle: CheekHandle; start: Cheek; z: number; v: number } | null = null;
  let cheekHover: CheekHandle | null = null;
  /** A turret ring being dragged in the top view: the grab offset from its centre (hull frame, m) and the last refusal shown. */
  let ringDrag: { id: string; dz: number; dx: number; shown: string | null } | null = null;

  /** Top view of the hull or superstructure: each turret ring (hull frame) with an arrow along its heading. */
  const ringsShown = (): boolean => !side && opts.target() !== 'turret';
  function ringCentres(): { id: string; z: number; x: number; r: number }[] {
    if (!ringsShown()) return [];
    return model.design.turrets.map((t) => {
      const o = turretOriginOf(model.design, t.id);
      return { id: t.id, z: o[2], x: o[0], r: t.ringRadius };
    });
  }
  function drawRings(d: Design): void {
    for (const c of ringCentres()) {
      const on = c.id === model.selectedTurretId;
      const [px, py] = toPx(c.z, c.x);
      draw('circle', { class: on ? 'ring on' : 'ring', cx: px, cy: py, r: c.r * scale, 'data-testid': `ring-${c.id}` });
      const h = turretHeadingOf(d, c.id);
      // Hull +z is right on the screen and hull +x up; the heading turns local +z toward +x.
      draw('line', { class: on ? 'ring-heading on' : 'ring-heading', x1: px, y1: py, x2: px + Math.cos(h) * c.r * scale, y2: py - Math.sin(h) * c.r * scale });
    }
  }
  function nearestRing([x, y]: XY): string | null {
    let best: string | null = null;
    let distance = Infinity;
    for (const c of ringCentres()) {
      const [px, py] = toPx(c.z, c.x);
      const dist = Math.hypot(px - x, py - y);
      if (dist <= Math.max(c.r * scale, GRAB_PX) && dist < distance) {
        best = c.id;
        distance = dist;
      }
    }
    return best;
  }

  /** Top view only: width handles ahead of the nose, depth handles beside the sides. */
  function cheekHandles(): CheekHandle[] {
    const s = shape();
    if (side || !s.length) return [];
    const front = Math.max(...s.map((p) => p.z));
    const half = Math.max(...s.map((p) => p.w));
    const { depth, width } = cheekSpan(s, cheekOf(model.design, opts.target(), model.selectedTurretId)) ?? cheekOf(model.design, opts.target(), model.selectedTurretId);
    return ([1, -1] as const).flatMap((mirror) => {
      const w = toPx(front, mirror * (half - Math.min(width, half)));
      const d = toPx(front - depth, mirror * half);
      return [
        { field: 'width' as const, mirror, on: w, at: [w[0] + CHEEK_OFF_PX, w[1]] as XY },
        { field: 'depth' as const, mirror, on: d, at: [d[0], d[1] - mirror * CHEEK_OFF_PX] as XY },
      ];
    });
  }
  const sameHandle = (a: CheekHandle | null, b: CheekHandle | null): boolean => a?.field === b?.field && a?.mirror === b?.mirror;

  const toPx = (z: number, v: number): XY => [cx + z * scale, cy - v * scale];
  const value = (p: ShapePoint): number => (side ? p.y : p.w);
  const shape = (): ShapePoint[] => shapeOf(model.design, opts.target(), model.selectedTurretId) ?? [];

  function el(name: string, attrs: Record<string, string | number>, text?: string): SVGElement {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const draw = (name: string, attrs: Record<string, string | number>, text?: string): void => {
    svg.appendChild(el(name, attrs, text));
  };
  const polygon = (points: XY[], cls: string): void =>
    draw('polygon', { class: cls, points: points.map((p) => toPx(...p).join(',')).join(' ') });
  const outlined = (points: XY[], cls: string): void =>
    polygon(
      hullOutline(points).map((i) => points[i]),
      cls,
    );

  function layout(): void {
    const w = svg.clientWidth || 400;
    const h = svg.clientHeight || 240;
    // Hold the framing while dragging, or the shape would slide under the pointer.
    if (!link.dragging) {
      const s = shape();
      halfZ = Math.min(4.3, Math.max(2.5, Math.ceil((Math.max(0, ...s.map((p) => Math.abs(p.z))) + 0.5) * 2) / 2));
      halfW = Math.min(2.2, Math.max(1.6, Math.max(0, ...s.map((p) => p.w)) + 0.4));
    }
    const low = side ? -0.8 : -halfW;
    const high = side ? 2.2 : halfW;
    scale = Math.max(10, Math.min(w / (2 * halfZ), h / (high - low)));
    cx = w / 2;
    cy = h / 2 + ((high + low) / 2) * scale;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }

  function drawGrid(): void {
    const w = svg.clientWidth || 400;
    const h = svg.clientHeight || 240;
    for (let z = Math.ceil(-cx / scale / 0.5) * 0.5; toPx(z, 0)[0] <= w; z += 0.5) {
      const x = toPx(z, 0)[0];
      const major = Number.isInteger(z);
      draw('line', { class: z === 0 ? 'axis' : major ? 'major' : 'minor', x1: x, x2: x, y1: 0, y2: h });
      if (major) draw('text', { class: 'tick', x: x + 2, y: h - 4 }, `${z}`);
    }
    for (let v = Math.ceil((cy - h) / scale / 0.5) * 0.5; toPx(0, v)[1] >= 0; v += 0.5) {
      const y = toPx(0, v)[1];
      const major = Number.isInteger(v);
      draw('line', { class: v === 0 ? 'axis' : major ? 'major' : 'minor', x1: 0, x2: w, y1: y, y2: y });
      if (major) draw('text', { class: 'tick', x: 3, y: y - 2 }, `${side ? v : Math.abs(v)}`);
    }
    draw('text', { class: 'hint', x: w - 6, y: 13, 'text-anchor': 'end' }, 'front →');
    draw('text', { class: 'hint', x: 20, y: 13 }, side ? '↑ height (m)' : '↕ half width (m), mirrored');
  }

  /** Running gear, guns and internals behind the shape, for orientation. */
  function drawContext(d: Design): void {
    const box = boundsOf(hullSolids(d));
    if (!box) return;
    const { min, max } = box;
    const gear = runningLayout(d.running, min, max, d.hull.shape);
    const deck = deckY(d);

    if (side && d.running.style === 'wrap') {
      polygon(wrapLoop(d.hull.shape, TRACK_THICKNESS / 2).map((q): [number, number] => [q.z, q.y]), 'wheel');
    } else if (side) {
      for (const z of gear.roadZ) {
        const [x, y] = toPx(z, gear.axleY);
        draw('circle', { class: 'wheel', cx: x, cy: y, r: gear.radius * scale });
      }
      for (const w of [gear.sprocket, gear.idler]) {
        const [x, y] = toPx(w.z, w.y);
        draw('circle', { class: w === gear.sprocket ? 'wheel drive' : 'wheel', cx: x, cy: y, r: w.r * scale });
      }
    } else {
      const ends = [gear.sprocket.z, gear.idler.z, ...gear.roadZ];
      const [z0, z1] = [Math.min(...ends) - gear.radius, Math.max(...ends) + gear.radius];
      for (const s of [1, -1]) {
        const x0 = s * (gear.x - gear.trackWidth / 2);
        const x1 = s * (gear.x + gear.trackWidth / 2);
        polygon([[z0, x0], [z1, x0], [z1, x1], [z0, x1]], 'wheel');
      }
    }

    // The other hull block, for reference while editing one of them.
    const other = opts.target() === 'upper' ? d.hull.shape : opts.target() === 'hull' ? d.hull.upper : null;
    if (other) {
      const pts = other.flatMap((p) => (side ? [[p.z, p.y]] : [[p.z, p.w], [p.z, -p.w]])) as XY[];
      const solid = side ? null : buildSolid(other, cheekOf(d, opts.target() === 'upper' ? 'hull' : 'upper', model.selectedTurretId));
      const drawn = solid ? (solid.faces.flatMap((f) => f.verts.map((v) => [v[2], v[0]])) as XY[]) : pts;
      polygon(hullOutline(drawn).map((i) => drawn[i]), 'ghost');
    }

    const errors = model.errors();
    for (const i of d.internals) {
      if (i.mount !== 'hull') continue;
      const b = internalBox(i, d);
      const a = side ? 1 : 0;
      if (![b.min[a], b.max[a], b.min[2], b.max[2]].every(Number.isFinite)) continue;
      const bad = errors.some((e) => e.includes(`"${i.id}"`));
      polygon(
        [[b.min[2], b.min[a]], [b.max[2], b.min[a]], [b.max[2], b.max[a]], [b.min[2], b.max[a]]],
        bad ? 'internal bad' : 'internal',
      );
      const [x, y] = toPx((b.min[2] + b.max[2]) / 2, (b.min[a] + b.max[a]) / 2);
      draw('text', { class: bad ? 'internal-name bad' : 'internal-name', x, y: y + 3, 'text-anchor': 'middle' }, i.kind);
    }

    for (const turret of side && deck !== null ? turretsOf(d) : []) {
      const { shape: turretShape, gun, gunY } = turret;
      const [, oy, oz] = turretOriginOf(d, turret.id);
      outlined(turretShape.map((p): XY => [oz + p.z, oy + p.y]), 'ghost');
      const front = oz + Math.max(...turretShape.map((p) => p.z));
      const [x1, y] = toPx(front, oy + gunY);
      draw('line', { class: 'barrel', x1, y1: y, x2: toPx(front + gunSpec(gun).barrel, 0)[0], y2: y });
    }
    if (d.casemate && side) {
      const [x1, y] = toPx(max[2], d.casemate.y);
      draw('line', { class: 'barrel', x1, y1: y, x2: toPx(max[2] + gunSpec(d.casemate.gun).barrel, 0)[0], y2: y });
    }
  }

  /** Turret-mounted ammo racks, in the turret's own frame. */
  function drawTurretRacks(d: Design): void {
    const errors = model.errors();
    for (const i of d.internals) {
      if (i.mount === 'hull' || i.mount !== model.selectedTurretId) continue;
      const b = internalBox(i, d);
      const a = side ? 1 : 0;
      if (![b.min[a], b.max[a], b.min[2], b.max[2]].every(Number.isFinite)) continue;
      const bad = errors.some((e) => e.includes(`"${i.id}"`));
      polygon(
        [[b.min[2], b.min[a]], [b.max[2], b.min[a]], [b.max[2], b.max[a]], [b.min[2], b.max[a]]],
        bad ? 'internal bad' : 'internal',
      );
      const [x, y] = toPx((b.min[2] + b.max[2]) / 2, (b.min[a] + b.max[a]) / 2);
      draw('text', { class: bad ? 'internal-name bad' : 'internal-name', x, y: y + 3, 'text-anchor': 'middle' }, i.kind);
    }
  }

  /** Outline corners in view coordinates, each tagged with its shape index and half (top view). */
  function corners(): { index: number; mirror: number; at: XY }[] {
    const all = shape().flatMap((p, index) =>
      (side ? [1] : [1, -1]).map((mirror) => ({ index, mirror, at: [p.z, mirror * value(p)] as XY })),
    );
    return hullOutline(all.map((c) => c.at)).map((i) => all[i]);
  }

  function render(): void {
    const target = opts.target();
    const name = { hull: 'Hull', upper: 'Superstructure', turret: 'Turret' }[target];
    title.textContent = `${name} ${side ? 'side view' : 'top view'}`;
    layout();
    svg.replaceChildren();
    drawGrid();
    if (target !== 'turret') drawContext(model.design);
    else drawTurretRacks(model.design);
    drawRings(model.design);
    if (!shapeOf(model.design, target, model.selectedTurretId)) {
      const hint = target === 'turret' ? 'This tank has no turret. Add one in the Turret tab.' : 'No superstructure. Add one in its tab.';
      draw('text', { class: 'hint', x: svg.clientWidth / 2, y: svg.clientHeight / 2, 'text-anchor': 'middle' }, hint);
    }

    const s = shape();
    const outline = corners().map((c) => c.at);
    // The top view shows what the cheeks take off; the side profile does not change.
    const trimmed = !side && cheekSpan(s, cheekOf(model.design, target, model.selectedTurretId)) ? buildSolid(s, cheekOf(model.design, target, model.selectedTurretId)) : null;
    if (trimmed) {
      polygon(outline, 'uncut');
      outlined(trimmed.faces.flatMap((f) => f.verts.map((v): XY => [v[2], v[0]])), 'shape');
    } else {
      polygon(outline, 'shape');
    }
    s.forEach((p, i) => {
      const [x, y] = toPx(p.z, value(p));
      const hot = link.hover === i;
      draw('circle', {
        class: hot ? 'handle hot' : 'handle',
        cx: x,
        cy: y,
        r: hot ? 8 : 6,
        'data-testid': `pt-${view}-${i}`,
      });
      draw('text', { class: 'handle-name', x: x + 8, y: y - 7 }, `${i + 1}`);
    });

    const hot = cheekDrag?.handle ?? cheekHover;
    for (const h of cheekHandles()) {
      const on = sameHandle(h, hot) && h.mirror === hot?.mirror;
      const [x, y] = h.at;
      const r = on ? 7 : 5.5;
      draw('line', { class: 'leader', x1: h.on[0], y1: h.on[1], x2: x, y2: y });
      draw('polygon', {
        class: on ? 'cheek-handle hot' : 'cheek-handle',
        points: `${x - r},${y} ${x},${y - r} ${x + r},${y} ${x},${y + r}`,
        'data-testid': `cheek-${view}-${h.field}${h.mirror > 0 ? '' : '-mirror'}`,
      });
    }

    const p = link.hover === null ? undefined : s[link.hover];
    const cheek = cheekOf(model.design, target, model.selectedTurretId);
    readout.textContent = hot
      ? `cheek ${cheek.depth.toFixed(2)} m deep, ${cheek.width.toFixed(2)} m wide · drag ${hot.field === 'width' ? 'across' : 'along'} to change its ${hot.field}`
      : p
        ? `point ${link.hover! + 1}: length ${p.z.toFixed(2)} m, ${side ? 'height' : 'half width'} ${value(p).toFixed(2)} m`
        : `drag a point · double-click edge: add · right-click: remove${side ? '' : ' · diamonds: cheeks'}`;
  }

  const local = (e: MouseEvent): XY => {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  function nearestPoint([x, y]: XY): number | null {
    let best: number | null = null;
    let distance = GRAB_PX;
    shape().forEach((p, i) => {
      const [px, py] = toPx(p.z, value(p));
      const d = Math.hypot(px - x, py - y);
      if (d <= distance) {
        best = i;
        distance = d;
      }
    });
    return best;
  }

  function nearestCheek([x, y]: XY): CheekHandle | null {
    const near = cheekHandles()
      .map((h) => ({ h, d: Math.hypot(h.at[0] - x, h.at[1] - y) }))
      .filter((c) => c.d <= GRAB_PX)
      .sort((a, b) => a.d - b.d)[0];
    return near?.h ?? null;
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const at = local(e);
    const handle = nearestCheek(at);
    if (handle) {
      cheekDrag = { handle, start: cheekOf(model.design, opts.target(), model.selectedTurretId), z: (at[0] - cx) / scale, v: (cy - at[1]) / scale };
      link.dragging = true;
      model.beginDrag();
      svg.setPointerCapture(e.pointerId);
      opts.onChange();
      return;
    }
    const index = nearestPoint(at);
    if (index === null) {
      const ring = nearestRing(at);
      const c = ringCentres().find((r) => r.id === ring);
      if (!c) return;
      model.selectTurret(c.id);
      ringDrag = { id: c.id, dz: c.z - (at[0] - cx) / scale, dx: c.x - (cy - at[1]) / scale, shown: null };
      link.dragging = true;
      model.beginDrag();
      svg.setPointerCapture(e.pointerId);
      opts.onChange();
      return;
    }
    const p = shape()[index];
    // Keep the grab offset so the point does not jump to the pointer.
    drag = { index, dz: p.z - (at[0] - cx) / scale, dv: value(p) - (cy - at[1]) / scale };
    link.hover = index;
    link.dragging = true;
    model.beginDrag();
    svg.setPointerCapture(e.pointerId);
    opts.onChange();
  });

  svg.addEventListener('pointermove', (e) => {
    const at = local(e);
    if (cheekDrag) {
      const { handle, start, z, v } = cheekDrag;
      svg.style.cursor = 'grabbing';
      // Back deepens the cheek; toward the centreline widens it.
      const moved = handle.field === 'depth' ? z - (at[0] - cx) / scale : handle.mirror * (v - (cy - at[1]) / scale);
      model.setCheek(opts.target(), { [handle.field]: Math.max(0, snap(start[handle.field] + moved)) });
      opts.onChange();
      return;
    }
    if (ringDrag) {
      svg.style.cursor = 'grabbing';
      const off = planToRingOffset(model.design, ringDrag.id, (cy - at[1]) / scale + ringDrag.dx, (at[0] - cx) / scale + ringDrag.dz);
      const message = model.placeTurret({ x: snap(off.x), z: snap(off.z) }, ringDrag.id);
      if (message && message !== ringDrag.shown) opts.notify(message);
      ringDrag.shown = message;
      opts.onChange();
      return;
    }
    if (!drag) {
      const handle = nearestCheek(at);
      const index = handle ? null : nearestPoint(at);
      svg.style.cursor = handle || index !== null || nearestRing(at) !== null ? 'grab' : 'default';
      const changed = !sameHandle(handle, cheekHover);
      cheekHover = handle;
      if (changed || index !== link.hover) {
        link.hover = index;
        opts.onChange();
      }
      return;
    }
    svg.style.cursor = 'grabbing';
    const z = snap((at[0] - cx) / scale + drag.dz);
    const v = snap((cy - at[1]) / scale + drag.dv);
    if (!model.movePoint(opts.target(), drag.index, side ? { z, y: v } : { z, w: v })) {
      opts.notify('The shape must stay convex: every point has to be a corner.');
    }
    opts.onChange();
  });

  const release = (): void => {
    if (!drag && !cheekDrag && !ringDrag) return;
    drag = cheekDrag = ringDrag = null;
    link.dragging = false;
    model.endDrag();
    opts.onChange();
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('lostpointercapture', release);
  svg.addEventListener('pointerleave', () => {
    if (drag || cheekDrag || ringDrag || (link.hover === null && !cheekHover)) return;
    link.hover = null;
    cheekHover = null;
    opts.onChange();
  });

  svg.addEventListener('dblclick', (e) => {
    const [x, y] = local(e);
    if (nearestPoint([x, y]) !== null || nearestCheek([x, y])) return;
    const outline = corners();
    let best: { a: number; b: number; t: number; d: number } | null = null;
    outline.forEach((from, i) => {
      const to = outline[(i + 1) % outline.length];
      if (from.index === to.index || from.mirror !== to.mirror) return;
      const [ax, ay] = toPx(...from.at);
      const [bx, by] = toPx(...to.at);
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = len2 > 0 ? Math.min(Math.max(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2, 0.1), 0.9) : 0.5;
      const d = Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y);
      if (d <= EDGE_PX && (!best || d < best.d)) best = { a: from.index, b: to.index, t, d };
    });
    if (!best) return;
    if (shape().length >= 8) return opts.notify('A shape can have at most 8 points.');
    const { a, b, t } = best as { a: number; b: number; t: number };
    const target = opts.target();
    if (!edgeInsertCandidates(shape(), a, b, t, view).some((p) => model.addPoint(target, p))) {
      opts.notify('No room for a new point on that edge.');
    }
    opts.onChange();
  });

  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const index = nearestPoint(local(e));
    if (index === null) return;
    link.hover = null;
    if (!model.removePoint(opts.target(), index)) {
      opts.notify(shape().length <= 4 ? 'A shape needs at least 4 points.' : 'Removing that point would break the shape.');
    }
    opts.onChange();
  });

  const resizes = new ResizeObserver(render);
  resizes.observe(svg);

  return {
    el: box,
    render,
    dispose() {
      resizes.disconnect();
      box.remove();
    },
  };
}
