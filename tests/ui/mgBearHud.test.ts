import { describe, expect, it } from 'vitest';
import { aimLimit, gunStatusText, mgOutOfArc } from '../../src/ui/hudModel';
import { markVFemalePreset, markVPreset, leePreset } from '../../src/tank/presets';
import { GUN } from '../../src/sim/combat';
import { bowSlot, sponsonSlot } from '../../src/tank/turrets';

describe('a machine gun that cannot bear', () => {
  it('says so instead of READY or a reload time', () => {
    expect(gunStatusText({ label: 'Bow MG', reload: 0, usable: true, outOfArc: true })).toBe('Bow MG: OUT OF ARC');
    expect(gunStatusText({ label: 'Bow MG', reload: 0.08, usable: true, outOfArc: true })).toBe('Bow MG: OUT OF ARC');
  });
  it('out of action wins', () => {
    expect(gunStatusText({ label: 'Bow MG', reload: 0, usable: false, outOfArc: true })).toBe('Bow MG: OUT OF ACTION');
  });
  it('only machine guns are ever out of arc', () => {
    expect(mgOutOfArc(markVFemalePreset(), { slot: bowSlot, bears: false })).toBe(true);
    expect(mgOutOfArc(markVFemalePreset(), { slot: bowSlot, bears: true })).toBe(false);
    expect(mgOutOfArc(leePreset(), { slot: 'casemate', bears: false })).toBe(false);
  });
});

describe('the aim limit banner ignores machine guns', () => {
  const RIGHT = Math.PI / 2;
  const gun = (slot: string, yaw = 0, pitch = 0) => ({ slot, yaw, pitch, disabled: false });
  const mg = { kind: 'mg' as const, caliber: 7.7, length: 60, mantlet: 10 };

  it('is silent for a machine gun at a limit', () => {
    const d = markVFemalePreset();
    const guns = [gun(sponsonSlot('left'), 0, 0), gun(sponsonSlot('right'), -RIGHT), gun(bowSlot, GUN.BOW_ARC)];
    for (const g of guns) expect(aimLimit(d, guns, g.slot, true)).toBe('');
  });

  it('an MG listed earlier neither masks nor triggers a cannon', () => {
    const d = leePreset();
    d.turrets[0].gun = mg;
    const id = d.turrets[0].id;
    expect(aimLimit(d, [gun(id, 0, GUN.ELEV_MAX), gun('casemate', GUN.CASEMATE_ARC)], id, true)).toBe('Side aim limit');
    expect(aimLimit(d, [gun(id, 0, GUN.ELEV_MAX), gun('casemate')], id, true)).toBe('');
  });

  it('reports the first cannon when a hull MG comes before it', () => {
    const d = markVPreset();
    d.casemate = { gun: mg, y: d.casemate!.y };
    const guns = [gun('casemate', GUN.CASEMATE_ARC), gun(sponsonSlot('left'), 0), gun(sponsonSlot('right'), -RIGHT)];
    expect(aimLimit(d, guns, 'casemate', true)).toBe('Left sponson: side aim limit');
  });
});
