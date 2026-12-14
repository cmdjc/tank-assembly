import { describe, expect, it } from 'vitest';
import { turretPivot } from '../../src/tank/design';
import { lowerSolid } from '../../src/tank/geometry';
import { mountPoint, onSurface } from '../../src/tank/mounting';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, V3 } from '../../src/tank/types';
import { BuilderModel, partIn } from '../../src/ui/builderModel';

const allOn = (d: Design): void => {
  for (const p of d.parts) expect(onSurface(d, p), p.id).toBe(true);
};

describe('choosing viewports, cupolas and sights', () => {
  it('changes a type, keeping the place, size and magnification', () => {
    const m = new BuilderModel(scoutPreset());
    const before = partIn(m.design, 'driver')!;
    expect(m.setPart('driver', 'slit')).toBe(true);
    expect(partIn(m.design, 'driver')).toEqual({ ...before, type: 'slit' });
    m.undo();
    expect(partIn(m.design, 'driver')!.type).toBe('visor');
  });

  it('will not remove the driver viewport', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setPart('driver', null)).toBe(false);
    expect(partIn(m.design, 'driver')).toBeDefined();
  });

  it('removes the cupola and fits it back where it was', () => {
    const m = new BuilderModel(scoutPreset());
    const before = partIn(m.design, 'cupola')!;
    m.setPart('cupola', null);
    expect(partIn(m.design, 'cupola')).toBeUndefined();
    expect(m.setPart('cupola', 'armored')).toBe(true);
    expect(partIn(m.design, 'cupola')).toEqual({ ...before, type: 'armored' });
    expect(m.errors()).toEqual([]);
  });

  it('fits a cupola and a sight on a tank that never had them', () => {
    const d = scoutPreset();
    d.parts = d.parts.filter((p) => p.kind === 'driver');
    const m = new BuilderModel(d);
    m.setPart('cupola', 'ring');
    m.setPart('turret', 'rangefinder');
    expect(partIn(m.design, 'cupola')).toMatchObject({ type: 'ring' });
    expect(partIn(m.design, 'turret')).toMatchObject({ type: 'rangefinder', gun: 'turret' });
    allOn(m.design);
    expect(m.errors()).toEqual([]);
  });

  it('refuses a sight for a gun the tank has not got', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setPart('casemate', 'iron')).toBe(false);
    expect(m.canUndo).toBe(false);
  });

  it('moves a sight to a plate the new type may use', () => {
    const m = new BuilderModel(casematePreset());
    expect(partIn(m.design, 'casemate')!.mount.normal[1]).toBeGreaterThan(0.9); // periscope on the roof
    m.setPart('casemate', 'telescopic');
    expect(partIn(m.design, 'casemate')!.mount.normal[2]).toBeGreaterThan(0.2);
    allOn(m.design);
  });

  it('moves an untouched sight to the usual spot of its new type, and leaves a dragged one', () => {
    const m = new BuilderModel(scoutPreset());
    m.setPart('turret', 'rangefinder');
    expect(partIn(m.design, 'turret')!.mount.normal).toEqual([0, 1, 0]); // on the roof, clear of the gun
    m.setPart('turret', 'telescopic');
    expect(partIn(m.design, 'turret')!.mount).toEqual(partIn(scoutPreset(), 'turret')!.mount);

    const id = partIn(m.design, 'turret')!.id;
    const pivot = turretPivot(m.design)!;
    m.movePart(id, [-0.25, pivot[1] + 0.3, pivot[2] + 2], [0, 0, 1]);
    const dragged = partIn(m.design, 'turret')!.mount;
    expect(dragged).not.toEqual(partIn(scoutPreset(), 'turret')!.mount);
    m.setPart('turret', 'iron');
    expect(partIn(m.design, 'turret')!.mount).toEqual(dragged);
  });

  it('sets size and magnification within the limits, one undo step per slider gesture', () => {
    const m = new BuilderModel(scoutPreset());
    m.beginDrag();
    m.setPartScale('cupola', 1.2);
    m.setPartScale('cupola', 9);
    m.endDrag();
    expect(partIn(m.design, 'cupola')!.scale).toBe(1.5);
    expect(m.setPartScale('cupola', NaN)).toBe(false);
    m.setMagnification('turret', 7);
    expect(partIn(m.design, 'turret')).toMatchObject({ magnification: 7 });
    m.setMagnification('turret', 0);
    expect(partIn(m.design, 'turret')).toMatchObject({ magnification: 2 });
    m.undo();
    m.undo();
    m.undo();
    expect(partIn(m.design, 'cupola')!.scale).toBe(1);
    expect(m.canUndo).toBe(false);
  });
});

