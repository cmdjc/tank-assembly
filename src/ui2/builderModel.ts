// The builder's state and edit rules; no DOM.
import { cloneDesign, computeStats, validate, type Stats } from '../tank/design';
import { buildSolid } from '../tank/geometry';
import { LIMITS, type Design, type Shape, type ShapePoint } from '../tank/types';

export type ShapeTarget = 'hull' | 'turret';

export const clampTo = (v: number, key: string): number => Math.min(Math.max(v, LIMITS[key][0]), LIMITS[key][1]);

export const shapeOf = (d: Design, target: ShapeTarget): Shape | null =>
  target === 'hull' ? d.hull.shape : (d.turret?.shape ?? null);

function clampPoint(p: ShapePoint, target: ShapeTarget): ShapePoint {
  return { z: clampTo(p.z, `${target}Z`), y: clampTo(p.y, `${target}Y`), w: clampTo(p.w, `${target}W`) };
}

const finite = (p: Partial<ShapePoint>): boolean => Object.values(p).every((v) => Number.isFinite(v));

export class BuilderModel {
  private current: Design;
  private past: Design[] = [];
  private future: Design[] = [];
  private dragStart: Design | null = null;

  constructor(initial: Design) {
    this.current = cloneDesign(initial);
  }

  /** Replaced, never mutated, by every edit. */
  get design(): Design {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  errors(): string[] {
    return validate(this.current);
  }

  stats(): Stats {
    return computeStats(this.current);
  }

  movePoint(target: ShapeTarget, index: number, patch: Partial<ShapePoint>): boolean {
    const point = shapeOf(this.current, target)?.[index];
    if (!point || !finite(patch)) return false;
    const next = clampPoint({ ...point, ...patch }, target);
    return this.reshape(target, (shape) => shape.map((p, i) => (i === index ? next : p)));
  }

  addPoint(target: ShapeTarget, p: ShapePoint): boolean {
    if (!finite(p)) return false;
    return this.reshape(target, (shape) => [...shape, clampPoint(p, target)]);
  }

  removePoint(target: ShapeTarget, index: number): boolean {
    if (!shapeOf(this.current, target)?.[index]) return false;
    return this.reshape(target, (shape) => shape.filter((_, i) => i !== index));
  }

  /** For sliders and other fields. An edit that would break a shape is ignored. */
  update(mutate: (draft: Design) => void): void {
    const draft = cloneDesign(this.current);
    mutate(draft);
    for (const target of ['hull', 'turret'] as const) {
      const shape = shapeOf(draft, target);
      const before = shapeOf(this.current, target);
      if (shape && !buildSolid(shape) && before && buildSolid(before)) return;
    }
    this.commit(draft);
  }

  load(d: Design): void {
    this.endDrag();
    this.commit(cloneDesign(d));
  }

  undo(): void {
    this.endDrag();
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(this.current);
    this.current = previous;
  }

  redo(): void {
    this.endDrag();
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.current);
    this.current = next;
  }

  /** Edits up to endDrag() form a single undo step. */
  beginDrag(): void {
    this.dragStart ??= this.current;
  }

  endDrag(): void {
    const start = this.dragStart;
    this.dragStart = null;
    if (start && JSON.stringify(start) !== JSON.stringify(this.current)) this.remember(start);
  }

  private reshape(target: ShapeTarget, change: (shape: Shape) => Shape): boolean {
    const before = shapeOf(this.current, target);
    if (!before) return false;
    const shape = change(before);
    if (!buildSolid(shape)) return false;
    const draft = cloneDesign(this.current);
    if (target === 'hull') draft.hull.shape = shape;
    else draft.turret!.shape = shape;
    this.commit(draft);
    return true;
  }

  private commit(next: Design): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    if (!this.dragStart) this.remember(this.current);
    this.current = next;
  }

  private remember(d: Design): void {
    this.past.push(d);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
  }
}

/** Indices of the corners of the points' convex outline, counter-clockwise. */
export function hullOutline(points: [number, number][]): number[] {
  const order = points.map((_, i) => i).sort((a, b) => points[a][0] - points[b][0] || points[a][1] - points[b][1]);
  const chain = (list: number[]): number[] => {
    const out: number[] = [];
    for (const i of list) {
      while (out.length >= 2) {
        const [o, m, c] = [points[out[out.length - 2]], points[out[out.length - 1]], points[i]];
        if ((m[0] - o[0]) * (c[1] - o[1]) - (m[1] - o[1]) * (c[0] - o[0]) > 1e-9) break;
        out.pop();
      }
      out.push(i);
    }
    out.pop();
    return out;
  };
  return [...chain(order), ...chain([...order].reverse())];
}

/**
 * Points to try when splitting the edge between shape points `a` and `b` at fraction `t`.
 * A point exactly on an edge is not a corner, so each is pushed outward a little.
 */
export function edgeInsertCandidates(
  shape: Shape,
  a: number,
  b: number,
  t: number,
  view: 'side' | 'top',
): ShapePoint[] {
  const [p, q] = [shape[a], shape[b]];
  const mix = (key: keyof ShapePoint): number => p[key] + (q[key] - p[key]) * t;
  const at = { z: mix('z'), y: mix('y'), w: mix('w') };
  const nudges = [0.08, 0.04, 0.15, 0.02];
  if (view === 'top') return nudges.map((n) => ({ ...at, w: at.w + n }));

  const centre = (key: 'z' | 'y'): number => shape.reduce((sum, s) => sum + s[key], 0) / shape.length;
  const length = Math.hypot(q.z - p.z, q.y - p.y) || 1;
  let nz = (q.y - p.y) / length;
  let ny = -(q.z - p.z) / length;
  if (nz * (at.z - centre('z')) + ny * (at.y - centre('y')) < 0) {
    nz = -nz;
    ny = -ny;
  }
  return nudges.map((n) => ({ ...at, z: at.z + nz * n, y: at.y + ny * n }));
}
