// The screen mask and reticle of a crew view, drawn as SVG over the 3D picture.
import type { MaskKind, StationStatus, ViewWindow } from './views';

export interface OverlayModel {
  status: StationStatus;
  mask: MaskKind;
  window: ViewWindow;
  title: string;
  message: string;
  /** Screen x (-1..1) of the cupola's pillars. */
  pillars: number[];
  /** Where the shell would land, in screen coordinates (-1..1, y up); null without a sight or off the picture. */
  reticle: { x: number; y: number } | null;
  /** The rangefinder's reading; null for other views. */
  range: string | null;
  /** The telescopic sight's magnification in all, e.g. "x16.0"; null for other views. */
  magnification: string | null;
}

export interface ViewOverlay {
  /** null hides the overlay (the chase view). */
  update(m: OverlayModel | null): void;
  dispose(): void;
}

const NS = 'http://www.w3.org/2000/svg';
const BLACK = '#050607';
const STEEL = '#23272a';
const EDGE = '#59626a';
const INK = '#0b0d0e';

type Attrs = Record<string, string | number>;

function el(parent: Element, tag: string, attrs: Attrs = {}, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
}

/** The window's outline in pixels. */
interface Frame {
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** Half width and half height of the window. */
  a: number;
  b: number;
}

const rectPath = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
const circlePath = (cx: number, cy: number, r: number): string => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

/** The window's hole, as a path. */
function hole(mask: MaskKind, f: Frame): string {
  const { cx, cy, a, b } = f;
  if (mask === 'telescopic' || mask === 'rangefinder' || mask === 'sight-armored' || mask === 'sight-armored-open') return circlePath(cx, cy, b);
  if (mask === 'periscope' || mask === 'cupola-periscopes') {
    // A prism seen from below: narrower at the top than at the bottom.
    const k = Math.min(a, b) * 0.18;
    return `M${cx - a + k} ${cy - b}L${cx + a - k} ${cy - b}L${cx + a} ${cy + b}L${cx - a} ${cy + b}z`;
  }
  const corner = mask === 'slit' || mask === 'cupola-slits' ? Math.min(a, b) * 0.45 : Math.min(a, b) * 0.12;
  return rectPath(cx - a, cy - b, 2 * a, 2 * b, corner);
}

function bolts(svg: Element, points: [number, number][], r: number): void {
  for (const [x, y] of points) {
    el(svg, 'circle', { cx: x, cy: y, r, fill: '#3b4146', stroke: BLACK, 'stroke-width': 2 });
    el(svg, 'line', { x1: x - r * 0.6, y1: y + r * 0.6, x2: x + r * 0.6, y2: y - r * 0.6, stroke: BLACK, 'stroke-width': 2 });
  }
}

