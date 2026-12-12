import { describe, expect, it } from 'vitest';
import { BuilderModel, edgeInsertCandidates, hullOutline } from '../../src/ui2/builderModel';
import { buildSolid } from '../../src/tank/geometry';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Shape } from '../../src/tank/types';

/** A scout with a plain box hull, so point positions are easy to reason about. */
function boxDesign(): Design {
  const d = scoutPreset();
  d.hull.shape = [
    { z: 2, y: 0, w: 1 },
    { z: 2, y: 1, w: 1 },
    { z: -2, y: 1, w: 1 },
    { z: -2, y: 0, w: 1 },
  ];
  return d;
}
const box = () => new BuilderModel(boxDesign());

describe('BuilderModel', () => {
  it('copies the initial design', () => {
    const d = boxDesign();
    const m = new BuilderModel(d);
    d.name = 'changed';
    expect(m.design.name).toBe('Scout');
  });

  it('moves a point', () => {
    const m = box();
    expect(m.movePoint('hull', 0, { z: 2.5 })).toBe(true);
    expect(m.design.hull.shape[0]).toEqual({ z: 2.5, y: 0, w: 1 });
  });

  it('rejects a move into the interior and keeps the shape', () => {
    const m = box();
    const before = structuredClone(m.design.hull.shape);
    expect(m.movePoint('hull', 1, { z: 0, y: 0.5 })).toBe(false);
    expect(m.design.hull.shape).toEqual(before);
  });

  it('rejects a move onto another point', () => {
    expect(box().movePoint('hull', 1, { z: 2, y: 0 })).toBe(false);
  });

  it('rejects NaN and a bad index', () => {
    const m = box();
    expect(m.movePoint('hull', 0, { z: NaN })).toBe(false);
    expect(m.movePoint('hull', 0, { w: Infinity })).toBe(false);
    expect(m.movePoint('hull', 9, { z: 1 })).toBe(false);
    expect(m.design.hull.shape[0]).toEqual({ z: 2, y: 0, w: 1 });
  });

  it('clamps to the limits of the target', () => {
    const m = box();
    expect(m.movePoint('hull', 0, { z: 99, w: 0.01 })).toBe(true);
    expect(m.design.hull.shape[0]).toEqual({ z: 4, y: 0, w: 0.5 });
    expect(m.movePoint('turret', 0, { z: 99 })).toBe(true);
    expect(m.design.turret!.shape[0].z).toBe(2);
  });

  it('refuses turret edits without a turret', () => {
    const m = new BuilderModel(casematePreset());
    expect(m.movePoint('turret', 0, { z: 1 })).toBe(false);
    expect(m.addPoint('turret', { z: 1, y: 1, w: 1 })).toBe(false);
  });

  it('makes one undo step of a whole drag', () => {
    const m = box();
    m.beginDrag();
    m.movePoint('hull', 0, { z: 2.2 });
    m.movePoint('hull', 0, { z: 2.4 });
    m.endDrag();
    m.undo();
    expect(m.design.hull.shape[0].z).toBe(2);
    expect(m.canUndo).toBe(false);
  });

  it('records no step for a drag that changed nothing', () => {
    const m = box();
    m.beginDrag();
    m.movePoint('hull', 1, { z: 0, y: 0.5 });
    m.endDrag();
    expect(m.canUndo).toBe(false);
  });

  it('adds and removes points within 4 to 8', () => {
    const m = box();
    expect(m.removePoint('hull', 0)).toBe(false);
    for (const p of [
      { z: 2.5, y: 0.5, w: 1 },
      { z: -2.5, y: 0.5, w: 1 },
      { z: 0, y: 1.3, w: 1 },
      { z: 1.5, y: 1.25, w: 1 },
    ]) {
      expect(m.addPoint('hull', p)).toBe(true);
    }
    expect(m.design.hull.shape).toHaveLength(8);
    expect(m.addPoint('hull', { z: -1.5, y: 1.25, w: 1 })).toBe(false);
    expect(m.removePoint('hull', 7)).toBe(true);
    expect(m.design.hull.shape).toHaveLength(7);
  });

  it('rejects adding a point inside the shape', () => {
    expect(box().addPoint('hull', { z: 0, y: 0.5, w: 0.5 })).toBe(false);
  });

  it('round-trips undo and redo, and a new edit drops the redo', () => {
    const m = box();
    const first = structuredClone(m.design);
    m.update((d) => void (d.hull.armor.front = 80));
    const second = structuredClone(m.design);
    m.undo();
    expect(m.design).toEqual(first);
    m.redo();
    expect(m.design).toEqual(second);
    m.undo();
    m.update((d) => void (d.hull.armor.side = 60));
    expect(m.canRedo).toBe(false);
  });

  it('ignores an update that would break a shape', () => {
    const m = box();
    m.update((d) => void (d.hull.shape[0].z = NaN));
    expect(m.design.hull.shape[0].z).toBe(2);
    expect(m.canUndo).toBe(false);
  });

  it('loads a copy of a design as an undoable step', () => {
    const m = box();
    const lee = leePreset();
    m.load(lee);
    lee.name = 'x';
    expect(m.design.name).toBe('Lee');
    m.undo();
    expect(m.design.name).toBe('Scout');
  });

  it('reports errors and stats of the current design', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.errors()).toEqual([]);
    const mass = m.stats().mass;
    m.update((d) => void (d.hull.armor.front = 150));
    expect(m.stats().mass).toBeGreaterThan(mass);
  });
});

describe('shape editor geometry', () => {
  it('outlines a point set, dropping interior points', () => {
    expect(hullOutline([[0, 0], [2, 0], [2, 2], [0, 2], [1, 1]])).toEqual([0, 1, 2, 3]);
  });

  const splits = (shape: Shape, a: number, b: number, view: 'side' | 'top') =>
    edgeInsertCandidates(shape, a, b, 0.5, view).some((p) => buildSolid([...shape, p]));

  it('offers a buildable new point for upper edges of a preset in the side view', () => {
    const s = scoutPreset().hull.shape;
    // nose, glacis, deck, rear plates
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 4]]) expect(splits(s, a, b, 'side')).toBe(true);
  });

  it('offers a buildable new point for a side edge in the top view', () => {
    const s = scoutPreset().hull.shape;
    expect(splits(s, 2, 3, 'top')).toBe(true);
  });
});
