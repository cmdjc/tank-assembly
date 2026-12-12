import { describe, expect, it } from 'vitest';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design } from '../../src/tank/types';
import { BuilderModel } from '../../src/ui2/builderModel';

const noInternals = (d: Design): Design => ({ ...d, internals: [] });
const problems = (m: BuilderModel, id: string): string[] => m.errors().filter((e) => e.includes(`"${id}"`));

describe('internals, turret and hull gun in the model', () => {
  it('adds each kind in a spot that fits and does not overlap', () => {
    const m = new BuilderModel(noInternals(leePreset()));
    for (const kind of ['engine', 'fuel', 'fuel', 'ammo'] as const) {
      const id = m.addInternal(kind);
      expect(id).not.toBeNull();
      expect(problems(m, id!)).toEqual([]);
    }
    expect(new Set(m.design.internals.map((i) => i.id)).size).toBe(4);
    expect(m.errors()).toEqual([]);
  });

  it('puts an internal on the 0.1 m grid and undoes in one step', () => {
    const m = new BuilderModel(noInternals(scoutPreset()));
    const id = m.addInternal('fuel')!;
    for (const v of m.design.internals[0].pos) expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThan(1e-6);
    expect(m.design.internals[0].id).toBe(id);
    m.undo();
    expect(m.design.internals).toEqual([]);
  });

  it('returns null and changes nothing when the hull is full', () => {
    const m = new BuilderModel(scoutPreset());
    let guard = 0;
    while (m.addInternal('fuel') !== null && guard++ < 200);
    expect(guard).toBeLessThan(200);
    const before = JSON.stringify(m.design);
    expect(m.addInternal('engine')).toBeNull();
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('adds ammo to the turret in turret coordinates, but nothing else', () => {
    const m = new BuilderModel(noInternals(leePreset()));
    const id = m.addInternal('ammo', 'turret')!;
    expect(id).not.toBeNull();
    expect(m.design.internals.find((i) => i.id === id)!.mount).toBe('turret');
    expect(problems(m, id)).toEqual([]);
    expect(m.addInternal('engine', 'turret')).toBeNull();
    expect(new BuilderModel(noInternals(casematePreset())).addInternal('ammo', 'turret')).toBeNull();
  });

  it('moves, rotates and removes', () => {
    const m = new BuilderModel(leePreset());
    const id = m.design.internals[1].id;
    m.moveInternal(id, [0.3, 0.5, 0.1]);
    expect(m.design.internals[1].pos).toEqual([0.3, 0.5, 0.1]);
    const before = JSON.stringify(m.design);
    m.moveInternal(id, [NaN, 0, 0]);
    m.moveInternal('nope', [0, 0, 0]);
    expect(JSON.stringify(m.design)).toBe(before);
    m.moveInternal(id, [100, -100, 100]);
    expect(m.design.internals[1].pos.every((v) => Math.abs(v) <= 6)).toBe(true);
    const axis = m.design.internals[1].axis;
    m.rotateInternal(id);
    expect(m.design.internals[1].axis).not.toBe(axis);
    expect(m.removeInternal(id)).toBe(true);
    expect(m.removeInternal(id)).toBe(false);
    expect(m.design.internals.some((i) => i.id === id)).toBe(false);
  });

  it('lets an internal be moved to an invalid spot, with a named error', () => {
    const m = new BuilderModel(leePreset());
    const id = m.design.internals[0].id;
    m.moveInternal(id, [3, 0.5, 0]);
    expect(problems(m, id).length).toBeGreaterThan(0);
  });

  it('adds a turret that fits and removes it with its internals', () => {
    const m = new BuilderModel(casematePreset());
    expect(m.design.turret).toBeNull();
    m.setTurret(true);
    expect(m.design.turret).not.toBeNull();
    expect(m.errors()).toEqual([]);
    m.addInternal('ammo', 'turret');
    expect(m.design.internals.some((i) => i.mount === 'turret')).toBe(true);
    m.setTurret(false);
    expect(m.design.turret).toBeNull();
    expect(m.design.internals.some((i) => i.mount === 'turret')).toBe(false);
    m.undo();
    expect(m.design.turret).not.toBeNull();
    expect(m.design.internals.some((i) => i.mount === 'turret')).toBe(true);
  });

  it('adding what exists or removing what is missing changes nothing', () => {
    const m = new BuilderModel(leePreset());
    const before = JSON.stringify(m.design);
    m.setTurret(true);
    m.setCasemate(true);
    expect(JSON.stringify(m.design)).toBe(before);
    const none = new BuilderModel(scoutPreset());
    none.setCasemate(false);
    expect(none.canUndo).toBe(false);
  });

  it('adds a hull gun on the front plate of every preset hull', () => {
    for (const make of [scoutPreset, leePreset, casematePreset]) {
      const d = make();
      d.casemate = null;
      const m = new BuilderModel(d);
      m.setCasemate(true);
      expect(m.design.casemate).not.toBeNull();
      expect(m.errors().filter((e) => e.includes('hull gun'))).toEqual([]);
    }
  });

  it('adds a turret to every preset hull without a ring error', () => {
    for (const make of [scoutPreset, leePreset, casematePreset]) {
      const d = make();
      d.turret = null;
      d.internals = d.internals.filter((i) => i.mount === 'hull');
      const m = new BuilderModel(d);
      m.setTurret(true);
      expect(m.errors().filter((e) => e.includes('ring'))).toEqual([]);
    }
  });
});