/** Everything that frames the picture and stays still while the view does. */
function drawFrame(svg: Element, mask: MaskKind, f: Frame): void {
  const { w, h, cx, cy, a, b } = f;
  if (mask === 'iron') return;
  if (mask === 'head-out') {
    // The commander's head is out: only the rim of the hatch below his chin.
    const ry = h * 0.2;
    el(svg, 'path', {
      d: `M0 ${h}V${h - ry * 0.55}Q${cx} ${h - ry * 1.35} ${w} ${h - ry * 0.55}V${h}H${w * 0.86}Q${cx} ${h - ry * 0.75} ${w * 0.14} ${h}z`,
      fill: STEEL,
      stroke: EDGE,
      'stroke-width': 4,
    });
    return;
  }
  const outline = hole(mask, f);
  el(svg, 'path', { d: `M0 0H${w}V${h}H0z${outline}`, fill: BLACK, 'fill-rule': 'evenodd' });
  // The lip of the opening.
  el(svg, 'path', { d: outline, fill: 'none', stroke: STEEL, 'stroke-width': 26 });
  el(svg, 'path', { d: outline, fill: 'none', stroke: EDGE, 'stroke-width': 3 });

  const inset = 34;
  const corners: [number, number][] = [
    [cx - a - inset, cy - b - inset],
    [cx + a + inset, cy - b - inset],
    [cx - a - inset, cy + b + inset],
    [cx + a + inset, cy + b + inset],
  ];
  if (mask === 'block') {
    // Thick glass: a green tint and a second edge behind the first.
    el(svg, 'path', { d: outline, fill: '#7fd0a0', opacity: 0.09 });
    el(svg, 'path', { d: rectPath(cx - a + 30, cy - b + 24, 2 * a - 60, 2 * b - 48, 12), fill: 'none', stroke: '#9fd8bd', 'stroke-width': 2, opacity: 0.45 });
    bolts(svg, [...corners, [cx, cy - b - inset], [cx, cy + b + inset]], 10);
  } else if (mask === 'periscope' || mask === 'sight-periscope') {
    el(svg, 'path', { d: outline, fill: '#8fc8ff', opacity: 0.08 });
    // The housing steps in toward the lower mirror.
    el(svg, 'path', { d: rectPath(cx - a - 56, cy - b - 44, 2 * a + 112, 2 * b + 88, 18), fill: 'none', stroke: STEEL, 'stroke-width': 10 });
    el(svg, 'line', { x1: cx - a + 24, y1: cy - b + 30, x2: cx - a + 130, y2: cy - b + 30, stroke: '#dff0ff', 'stroke-width': 5, opacity: 0.35 });
    bolts(svg, corners, 9);
  } else if (mask === 'visor-open') {
    // The raised flap hangs over the opening, on its two stays.
    const top = cy - b;
    el(svg, 'rect', { x: cx - a * 0.8, y: top - 30, width: a * 1.6, height: 48, rx: 6, fill: STEEL, stroke: EDGE, 'stroke-width': 3 });
    for (const x of [cx - a * 0.55, cx + a * 0.55]) el(svg, 'rect', { x: x - 6, y: top - 40, width: 12, height: 70, fill: '#3b4146', stroke: BLACK });
    bolts(svg, corners, 9);
  } else if (mask === 'slit' || mask === 'cupola-slits') {
    bolts(svg, corners, 8);
  }
}

function drawPillars(g: Element, mask: MaskKind, f: Frame, pillars: number[]): void {
  g.replaceChildren();
  if (mask !== 'cupola-slits' && mask !== 'cupola-periscopes') return;
  const width = f.w * (mask === 'cupola-slits' ? 0.055 : 0.085);
  for (const x of pillars) {
    const at = f.cx + x * f.cx - width / 2;
    el(g, 'rect', { x: at, y: f.cy - f.b - 14, width, height: 2 * f.b + 28, fill: BLACK });
    for (const side of [at, at + width]) el(g, 'line', { x1: side, y1: f.cy - f.b, x2: side, y2: f.cy + f.b, stroke: EDGE, 'stroke-width': 3 });
  }
}

const line = (g: Element, x1: number, y1: number, x2: number, y2: number, width: number): void => {
  // A pale edge keeps a black line readable against dark ground.
  el(g, 'line', { x1, y1, x2, y2, stroke: '#fff', 'stroke-width': width + 2, opacity: 0.35 });
  el(g, 'line', { x1, y1, x2, y2, stroke: INK, 'stroke-width': width });
};

