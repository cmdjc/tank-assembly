import { describe, expect, it } from 'vitest';
import { ADAPTIVE_PAINT_COST, DECOY_SPECS, MUFFLER_SPECS, SMOKE_SPECS, STEALTH_GEAR } from '../../src/tank/camo';
import { loadDesign, saveDesign } from '../../src/tank/storage';
import { scoutPreset } from '../../src/tank/presets';
import { describeDecoy, describeFlashHider, describeMud, describeMuffler, describePaintPattern, describeSilencer, describeSkirts, describeSmoke } from '../../src/ui/camoText';
import { BuilderModel } from '../../src/ui/builderModel';
import type { Design } from '../../src/tank/types';

const json = (m: BuilderModel) => JSON.stringify(m.design);

/** One call is exactly one undo step: undo restores the design from before it. */
function oneStep(m: BuilderModel, act: () => unknown): void {
  const before = json(m);
  expect(act()).toBe(true);
  expect(json(m)).not.toBe(before);
  m.undo();
  expect(json(m)).toBe(before);
  m.redo();
}

function memoryStore(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe('stealth gear in the builder model', () => {
  it('every setter is one undo step', () => {
    const m = new BuilderModel(scoutPreset());
    oneStep(m, () => m.setMud(true));
    oneStep(m, () => m.setSkirts(true));
    oneStep(m, () => m.setMuffler('quiet'));
    oneStep(m, () => m.setFlashHider(true));
    oneStep(m, () => m.setSilencer(true));
    oneStep(m, () => m.setDecoy('heavy'));
    oneStep(m, () => m.setSmoke('dense'));
    oneStep(m, () => m.setPattern('adaptive'));
  });

  it('a no-op returns false and changes nothing', () => {
    const m = new BuilderModel(scoutPreset());
    const before = json(m);
    expect(m.setMud(false)).toBe(false);
    expect(m.setSkirts(false)).toBe(false);
    expect(m.setMuffler('none')).toBe(false);
    expect(m.setFlashHider(false)).toBe(false);
    expect(m.setSilencer(false)).toBe(false);
    expect(m.setDecoy('none')).toBe(false);
    m.setMud(true);
    expect(m.setMud(true)).toBe(false);
    m.setMuffler('muffler');
    expect(m.setMuffler('muffler')).toBe(false);
    m.setDecoy('light');
    expect(m.setDecoy('light')).toBe(false);
    m.undo();
    m.undo();
    m.undo();
    expect(json(m)).toBe(before);
  });

  it('invalid input returns false and never throws', () => {
    const m = new BuilderModel(scoutPreset());
    const before = json(m);
    expect(m.setMuffler('loud' as never)).toBe(false);
    expect(m.setDecoy('huge' as never)).toBe(false);
    expect(m.setSmoke('gas' as never)).toBe(false);
    expect(m.setPattern('plaid' as never)).toBe(false);
    expect(m.setMud('yes' as never)).toBe(false);
    expect(json(m)).toBe(before);
  });

  it('setting back to the default removes the field', () => {
    const m = new BuilderModel(scoutPreset());
    const plain = json(m);
    m.setMud(true);
    m.setSkirts(true);
    m.setMuffler('muffler');
    m.setFlashHider(true);
    m.setSilencer(true);
    m.setDecoy('light');
    for (const k of ['mud', 'skirts', 'muffler', 'flashHider', 'silencer', 'decoy'] as const) expect(m.design[k]).toBeDefined();
    expect(m.setMud(false)).toBe(true);
    expect(m.setSkirts(false)).toBe(true);
    expect(m.setMuffler('none')).toBe(true);
    expect(m.setFlashHider(false)).toBe(true);
    expect(m.setSilencer(false)).toBe(true);
    expect(m.setDecoy('none')).toBe(true);
    for (const k of ['mud', 'skirts', 'muffler', 'flashHider', 'silencer', 'decoy']) expect(k in m.design).toBe(false);
    expect(json(m)).toBe(plain);
  });

  it('mass, cost, power and top speed follow the gear', () => {
    const m = new BuilderModel(scoutPreset());
    const base = m.stats();
    m.setMud(true);
    expect(m.stats().mass - base.mass).toBeCloseTo(STEALTH_GEAR.mud.mass, 3);
    expect(m.stats().cost - base.cost).toBeCloseTo(STEALTH_GEAR.mud.cost, 3);
    m.setMud(false);
    m.setSkirts(true);
    expect(m.stats().mass - base.mass).toBeCloseTo(STEALTH_GEAR.skirts.mass, 3);
    expect(m.stats().topSpeed).toBeLessThan(base.topSpeed);
    m.setSkirts(false);
    m.setMuffler('quiet');
    expect(m.stats().power).toBeCloseTo(base.power * MUFFLER_SPECS.quiet.powerFactor, 3);
    expect(m.stats().mass - base.mass).toBeCloseTo(MUFFLER_SPECS.quiet.mass, 3);
    m.setMuffler('none');
    m.setDecoy('heavy');
    expect(m.stats().cost - base.cost).toBeCloseTo(DECOY_SPECS.heavy.cost, 3);
    m.setDecoy('none');
    m.setFlashHider(true);
    m.setSilencer(true);
    expect(m.stats().mass - base.mass).toBeCloseTo(STEALTH_GEAR.flashHider.mass + STEALTH_GEAR.silencer.mass, 3);
    m.setFlashHider(false);
    m.setSilencer(false);
    m.setSmoke('dense');
    expect(m.stats().cost - base.cost).toBeCloseTo(SMOKE_SPECS.dense.cost, 3);
    m.setSmoke('none');
    m.setPattern('adaptive');
    expect(m.stats().cost - base.cost).toBeCloseTo(ADAPTIVE_PAINT_COST, 3);
  });

  it('the new smoke types and the adaptive pattern are selectable', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setSmoke('dense')).toBe(true);
    expect(m.design.smoke).toBe('dense');
    expect(m.setSmoke('engine')).toBe(true);
    expect(m.design.smoke).toBe('engine');
    expect(m.setPattern('adaptive')).toBe(true);
    expect(m.design.paint.pattern).toBe('adaptive');
    expect(m.errors()).toEqual([]);
  });

  it('gear survives saving and loading', () => {
    const m = new BuilderModel(scoutPreset());
    m.setMud(true);
    m.setSkirts(true);
    m.setMuffler('quiet');
    m.setFlashHider(true);
    m.setSilencer(true);
    m.setDecoy('heavy');
    m.setSmoke('engine');
    m.setPattern('adaptive');
    const store = memoryStore();
    expect(saveDesign(0, m.design, store)).toBe(true);
    const loaded = loadDesign(0, store) as Design;
    expect(loaded).not.toBeNull();
    const m2 = new BuilderModel(scoutPreset());
    m2.load(loaded);
    expect(m2.design).toMatchObject({ mud: true, skirts: true, muffler: 'quiet', flashHider: true, silencer: true, decoy: 'heavy', smoke: 'engine' });
    expect(m2.design.paint.pattern).toBe('adaptive');
    expect(m2.stats().cost).toBe(m.stats().cost);
  });
});

