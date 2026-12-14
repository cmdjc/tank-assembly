import { describe, expect, it } from 'vitest';
import { defaultPaint, MAX_FOLIAGE } from '../../src/tank/camo';
import { mountPoint, onSurface } from '../../src/tank/mounting';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { V3 } from '../../src/tank/types';
import { BuilderModel } from '../../src/ui/builderModel';

describe('painting in the builder', () => {
  it('gives a pattern a second colour and keeps the base', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setPattern('stripes')).toBe(true);
    expect(m.design.paint.pattern).toBe('stripes');
    expect(m.design.paint.colors.length).toBe(2);
    expect(m.design.paint.colors[0]).toBe(defaultPaint().colors[0]);
    expect(m.errors()).toEqual([]);
    m.undo();
    expect(m.design.paint).toEqual(defaultPaint());
    m.redo();
    expect(m.design.paint.pattern).toBe('stripes');
  });

  it('sets, adds and removes colours, up to three', () => {
    const m = new BuilderModel(scoutPreset());
    m.setPattern('blotches');
    expect(m.setPaintColor(1, 0x123456)).toBe(true);
    expect(m.setPaintColor(2, 0x654321)).toBe(true);
    expect(m.design.paint.colors.slice(1)).toEqual([0x123456, 0x654321]);
    expect(m.setPaintColor(3, 0)).toBe(false);
    expect(m.setPaintColor(0, -1)).toBe(false);
    expect(m.removePaintColor()).toBe(true);
    expect(m.design.paint.colors.length).toBe(2);
    expect(m.removePaintColor()).toBe(false);
  });

  it('takes a ready set of colours at once', () => {
    const m = new BuilderModel(scoutPreset());
    m.setPaintColors([0xc2a56b, 0x8f6b45]);
    expect(m.design.paint.colors).toEqual([0xc2a56b, 0x8f6b45]);
    m.undo();
    expect(m.design.paint).toEqual(defaultPaint());
  });

  it('clamps the pattern size, and one slider gesture is one undo step', () => {
    const m = new BuilderModel(scoutPreset());
    m.beginDrag();
    m.setPaintScale(1.5);
    m.setPaintScale(9);
    m.endDrag();
    expect(m.design.paint.scale).toBe(2);
    expect(m.setPaintScale(NaN)).toBe(false);
    m.undo();
    expect(m.design.paint.scale).toBe(1);
  });
});

describe('foliage in the builder', () => {
  it('adds bunches on the armor, apart from each other, up to the limit', () => {
    for (const preset of [scoutPreset, casematePreset, leePreset]) {
      const m = new BuilderModel(preset());
      for (let i = 0; i < MAX_FOLIAGE; i++) expect(m.addFoliage()).not.toBeNull();
      expect(m.addFoliage()).toBeNull();
      expect(m.errors()).toEqual([]);
      const at = m.design.foliage.map((f) => mountPoint(m.design, f.mount));
      for (let i = 0; i < 4; i++) {
        for (let j = i + 1; j < 4; j++) {
          expect(Math.hypot(...at[i].map((v, k) => v - at[j][k]))).toBeGreaterThan(0.35);
        }
      }
    }
  });

  it('removes, resizes and undoes', () => {
    const m = new BuilderModel(scoutPreset());
    const id = m.addFoliage()!;
    expect(m.setFoliageScale(id, 5)).toBe(true);
    expect(m.design.foliage[0].scale).toBe(1.6);
    expect(m.setFoliageScale('nothing', 1)).toBe(false);
    expect(m.removeFoliage(id)).toBe(true);
    expect(m.removeFoliage(id)).toBe(false);
    expect(m.design.foliage).toEqual([]);
    m.undo();
    expect(m.design.foliage.map((f) => f.id)).toEqual([id]);
  });

  it('drags a bunch over the armor like a part', () => {
    const m = new BuilderModel(scoutPreset());
    const id = m.addFoliage()!;
    const before = m.design.foliage[0].mount;
    expect(m.movePart(id, [0, 1, 2.2], [0, 0.868, 0.496])).toBe(true);
    const moved = m.design.foliage[0];
    expect(moved.mount.body).toBe('hull');
    expect(moved.mount.pos).not.toEqual(before.pos);
    expect(onSurface(m.design, moved)).toBe(true);
    expect(m.setPartMount(id, before)).toBe(true);
    expect(m.design.foliage[0].mount).toEqual(before);
    // A mount off the armor is snapped back to it.
    m.setPartMount(id, { body: 'hull', pos: [0, 9, 0] as V3, normal: [0, 1, 0] });
    expect(onSurface(m.design, m.design.foliage[0])).toBe(true);
  });
});

describe('nets and smoke launchers in the builder', () => {
  it('chooses what a net covers, not a turret that is not there', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setNets('both')).toBe(true);
    expect(m.design.nets).toBe('both');
    m.undo();
    expect(m.design.nets).toBe('none');
    const c = new BuilderModel(casematePreset());
    expect(c.setNets('turret')).toBe(false);
    expect(c.setNets('both')).toBe(false);
    expect(c.setNets('hull')).toBe(true);
    expect(c.errors()).toEqual([]);
  });

  it('fits launchers, which cost and weigh', () => {
    const m = new BuilderModel(scoutPreset());
    const before = m.stats();
    expect(m.setSmoke('heavy')).toBe(true);
    expect(m.stats().cost).toBeGreaterThan(before.cost);
    expect(m.stats().mass).toBeGreaterThan(before.mass);
    m.undo();
    expect(m.design.smoke).toBe('none');
  });
});