/** The sight's markings round the point where the shell would land. */
function drawReticle(g: Element, mask: MaskKind, f: Frame, x: number, y: number): void {
  const r = Math.max(f.b, 200);
  if (mask === 'telescopic') {
    line(g, x - r * 2, y, x - 40, y, 3);
    line(g, x + 40, y, x + r * 2, y, 3);
    line(g, x, y + 40, x, y + r * 2, 3);
    line(g, x, y - 10, x - 12, y + 14, 3);
    line(g, x, y - 10, x + 12, y + 14, 3);
    for (let i = 1; i <= 4; i++) {
      for (const side of [-1, 1]) line(g, x + side * (40 + i * 30), y - (i % 2 ? 6 : 11), x + side * (40 + i * 30), y, 2);
    }
  } else if (mask === 'rangefinder') {
    // The split line of a coincidence rangefinder, with a diamond on the mark.
    line(g, x - r * 2, y, x - 26, y, 2);
    line(g, x + 26, y, x + r * 2, y, 2);
    for (const [dx, dy] of [[0, -16], [16, 0], [0, 16], [-16, 0]]) {
      const [nx, ny] = dy ? [-dy, 0] : [0, dx];
      line(g, x + dx, y + dy, x + nx, y + ny, 2);
    }
    for (let i = -6; i <= 6; i++) if (i) line(g, x + i * 45, y, x + i * 45, y + (i % 3 ? 7 : 14), 2);
    line(g, x, y - f.b, x, y - 40, 2);
  } else if (mask === 'iron') {
    // A thin front post in its ring, and below it the rear notch between its two ears.
    el(g, 'circle', { cx: x, cy: y, r: 44, fill: 'none', stroke: INK, 'stroke-width': 5 });
    el(g, 'path', { d: `M${x - 3} ${y + 44}L${x - 1} ${y}h2L${x + 3} ${y + 44}z`, fill: INK });
    el(g, 'rect', { x: x - 3, y: y + 44, width: 6, height: 34, fill: INK });
    el(g, 'path', {
      d: `M${x - 86} ${y + 112}q14 -10 28 0l26 36q32 30 64 0l26 -36q14 -10 28 0l-20 ${f.h}h-132z`,
      fill: STEEL,
      stroke: INK,
      'stroke-width': 3,
    });
  } else if (mask === 'sight-periscope') {
    line(g, x, y, x - 18, y + 24, 3);
    line(g, x, y, x + 18, y + 24, 3);
    for (const side of [-1, 1]) for (let i = 1; i <= 3; i++) line(g, x + side * i * 42, y, x + side * (i * 42 + 20), y, 3);
    line(g, x, y + 36, x, y + 90, 2);
  } else {
    // Armoured sight: three heavy posts, pointing in at the mark.
    const thick = mask === 'sight-armored' ? 9 : 6;
    line(g, x - r * 2, y, x - 46, y, thick);
    line(g, x + 46, y, x + r * 2, y, thick);
    line(g, x, y + 30, x, y + r * 2, thick);
    el(g, 'path', { d: `M${x} ${y}l-9 30h18z`, fill: INK, stroke: '#fff', 'stroke-width': 1, 'stroke-opacity': 0.4 });
  }
}

/** A part that shows nothing: blacked out, and cracked if it was destroyed. */
function drawBlind(svg: Element, m: OverlayModel, f: Frame): void {
  const { w, h, cx, cy } = f;
  el(svg, 'rect', { x: 0, y: 0, width: w, height: h, fill: BLACK });
  if (m.status === 'destroyed') {
    const centre: [number, number] = [w * 0.57, h * 0.4];
    // Cracks running out from where the shell struck, and two rings of fractures between them.
    const rays = [0.1, 0.75, 1.5, 2.2, 2.75, 3.5, 4.3, 4.9, 5.6];
    const at = (angle: number, radius: number): string => `${centre[0] + Math.cos(angle) * radius} ${centre[1] + Math.sin(angle) * radius}`;
    rays.forEach((angle, i) => {
      el(svg, 'path', {
        d: `M${centre[0]} ${centre[1]}L${at(angle + 0.08, h * 0.2)}L${at(angle - 0.05, h * 0.45)}L${at(angle + 0.04, w)}`,
        fill: 'none',
        stroke: '#c9d6dc',
        'stroke-width': i % 2 ? 1.5 : 3,
        opacity: 0.7,
      });
    });
    for (const radius of [h * 0.11, h * 0.27]) {
      el(svg, 'path', {
        d: `M${rays.map((angle, i) => at(angle + 0.06, radius * (i % 2 ? 1.15 : 0.9))).join('L')}z`,
        fill: 'none',
        stroke: '#9fb0b8',
        'stroke-width': 1.5,
        opacity: 0.55,
      });
    }
  }
  el(svg, 'rect', { x: cx - 300, y: cy + h * 0.12, width: 600, height: 54, rx: 8, fill: '#1b1f24', stroke: EDGE });
  el(svg, 'text', { x: cx, y: cy + h * 0.12 + 34, 'text-anchor': 'middle', 'font-size': 19, fill: '#f2f2f2', 'data-testid': 'view-message' }, m.message);
}

