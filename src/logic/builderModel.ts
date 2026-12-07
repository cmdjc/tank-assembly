import { getPart } from '../parts/catalog';
import type { PlacedPart, TankDesign } from '../parts/types';
import { cellsOf, computeStats, validateDesign } from './design';
import type { TankStats } from './design';

type Rot = 0 | 1 | 2 | 3;

function cloneDesign(d: TankDesign): TankDesign {
  return { name: d.name, parts: d.parts.map((p) => ({ ...p, pos: [...p.pos] as [number, number, number] })) };
}

/** Pure editing state for the builder screen. No rendering dependencies. */
export class BuilderModel {
  design: TankDesign;
  rot: Rot = 0;
  selected: string | null = null;

  private undoStack: TankDesign[] = [];
  private redoStack: TankDesign[] = [];
  private nextId = 1;

  constructor(private readonly unlockedAfter: number, initial?: TankDesign) {
    this.design = initial ? cloneDesign(initial) : { name: 'My Tank', parts: [] };
  }

  private isAvailable(defId: string): boolean {
    const def = getPart(defId);
    return !!def && def.unlockedAfter <= this.unlockedAfter;
  }

  select(defId: string | null): boolean {
    if (defId === null) {
      this.selected = null;
      return true;
    }
    if (!this.isAvailable(defId)) return false;
    this.selected = defId;
    return true;
  }

  private newUid(): string {
    const used = new Set(this.design.parts.map((p) => p.uid));
    let uid: string;
    do uid = `p${this.nextId++}`;
    while (used.has(uid));
    return uid;
  }

  private pushUndo(): void {
    this.undoStack.push(cloneDesign(this.design));
    this.redoStack = [];
  }

  /** True if placing would succeed (available part, no negative y, no overlap). */
  canPlace(defId: string, pos: [number, number, number]): boolean {
    if (!this.isAvailable(defId)) return false;
    const cand: PlacedPart = { uid: '?', defId, pos, rot: this.rot };
    const cells = cellsOf(cand);
    if (cells.length === 0 || cells.some((c) => c[1] < 0)) return false;
    const taken = new Set<string>();
    for (const p of this.design.parts) for (const c of cellsOf(p)) taken.add(c.join(','));
    return !cells.some((c) => taken.has(c.join(',')));
  }

  place(defId: string, pos: [number, number, number]): boolean {
    if (!this.canPlace(defId, pos)) return false;
    this.pushUndo();
    this.design.parts.push({ uid: this.newUid(), defId, pos: [pos[0], pos[1], pos[2]], rot: this.rot });
    return true;
  }

  remove(uid: string): void {
    if (!this.design.parts.some((p) => p.uid === uid)) return;
    this.pushUndo();
    this.design.parts = this.design.parts.filter((p) => p.uid !== uid);
  }

  rotate(): void {
    this.rot = ((this.rot + 1) % 4) as Rot;
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(cloneDesign(this.design));
    this.design = prev;
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(cloneDesign(this.design));
    this.design = next;
    return true;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.pushUndo();
    this.design = { name: this.design.name, parts: [] };
  }

  load(d: TankDesign): void {
    this.pushUndo();
    this.design = cloneDesign(d);
  }

  stats(): TankStats {
    return computeStats(this.design);
  }

  validation(): { valid: boolean; errors: string[] } {
    return validateDesign(this.design);
  }
}
