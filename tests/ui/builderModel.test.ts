import { describe, expect, it } from 'vitest';
import { BuilderModel, edgeInsertCandidates, hullOutline, wheelControlsActive } from '../../src/ui/builderModel';
import { computeStats } from '../../src/tank/design';
import { onSurface } from '../../src/tank/mounting';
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
    expect(m.design.turrets[0].shape[0].z).toBe(2);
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

describe('superstructure, barrel and track end editing', () => {
  it('toggles the superstructure with undo', () => {
    const m = new BuilderModel(scoutPreset());
    m.setUpper(true);
    expect(m.design.hull.upper).not.toBeNull();
    expect(m.errors()).toEqual([]);
    m.undo();
    expect(m.design.hull.upper).toBeNull();
    m.redo();
    m.setUpper(false);
    expect(m.design.hull.upper).toBeNull();
  });

  it('moves, adds and removes points of the upper block, rejecting broken shapes', () => {
    const m = new BuilderModel(leePreset());
    expect(m.movePoint('upper', 1, { z: 0.8 })).toBe(true);
    expect(m.design.hull.upper![1].z).toBeCloseTo(0.8);
    const before = JSON.stringify(m.design);
    expect(m.movePoint('upper', 1, { z: NaN })).toBe(false);
    expect(m.movePoint('upper', 0, { z: 0, y: 1.2 })).toBe(false); // would bury a corner
    expect(JSON.stringify(m.design)).toBe(before);
    expect(new BuilderModel(scoutPreset()).movePoint('upper', 0, { z: 1 })).toBe(false);
  });

  it('sets the gun length clamped, rejects non-finite values and is one undo step', () => {
    const m = new BuilderModel(leePreset());
    expect(m.setGunLength('turret', 1000)).toBe(true);
    expect(m.design.turrets[0].gun.length).toBe(70);
    expect(m.setGunLength('casemate', -5)).toBe(true);
    expect(m.design.casemate!.gun.length).toBe(20);
    const before = JSON.stringify(m.design);
    expect(m.setGunLength('turret', NaN)).toBe(false);
    expect(m.setGunLength('turret', Infinity)).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
    m.beginDrag();
    for (const v of [30, 35, 40]) m.setGunLength('turret', v);
    m.endDrag();
    m.undo();
    expect(m.design.turrets[0].gun.length).toBe(70);
    expect(new BuilderModel(casematePreset()).setGunLength('turret', 40)).toBe(false);
  });

  it('moves a track end within limits, rejects overlap, and undoes in one step', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setTrackEnd('front', 5, 5)).toBe(true);
    expect(m.design.running.ends.front).toEqual({ z: 1.2, y: 0.8 });
    const before = JSON.stringify(m.design);
    expect(m.setTrackEnd('rear', NaN, 0)).toBe(false);
    expect(m.setTrackEnd('front', -0.4, -0.2)).toBe(false); // into the front road wheel
    expect(JSON.stringify(m.design)).toBe(before);
    m.beginDrag();
    m.setTrackEnd('rear', 0.3, 0.2);
    m.setTrackEnd('rear', 0.6, 0.4);
    m.endDrag();
    m.undo();
    expect(m.design.running.ends.rear).toEqual({ z: 0, y: 0 });
  });
});

