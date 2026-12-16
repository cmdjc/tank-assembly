// SVG side or top view for the Internals tab: the hull outline with every engine, fuel tank and ammo
// rack as a draggable box. Front is to the right; in the top view up is the tank's left (+x).
import { internalBox } from '../tank/design';
import { turretOriginOf } from '../tank/turrets';
import { boundsOf, hullSolids, lowerSolid, turretSolidById, upperSolid, type Solid } from '../tank/geometry';
import { runningLayout, TRACK_THICKNESS, wrapLoop } from '../tank/running';
import type { Design, Internal, V3 } from '../tank/types';
import { hullOutline, type BuilderModel } from './builderModel';

const SNAP = 0.05;
type XY = [number, number];
const snap = (v: number): number => Math.round(Math.round(v / SNAP) * SNAP * 1000) / 1000;

export interface InternalsView {
  el: HTMLElement;
  render(): void;
  dispose(): void;
}

export interface InternalsLink {
  selected: string | null;
  dragging: boolean;
}

/** Display name: "Engine", "Fuel tank", "Ammo rack". */
export const KIND_NAME: Record<Internal['kind'], string> = { engine: 'Engine', fuel: 'Fuel tank', ammo: 'Ammo rack', mgbox: 'MG ammo box' };

export function createInternalsView(
  host: HTMLElement,
  opts: {
    view: 'side' | 'top';
    model: BuilderModel;
    link: InternalsLink;
    /** The selection or the design changed. */
    onChange(): void;
  },
): InternalsView {
  const { view, model, link } = opts;
  const side = view === 'side';

  const el = document.createElement('div');
  el.className = 'tk-editor';
  const head = document.createElement('div');
  head.className = 'tk-editor-head';
  const title = document.createElement('b');
  title.textContent = `Internals, ${side ? 'side' : 'top'} view`;
  const readout = document.createElement('span');
  head.append(title, readout);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('data-testid', `internals-${view}`);
  el.append(head, svg);
  host.appendChild(el);

  let scale = 60;
  let cx = 0;
  let cy = 0;
  let halfZ = 3;
  let halfW = 1.8;
  let drag: { id: string; dz: number; dv: number; moved: boolean } | null = null;
  /** Hit rectangles in pixels, topmost last. */
  let hits: { id: string; x0: number; y0: number; x1: number; y1: number }[] = [];

  const toPx = (z: number, v: number): XY => [cx + z * scale, cy - v * scale];
  const draw = (name: string, attrs: Record<string, string | number>, text?: string): SVGElement => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    if (text !== undefined) node.textContent = text;
    svg.appendChild(node);
    return node;
  };
  const polygon = (points: XY[], cls: string): void =>
    void draw('polygon', { class: cls, points: points.map((p) => toPx(...p).join(',')).join(' ') });
  const outline = (solid: Solid, offset: V3 = [0, 0, 0]): XY[] => {
    const a = side ? 1 : 0;
    const pts = solid.faces.flatMap((f) => f.verts.map((v): XY => [v[2] + offset[2], v[a] + offset[a]]));
    return hullOutline(pts).map((i) => pts[i]);
  };

  function layout(d: Design): void {
    const w = svg.clientWidth || 400;
    const h = svg.clientHeight || 240;
    if (!link.dragging) {
      const box = boundsOf(hullSolids(d));
      halfZ = Math.min(4.3, Math.max(2.5, Math.ceil((Math.max(Math.abs(box?.min[2] ?? 0), Math.abs(box?.max[2] ?? 0)) + 0.5) * 2) / 2));
      halfW = Math.min(2.2, Math.max(1.6, (box ? Math.max(box.max[0], -box.min[0]) : 1) + 0.4));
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
      if (major) draw('text', { class: 'tick', x: 3, y: y - 2 }, `${v}`);
    }
    draw('text', { class: 'hint', x: w - 6, y: 13, 'text-anchor': 'end' }, 'front →');
    draw('text', { class: 'hint', x: 20, y: 13 }, side ? '↑ height (m)' : '↕ left–right (m)');
  }

  function render(): void {
    const d = model.design;
    layout(d);
    svg.replaceChildren();
    hits = [];
    drawGrid();

    const box = boundsOf(hullSolids(d));
    if (box) {
      const gear = runningLayout(d.running, box.min, box.max, d.hull.shape);
      if (side && d.running.style === 'wrap') {
        polygon(wrapLoop(d.hull.shape, TRACK_THICKNESS / 2).map((q): [number, number] => [q.z, q.y]), 'wheel');
      } else if (side) {
        for (const z of gear.roadZ) {
          const [x, y] = toPx(z, gear.axleY);
          draw('circle', { class: 'wheel', cx: x, cy: y, r: gear.radius * scale });
        }
      } else {
        for (const s of [1, -1]) {
          const ends = [gear.sprocket.z, gear.idler.z, ...gear.roadZ];
          const [z0, z1] = [Math.min(...ends) - gear.radius, Math.max(...ends) + gear.radius];
          const [x0, x1] = [s * (gear.x - gear.trackWidth / 2), s * (gear.x + gear.trackWidth / 2)];
          polygon([[z0, x0], [z1, x0], [z1, x1], [z0, x1]], 'wheel');
        }
      }
    }
    const [lower, upper] = [lowerSolid(d), upperSolid(d)];
    if (lower) polygon(outline(lower), 'shape');
    if (upper) polygon(outline(upper), 'shape upper');
    for (const t of d.turrets) {
      const solid = turretSolidById(d, t.id);
      if (solid) polygon(outline(solid, turretOriginOf(d, t.id)), 'ghost');
    }

    const errors = model.errors();
    for (const i of d.internals) {
      const b = internalBox(i, d);
      const off = i.mount !== 'hull' ? turretOriginOf(d, i.mount) : [0, 0, 0];
      if (!off || ![...b.min, ...b.max].every(Number.isFinite)) continue;
      const a = side ? 1 : 0;
      const [x0, y1] = toPx(b.min[2] + off[2], b.min[a] + off[a]);
      const [x1, y0] = toPx(b.max[2] + off[2], b.max[a] + off[a]);
      const invalid = errors.some((e) => e.includes(`"${i.id}"`));
      const cls = ['internal', `k-${i.kind}`, invalid ? 'bad' : '', i.id === link.selected ? 'sel' : ''].join(' ').replace(/ +/g, ' ').trim();
      draw('rect', { class: cls, x: x0, y: y0, width: Math.max(x1 - x0, 2), height: Math.max(y1 - y0, 2), rx: 4, 'data-testid': `int-${view}-${i.id}` });
      draw('text', { class: invalid ? 'internal-name bad' : 'internal-name', x: (x0 + x1) / 2, y: (y0 + y1) / 2 + 3, 'text-anchor': 'middle' }, i.mount !== 'hull' ? `${i.kind} (turret)` : i.kind);
      hits.push({ id: i.id, x0, y0, x1, y1 });
    }

    const sel = d.internals.find((i) => i.id === link.selected);
    readout.textContent = sel
      ? `${KIND_NAME[sel.kind]} "${sel.id}": x ${sel.pos[0].toFixed(2)}, y ${sel.pos[1].toFixed(2)}, z ${sel.pos[2].toFixed(2)} m`
      : 'click a part to select it, drag to move it';
  }

  const local = (e: MouseEvent): XY => {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  function pick([x, y]: XY): string | null {
    const found = hits.filter((h) => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
    // The smallest box wins, so a small one inside a big one can still be reached.
    found.sort((p, q) => (p.x1 - p.x0) * (p.y1 - p.y0) - (q.x1 - q.x0) * (q.y1 - q.y0));
    return found[0]?.id ?? null;
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const at = local(e);
    const id = pick(at);
    link.selected = id;
    const part = model.design.internals.find((i) => i.id === id);
    if (part) {
      const a = side ? 1 : 0;
      drag = { id: part.id, dz: part.pos[2] - (at[0] - cx) / scale, dv: part.pos[a] - (cy - at[1]) / scale, moved: false };
      link.dragging = true;
      model.beginDrag();
      svg.setPointerCapture(e.pointerId);
    }
    opts.onChange();
  });
  svg.addEventListener('pointermove', (e) => {
    const at = local(e);
    if (!drag) {
      svg.style.cursor = pick(at) ? 'grab' : 'default';
      return;
    }
    svg.style.cursor = 'grabbing';
    const part = model.design.internals.find((i) => i.id === drag!.id);
    if (!part) return;
    const z = snap((at[0] - cx) / scale + drag.dz);
    const v = snap((cy - at[1]) / scale + drag.dv);
    const pos: V3 = side ? [part.pos[0], v, z] : [v, part.pos[1], z];
    drag.moved = true;
    model.moveInternal(part.id, pos);
    opts.onChange();
  });
  const release = (): void => {
    if (!drag) return;
    drag = null;
    link.dragging = false;
    model.endDrag();
    svg.style.cursor = 'default';
    opts.onChange();
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('lostpointercapture', release);

  const resizes = new ResizeObserver(render);
  resizes.observe(svg);

  return {
    el,
    render,
    dispose() {
      resizes.disconnect();
      el.remove();
    },
  };
}
