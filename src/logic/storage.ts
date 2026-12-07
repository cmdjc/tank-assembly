import type { PlacedPart, TankDesign } from '../parts/types';
import { getPart } from '../parts/catalog';

export interface Progress {
  /** 0..3 */
  levelsCompleted: number;
}

const SLOTS = 5;
const MAX_LEVELS = 3;
const DESIGN_KEY = (slot: number) => `tank-assembly:design:${slot}`;
const PROGRESS_KEY = 'tank-assembly:progress';

function defaultStore(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    // Accessing localStorage can throw (e.g. blocked cookies).
    return null;
  }
}

function isValidSlot(slot: number): boolean {
  return Number.isInteger(slot) && slot >= 0 && slot < SLOTS;
}

function readJson(store: Storage | null, key: string): unknown {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sanitizePart(v: unknown): PlacedPart | null {
  if (!isRecord(v)) return null;
  const { uid, defId, pos, rot } = v;
  if (typeof uid !== 'string' || typeof defId !== 'string') return null;
  if (!getPart(defId)) return null;
  if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((n) => Number.isInteger(n))) return null;
  if (rot !== 0 && rot !== 1 && rot !== 2 && rot !== 3) return null;
  return { uid, defId, pos: [pos[0], pos[1], pos[2]], rot };
}

function clampLevels(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_LEVELS, Math.max(0, Math.floor(n)));
}

export function saveDesign(slot: number, d: TankDesign, store?: Storage): void {
  if (!isValidSlot(slot)) throw new RangeError(`Design slot must be an integer 0..${SLOTS - 1}, got ${slot}`);
  const s = store ?? defaultStore();
  if (!s) return;
  try {
    s.setItem(DESIGN_KEY(slot), JSON.stringify(d));
  } catch {
    // Quota or access errors must not crash the game.
  }
}

export function loadDesign(slot: number, store?: Storage): TankDesign | null {
  if (!isValidSlot(slot)) return null;
  const data = readJson(store ?? defaultStore(), DESIGN_KEY(slot));
  if (!isRecord(data)) return null;
  const name = typeof data.name === 'string' && data.name !== '' ? data.name : 'Untitled';
  const rawParts = Array.isArray(data.parts) ? data.parts : [];
  const parts: PlacedPart[] = [];
  for (const p of rawParts) {
    const clean = sanitizePart(p);
    if (clean) parts.push(clean);
  }
  return { name, parts };
}

export function listDesigns(store?: Storage): (TankDesign | null)[] {
  const s = store ?? defaultStore() ?? undefined;
  return Array.from({ length: SLOTS }, (_, i) => loadDesign(i, s));
}

export function loadProgress(store?: Storage): Progress {
  const data = readJson(store ?? defaultStore(), PROGRESS_KEY);
  if (!isRecord(data)) return { levelsCompleted: 0 };
  return { levelsCompleted: clampLevels(data.levelsCompleted) };
}

export function saveProgress(p: Progress, store?: Storage): void {
  const s = store ?? defaultStore();
  if (!s) return;
  try {
    s.setItem(PROGRESS_KEY, JSON.stringify({ levelsCompleted: clampLevels(p.levelsCompleted) }));
  } catch {
    // ignore
  }
}