export function createViewOverlay(root: HTMLElement): ViewOverlay {
  const svg = document.createElementNS(NS, 'svg');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none;font-family:sans-serif';
  svg.setAttribute('data-testid', 'view-overlay');
  root.appendChild(svg);
  let key = '';
  let pillarKey = '';
  let pillars: Element | null = null;
  let reticle: Element | null = null;
  let range: Element | null = null;
  let power: Element | null = null;

  return {
    update(m) {
      svg.style.display = m ? 'block' : 'none';
      if (!m) {
        key = '';
        return;
      }
      const w = root.clientWidth || window.innerWidth;
      const h = root.clientHeight || window.innerHeight;
      const f: Frame = { w, h, cx: w / 2, cy: h / 2, a: (m.window.halfW * w) / 2, b: (m.window.halfH * h) / 2 };
      const next = [m.status, m.mask, m.title, w, h, Math.round(f.a), Math.round(f.b)].join('|');
      if (next !== key) {
        key = next;
        pillarKey = '';
        pillars = reticle = range = power = null;
        svg.replaceChildren();
        svg.dataset.mask = m.mask;
        svg.dataset.status = m.status;
        if (m.status !== 'ok') drawBlind(svg, m, f);
        else {
          const clip = el(el(svg, 'defs'), 'clipPath', { id: 'view-window' });
          el(clip, 'path', { d: m.mask === 'iron' || m.mask === 'head-out' ? `M0 0H${w}V${h}H0z` : hole(m.mask, f) });
          // The reticle lies in the picture, under the frame; the pillars are part of the frame.
          reticle = el(el(svg, 'g', { 'clip-path': 'url(#view-window)' }), 'g', { 'data-testid': 'reticle' });
          drawFrame(svg, m.mask, f);
          // Cut at the sides of the window, or a pillar just past one would show on the black.
          const columns = el(el(svg, 'defs'), 'clipPath', { id: 'view-columns' });
          el(columns, 'rect', { x: f.cx - f.a, y: 0, width: 2 * f.a, height: h });
          pillars = el(svg, 'g', { 'clip-path': 'url(#view-columns)' });
          if (m.range !== null) {
            const y = Math.min(f.cy + f.b * 0.62, h - 90);
            el(svg, 'rect', { x: f.cx - 90, y: y - 26, width: 180, height: 36, rx: 6, fill: INK, opacity: 0.75 });
            range = el(svg, 'text', { x: f.cx, y, 'text-anchor': 'middle', 'font-size': 22, 'font-family': 'monospace', fill: '#ffd070', 'data-testid': 'range' });
          }
          if (m.magnification !== null) {
            const y = Math.min(f.cy + f.b * 0.82, h - 40);
            el(svg, 'rect', { x: f.cx - 44, y: y - 22, width: 88, height: 30, rx: 6, fill: INK, opacity: 0.75 });
            power = el(svg, 'text', { x: f.cx, y, 'text-anchor': 'middle', 'font-size': 18, 'font-family': 'monospace', fill: '#f2f2f2', 'data-testid': 'magnification' });
          }
        }
        el(svg, 'text', { x: f.cx, y: 30, 'text-anchor': 'middle', 'font-size': 16, fill: '#f2f2f2', stroke: '#000', 'stroke-width': 3, 'paint-order': 'stroke', 'data-testid': 'view-title' }, m.title);
      }
      if (pillars) {
        const at = m.pillars.map((x) => x.toFixed(3)).join();
        if (at !== pillarKey) {
          pillarKey = at;
          drawPillars(pillars, m.mask, f, m.pillars);
        }
      }
      if (reticle && (m.mask === 'telescopic' || m.mask === 'rangefinder' || m.mask === 'iron' || m.mask.startsWith('sight-'))) {
        if (!reticle.firstChild) drawReticle(el(reticle, 'g'), m.mask, f, 0, 0);
        const g = reticle.firstChild as SVGElement;
        g.style.display = m.reticle ? '' : 'none';
        if (m.reticle) g.setAttribute('transform', `translate(${f.cx * (1 + m.reticle.x)} ${f.cy * (1 - m.reticle.y)})`);
      }
      if (range && range.textContent !== m.range) range.textContent = m.range;
      if (power && power.textContent !== m.magnification) power.textContent = m.magnification;
    },
    dispose() {
      svg.remove();
    },
  };
}
