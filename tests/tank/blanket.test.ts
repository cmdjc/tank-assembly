import { describe, expect, it } from 'vitest';
import { BLANKET, BLANKET_ID, STEALTH_GEAR } from '../../src/tank/camo';
import { BLANKET_FLOOR, BLANKET_LEFT, concealment, CONCEALMENT, type ConcealmentScene, type ConcealmentTarget } from '../../src/tank/concealment';
import { computeStats, validate } from '../../src/tank/design';
import { groundColor, hexOfLinear } from '../../src/tank/groundColor';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { loadDesign, parseDesign, saveDesign } from '../../src/tank/storage';
import { Terrain } from '../../src/tank/terrain';
import type { Design, V3 } from '../../src/tank/types';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}
const roundTrip = (d: Design): Design | null => {
  const s = new MemoryStorage();
  saveDesign(0, d, s);
  return loadDesign(0, s);
};
const raw = (d: Design, patch: Record<string, unknown>): Design | null => parseDesign({ ...JSON.parse(JSON.stringify(d)), ...patch });

const terrain = new Terrain();
const HERE: V3 = [0, 0.6, 0];
const EYE: V3 = [0, 2.6, -200];
const open: ConcealmentScene = { terrain, bushes: [], trees: [] };
const GROUND = hexOfLinear(groundColor(terrain, 0, 0));

const target = (design: Design, over: Partial<ConcealmentTarget> = {}): ConcealmentTarget => ({
  design,
  pos: HERE,
  motion: 0,
  revealed: false,
  foliage: design.foliage,
  nets: design.nets,
  ...over,
});
const of = (t: ConcealmentTarget) => concealment(t, EYE, open);
const hidden = (): Design => ({
  ...casematePreset(),
  paint: { pattern: 'blotches', colors: [GROUND, GROUND + 0x020202], scale: 1 },
  nets: 'hull',
  foliage: Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } })),
});

describe('blanket data', () => {
  it('adds 80 kg and 90 cost', () => {
    expect(STEALTH_GEAR.blanket).toEqual({ mass: 80, cost: 90 });
    expect(BLANKET_ID).toBe('blanket');
    const base = computeStats(scoutPreset());
    const fitted = computeStats({ ...scoutPreset(), blanket: true });
    expect(fitted.mass - base.mass).toBeCloseTo(80, 6);
    expect(fitted.cost - base.cost).toBe(90);
    expect(validate({ ...scoutPreset(), blanket: true })).toEqual([]);
  });

  it('round-trips storage and old saves load without it', () => {
    const d: Design = { ...scoutPreset(), blanket: true };
    expect(roundTrip(d)).toEqual(d);
    for (const p of [scoutPreset(), leePreset(), casematePreset()]) expect('blanket' in roundTrip(p)!).toBe(false);
    expect('blanket' in raw(scoutPreset(), { blanket: 'yes' })!).toBe(false);
    expect('blanket' in raw(scoutPreset(), { blanket: false })!).toBe(false);
  });
});

describe('blanket concealment', () => {
  it('constants', () => {
    expect([BLANKET_LEFT, BLANKET_FLOOR]).toEqual([0.6, 0.34]);
    expect(BLANKET).toMatchObject({ DEPLOY: 3, TRAVERSE: 0.5, OBSTRUCTION: 0.5 });
  });

  it('without a blanket, or in any other state, nothing changes', () => {
    const d = scoutPreset();
    const base = of(target(d));
    expect(of(target(d, { blanket: 'off' }))).toEqual(base);
    expect(of(target(d, { blanket: 'deploying' }))).toEqual(base);
    expect(of(target(d, { blanket: 'lost' }))).toEqual(base);
    expect(base.factor).toBeGreaterThanOrEqual(CONCEALMENT.FLOOR);
  });

  it('on: left x0.6, floor 0.34, counts as still', () => {
    // Painted to fit, so that the plain factor is below 1 and above the floor (it is clamped to 1 otherwise).
    const d: Design = { ...scoutPreset(), paint: { pattern: 'blotches', colors: [GROUND, GROUND + 0x020202], scale: 1 } };
    const plain = of(target(d));
    expect(plain.factor).toBeGreaterThan(CONCEALMENT.FLOOR);
    expect(plain.factor).toBeLessThan(0.85);
    const on = of(target(d, { blanket: 'on' }));
    expect(on.factor).toBeCloseTo(Math.max(BLANKET_FLOOR, plain.factor * BLANKET_LEFT), 6);
    expect(on.factor).toBeLessThan(plain.factor);
    // A moving tank under an on blanket still counts as fully still.
    const moving = of(target(d, { blanket: 'on', motion: 5 }));
    expect(moving.still).toBe(1);
    expect(moving.factor).toBeCloseTo(on.factor, 6);
    // Well hidden: the floor.
    const best = of(target(hidden(), { blanket: 'on' }));
    expect(best.factor).toBe(BLANKET_FLOOR);
    expect(best.amount).toBeCloseTo(1, 9);
    expect(of(target(hidden())).factor).toBeGreaterThanOrEqual(CONCEALMENT.FLOOR);
  });

  it('amount stays in 0..1 on the active floor, and a plain tank under an on blanket is well concealed', () => {
    const on = of(target(scoutPreset(), { blanket: 'on' }));
    expect(on.amount).toBeGreaterThanOrEqual(0.2);
    expect(on.amount).toBeLessThanOrEqual(1);
    expect(on.amount).toBeCloseTo((1 - on.factor) / (1 - BLANKET_FLOOR), 9);
  });

  it('a revealed tank under an on blanket is in plain view', () => {
    expect(of(target(scoutPreset(), { blanket: 'on', revealed: true })).factor).toBe(1);
  });
});
