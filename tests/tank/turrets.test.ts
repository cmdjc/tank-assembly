import { describe, expect, it } from 'vitest';
import { leePreset, scoutPreset, casematePreset } from '../../src/tank/presets';
import { MAX_TURRETS } from '../../src/tank/types';
import { computeStats, deckY, validate } from '../../src/tank/design';
import { topAt, turretSolidById, turretSolidOf } from '../../src/tank/geometry';
import { firstTurretId, gunKey, isTurretBody, isTurretSlot, parentChain, slotGun, turretById, turretFrameChain, turretOriginOf, turretSlot, turretsOf } from '../../src/tank/turrets';
import { turretTurnRate } from '../../src/tank/design';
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

describe('turret frames and geometry', () => {
  const stacked = (): Design => {
    const d = leePreset();
    const base = d.turrets[0];
    d.turrets = [base, { ...structuredClone(base), id: 't2', parent: 't1', ringZ: 0, ringRadius: 0.4 }];
    return d;
  };

  it('turretOriginOf finds a deck turret on the hull deck', () => {
    const d = leePreset();
    const o = turretOriginOf(d, 't1');
    expect(o[0]).toBe(0);
    expect(o[2]).toBe(d.turrets[0].ringZ);
    expect(o[1]).toBeCloseTo(deckY(d)!);
  });

  it('turretOriginOf puts a stacked turret on its parent roof', () => {
    const d = stacked();
    const base = turretOriginOf(d, 't1');
    const roof = topAt(turretSolidById(d, 't1')!, 0)!.y;
    const o = turretOriginOf(d, 't2');
    expect(o[0]).toBe(0);
    expect(o[1]).toBeCloseTo(base[1] + roof);
    expect(o[2]).toBeCloseTo(base[2]);
    expect(turretFrameChain(d, 't2').map((f) => f.turret.id)).toEqual(['t1', 't2']);
    expect(turretFrameChain(d, 't2')[1].origin).toEqual(o);
  });

  it('is finite and safe for cycles and unknown parents', () => {
    const d = stacked();
    d.turrets[0].parent = 't2';
    for (const id of ['t1', 't2']) expect(turretOriginOf(d, id).every(Number.isFinite)).toBe(true);
    expect(turretFrameChain(d, 't2').length).toBeLessThanOrEqual(2);
    d.turrets[0].parent = 'ghost';
    expect(turretOriginOf(d, 't2').every(Number.isFinite)).toBe(true);
    expect(turretOriginOf(d, 'nope').every(Number.isFinite)).toBe(true);
    expect(turretFrameChain(d, 'nope')).toEqual([]);
    expect(() => computeStats(d)).not.toThrow();
    expect(() => validate(d)).not.toThrow();
  });

  it('builds a solid per turret id, and the first-turret name still works', () => {
    const d = stacked();
    expect(turretSolidById(d, 't2')).not.toBeNull();
    expect(turretSolidById(d, 'zz')).toBeNull();
    expect(turretSolidOf(d)).toEqual(turretSolidById(d, 't1'));
  });
});

describe('several turrets: stats', () => {
  const two = (): Design => {
    const d = leePreset();
    d.turrets.push({ ...structuredClone(d.turrets[0]), id: 't2', parent: null, ringZ: -1.2 });
    return d;
  };

  it('a second turret adds mass, cost and a gun, and slows nothing it does not carry', () => {
    const one = computeStats(leePreset());
    const s = computeStats(two());
    expect(s.mass).toBeGreaterThan(one.mass);
    expect(s.cost).toBeGreaterThan(one.cost);
    expect(s.guns.map((g) => g.slot)).toEqual(['t1', 't2', 'casemate']);
    expect(turretTurnRate(two(), 't1')).toBeCloseTo(turretTurnRate(leePreset(), 't1'));
  });

  it('a turret carrying another turns slower; a heavier turret turns slower', () => {
    const d = two();
    const free = turretTurnRate(d, 't1');
    d.turrets[1].parent = 't1';
    expect(turretTurnRate(d, 't1')).toBeLessThan(free);
    const e = leePreset();
    const light = turretTurnRate(e, 't1');
    e.turrets[0].armor = { ...e.turrets[0].armor, front: 150, side: 150, rear: 150, top: 150 };
    expect(turretTurnRate(e, 't1')).toBeLessThan(light);
  });

  it('one turret keeps the turn rate field; with none it is 0', () => {
    expect(computeStats(leePreset()).turretTurnRate).toBe(turretTurnRate(leePreset(), 't1'));
    expect(computeStats(casematePreset()).turretTurnRate).toBe(0);
    expect(turretTurnRate(casematePreset(), 't1')).toBe(0);
  });
});

describe('several turrets: validation', () => {
  const ok = (): Design => {
    const d = leePreset();
    d.turrets.push({ ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringZ: 0, ringRadius: 0.4 });
    return d;
  };
  const messages = (d: Design) => validate(d).filter((m) => /t[0-9x]/.test(m));

  it('a sound stacked pair raises nothing about turret ids', () => {
    expect(messages(ok())).toEqual([]);
  });

  it('more than MAX_TURRETS turrets', () => {
    const d = ok();
    for (const id of ['t3', 't4', 't5']) d.turrets.push({ ...structuredClone(d.turrets[0]), id, parent: 't1', ringZ: 0.05 * d.turrets.length, ringRadius: 0.4 });
    expect(MAX_TURRETS).toBe(4);
    expect(validate(d).some((m) => /at most 4 turrets/i.test(m))).toBe(true);
  });

  it('duplicate ids name the id', () => {
    const d = ok();
    d.turrets[1].id = 't1';
    expect(validate(d).some((m) => m.includes('"t1"') && /shares its id/i.test(m))).toBe(true);
  });

  it('unknown parent names the turret', () => {
    const d = ok();
    d.turrets[1].parent = 'ghost';
    expect(validate(d).some((m) => m.includes('"t2"') && m.includes('ghost'))).toBe(true);
  });

  it('a parent cycle names a turret in it', () => {
    const d = ok();
    d.turrets[0].parent = 't2';
    expect(validate(d).some((m) => /cycle/i.test(m) && m.includes('"t1"'))).toBe(true);
  });

  it('a ring that does not fit on the parent roof names the turret', () => {
    const d = ok();
    d.turrets[1].ringRadius = 5;
    expect(validate(d).some((m) => m.includes('"t2"') && /ring/i.test(m))).toBe(true);
  });

  it('two sibling rings that overlap name both turrets', () => {
    const d = ok();
    d.turrets.push({ ...structuredClone(d.turrets[0]), id: 't3', parent: 't1', ringZ: 0.1, ringRadius: 0.4 });
    expect(validate(d).some((m) => m.includes('"t2"') && m.includes('"t3"') && /overlap/i.test(m))).toBe(true);
  });
});
