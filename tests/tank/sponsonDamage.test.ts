import { describe, expect, it } from 'vitest';
import { canFire, createDamageState, gunHp, HP, hitGun, status } from '../../src/tank/damage';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { hasGun } from '../../src/tank/mounting';
import { gunKey, isSponsonSlot, isTurretSlot } from '../../src/tank/turrets';
import type { Design, Sponson } from '../../src/tank/types';

const sponson = (side: 'left' | 'right'): Sponson => ({ side, z: 0, y: 0.9, bulge: 0.5, gun: { type: 'cannon', caliber: 57, length: 30, mantlet: 20 }, armor: 12 });
const both = (): Design => ({ ...leePreset(), sponsons: [sponson('left'), sponson('right')] });
const shell = { penetration: 100, damage: 50, caliber: 50 };

describe('sponson slots', () => {
  it('are not turret slots', () => {
    expect(isSponsonSlot('sponson-left')).toBe(true);
    expect(isSponsonSlot('sponson-right')).toBe(true);
    expect(isSponsonSlot('casemate')).toBe(false);
    expect(isSponsonSlot('t1')).toBe(false);
    expect(isTurretSlot('sponson-left')).toBe(false);
    expect(isTurretSlot('t1')).toBe(true);
    expect(gunKey('sponson-left')).toBe('casemate');
    expect(gunKey('t1')).toBe('turret');
  });

  it('hasGun is true only for sponsons the design has', () => {
    const d: Design = { ...leePreset(), sponsons: [sponson('left')] };
    expect(hasGun(d, 'sponson-left')).toBe(true);
    expect(hasGun(d, 'sponson-right')).toBe(false);
    expect(hasGun(leePreset(), 'sponson-left')).toBe(false);
  });
});

describe('sponson damage state', () => {
  it('has an hp entry per sponson and none without', () => {
    expect(createDamageState(both()).guns).toMatchObject({ 'sponson-left': HP.gun, 'sponson-right': HP.gun });
    expect(Object.keys(createDamageState(leePreset()).guns).sort()).toEqual(['casemate', 't1']);
  });

  it('canFire has a key per sponson, and a destroyed one stops firing alone', () => {
    const d = both();
    const s = createDamageState(d);
    expect(status(d, s).canFire).toMatchObject({ 'sponson-left': true, 'sponson-right': true });
    hitGun(s, 'sponson-left', { penetration: 1, damage: 500, caliber: 1 });
    expect(gunHp(s, 'sponson-left')).toBe(0);
    expect(canFire(d, s, 'sponson-left')).toBe(false);
    expect(status(d, s).canFire['sponson-right']).toBe(true);
    expect(status(d, s).reasons.join()).toMatch(/sponson/i);
  });

  it('the turret flag ignores sponsons', () => {
    const d: Design = { ...scoutPreset(), sponsons: [sponson('left')] };
    const s = createDamageState(d);
    s.guns.t1 = 0;
    expect(status(d, s).canFire.turret).toBe(false);
    expect(status(d, s).canFire['sponson-left']).toBe(true);
  });

  it('the tank is alive on a sponson alone when it cannot drive', () => {
    const d: Design = { ...scoutPreset(), sponsons: [sponson('left')] };
    const s = createDamageState(d);
    s.guns.t1 = 0;
    s.tracks.left = 0;
    s.tracks.right = 0;
    expect(status(d, s).alive).toBe(true);
    s.guns['sponson-left'] = 0;
    expect(status(d, s).alive).toBe(false);
  });

  it('hitGun names the sponson gun', () => {
    const s = createDamageState(both());
    expect(hitGun(s, 'sponson-right', shell)[0]).toMatch(/sponson/i);
  });
});
