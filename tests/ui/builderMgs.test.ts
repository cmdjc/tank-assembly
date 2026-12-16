import { describe, expect, it } from 'vitest';
import { validate } from '../../src/tank/design';
import { MG_GUN } from '../../src/tank/parts';
import { leePreset, markVPreset, scoutPreset } from '../../src/tank/presets';
import { mgGunsOf, sponsonsOf } from '../../src/tank/turrets';
import { LIMITS } from '../../src/tank/types';
import { BuilderModel } from '../../src/ui/builderModel';

const json = (m: BuilderModel) => JSON.stringify(m.design);
const noBox = (m: BuilderModel) => validate(m.design).filter((e) => !/ammunition box/.test(e));

/** One call is exactly one undo step: undo restores the design from before it. */
function oneStep(m: BuilderModel, act: () => unknown): void {
  const before = json(m);
  const result = act();
  expect(result === false || result === null).toBe(false);
  expect(json(m)).not.toBe(before);
  m.undo();
  expect(json(m)).toBe(before);
  m.redo();
}

describe('sponson and casemate class', () => {
  it('switching a sponson to mg clamps the caliber into 7..15 and back', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    expect(m.setSponsonClass('left', 'mg')).toBe(true);
    const mg = sponsonsOf(m.design)[0].gun;
    expect(mg).toMatchObject({ kind: 'mg', length: MG_GUN.length, mantlet: MG_GUN.mantlet, caliber: 7.7 });
    m.setSponson('left', { gun: { caliber: 99 } });
    expect(sponsonsOf(m.design)[0].gun.caliber).toBe(LIMITS.mgCaliber[1]);
    expect(m.setSponsonClass('left', 'cannon')).toBe(true);
    const back = sponsonsOf(m.design)[0].gun;
    expect(back.kind).toBeUndefined();
    expect(back.caliber).toBe(57);
    expect(back.caliber).toBeGreaterThanOrEqual(LIMITS.caliber[0]);
  });
  it('keeps an MG caliber that is already in range and the casemate returns to its previous caliber', () => {
    const m = new BuilderModel(leePreset());
    const was = m.design.casemate!.gun.caliber;
    expect(m.setCasemateClass('mg')).toBe(true);
    expect(m.design.casemate!.gun).toMatchObject({ kind: 'mg', caliber: 7.7 });
    expect(m.setCasemateClass('cannon')).toBe(true);
    expect(m.design.casemate!.gun.kind).toBeUndefined();
    expect(m.design.casemate!.gun.caliber).toBe(was);
  });
  it('switching class back and forth keeps the design valid', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    m.addSponson('right');
    const first = validate(m.design);
    for (let n = 0; n < 3; n++) {
      m.setSponsonClass('left', 'mg');
      m.setCasemateClass('mg');
      m.setTurretClass('t1', 'mg');
      m.addMgBox();
      expect(noBox(m)).toEqual([]);
      expect(validate(m.design)).toEqual([]);
      m.setSponsonClass('left', 'cannon');
      m.setCasemateClass('cannon');
      m.setTurretClass('t1', 'cannon');
      m.removeInternal(m.design.internals.find((i) => i.kind === 'mgbox')!.id);
      expect(validate(m.design)).toEqual(first);
    }
  });
  it('does nothing for a missing sponson, a missing casemate, an unchanged class or a bad class', () => {
    const m = new BuilderModel(scoutPreset());
    const before = json(m);
    expect(m.setSponsonClass('left', 'mg')).toBe(false);
    expect(m.setCasemateClass('mg')).toBe(false);
    expect(m.setTurretClass('nope', 'mg')).toBe(false);
    expect(m.setTurretClass('t1', 'cannon')).toBe(false);
    expect(m.setTurretClass('t1', 'rocket' as never)).toBe(false);
    expect(json(m)).toBe(before);
  });
  it('is one undo step', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    oneStep(m, () => m.setSponsonClass('left', 'mg'));
    oneStep(m, () => m.setCasemateClass('mg'));
    oneStep(m, () => m.setTurretClass('t1', 'mg'));
  });
});

describe('heavy MG turret', () => {
  it('turret class mg builds a heavy-MG turret that validates', () => {
    const m = new BuilderModel(scoutPreset());
    expect(m.setTurretClass('t1', 'mg')).toBe(true);
    const gun = m.design.turrets[0].gun;
    expect(gun).toMatchObject({ kind: 'mg', length: MG_GUN.length, mantlet: MG_GUN.mantlet });
    expect(gun.caliber).toBeGreaterThanOrEqual(7);
    expect(gun.caliber).toBeLessThanOrEqual(15);
    expect(m.errors().some((e) => /ammunition box/.test(e))).toBe(true);
    expect(m.addMgBox()).not.toBeNull();
    expect(m.errors()).toEqual([]);
    m.setTurretClass('t1', 'cannon');
    expect(m.design.turrets[0].gun.kind).toBeUndefined();
    expect(m.design.turrets[0].gun.caliber).toBeGreaterThanOrEqual(20);
  });
});

