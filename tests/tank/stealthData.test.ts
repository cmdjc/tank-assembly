import { describe, expect, it } from 'vitest';
import {
  DECOY_SPECS,
  MUD_ID,
  MUFFLER_SPECS,
  SKIRT_SPEED_FACTOR,
  SKIRTS_ID,
  SMOKE_SPECS,
  STEALTH_GEAR,
} from '../../src/tank/camo';
import { computeStats, validate } from '../../src/tank/design';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { loadDesign, parseDesign, saveDesign } from '../../src/tank/storage';
import type { Design } from '../../src/tank/types';
import baseline from './stealthBaseline.json';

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

describe('stealth data', () => {
  it('old designs load and compute identical stats', () => {
    for (const [name, make] of Object.entries({ scout: scoutPreset, lee: leePreset, casemate: casematePreset })) {
      expect(JSON.parse(JSON.stringify(computeStats(make())))).toEqual((baseline as Record<string, unknown>)[name]);
      const d = make();
      expect(roundTrip(d)).toEqual(d);
    }
  });

  it('presets are unchanged', () => {
    for (const make of [scoutPreset, leePreset, casematePreset]) {
      const d = make();
      expect(d.mud).toBeUndefined();
      expect(d.muffler).toBeUndefined();
      expect(d.decoy).toBeUndefined();
      expect(validate(d)).toEqual([]);
    }
  });

  const items: [string, Partial<Design>, number, number][] = [
    ['mud', { mud: true }, 40, 15],
    ['skirts', { skirts: true }, 300, 60],
    ['flashHider', { flashHider: true }, 15, 50],
    ['silencer', { silencer: true }, 40, 120],
    ['muffler', { muffler: 'muffler' }, 30, 80],
    ['quiet', { muffler: 'quiet' }, 90, 260],
    ['decoy light', { decoy: 'light' }, 25, 70],
    ['decoy heavy', { decoy: 'heavy' }, 45, 130],
    ['smoke dense', { smoke: 'dense' }, 70, 320],
    ['smoke engine', { smoke: 'engine' }, 40, 200],
  ];

  it.each(items)('each gear item adds exactly its mass and cost: %s', (_n, patch, kg, cost) => {
    const base = computeStats(scoutPreset());
    const d = { ...scoutPreset(), ...patch };
    const s = computeStats(d);
    expect(s.mass - base.mass).toBeCloseTo(kg, 6);
    expect(s.cost - base.cost).toBe(cost); // the muffler's lost power does not discount the engine's price
    expect(validate(d)).toEqual([]);
  });

  it('muffler and quiet engine reduce power and top speed by their factors', () => {
    const base = computeStats(scoutPreset());
    expect(MUFFLER_SPECS.muffler).toMatchObject({ mass: 30, cost: 80, powerFactor: 0.97, noise: 0.6 });
    expect(MUFFLER_SPECS.quiet).toMatchObject({ mass: 90, cost: 260, powerFactor: 0.88, noise: 0.35 });
    for (const m of ['muffler', 'quiet'] as const) {
      const s = computeStats({ ...scoutPreset(), muffler: m });
      expect(s.power).toBeCloseTo(base.power * MUFFLER_SPECS[m].powerFactor, 9);
      // the factor applies before power-to-weight, so top speed follows from the lower power and higher mass
      expect(s.powerToWeight).toBeCloseTo((base.power * MUFFLER_SPECS[m].powerFactor) / s.mass, 12);
      expect(s.topSpeed).toBeCloseTo(80 * Math.sqrt(s.powerToWeight), 9);
      expect(s.topSpeed).toBeLessThan(base.topSpeed);
    }
  });

  it('skirts reduce top speed by 3 percent', () => {
    expect(SKIRT_SPEED_FACTOR).toBe(0.97);
    const lee = leePreset();
    const base = computeStats(lee);
    const s = computeStats({ ...lee, skirts: true });
    const noFactor = Math.min(80 * Math.sqrt(s.powerToWeight), 1e9);
    expect(s.topSpeed).toBeCloseTo(noFactor * 0.97, 9);
    expect(s.power).toBe(base.power);
  });

  it('adaptive paint costs 400 and a plain paint costs 0', () => {
    const base = computeStats(scoutPreset());
    const d = scoutPreset();
    d.paint = { pattern: 'adaptive', colors: [0x445533, 0x886644, 0x223322], scale: 1 };
    const s = computeStats(d);
    expect(s.cost - base.cost).toBe(400);
    expect(s.mass).toBe(base.mass);
    expect(validate(d)).toEqual([]);
    d.paint.colors = [];
    expect(validate(d).length).toBeGreaterThan(0);
    const stripes = scoutPreset();
    stripes.paint = { pattern: 'stripes', colors: [0x445533, 0x886644], scale: 1 };
    expect(computeStats(stripes).cost).toBe(base.cost);
  });

  it('gear specs match the table', () => {
    expect(STEALTH_GEAR.mud).toEqual({ mass: 40, cost: 15 });
    expect(STEALTH_GEAR.skirts).toEqual({ mass: 300, cost: 60 });
    expect(STEALTH_GEAR.flashHider).toEqual({ mass: 15, cost: 50 });
    expect(STEALTH_GEAR.silencer).toEqual({ mass: 40, cost: 120 });
    expect(DECOY_SPECS.light).toMatchObject({ uses: 1, mass: 25, cost: 70 });
    expect(DECOY_SPECS.heavy).toMatchObject({ uses: 2, mass: 45, cost: 130 });
    expect(MUD_ID).toBe('mud');
    expect(SKIRTS_ID).toBe('skirts');
  });

  it('dense and engine smoke specs match the table', () => {
    expect(SMOKE_SPECS.dense).toMatchObject({ salvos: 3, mass: 70, cost: 320 });
    expect(SMOKE_SPECS.engine).toMatchObject({ salvos: 4, mass: 40, cost: 200 });
    expect(SMOKE_SPECS.dense.name).toBeTruthy();
    expect(SMOKE_SPECS.light).toEqual({ name: 'Light launchers', salvos: 2, mass: 35, cost: 150 });
    expect(SMOKE_SPECS.heavy).toEqual({ name: 'Heavy launchers', salvos: 3, mass: 50, cost: 220 });
  });

  it('a design with every new item still validates', () => {
    const d: Design = {
      ...scoutPreset(),
      mud: true,
      skirts: true,
      flashHider: true,
      silencer: true,
      muffler: 'quiet',
      decoy: 'heavy',
      smoke: 'engine',
      paint: { pattern: 'adaptive', colors: [0x445533, 0x886644], scale: 1 },
    };
    expect(validate(d)).toEqual([]);
  });

  it('storage round-trips every new field', () => {
    const d: Design = {
      ...scoutPreset(),
      mud: true,
      skirts: true,
      flashHider: true,
      silencer: true,
      muffler: 'muffler',
      decoy: 'light',
      smoke: 'dense',
      paint: { pattern: 'adaptive', colors: [0x445533, 0x886644, 0x223322], scale: 1.5 },
    };
    expect(roundTrip(d)).toEqual(d);
    expect(roundTrip({ ...d, smoke: 'engine', muffler: 'quiet', decoy: 'heavy' })).toMatchObject({ smoke: 'engine', muffler: 'quiet', decoy: 'heavy' });
  });

  it('a missing field loads as none and false or none values are omitted', () => {
    const loaded = roundTrip(scoutPreset())!;
    for (const k of ['mud', 'skirts', 'flashHider', 'silencer', 'muffler', 'decoy']) expect(k in loaded).toBe(false);
    const l2 = raw(scoutPreset(), { mud: false, skirts: 'yes', flashHider: 1, silencer: false, muffler: 'none', decoy: 'none' })!;
    expect(l2).not.toBeNull();
    for (const k of ['mud', 'skirts', 'flashHider', 'silencer', 'muffler', 'decoy']) expect(k in l2).toBe(false);
  });

  it('an unknown muffler, decoy or smoke value rejects the save', () => {
    expect(raw(scoutPreset(), { muffler: 'loud' })).toBeNull();
    expect(raw(scoutPreset(), { muffler: 3 })).toBeNull();
    expect(raw(scoutPreset(), { decoy: 'giant' })).toBeNull();
    expect(raw(scoutPreset(), { smoke: 'thick' })).toBeNull();
    expect(raw(scoutPreset(), { paint: { pattern: 'plaid', colors: [1], scale: 1 } })).toBeNull();
  });

  it('storage clamps nothing silently: an out-of-range value rejects', () => {
    expect(raw(scoutPreset(), { paint: { pattern: 'adaptive', colors: [1, 2, 3, 4], scale: 1 } })).toBeNull();
    expect(raw(scoutPreset(), { paint: { pattern: 'adaptive', colors: [], scale: 1 } })).toBeNull();
    expect(raw(scoutPreset(), { paint: { pattern: 'adaptive', colors: [1], scale: 99 } })).toBeNull();
  });
});