describe('BuilderModel cheeks', () => {
  it('starts without a cheek and gets one as deep as it is wide from the first value', () => {
    const m = box();
    expect(m.cheek('hull')).toEqual({ depth: 0, width: 0 });
    expect(m.setCheek('hull', { width: 0.4 })).toBe(true);
    expect(m.design.hull.cheek).toEqual({ width: 0.4, depth: 0.4 });
    m.setCheek('hull', { depth: 1.5 });
    expect(m.design.hull.cheek).toEqual({ width: 0.4, depth: 1.5 });
  });

  it('keeps following the first value through one gesture', () => {
    const m = box();
    m.beginDrag();
    m.setCheek('hull', { depth: 0.1 });
    m.setCheek('hull', { depth: 0.7 });
    m.endDrag();
    expect(m.cheek('hull')).toEqual({ depth: 0.7, width: 0.7 });
    m.undo();
    expect(m.design.hull.cheek).toBeUndefined();
    m.redo();
    expect(m.cheek('hull')).toEqual({ depth: 0.7, width: 0.7 });
  });

  it('clamps width to the centreline and depth to the rear', () => {
    const m = box();
    m.setCheek('hull', { depth: 99, width: 99 });
    expect(m.cheek('hull')).toEqual({ depth: 4, width: 1 });
    m.setCheek('hull', { depth: -3 });
    expect(m.cheek('hull')).toEqual({ depth: 0, width: 1 });
    m.setCheek('hull', { depth: 0, width: 0 });
    expect(m.design.hull.cheek).toBeUndefined();
  });

  it('refuses a missing body and values that are not numbers', () => {
    const m = box();
    expect(m.setCheek('upper', { depth: 1 })).toBe(false);
    expect(m.setCheek('hull', { depth: NaN })).toBe(false);
    expect(m.design).toEqual(boxDesign());
  });

  it('edits superstructure and turret cheeks separately', () => {
    const m = new BuilderModel(leePreset());
    m.setCheek('upper', { depth: 0.5, width: 0.3 });
    m.setCheek('turret', { depth: 0.2, width: 0.2 });
    expect(m.design.hull.upperCheek).toEqual({ depth: 0.5, width: 0.3 });
    expect(m.design.turrets[0].cheek).toEqual({ depth: 0.2, width: 0.2 });
    expect(m.design.hull.cheek).toBeUndefined();
  });

  it('drops the superstructure cheek with the superstructure', () => {
    const m = new BuilderModel(leePreset());
    m.setCheek('upper', { depth: 0.5, width: 0.3 });
    m.setUpper(false);
    expect(m.design.hull.upperCheek).toBeUndefined();
  });

  it('mounts a new hull gun on a pointed nose', () => {
    const d = boxDesign();
    d.hull.cheek = { depth: 2, width: 1 };
    const m = new BuilderModel(d);
    m.setCasemate(true);
    expect(m.errors().filter((e) => e.includes('hull gun'))).toEqual([]);
  });
});

describe('BuilderModel fitted parts', () => {
  const stillFitted = (m: BuilderModel) => m.design.parts.every((p) => onSurface(m.design, p));

  it('keeps parts on the armor through every shape edit', () => {
    const m = new BuilderModel(scoutPreset());
    m.setWidths('hull', [0, 1, 2, 3, 4, 5], [1.4, 1.4, 1.4, 1.4, 1.4, 1.4]);
    m.movePoint('hull', 1, { z: 2.9 });
    m.movePoint('turret', 1, { y: 0.9 });
    m.movePoint('turret', 2, { y: 0.9 });
    m.setCheek('turret', { depth: 0.6, width: 0.4 });
    m.setCheek('hull', { depth: 1, width: 0.8 });
    expect(stillFitted(m)).toBe(true);
    expect(m.errors()).toEqual([]);
  });

  it('drops the turret sight with the turret, and undo brings it back', () => {
    const m = new BuilderModel(leePreset());
    m.setTurret(false);
    expect(m.design.parts.filter((p) => p.kind === 'sight')).toHaveLength(1);
    expect(stillFitted(m)).toBe(true);
    m.undo();
    expect(m.design).toEqual(leePreset());
  });
});

describe('running style', () => {
  it('setRunningStyle switches and keeps other running values', () => {
    const m = box();
    const before = JSON.parse(JSON.stringify(m.design.running));
    m.setRunningStyle('wrap');
    expect(m.design.running.style).toBe('wrap');
    expect({ ...m.design.running, style: undefined }).toEqual({ ...before, style: undefined });
    m.setRunningStyle('wheels');
    expect(m.design.running).toEqual(before);
    expect('style' in m.design.running).toBe(false);
  });

  it('wheel controls are ignored for wrap', () => {
    const m = box();
    expect(wheelControlsActive(m.design.running)).toBe(true);
    m.setRunningStyle('wrap');
    expect(wheelControlsActive(m.design.running)).toBe(false);
  });

  it('wrap tracks cost and weigh more than 4 wheels on the same hull', () => {
    for (const make of [boxDesign, scoutPreset, leePreset]) {
      const wheels = make();
      wheels.running.wheelCount = 4;
      const wrap = JSON.parse(JSON.stringify(wheels)) as Design;
      wrap.running.style = 'wrap';
      const [a, b] = [computeStats(wheels), computeStats(wrap)];
      expect(Number.isFinite(b.mass)).toBe(true);
      expect(b.mass).toBeGreaterThan(a.mass);
      expect(b.cost).toBeGreaterThan(a.cost);
    }
  });
});