describe('bow gun', () => {
  it('addBowGun works once and is undoable; remove takes it off', () => {
    const m = new BuilderModel(leePreset());
    oneStep(m, () => m.addBowGun());
    expect(m.design.bowGun!.gun).toEqual({ kind: 'mg', caliber: 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet });
    m.addMgBox();
    expect(m.errors()).toEqual([]);
    const before = json(m);
    expect(m.addBowGun()).toBe(false);
    expect(json(m)).toBe(before);
    expect(m.removeBowGun()).toBe(true);
    expect(m.design.bowGun).toBeUndefined();
    expect(m.removeBowGun()).toBe(false);
  });
  it('adds a valid bow gun to every preset hull that has a front', () => {
    for (const make of [leePreset, scoutPreset, markVPreset]) {
      const m = new BuilderModel(make());
      expect(m.addBowGun()).toBe(true);
      expect(validate(m.design).filter((e) => /bow gun/.test(e) && !/ammunition/.test(e))).toEqual([]);
    }
  });
  it('setBowGun clamps caliber and y, is one undo step, and refuses without a bow gun or with NaN', () => {
    const m = new BuilderModel(leePreset());
    expect(m.setBowGun({ gun: { caliber: 10 } })).toBe(false);
    m.addBowGun();
    oneStep(m, () => m.setBowGun({ gun: { caliber: 12.5 } }));
    m.setBowGun({ gun: { caliber: 99 } });
    expect(m.design.bowGun!.gun.caliber).toBe(15);
    m.setBowGun({ gun: { caliber: 1 } });
    expect(m.design.bowGun!.gun.caliber).toBe(7);
    m.setBowGun({ y: 99 });
    expect(m.design.bowGun!.y).toBe(LIMITS.hullY[1]);
    const before = json(m);
    expect(m.setBowGun({ y: NaN })).toBe(false);
    expect(json(m)).toBe(before);
    expect(m.design.bowGun!.gun.kind).toBe('mg');
  });
  it('addBowGun when nothing fits returns false quickly and changes nothing', () => {
    const d = leePreset();
    d.hull.shape = d.hull.shape.map((p) => ({ ...p, y: p.y + 5 }));
    if (d.hull.upper) d.hull.upper = d.hull.upper.map((p) => ({ ...p, y: p.y + 5 }));
    const m = new BuilderModel(d);
    const before = json(m);
    const t0 = performance.now();
    expect(m.addBowGun()).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(json(m)).toBe(before);
  });
});

describe('cupola MG', () => {
  it('adds, edits and removes a pintle gun on an existing cupola', () => {
    const m = new BuilderModel(leePreset());
    const id = m.design.parts.find((p) => p.kind === 'cupola')!.id;
    oneStep(m, () => m.addCupolaMg(id));
    const mg = () => (m.design.parts.find((p) => p.id === id) as { mg?: { kind: string; caliber: number } }).mg!;
    expect(mg().kind).toBe('mg');
    expect(mg().caliber).toBe(7.7);
    expect(m.addCupolaMg(id)).toBe(false);
    oneStep(m, () => m.setCupolaMg(id, { caliber: 12.7 }));
    m.setCupolaMg(id, { caliber: 400 });
    expect(mg().caliber).toBe(15);
    m.addMgBox();
    expect(m.errors()).toEqual([]);
    oneStep(m, () => m.removeCupolaMg(id));
    expect(m.removeCupolaMg(id)).toBe(false);
  });
  it('does nothing for unknown ids, non-cupola parts and bad values', () => {
    const m = new BuilderModel(leePreset());
    const before = json(m);
    const driver = m.design.parts.find((p) => p.kind === 'driver')!.id;
    for (const id of ['nope', driver]) {
      expect(m.addCupolaMg(id)).toBe(false);
      expect(m.removeCupolaMg(id)).toBe(false);
      expect(m.setCupolaMg(id, { caliber: 9 })).toBe(false);
    }
    const cup = m.design.parts.find((p) => p.kind === 'cupola')!.id;
    expect(m.setCupolaMg(cup, { caliber: 9 })).toBe(false); // no mg yet
    m.addCupolaMg(cup);
    const mid = json(m);
    expect(m.setCupolaMg(cup, { caliber: NaN })).toBe(false);
    expect(json(m)).toBe(mid);
    expect(before).not.toBe(mid);
  });
});

