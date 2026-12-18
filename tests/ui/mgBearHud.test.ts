import { describe, expect, it } from 'vitest';
import { gunStatusText, mgOutOfArc } from '../../src/ui/hudModel';
import { markVFemalePreset, leePreset } from '../../src/tank/presets';
import { bowSlot } from '../../src/tank/turrets';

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
