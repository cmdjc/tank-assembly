import { describe, expect, it } from 'vitest';
import { BuilderModel } from '../../src/ui/builderModel';
import { casematePreset, leePreset } from '../../src/tank/presets';
import { MAX_TURRETS } from '../../src/tank/types';
import { turretById } from '../../src/tank/turrets';
import { validate } from '../../src/tank/design';

const lee = () => new BuilderModel(leePreset());
const ids = (m: BuilderModel) => m.design.turrets.map((t) => t.id);

/** Lee with a second turret standing on the first, and a third on the second. */
function stacked(): BuilderModel {
  const m = lee();
  expect(m.addTurret('t1')).toBe('t2');
  expect(m.addTurret('t2')).toBe('t3');
  return m;
}

describe('addTurret', () => {
  it('adds a valid turret on the hull with a fresh id and selects it', () => {
    const m = lee();
    const id = m.addTurret(null);
    expect(id).toBe('t2');
    expect(ids(m)).toEqual(['t1', 't2']);
    expect(turretById(m.design, 't2')?.parent).toBeNull();
    expect(m.selectedTurretId).toBe('t2');
    expect(m.errors().filter((e) => /turret/i.test(e))).toEqual([]);
  });

  it('adds a turret to a turretless tank as the first one', () => {
    const m = new BuilderModel(casematePreset());
    expect(m.addTurret(null)).toBe('t1');
    expect(m.design.turrets).toHaveLength(1);
  });

  it('stands a turret on another turret', () => {
    const m = lee();
    expect(m.addTurret('t1')).toBe('t2');
    expect(turretById(m.design, 't2')?.parent).toBe('t1');
    expect(validate(m.design).filter((e) => /ring|overlap|cycle/i.test(e))).toEqual([]);
  });

  it('refuses an unknown parent, and a fifth turret, without a change', () => {
    const m = lee();
    expect(m.addTurret('nope')).toBeNull();
    expect(ids(m)).toEqual(['t1']);
    m.addTurret(null);
    m.addTurret('t1');
    m.addTurret('t2');
    expect(m.design.turrets).toHaveLength(MAX_TURRETS);
    const before = JSON.stringify(m.design);
    expect(m.addTurret('t1')).toBeNull();
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('never reuses the id of a removed turret that is still referenced', () => {
    const m = lee();
    m.addTurret(null);
    m.addTurret(null);
    m.removeTurret('t2');
    expect(m.addTurret(null)).toBe('t2');
  });

  it('is one undo step', () => {
    const m = lee();
    m.addTurret(null);
    m.undo();
    expect(ids(m)).toEqual(['t1']);
  });
});

describe('selection', () => {
  it('starts on the first turret and ignores unknown ids', () => {
    const m = lee();
    expect(m.selectedTurretId).toBe('t1');
    expect(m.selectTurret('zzz')).toBe(false);
    expect(m.selectedTurretId).toBe('t1');
    expect(new BuilderModel(casematePreset()).selectedTurretId).toBeNull();
  });

  it('falls back to the first turret when the selected one is gone', () => {
    const m = lee();
    m.addTurret(null);
    m.removeTurret('t2');
    expect(m.selectedTurretId).toBe('t1');
  });

  it('turret edits act on the selected turret only', () => {
    const m = lee();
    m.addTurret(null);
    m.selectTurret('t2');
    const t1Before = JSON.stringify(turretById(m.design, 't1'));
    expect(m.setGunLength('turret', 30)).toBe(true);
    expect(turretById(m.design, 't2')!.gun.length).toBe(30);
    const shape = turretById(m.design, 't2')!.shape;
    expect(m.movePoint('turret', 1, { z: shape[1].z + 0.05 })).toBe(true);
    expect(turretById(m.design, 't2')!.shape[1].z).toBeCloseTo(shape[1].z + 0.05);
    expect(m.setCheek('turret', { depth: 0.1, width: 0.1 })).toBe(true);
    expect(turretById(m.design, 't2')!.cheek).toBeDefined();
    m.update((d) => void (m.turretIn(d)!.armor.front = 77));
    expect(turretById(m.design, 't2')!.armor.front).toBe(77);
    expect(JSON.stringify(turretById(m.design, 't1'))).toBe(t1Before);
    m.selectTurret('t1');
    expect(m.setGunLength('turret', 50)).toBe(true);
    expect(turretById(m.design, 't2')!.gun.length).toBe(30);
  });

  it('a sight edit and the sight slot follow the selected turret', () => {
    const m = lee();
    m.addTurret(null);
    m.selectTurret('t2');
    const sight = m.partFor('turret');
    expect(sight?.kind === 'sight' ? sight.gun : null).toBe('t2');
    expect(m.setMagnification('turret', 6)).toBe(true);
    const sights = m.design.parts.filter((p) => p.kind === 'sight');
    expect(sights.find((p) => p.gun === 't2')).toMatchObject({ magnification: 6 });
    expect(sights.find((p) => p.gun === 't1')).not.toMatchObject({ magnification: 6 });
  });
});

describe('removeTurret', () => {
  it('re-homes children to the removed turret parent', () => {
    const m = stacked();
    const msg = m.removeTurret('t2');
    expect(msg).toMatch(/t2/);
    expect(ids(m)).toEqual(['t1', 't3']);
    expect(turretById(m.design, 't3')?.parent).toBe('t1');
    expect(validate(m.design).filter((e) => /ring|overlap|cycle|parent/i.test(e))).toEqual([]);
  });

  it('re-homes the children of a deck turret onto the hull', () => {
    const m = lee();
    m.addTurret('t1');
    m.removeTurret('t1');
    expect(ids(m)).toEqual(['t2']);
    expect(turretById(m.design, 't2')?.parent).toBeNull();
    expect(validate(m.design).filter((e) => /ring|overlap|cycle|parent/i.test(e))).toEqual([]);
  });

  it('moves ammo racks and parts from the removed turret and says so', () => {
    const m = lee();
    m.addTurret(null);
    m.selectTurret('t2');
    const rack = m.addInternal('ammo', 'turret');
    expect(rack).not.toBeNull();
    expect(m.design.internals.find((i) => i.id === rack)!.mount).toBe('t2');
    m.addFoliage();
    const bunch = m.design.foliage[0];
    m.setPartMount(bunch.id, { body: 't2', pos: [0, 0.55, 0], normal: [0, 1, 0] });
    const msg = m.removeTurret('t2')!;
    expect(msg).toMatch(/ammo|rack/i);
    const moved = m.design.internals.find((i) => i.id === rack);
    if (moved) expect(moved.mount).toBe('hull');
    expect(m.design.internals.every((i) => i.mount === 'hull' || turretById(m.design, i.mount))).toBe(true);
    expect(m.design.parts.every((p) => p.kind !== 'sight' || p.gun !== 't2')).toBe(true);
    expect(m.design.foliage.every((f) => f.mount.body === 'hull' || f.mount.body === 'upper' || turretById(m.design, f.mount.body))).toBe(true);
    expect(validate(m.design).filter((e) => /t2/.test(e))).toEqual([]);
  });

  it('removes the last turret like setTurret(false)', () => {
    const m = lee();
    expect(m.removeTurret('t1')).toMatch(/t1/);
    expect(m.design.turrets).toEqual([]);
    expect(m.selectedTurretId).toBeNull();
    expect(m.design.nets === 'turret' || m.design.nets === 'both').toBe(false);
  });

  it('does nothing for an unknown id', () => {
    const m = lee();
    const before = JSON.stringify(m.design);
    expect(m.removeTurret('nope')).toBeNull();
    expect(JSON.stringify(m.design)).toBe(before);
  });
});

describe('setTurretParent', () => {
  it('moves a turret onto another turret or back onto the hull', () => {
    const m = lee();
    m.addTurret(null);
    expect(m.setTurretParent('t2', 't1')).toBe(true);
    expect(turretById(m.design, 't2')?.parent).toBe('t1');
    expect(validate(m.design).filter((e) => /ring|overlap|cycle|parent/i.test(e))).toEqual([]);
    expect(m.setTurretParent('t2', null)).toBe(true);
    expect(turretById(m.design, 't2')?.parent).toBeNull();
    expect(validate(m.design).filter((e) => /ring|overlap|cycle|parent/i.test(e))).toEqual([]);
  });

  it('rejects itself, a descendant (cycle) and unknown ids', () => {
    const m = stacked();
    const before = JSON.stringify(m.design);
    expect(m.setTurretParent('t1', 't1')).toBe(false);
    expect(m.setTurretParent('t1', 't3')).toBe(false);
    expect(m.setTurretParent('t1', 't2')).toBe(false);
    expect(m.setTurretParent('t2', 'nope')).toBe(false);
    expect(m.setTurretParent('nope', null)).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('rejects a parent whose roof cannot take the ring', () => {
    const m = lee();
    m.addTurret(null);
    m.update((d) => void (d.turrets[1].ringRadius = 1.2));
    const before = JSON.stringify(m.design);
    expect(m.setTurretParent('t2', 't1')).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });
});

describe('one turret or none', () => {
  it('setTurret still toggles the whole turret set', () => {
    const m = stacked();
    m.setTurret(false);
    expect(m.design.turrets).toEqual([]);
    m.setTurret(true);
    expect(ids(m)).toEqual(['t1']);
  });

  it('turret internals can be added by turret id', () => {
    const m = lee();
    m.addTurret(null);
    const id = m.addInternal('ammo', 't2');
    expect(id).not.toBeNull();
    expect(m.design.internals.find((i) => i.id === id)!.mount).toBe('t2');
    expect(m.addInternal('ammo', 'nope')).toBeNull();
  });
});

describe('setInternalMount', () => {
  it('moves an ammo rack between the hull and turrets, finding a spot that fits', () => {
    const m = lee();
    m.addTurret(null);
    const rack = m.addInternal('ammo', 'hull')!;
    expect(m.setInternalMount(rack, 't2')).toBe(true);
    expect(m.design.internals.find((i) => i.id === rack)!.mount).toBe('t2');
    expect(validate(m.design).filter((e) => e.includes(`"${rack}"`))).toEqual([]);
    expect(m.setInternalMount(rack, 'hull')).toBe(true);
    expect(m.design.internals.find((i) => i.id === rack)!.mount).toBe('hull');
  });

  it('refuses engines in a turret, unknown turrets and unknown racks', () => {
    const m = lee();
    const engine = m.design.internals.find((i) => i.kind === 'engine')!.id;
    const before = JSON.stringify(m.design);
    expect(m.setInternalMount(engine, 't1')).toBe(false);
    expect(m.setInternalMount(engine, 'nope')).toBe(false);
    expect(m.setInternalMount('nope', 'hull')).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });
});
