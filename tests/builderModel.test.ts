import { describe, expect, it } from 'vitest';
import { BuilderModel } from '../src/logic/builderModel';
import { computeStats, makeStarterDesign, validateDesign } from '../src/logic/design';

describe('BuilderModel', () => {
  it('places a valid part', () => {
    const m = new BuilderModel(0);
    expect(m.place('hull-light', [0, 0, 0])).toBe(true);
    expect(m.design.parts).toHaveLength(1);
    expect(m.design.name).toBe('My Tank');
  });
  it('rejects overlap', () => {
    const m = new BuilderModel(0);
    m.place('hull-light', [0, 0, 0]);
    expect(m.place('armor-plate', [1, 1, 1])).toBe(false);
    expect(m.design.parts).toHaveLength(1);
  });
  it('rejects locked part at low unlock and accepts at higher', () => {
    expect(new BuilderModel(1).place('hull-heavy', [0, 0, 0])).toBe(false);
    expect(new BuilderModel(2).place('hull-heavy', [0, 0, 0])).toBe(true);
  });
  it('rejects unknown id', () => {
    expect(new BuilderModel(3).place('nope', [0, 0, 0])).toBe(false);
  });
  it('rejects negative y', () => {
    expect(new BuilderModel(0).place('hull-light', [0, -1, 0])).toBe(false);
  });
  it('rot=1 swaps extents for overlap', () => {
    const m = new BuilderModel(0);
    m.place('armor-plate', [0, 0, 0]); // 2x2x1 occupies x0-1, z0
    m.rotate(); // now 1x2x2
    expect(m.rot).toBe(1);
    expect(m.place('armor-plate', [0, 0, 1])).toBe(true); // x0, z1-2
    expect(m.place('armor-plate', [0, 0, 2])).toBe(false); // overlaps z=2
    expect(m.design.parts[1].rot).toBe(1);
  });
  it('rotate cycles 0..3', () => {
    const m = new BuilderModel(0);
    for (let i = 0; i < 4; i++) m.rotate();
    expect(m.rot).toBe(0);
  });
  it('uids are unique across place/remove/place', () => {
    const m = new BuilderModel(0);
    m.place('armor-plate', [0, 0, 0]);
    const first = m.design.parts[0].uid;
    m.remove(first);
    m.place('armor-plate', [0, 0, 0]);
    m.place('armor-plate', [5, 0, 0]);
    const uids = m.design.parts.map((p) => p.uid);
    expect(new Set(uids).size).toBe(2);
    expect(uids).not.toContain(first);
  });
  it('undo/redo roundtrip, redo cleared by new action', () => {
    const m = new BuilderModel(0);
    expect(m.canUndo()).toBe(false);
    m.place('armor-plate', [0, 0, 0]);
    expect(m.undo()).toBe(true);
    expect(m.design.parts).toHaveLength(0);
    expect(m.canRedo()).toBe(true);
    expect(m.redo()).toBe(true);
    expect(m.design.parts).toHaveLength(1);
    m.undo();
    m.place('armor-plate', [3, 0, 0]);
    expect(m.canRedo()).toBe(false);
    expect(m.redo()).toBe(false);
  });
  it('remove then undo restores the same uid', () => {
    const m = new BuilderModel(0);
    m.place('armor-plate', [0, 0, 0]);
    const uid = m.design.parts[0].uid;
    m.remove(uid);
    expect(m.design.parts).toHaveLength(0);
    m.undo();
    expect(m.design.parts[0].uid).toBe(uid);
  });
  it('select of a locked part returns false and leaves selection', () => {
    const m = new BuilderModel(0);
    expect(m.select('armor-plate')).toBe(true);
    expect(m.select('engine-large')).toBe(false);
    expect(m.select('bogus')).toBe(false);
    expect(m.selected).toBe('armor-plate');
    expect(m.select(null)).toBe(true);
    expect(m.selected).toBeNull();
  });
  it('clear and load are undoable', () => {
    const m = new BuilderModel(0);
    m.load(makeStarterDesign());
    expect(m.design.parts).toHaveLength(7);
    m.clear();
    expect(m.design.parts).toHaveLength(0);
    m.undo();
    expect(m.design.parts).toHaveLength(7);
  });
  it('starter built via place() is valid with identical stats', () => {
    const m = new BuilderModel(0);
    for (const p of makeStarterDesign().parts) {
      while (m.rot !== p.rot) m.rotate();
      expect(m.place(p.defId, p.pos)).toBe(true);
    }
    expect(m.validation().valid).toBe(true);
    expect(validateDesign(m.design).valid).toBe(true);
    expect(m.stats()).toEqual(computeStats(makeStarterDesign()));
  });
  it('stats on empty design has no NaN', () => {
    const s = new BuilderModel(0).stats();
    for (const v of [s.mass, s.hp, s.powerToWeight, s.topSpeed, s.dps, s.reload, ...s.cog]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });
});