describe('stealth gear in plain words', () => {
  it('prices and effects appear in the info lines', () => {
    expect(describeSmoke('dense')).toContain('lasts 25 s');
    expect(describeSmoke('dense')).toContain(`${SMOKE_SPECS.dense.mass} kg`);
    expect(describeSmoke('dense')).toContain(`cost ${SMOKE_SPECS.dense.cost}`);
    expect(describeSmoke('engine')).toContain('forms behind the hull');
    expect(describeSmoke('engine')).toContain('4 salvos');
    expect(describeMud()).toContain(`${STEALTH_GEAR.mud.mass} kg`);
    expect(describeMud()).toContain(`cost ${STEALTH_GEAR.mud.cost}`);
    expect(describeSkirts()).toContain(`${STEALTH_GEAR.skirts.mass} kg`);
    expect(describeFlashHider()).toMatch(/tank-wide/i);
    expect(describeSilencer()).toMatch(/tank-wide/i);
    expect(describeMuffler('quiet')).toContain(`${MUFFLER_SPECS.quiet.mass} kg`);
    expect(describeMuffler('none')).toContain('No muffler');
    expect(describeDecoy('heavy')).toContain('2');
    expect(describeDecoy('heavy')).toContain(`cost ${DECOY_SPECS.heavy.cost}`);
    expect(describeDecoy('none')).toContain('No decoy');
    expect(describePaintPattern('adaptive')).toContain(`cost ${ADAPTIVE_PAINT_COST}`);
    expect(describePaintPattern('solid')).toBe('');
  });
});
