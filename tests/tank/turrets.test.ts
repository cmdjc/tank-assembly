import { describe, expect, it } from 'vitest';
import { leePreset, scoutPreset, casematePreset } from '../../src/tank/presets';
import { firstTurretId, gunKey, isTurretBody, isTurretSlot, parentChain, slotGun, turretById, turretSlot, turretsOf } from '../../src/tank/turrets';
import type { Design, Turret } from '../../src/tank/types';

function withTurrets(parents: (string | null)[]): Design {
  const d = leePreset();
  const base = d.turrets[0];
  d.turrets = parents.map((parent, i) => ({ ...base, id: `t${i + 1}`, parent }));
  return d;
}

describe('turret helpers', () => {
  it('turretsOf lists the turrets in order', () => {
    expect(turretsOf(leePreset()).map((t) => t.id)).toEqual(['t1']);
    expect(turretsOf(casematePreset())).toEqual([]);
    expect(turretsOf(withTurrets([null, 't1', null])).map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('turretById finds a turret or returns undefined', () => {
    const d = withTurrets([null, 't1']);
    expect(turretById(d, 't2')?.parent).toBe('t1');
    expect(turretById(d, 'nope')).toBeUndefined();
    expect(turretById(scoutPreset(), 't1')?.id).toBe('t1');
  });

  it('turretSlot is the turret id', () => {
    expect(turretSlot('t3')).toBe('t3');
  });

  it('parentChain runs from the deck turret down to the turret itself', () => {
    const d = withTurrets([null, 't1', 't2']);
    expect(parentChain(d, 't3').map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(parentChain(d, 't1').map((t) => t.id)).toEqual(['t1']);
  });

  it('parentChain of an unknown turret is empty', () => {
    expect(parentChain(leePreset(), 'zz')).toEqual([]);
  });

  it('parentChain stops at an unknown parent', () => {
    const d = withTurrets([null, 'ghost']);
    expect(parentChain(d, 't2').map((t) => t.id)).toEqual(['t2']);
  });

  it('parentChain terminates on a cycle', () => {
    const d = withTurrets(['t2', 't1']);
    const chain: Turret[] = parentChain(d, 't1');
    expect(chain.length).toBeLessThanOrEqual(2);
    expect(chain[chain.length - 1].id).toBe('t1');
    const self = withTurrets(['t1']);
    expect(parentChain(self, 't1').map((t) => t.id)).toEqual(['t1']);
  });
});

describe('single-turret stopgap helpers', () => {
  it('tells turret bodies and slots from the hull ones', () => {
    expect(isTurretBody('hull')).toBe(false);
    expect(isTurretBody('upper')).toBe(false);
    expect(isTurretBody('t1')).toBe(true);
    expect(isTurretSlot('casemate')).toBe(false);
    expect(isTurretSlot('t2')).toBe(true);
  });

  it('gunKey folds every turret slot into turret', () => {
    expect(gunKey('casemate')).toBe('casemate');
    expect(gunKey('t1')).toBe('turret');
  });

  it('firstTurretId is the first turret, or t1 for a design without one', () => {
    expect(firstTurretId(withTurrets([null, 't1']))).toBe('t1');
    const d = withTurrets([null]);
    d.turrets[0].id = 'x';
    expect(firstTurretId(d)).toBe('x');
    expect(firstTurretId(casematePreset())).toBe('t1');
  });
});

describe('slotGun', () => {
  it('gives the first turret gun for a turret slot and the casemate gun for casemate', () => {
    const lee = leePreset();
    expect(slotGun(lee, 't1')).toBe(lee.turrets[0].gun);
    expect(slotGun(lee, 'casemate')).toBe(lee.casemate!.gun);
    expect(slotGun(casematePreset(), 't1')).toBeUndefined();
    expect(slotGun(scoutPreset(), 'casemate')).toBeUndefined();
  });
});
