import { describe, it, expect } from 'vitest';
import {
  saveDesign,
  loadDesign,
  listDesigns,
  loadProgress,
  saveProgress,
} from '../src/logic/storage';
import { makeStarterDesign, validateDesign } from '../src/logic/design';
import type { TankDesign } from '../src/parts/types';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  key(i: number) {
    return Array.from(this.m.keys())[i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

const DKEY = (s: number) => `tank-assembly:design:${s}`;
const PKEY = 'tank-assembly:progress';

describe('designs', () => {
  it('roundtrips a design', () => {
    const s = new MemoryStorage();
    const d = makeStarterDesign();
    saveDesign(2, d, s);
    expect(loadDesign(2, s)).toEqual(d);
  });

  it('keeps slots independent', () => {
    const s = new MemoryStorage();
    const a: TankDesign = { ...makeStarterDesign(), name: 'A' };
    const b: TankDesign = { ...makeStarterDesign(), name: 'B' };
    saveDesign(0, a, s);
    saveDesign(4, b, s);
    expect(loadDesign(0, s)?.name).toBe('A');
    expect(loadDesign(4, s)?.name).toBe('B');
    expect(loadDesign(1, s)).toBeNull();
  });

  it('listDesigns has length 5 with nulls for empty slots', () => {
    const s = new MemoryStorage();
    expect(listDesigns(s)).toEqual([null, null, null, null, null]);
    saveDesign(3, makeStarterDesign(), s);
    const l = listDesigns(s);
    expect(l).toHaveLength(5);
    expect(l[3]?.name).toBe('Starter');
    expect(l[0]).toBeNull();
  });

  it('returns null for corrupt JSON and non-object data', () => {
    const s = new MemoryStorage();
    s.setItem(DKEY(0), '{not json');
    s.setItem(DKEY(1), '42');
    s.setItem(DKEY(2), 'null');
    s.setItem(DKEY(3), '[1,2]');
    expect(loadDesign(0, s)).toBeNull();
    expect(loadDesign(1, s)).toBeNull();
    expect(loadDesign(2, s)).toBeNull();
    expect(loadDesign(3, s)).toBeNull();
    expect(listDesigns(s)).toEqual([null, null, null, null, null]);
  });

  it('drops unknown part ids and keeps valid parts', () => {
    const s = new MemoryStorage();
    const d = makeStarterDesign();
    const raw = { ...d, parts: [...d.parts, { uid: 'x', defId: 'warp-drive', pos: [0, 0, 0], rot: 0 }] };
    s.setItem(DKEY(0), JSON.stringify(raw));
    const out = loadDesign(0, s);
    expect(out?.parts).toEqual(d.parts);
  });

  it('drops malformed parts and keeps the rest', () => {
    const s = new MemoryStorage();
    const d = makeStarterDesign();
    const bad = [
      null,
      'str',
      { uid: 'a', defId: 'hull-light', pos: 'oops', rot: 0 },
      { uid: 'b', defId: 'hull-light', pos: [0, 0], rot: 0 },
      { uid: 'c', defId: 'hull-light', pos: [0, '1', 0], rot: 0 },
      { uid: 'd', defId: 'hull-light', pos: [0, 0, 0], rot: 7 },
      { uid: 'e', defId: 'hull-light', pos: [0, 0, 0], rot: '1' },
      { uid: 'f', defId: 'hull-light', pos: [0.5, 0, 0], rot: 0 },
      { uid: 'g', defId: 'hull-light', pos: [0, 0, NaN], rot: 0 },
      { uid: 5, defId: 'hull-light', pos: [0, 0, 0], rot: 0 },
    ];
    s.setItem(DKEY(0), JSON.stringify({ name: 'N', parts: [...bad, ...d.parts] }));
    expect(loadDesign(0, s)?.parts).toEqual(d.parts);
  });

  it('coerces missing name to Untitled and missing parts to empty', () => {
    const s = new MemoryStorage();
    s.setItem(DKEY(0), JSON.stringify({ parts: [] }));
    s.setItem(DKEY(1), JSON.stringify({ name: 3 }));
    expect(loadDesign(0, s)).toEqual({ name: 'Untitled', parts: [] });
    expect(loadDesign(1, s)).toEqual({ name: 'Untitled', parts: [] });
  });

  it.each([-1, 5, 1.5, NaN])('throws RangeError for slot %s on save', (slot) => {
    expect(() => saveDesign(slot, makeStarterDesign(), new MemoryStorage())).toThrow(RangeError);
  });

  it('loadDesign with out-of-range slot returns null', () => {
    expect(loadDesign(9, new MemoryStorage())).toBeNull();
  });

  it('a roundtripped starter design still validates', () => {
    const s = new MemoryStorage();
    saveDesign(0, makeStarterDesign(), s);
    const out = loadDesign(0, s);
    expect(out).not.toBeNull();
    expect(validateDesign(out as TankDesign).valid).toBe(true);
  });
});

describe('progress', () => {
  it('defaults to 0 when missing or corrupt', () => {
    const s = new MemoryStorage();
    expect(loadProgress(s)).toEqual({ levelsCompleted: 0 });
    s.setItem(PKEY, '{oops');
    expect(loadProgress(s)).toEqual({ levelsCompleted: 0 });
    s.setItem(PKEY, 'null');
    expect(loadProgress(s)).toEqual({ levelsCompleted: 0 });
  });

  it('roundtrips', () => {
    const s = new MemoryStorage();
    saveProgress({ levelsCompleted: 2 }, s);
    expect(loadProgress(s)).toEqual({ levelsCompleted: 2 });
  });

  it('clamps on save', () => {
    const s = new MemoryStorage();
    const cases: [unknown, number][] = [[-3, 0], [99, 3], [NaN, 0], ['2', 2], [1.7, 1]];
    for (const [input, want] of cases) {
      saveProgress({ levelsCompleted: input as number }, s);
      expect(JSON.parse(s.getItem(PKEY) as string).levelsCompleted).toBe(want);
    }
  });

  it('clamps on load', () => {
    const s = new MemoryStorage();
    const cases: [unknown, number][] = [[-3, 0], [99, 3], [null, 0], ['2', 2], [1.7, 1], ['abc', 0]];
    for (const [input, want] of cases) {
      s.setItem(PKEY, JSON.stringify({ levelsCompleted: input }));
      expect(loadProgress(s).levelsCompleted).toBe(want);
    }
  });
});

describe('no store available', () => {
  it('does not throw and returns defaults', () => {
    // Vitest runs in node: globalThis.localStorage is undefined.
    expect(typeof (globalThis as { localStorage?: unknown }).localStorage).toBe('undefined');
    expect(() => saveDesign(0, makeStarterDesign())).not.toThrow();
    expect(() => saveProgress({ levelsCompleted: 1 })).not.toThrow();
    expect(loadDesign(0)).toBeNull();
    expect(listDesigns()).toEqual([null, null, null, null, null]);
    expect(loadProgress()).toEqual({ levelsCompleted: 0 });
  });

  it('still throws RangeError for a bad slot without a store', () => {
    expect(() => saveDesign(7, makeStarterDesign())).toThrow(RangeError);
  });
});
