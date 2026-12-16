import { describe, expect, it } from 'vitest';
import { GUN } from '../../src/sim/combat';
import { createDamageState } from '../../src/tank/damage';
import { leePreset } from '../../src/tank/presets';
import type { Design, Sponson } from '../../src/tank/types';
import { aimLimit, componentRows, gunLabel, gunSlots, healthFraction, ringColor, SPONSON_RING } from '../../src/ui/hudModel';

const sponson = (side: 'left' | 'right'): Sponson => ({ side, z: 0, y: 0.8, bulge: 0.6, gun: { type: 'cannon', caliber: 57, length: 23, mantlet: 0 }, armor: 12 });
const withSponsons = (sides: ('left' | 'right')[] = ['left', 'right']): Design => ({ ...leePreset(), sponsons: sides.map(sponson) });

describe('sponson guns in the HUD', () => {
  it('lists them after the other guns', () => {
    expect(gunSlots(withSponsons())).toEqual([...gunSlots(leePreset()), 'sponson-left', 'sponson-right']);
    expect(gunSlots(withSponsons(['right']))).toEqual([...gunSlots(leePreset()), 'sponson-right']);
  });
  it('names them by side, not "Hull gun"', () => {
    const d = withSponsons();
    expect(gunLabel(d, 'sponson-left')).toBe('Left sponson gun');
    expect(gunLabel(d, 'sponson-right')).toBe('Right sponson gun');
    expect(gunLabel(d, 'casemate')).toBe('Hull gun');
  });
  it('gives them their own ring colour', () => {
    const d = withSponsons();
    expect(ringColor(d, 'sponson-left')).toBe(SPONSON_RING);
    expect(ringColor(d, 'sponson-right')).toBe(SPONSON_RING);
    for (const s of gunSlots(leePreset())) expect(ringColor(d, s)).not.toBe(SPONSON_RING);
  });
  it('has a row with health for each sponson gun', () => {
    const d = withSponsons();
    const s = createDamageState(d);
    const rows = componentRows(d, s);
    const left = rows.find((r) => r.id === 'sponsonGun:left')!;
    expect(left.label).toBe('Left sponson gun');
    expect(left.fraction).toBe(1);
    expect(rows.find((r) => r.id === 'sponsonGun:right')).toBeDefined();
    s.guns['sponson-right'] = 0;
    const after = componentRows(d, s);
    expect(after.find((r) => r.id === 'sponsonGun:right')!.state).toBe('destroyed');
    expect(healthFraction(d, s)).toBeLessThan(1);
  });
  it('adds no rows to a design without sponsons', () => {
    const d = leePreset();
    expect(componentRows(d, createDamageState(d)).some((r) => r.id.startsWith('sponsonGun'))).toBe(false);
  });
  it('names a sponson at the end of its arc', () => {
    const d = withSponsons();
    const guns = [
      { slot: 'sponson-left', pitch: 0, yaw: Math.PI / 2 + GUN.SPONSON_ARC, disabled: false },
      { slot: 'sponson-right', pitch: GUN.ELEV_MAX, yaw: -Math.PI / 2, disabled: false },
    ];
    expect(aimLimit(d, guns, 'sponson-left', false)).toBe('Left sponson: side aim limit');
    expect(aimLimit(d, guns, 'sponson-right', false)).toBe('Right sponson: upper aim limit');
    expect(aimLimit(d, [{ ...guns[0], yaw: Math.PI / 2 }], 'sponson-left', false)).toBe('');
    expect(aimLimit(d, [{ ...guns[0], disabled: true }], 'sponson-left', false)).toBe('');
  });
});
