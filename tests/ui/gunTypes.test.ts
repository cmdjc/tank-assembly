import { describe, expect, it } from 'vitest';
import { BuilderModel } from '../../src/ui/builderModel';
import { casematePreset, leePreset } from '../../src/tank/presets';
import { validate } from '../../src/tank/design';

function withGun(caliber: number, length: number): BuilderModel {
  const m = new BuilderModel(leePreset());
  m.update((d) => {
    d.turrets[0].gun.caliber = caliber;
    d.turrets[0].gun.length = length;
  });
  return m;
}

describe('BuilderModel.setGunType', () => {
  it('clamps a small caliber into the howitzer range with a message and keeps a fitting length', () => {
    const m = withGun(75, 20);
    const message = m.setGunType('turret', 'howitzer');
    const gun = m.turretIn()!.gun;
    expect(gun.type).toBe('howitzer');
    expect(gun.caliber).toBe(100);
    expect(gun.length).toBe(20);
    expect(message).toBe('Caliber set to 100 mm: a howitzer is 100 to 305 mm.');
  });

  it('clamps a 152 mm cannon to 60 mm as an autocannon', () => {
    const m = withGun(152, 40);
    const message = m.setGunType('turret', 'autocannon');
    expect(m.turretIn()!.gun.caliber).toBe(60);
    expect(message).toContain('60 mm');
  });

  it('keeps the clamped values when switching back', () => {
    const m = withGun(152, 40);
    m.setGunType('turret', 'autocannon');
    expect(m.setGunType('turret', 'cannon')).toBeNull();
    expect(m.turretIn()!.gun.type).toBe('cannon');
    expect(m.turretIn()!.gun.caliber).toBe(60);
  });

  it('returns null when nothing is clamped', () => {
    const m = withGun(75, 40);
    expect(m.setGunType('turret', 'highVelocity')).toBeNull();
  });

  it('clamps the barrel length too, with a message', () => {
    const m = withGun(120, 60);
    const message = m.setGunType('turret', 'howitzer');
    expect(m.turretIn()!.gun.length).toBe(35);
    expect(message).toContain('35');
  });

  it('works on the hull gun', () => {
    const m = new BuilderModel(casematePreset());
    expect(m.design.casemate).toBeTruthy();
    m.update((d) => void (d.casemate!.gun.caliber = 75));
    const message = m.setGunType('casemate', 'howitzer');
    expect(m.design.casemate!.gun.type).toBe('howitzer');
    expect(m.design.casemate!.gun.caliber).toBe(100);
    expect(message).toContain('100 mm');
  });

  it('refuses an unknown slot, a missing gun or an unknown type, leaving the design alone', () => {
    const m = new BuilderModel(leePreset());
    m.update((d) => void (d.casemate = null));
    const before = JSON.stringify(m.design);
    expect(m.setGunType('casemate', 'howitzer')).toEqual(expect.any(String));
    expect(m.setGunType('bogus' as never, 'howitzer')).toEqual(expect.any(String));
    expect(m.setGunType('turret', 'laser' as never)).toEqual(expect.any(String));
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('is one undo step', () => {
    const m = withGun(75, 20);
    const before = JSON.stringify(m.design);
    m.setGunType('turret', 'howitzer');
    m.undo();
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('leaves a valid design after a refit for a small type change', () => {
    const m = new BuilderModel(leePreset());
    m.setGunType('turret', 'highVelocity');
    expect(m.turretIn()!.gun.type).toBe('highVelocity');
    expect(validate(m.design).filter((p) => /gun|caliber|range/i.test(String(p)))).toEqual([]);
  });
});