describe('moving a part over the armor', () => {
  it('snaps a cupola to the turret roof and a viewport to the superstructure', () => {
    const m = new BuilderModel(leePreset());
    const pivot = turretPivot(m.design)!;
    const cupola = partIn(m.design, 'cupola')!.id;
    expect(m.movePart(cupola, [pivot[0] + 0.2, pivot[1] + 1, pivot[2] + 0.1], [0, 1, 0])).toBe(true);
    expect(partIn(m.design, 'cupola')!.mount).toMatchObject({ body: 'turret', normal: [0, 1, 0] });
    expect(mountPoint(m.design, partIn(m.design, 'cupola')!.mount)[0]).toBeCloseTo(0.2);

    const driver = partIn(m.design, 'driver')!.id;
    m.movePart(driver, [0.5, 1.15, 1.35], [0, 0.73, 0.68]);
    expect(partIn(m.design, 'driver')!.mount.body).toBe('upper');
    m.movePart(driver, [0.5, 0.4, 3], [0, 0, 1]);
    expect(partIn(m.design, 'driver')!.mount.body).toBe('hull');
    allOn(m.design);
  });

  it('snaps onto a cheek plate', () => {
    const m = new BuilderModel(casematePreset());
    const cheek = lowerSolid(m.design)!.faces.find((f) => f.cls === 'cheek' && f.normal[0] > 0)!;
    const centre = [0, 1, 2].map((a) => cheek.verts.reduce((s, v) => s + v[a], 0) / cheek.verts.length) as V3;
    const driver = partIn(m.design, 'driver')!.id;
    m.movePart(driver, centre, cheek.normal);
    const mount = partIn(m.design, 'driver')!.mount;
    mount.normal.forEach((v, a) => expect(v).toBeCloseTo(cheek.normal[a], 3));
    allOn(m.design);
  });

  it('is one undo step per drag and does not drift out and back', () => {
    const m = new BuilderModel(scoutPreset());
    const id = partIn(m.design, 'driver')!.id;
    const start = partIn(m.design, 'driver')!.mount;
    m.beginDrag();
    m.movePart(id, [0.3, 0.7, 3], [0, 0, 1]);
    m.movePart(id, [5, 5, 5]);
    m.setPartMount(id, start);
    m.endDrag();
    expect(partIn(m.design, 'driver')!.mount).toEqual(start);
    expect(m.canUndo).toBe(false);

    m.beginDrag();
    m.movePart(id, [0.3, 0.7, 3], [0, 0, 1]);
    const moved = partIn(m.design, 'driver')!.mount;
    m.endDrag();
    m.undo();
    expect(partIn(m.design, 'driver')!.mount).toEqual(start);
    m.redo();
    expect(partIn(m.design, 'driver')!.mount).toEqual(moved);
  });

  it('ignores an unknown part and a bad point', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.movePart('nothing', [0, 0, 0])).toBe(false);
    expect(m.movePart(partIn(m.design, 'driver')!.id, [NaN, 0, 0])).toBe(false);
  });

  it('keeps every part on the armor while the hull is reshaped', () => {
    const m = new BuilderModel(leePreset());
    m.setWidths('turret', [0, 1, 2, 3], [0.4, 0.3, 0.3, 0.4]);
    m.movePoint('hull', 0, { z: 3 });
    m.setCheek('hull', { depth: 0.9, width: 0.7 });
    allOn(m.design);
  });
});

describe('sights follow their guns', () => {
  it('adds a sight with a turret or a hull gun', () => {
    const m = new BuilderModel(casematePreset());
    m.setTurret(true);
    expect(partIn(m.design, 'turret')).toMatchObject({ type: 'telescopic', gun: 'turret' });
    const s = new BuilderModel(scoutPreset());
    s.setCasemate(true);
    expect(partIn(s.design, 'casemate')).toMatchObject({ type: 'telescopic', gun: 'casemate' });
    allOn(m.design);
    allOn(s.design);
    s.undo();
    expect(partIn(s.design, 'casemate')).toBeUndefined();
  });

  it('brings back the same sight and cupola after removing and re-adding the turret', () => {
    const m = new BuilderModel(scoutPreset());
    m.setPart('turret', 'periscope');
    m.setPartScale('turret', 1.3);
    const sight = partIn(m.design, 'turret')!;
    const cupola = partIn(m.design, 'cupola')!;
    m.setTurret(false);
    expect(partIn(m.design, 'turret')).toBeUndefined();
    expect(partIn(m.design, 'cupola')!.mount.body).toBe('hull');
    m.setTurret(true);
    expect(partIn(m.design, 'turret')).toEqual(sight);
    expect(partIn(m.design, 'cupola')!.mount).toEqual(cupola.mount);
  });

  it('leaves a cupola the player has dragged since where it is', () => {
    const m = new BuilderModel(scoutPreset());
    m.setTurret(false);
    const id = partIn(m.design, 'cupola')!.id;
    m.movePart(id, [0.3, 2, 1], [0, 1, 0]);
    const at = partIn(m.design, 'cupola')!.mount;
    m.setTurret(true);
    expect(partIn(m.design, 'cupola')!.mount.body).toBe(at.body);
  });

  it('stays without a sight if the gun had none, and forgets on loading another tank', () => {
    const m = new BuilderModel(leePreset());
    m.setPart('casemate', null);
    m.setCasemate(false);
    m.setCasemate(true);
    expect(partIn(m.design, 'casemate')).toBeUndefined();
    m.load(leePreset());
    m.setCasemate(false);
    m.load(scoutPreset());
    m.setCasemate(true);
    expect(partIn(m.design, 'casemate')!.type).toBe('telescopic');
  });
});