describe('coax', () => {
  it('setCoax adds and removes a coaxial MG on a turret, one undo step each', () => {
    const m = new BuilderModel(leePreset());
    oneStep(m, () => m.setCoax('t1', true));
    expect(m.design.turrets[0].coax).toEqual({ kind: 'mg', caliber: 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet });
    expect(m.setCoax('t1', true)).toBe(false);
    oneStep(m, () => m.setCoaxCaliber('t1', 20));
    expect(m.design.turrets[0].coax!.caliber).toBe(15);
    m.setCoaxCaliber('t1', 2);
    expect(m.design.turrets[0].coax!.caliber).toBe(7);
    m.addMgBox();
    expect(m.errors()).toEqual([]);
    oneStep(m, () => m.setCoax('t1', false));
    expect(m.design.turrets[0].coax).toBeUndefined();
  });
  it('needs its turret', () => {
    const m = new BuilderModel(markVPreset());
    const before = json(m);
    expect(m.setCoax('t1', true)).toBe(false);
    expect(m.setCoaxCaliber('t1', 9)).toBe(false);
    expect(json(m)).toBe(before);
    const lee = new BuilderModel(leePreset());
    expect(lee.setCoax('zz', true)).toBe(false);
    expect(lee.setCoaxCaliber('t1', 9)).toBe(false); // no coax yet
  });
  it('the coax appears in mgGunsOf', () => {
    const m = new BuilderModel(leePreset());
    m.setCoax('t1', true);
    expect(mgGunsOf(m.design).map((g) => g.slot)).toContain('coax:t1');
  });
});

describe('MG ammo box', () => {
  it('places a box that fits with 500 rounds by default and clamps the rounds', () => {
    const m = new BuilderModel(leePreset());
    const id = m.addMgBox();
    expect(id).not.toBeNull();
    const box = m.design.internals.find((i) => i.id === id)!;
    expect(box).toMatchObject({ kind: 'mgbox', rounds: 500, mount: 'hull' });
    expect(validate(m.design).filter((e) => e.includes(`"${id}"`))).toEqual([]);
    expect(m.addMgBox(99999)).not.toBeNull();
    expect(m.design.internals.filter((i) => i.kind === 'mgbox').pop()!.rounds).toBe(LIMITS.mgRounds[1]);
    expect(m.addMgBox(NaN)).toBeNull();
    expect(m.setMgBoxRounds(id!, 1)).toBe(true);
    expect((m.design.internals.find((i) => i.id === id) as { rounds: number }).rounds).toBe(LIMITS.mgRounds[0]);
    expect(m.setMgBoxRounds(id!, NaN)).toBe(false);
    expect(m.setMgBoxRounds('nope', 300)).toBe(false);
    expect(m.setMgBoxRounds('engine', 300)).toBe(false);
  });
  it('is one undo step and removable through removeInternal', () => {
    const m = new BuilderModel(leePreset());
    oneStep(m, () => m.addMgBox());
    const id = m.design.internals.find((i) => i.kind === 'mgbox')!.id;
    oneStep(m, () => m.setMgBoxRounds(id, 800));
    expect(m.removeInternal(id)).toBe(true);
  });
  it('an MG without a box shows "has no ammunition box" in the errors, and a box clears it', () => {
    const m = new BuilderModel(leePreset());
    m.addBowGun();
    expect(m.errors().some((e) => /has no ammunition box/.test(e))).toBe(true);
    m.addMgBox();
    expect(m.errors().some((e) => /ammunition box/.test(e))).toBe(false);
  });
  it('refuses fast when no spot fits, and changes nothing', () => {
    const d = markVPreset(); // no turret to fall back on
    const squash = (shape: typeof d.hull.shape) => shape.map((p) => ({ ...p, z: p.z * 0.05, w: p.w * 0.05, y: p.y * 0.05 }));
    d.hull.shape = squash(d.hull.shape);
    if (d.hull.upper) d.hull.upper = squash(d.hull.upper);
    const m = new BuilderModel(d);
    const before = json(m);
    const t0 = performance.now();
    expect(m.addMgBox(2000)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(json(m)).toBe(before);
  });
});

describe('a tank with no machine gun', () => {
  it('is untouched by the new model', () => {
    const m = new BuilderModel(leePreset());
    expect(mgGunsOf(m.design)).toEqual([]);
    expect(m.design.bowGun).toBeUndefined();
    expect(m.errors()).toEqual([]);
  });
});
