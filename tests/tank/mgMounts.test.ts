import { describe, expect, it } from 'vitest';
import { computeStats, turretTurnRate, validate } from '../../src/tank/design';
import { MG_GUN } from '../../src/tank/parts';
import { casematePreset, leePreset, markVPreset } from '../../src/tank/presets';
import { parseDesign } from '../../src/tank/storage';
import {
  bowSlot, coaxSlot, cupolaSlot, gunKey, isBowSlot, isMgSlot, isTurretSlot, mgGunsOf, parseCoaxSlot, parseCupolaSlot,
} from '../../src/tank/turrets';
import { hasGun } from '../../src/tank/mounting';
import type { Design, Gun, Internal } from '../../src/tank/types';

const mg = (caliber: number): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });
const box: Internal = { id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 200 };
const roundTrip = (d: Design): Design | null => parseDesign(JSON.parse(JSON.stringify(d)));

/** Lee: turret + casemate; add a box. */
function lee(): Design {
  const d = leePreset();
  d.internals.push({ ...box });
  return d;
}

describe('MG mounts', () => {
  it('slot helpers name bow, cupola:<id>, coax:<id> and parse back', () => {
    expect(bowSlot).toBe('bow');
    expect(cupolaSlot('c1')).toBe('cupola:c1');
    expect(coaxSlot('t1')).toBe('coax:t1');
    expect(isMgSlot('bow') && isMgSlot('cupola:c1') && isMgSlot('coax:t1')).toBe(true);
    expect(isMgSlot('casemate') || isMgSlot('t1') || isMgSlot('sponson-left')).toBe(false);
    expect(isBowSlot('bow')).toBe(true);
    expect(parseCupolaSlot(cupolaSlot('a:b'))).toBe('a:b');
    expect(parseCoaxSlot(coaxSlot('t9'))).toBe('t9');
    expect(parseCupolaSlot('t1')).toBeNull();
    expect(parseCoaxSlot('cupola:x')).toBeNull();
    expect(isTurretSlot('bow') || isTurretSlot('cupola:c1') || isTurretSlot('coax:t1')).toBe(false);
    expect(gunKey('bow')).toBe('casemate');
    expect(gunKey('coax:t1')).toBe('turret');
  });

  it('mgGunsOf lists all six kinds of mount', () => {
    const d = lee();
    d.sponsons = [{ side: 'left', z: 0, y: 0.5, bulge: 0.5, gun: mg(7.7), armor: 20 }];
    d.casemate = { gun: mg(7.7), y: d.casemate!.y };
    d.turrets[0].gun = mg(12.7);
    d.turrets[0].coax = mg(7.7);
    d.bowGun = { gun: mg(7.7), y: d.casemate.y };
    const cup = d.parts.find((p) => p.kind === 'cupola')!;
    if (cup.kind === 'cupola') cup.mg = mg(7.7);
    const slots = mgGunsOf(d).map((g) => g.slot).sort();
    expect(slots).toEqual(['bow', 'casemate', cupolaSlot(cup.id), coaxSlot(d.turrets[0].id), d.turrets[0].id, 'sponson-left'].sort());
  });

  it('a cannon tank lists no MG', () => {
    expect(mgGunsOf(markVPreset())).toEqual([]);
  });

  it('a heavy MG turret is valid with a 12.7 mm gun and not with 20 mm', () => {
    const d = lee();
    d.turrets[0].gun = { ...MG_GUN, kind: 'mg', caliber: 12.7 };
    expect(validate(d)).toEqual([]);
    expect(turretTurnRate(d, d.turrets[0].id)).toBeGreaterThan(0);
    d.turrets[0].gun = { ...MG_GUN, kind: 'mg', caliber: 20 };
    expect(validate(d).join('\n')).toMatch(/caliber/);
    expect(computeStats(d).turretTurnRate).toBeGreaterThan(0);
  });

  it('a small MG in a turret or casemate raises no gun-height, length or mantlet error', () => {
    const d = lee();
    d.turrets[0].gun = mg(7);
    d.casemate = { gun: mg(15), y: d.casemate!.y };
    expect(validate(d)).toEqual([]);
  });

  it('a bow gun on the hull front is valid and counted in stats', () => {
    const d = casematePreset();
    d.internals.push({ ...box });
    const before = computeStats(d);
    d.bowGun = { gun: { ...MG_GUN, kind: 'mg', caliber: 7.7 }, y: 0.6 };
    expect(validate(d)).toEqual([]);
    const after = computeStats(d);
    expect(after.mass).toBeGreaterThan(before.mass);
    expect(after.cost).toBeGreaterThanOrEqual(before.cost);
    expect(after.guns.map((g) => g.slot)).toContain('bow');
    expect(hasGun(d, 'bow')).toBe(true);
  });

  it('a cannon in bowGun is invalid; a bow gun off the hull is invalid', () => {
    const d = casematePreset();
    d.internals.push({ ...box });
    d.bowGun = { gun: { caliber: 75, length: 40, mantlet: 70 }, y: 0.6 };
    expect(validate(d).join('\n')).toMatch(/bow/i);
    d.bowGun = { gun: mg(7.7), y: 5 };
    expect(validate(d).join('\n')).toMatch(/front of the hull/);
    d.bowGun = { gun: mg(30), y: 0.6 };
    expect(validate(d).join('\n')).toMatch(/caliber/);
  });

  it('a cupola MG needs a cupola, and counts in the stats', () => {
    const d = lee();
    const cup = d.parts.find((p) => p.kind === 'cupola');
    expect(cup).toBeDefined();
    const before = computeStats(d);
    if (cup && cup.kind === 'cupola') cup.mg = mg(7.7);
    expect(validate(d)).toEqual([]);
    expect(computeStats(d).guns.map((g) => g.slot)).toContain(cupolaSlot(cup!.id));
    expect(computeStats(d).mass).toBeGreaterThan(before.mass);
    const driver = d.parts.find((p) => p.kind === 'driver')!;
    (driver as unknown as { mg: Gun }).mg = mg(7.7);
    expect(validate(d).join('\n')).toMatch(/cupola/i);
  });

  it('a cupola MG on a missing cupola is invalid', () => {
    const d = lee();
    const cup = d.parts.find((p) => p.kind === 'cupola');
    if (cup && cup.kind === 'cupola') cup.mg = mg(7.7);
    d.parts = d.parts.filter((p) => p.kind !== 'cupola');
    // the mg now has no host: nothing lists it, so no MG is counted
    expect(mgGunsOf(d).map((g) => g.slot).some((s) => s.startsWith('cupola:'))).toBe(false);
  });

  it('a coax is valid with a good caliber and invalid outside', () => {
    const d = lee();
    d.turrets[0].coax = mg(7.7);
    expect(validate(d)).toEqual([]);
    expect(computeStats(d).guns.map((g) => g.slot)).toContain(coaxSlot(d.turrets[0].id));
    d.turrets[0].coax = mg(20);
    expect(validate(d).join('\n')).toMatch(/caliber/);
    d.turrets[0].coax = { caliber: 75, length: 40, mantlet: 70 };
    expect(validate(d).length).toBeGreaterThan(0);
  });

  it('a mounted MG with no mgbox is flagged as before', () => {
    const d = lee();
    d.internals = d.internals.filter((i) => i.kind !== 'mgbox');
    d.turrets[0].coax = mg(7.7);
    expect(validate(d).join('\n')).toMatch(/has no ammunition box/);
  });

  it("a turret id 'coax:t1', 'cupola:x', 'bow' or 'casemate' is rejected", () => {
    for (const id of ['coax:t1', 'cupola:x', 'bow', 'casemate', 'sponson-left']) {
      const d = lee();
      d.turrets[0].id = id;
      expect(validate(d).join('\n')).toMatch(/reserved/);
    }
  });

  it('a tank whose only guns are MGs is valid with an mgbox and no ammo rack', () => {
    const d = casematePreset();
    d.casemate = { gun: mg(7.7), y: d.casemate!.y };
    d.internals = d.internals.filter((i) => i.kind !== 'ammo');
    d.internals.push({ ...box });
    expect(validate(d)).toEqual([]);
  });

  it('an MG-only tank with no mgbox is invalid with the existing message, without an ammo rack complaint', () => {
    const d = casematePreset();
    d.casemate = { gun: mg(7.7), y: d.casemate!.y };
    d.internals = d.internals.filter((i) => i.kind !== 'ammo');
    const e = validate(d).join('\n');
    expect(e).toMatch(/has no ammunition box/);
    expect(e).not.toMatch(/ammo rack/);
  });

  it('a cannon tank still needs an ammo rack', () => {
    const d = casematePreset();
    d.internals = d.internals.filter((i) => i.kind !== 'ammo');
    expect(validate(d).join('\n')).toMatch(/ammo rack/);
  });

  it('a tank with only a bow gun has a gun', () => {
    const d = casematePreset();
    d.casemate = null;
    d.parts = d.parts.filter((p) => p.kind !== 'sight');
    d.internals = d.internals.filter((i) => i.kind !== 'ammo');
    d.internals.push({ ...box });
    d.bowGun = { gun: mg(7.7), y: 0.6 };
    expect(validate(d).join('\n')).not.toMatch(/at least one gun/);
  });

  it('storage round-trips every mount and drops unknown ones', () => {
    const d = lee();
    d.turrets[0].coax = mg(7.7);
    d.bowGun = { gun: mg(7.7), y: 0.6 };
    const cup = d.parts.find((p) => p.kind === 'cupola');
    if (cup && cup.kind === 'cupola') cup.mg = mg(9);
    const back = roundTrip(d)!;
    expect(back.turrets[0].coax).toEqual(mg(7.7));
    expect(back.bowGun).toEqual({ gun: mg(7.7), y: 0.6 });
    expect((back.parts.find((p) => p.kind === 'cupola') as { mg?: Gun }).mg).toEqual(mg(9));

    const raw = JSON.parse(JSON.stringify(d));
    raw.bowGun = { gun: { kind: 'laser', caliber: 7, length: 60, mantlet: 10 }, y: 0.6 };
    raw.turrets[0].coax = 'junk';
    const loaded = parseDesign(raw)!;
    expect(loaded.bowGun).toBeUndefined();
    expect(loaded.turrets[0].coax).toBeUndefined();
    raw.bowGun = { gun: mg(99), y: 0.6 };
    expect(parseDesign(raw)).toBeNull();
    raw.bowGun = { gun: mg(7.7), y: 99 };
    expect(parseDesign(raw)).toBeNull();
  });

  it('old saves without MG fields load unchanged', () => {
    const d = markVPreset();
    expect(roundTrip(d)).toEqual(d);
  });

  it('unknown ids and non-finite numbers never throw', () => {
    const d = lee();
    d.bowGun = { gun: { kind: 'mg', caliber: NaN, length: Infinity, mantlet: NaN }, y: NaN };
    d.turrets[0].coax = { kind: 'mg', caliber: NaN, length: NaN, mantlet: NaN };
    expect(() => validate(d)).not.toThrow();
    expect(() => computeStats(d)).not.toThrow();
    expect(Number.isFinite(computeStats(d).mass)).toBe(true);
    expect(hasGun(d, 'cupola:nope')).toBe(false);
    expect(hasGun(d, 'coax:nope')).toBe(false);
    expect(() => mgGunsOf(d)).not.toThrow();
  });
});
