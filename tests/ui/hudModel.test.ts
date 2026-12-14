import { describe, expect, it } from 'vitest';
import { createDamageState, HP, PART_HP } from '../../src/tank/damage';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { componentRows, healthFraction } from '../../src/ui/hudModel';

describe('componentRows', () => {
  it('lists engine, fuel, ammo, both tracks and each gun, all ok at the start', () => {
    const d = leePreset();
    const rows = componentRows(d, createDamageState(d));
    expect(rows.map((r) => r.id)).toEqual(['engine', 'fuel', 'ammo', 'leftTrack', 'rightTrack', 'turretGun', 'casemateGun', 'viewport', 'cupola', 'turretSight', 'casemateSight']);
    expect(rows.every((r) => r.state === 'ok')).toBe(true);
    expect(healthFraction(d, createDamageState(d))).toBe(1);
  });
  it('reports the viewport, cupola and sights, named by gun when there are two', () => {
    const d = leePreset();
    const s = createDamageState(d);
    const cupola = d.parts.find((p) => p.kind === 'cupola')!;
    s.parts[cupola.id] = 0;
    s.parts[d.parts.find((p) => p.kind === 'driver')!.id] = PART_HP / 2;
    const rows = Object.fromEntries(componentRows(d, s).map((r) => [r.id, r]));
    expect([rows.viewport.label, rows.cupola.label, rows.turretSight.label, rows.casemateSight.label]).toEqual([
      'Viewport', 'Cupola', 'Turret sight', 'Hull sight',
    ]);
    expect([rows.viewport.state, rows.cupola.state, rows.turretSight.state]).toEqual(['damaged', 'destroyed', 'ok']);
    const one = scoutPreset();
    expect(componentRows(one, createDamageState(one)).find((r) => r.id === 'turretSight')!.label).toBe('Gun sight');
  });
  it('omits parts that are not fitted', () => {
    const d = scoutPreset();
    d.parts = d.parts.filter((p) => p.kind === 'driver');
    const ids = componentRows(d, createDamageState(d)).map((r) => r.id);
    expect(ids).toContain('viewport');
    expect(ids).not.toContain('cupola');
    expect(ids).not.toContain('turretSight');
  });
  it('leaves the optics out of the health fraction, which is about driving and fighting', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    for (const id of Object.keys(s.parts)) s.parts[id] = 0;
    expect(healthFraction(d, s)).toBe(1);
  });
  it('omits guns the design does not have', () => {
    const d = scoutPreset();
    expect(componentRows(d, createDamageState(d)).map((r) => r.id)).not.toContain('casemateGun');
  });
  it('marks damaged and destroyed parts', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    const engine = d.internals.find((i) => i.kind === 'engine')!;
    s.internals[engine.id] = HP.engine / 2;
    s.tracks.left = 0;
    const rows = Object.fromEntries(componentRows(d, s).map((r) => [r.id, r]));
    expect(rows.engine.state).toBe('damaged');
    expect(rows.leftTrack.state).toBe('destroyed');
    expect(rows.rightTrack.state).toBe('ok');
    expect(healthFraction(d, s)).toBeLessThan(1);
  });
  it('shows litres and percent of fuel, rounds of ammo', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    const full = s.fuel;
    s.fuel = full / 2;
    s.ammo = 7;
    const rows = Object.fromEntries(componentRows(d, s).map((r) => [r.id, r]));
    expect(rows.fuel.detail).toMatch(/^\d+ L \(50%\)$/);
    expect(rows.ammo.detail).toBe('7 rounds');
  });
  it('calls a leaking tank damaged', () => {
    const d = scoutPreset();
    const s = createDamageState(d);
    s.leaks.push(d.internals.find((i) => i.kind === 'fuel')!.id);
    expect(componentRows(d, s).find((r) => r.id === 'fuel')!.state).toBe('damaged');
  });
});
