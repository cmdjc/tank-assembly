import { describe, expect, it } from 'vitest';
import { componentRows } from '../../src/ui/hudModel';
import { alignGuns } from '../../src/sim/combat';
import { createWorld } from '../../src/sim/world';
import { createDamageState, PART_HP, status } from '../../src/tank/damage';
import { computeStats, validate } from '../../src/tank/design';
import { mgGunsOf } from '../../src/tank/turrets';
import { markVFemalePreset, markVPreset, scoutPreset } from '../../src/tank/presets';
import { loadDesign, saveDesign } from '../../src/tank/storage';
import { isMg } from '../../src/tank/parts';
import type { Part } from '../../src/tank/types';

const H = 1 / 60;

describe('markVFemalePreset', () => {
  it('passes validate and round-trips storage', () => {
    const d = markVFemalePreset();
    expect(d.name).toBe('Mark V (female)');
    expect(validate(d)).toEqual([]);
    const store = new Map<string, string>();
    const mem = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } as unknown as Storage;
    expect(saveDesign(0, d, mem)).toBe(true);
    expect(loadDesign(0, mem)).toEqual(d);
  });

  it('has two MG sponsons, a bow MG, an mgbox of 1000 rounds and no cannon', () => {
    const d = markVFemalePreset();
    expect(d.sponsons?.map((s) => [s.side, s.gun.kind, s.gun.caliber]).sort()).toEqual([['left', 'mg', 7.7], ['right', 'mg', 7.7]]);
    expect(d.bowGun?.gun.caliber).toBe(7.7);
    expect(d.casemate).toBeNull();
    expect(d.turrets).toEqual([]);
    expect(d.internals.filter((i) => i.kind === 'mgbox').map((i) => i.kind === 'mgbox' && i.rounds)).toEqual([1000]);
    expect(d.internals.some((i) => i.kind === 'ammo')).toBe(false);
    const mgs = mgGunsOf(d);
    expect(mgs).toHaveLength(3);
    expect(mgs.every((m) => isMg(m.gun))).toBe(true);
    // the hull, tracks, cab and beam of the male
    const male = markVPreset();
    expect(d.hull).toEqual(male.hull);
    expect(d.running).toEqual(male.running);
    expect(d.beam).toBe(true);
  });

  it('is not reported as out of shells: it carries none', () => {
    const d = markVFemalePreset();
    expect(status(d, createDamageState(d)).reasons).not.toContain('Out of ammo');
    expect(componentRows(d, createDamageState(d)).map((r) => r.id)).not.toContain('ammo');
  });

  it('has sane numbers', () => {
    const f = computeStats(markVFemalePreset());
    const m = computeStats(markVPreset());
    expect(f.mgRounds).toBe(1000);
    expect(f.mass).toBeGreaterThan(5000);
    expect(f.mass).toBeLessThan(m.mass);
    expect(f.cost).toBeLessThan(m.cost);
  });

  it('with held fire destroys an open viewport on a stationary Scout and cannot penetrate', async () => {
    const female = markVFemalePreset();
    const scout = scoutPreset();
    const slit: Part = { id: 'v1', kind: 'driver', type: 'slit', scale: 1, mount: { body: 'hull', pos: [0, 0.8, 1.695], normal: [0, 0.8639, 0.5035] } };
    scout.parts = [slit];
    const w = await createWorld();
    w.rng = (() => { let s = 7; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); })();
    const shooter = w.spawnTank(female, [0, 0.6, 0], 'player');
    const victim = w.spawnOnGround(scout, [0, 0.6, 10], 'enemy', Math.PI);
    for (let i = 0; i < 120; i++) w.step(H);
    victim.damage.open = true;
    const before = { ...victim.damage.internals };
    const guns0 = { ...victim.damage.guns };
    const tracks0 = { ...victim.damage.tracks };
    const ammo0 = shooter.damage.mgAmmo;
    let fired = 0;
    for (let i = 0; i < 60 * 15; i++) {
      shooter.aimAt(victim.toWorld([0, 0.8, 1.695]));
      alignGuns(shooter, H);
      shooter.fireMgs(true, (b) => { fired++; w.bullets.push(b); });
      w.stepCombat(H);
    }
    expect(victim.damage.parts.v1).toBe(0);
    expect(w.mgHits.some((e) => e.partId === 'v1')).toBe(true);
    expect(w.mgHits.every((e) => e.bounced || e.partId || e.trackChip || e.knocked)).toBe(true);
    expect(victim.damage.internals).toEqual(before);
    expect(victim.damage.guns).toEqual(guns0);
    expect(victim.damage.tracks.left).toBeLessThanOrEqual(tracks0.left);
    expect(fired).toBeGreaterThan(100);
    expect(shooter.damage.mgAmmo).toBeLessThan(ammo0);
    expect(ammo0 - shooter.damage.mgAmmo).toBe(fired);
    expect(shooter.status().alive).toBe(true);
    void PART_HP;
  });
});
