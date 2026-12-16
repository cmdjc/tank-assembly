import { describe, expect, it } from 'vitest';
import { computeStats, validate } from '../../src/tank/design';
import { LEVELS, type LevelDef } from '../../src/tank/levels';
import { casematePreset, markVPreset, scoutPreset } from '../../src/tank/presets';
import { parseDesign } from '../../src/tank/storage';
import { sponsonsOf } from '../../src/tank/turrets';
import { LIMITS } from '../../src/tank/types';
import { playLevel } from '../helpers/harness2';

describe('a tank with only sponson guns', () => {
  it('has a gun, and with none at all it still does not', () => {
    const d = markVPreset();
    expect(validate(d).some((e) => /at least one gun/i.test(e))).toBe(false);
    d.sponsons = [];
    d.casemate = null;
    expect(validate(d).some((e) => /at least one gun/i.test(e))).toBe(true);
  });
});

describe('markVPreset', () => {
  it('passes validate', () => {
    expect(validate(markVPreset())).toEqual([]);
    expect(markVPreset().name).toBe('Mark V');
  });

  it('top speed is below Scout', () => {
    const mark = computeStats(markVPreset());
    const scout = computeStats(scoutPreset());
    expect(mark.topSpeed).toBeLessThan(scout.topSpeed * 0.75);
    expect(mark.topSpeed).toBeGreaterThan(0);
  });

  it('round-trips through storage', () => {
    const d = markVPreset();
    expect(parseDesign(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('sponsons stick out 1.1 m and the limits allow up to 1.6', () => {
    expect(sponsonsOf(markVPreset()).every((s) => s.bulge === 1.1)).toBe(true);
    expect(LIMITS.sponsonBulge).toEqual([0.3, 1.6]);
    const d = markVPreset();
    d.sponsons = sponsonsOf(d).map((s) => ({ ...s, bulge: 1.6 }));
    expect(validate(d)).toEqual([]);
    d.sponsons = sponsonsOf(d).map((s) => ({ ...s, bulge: 1.7 }));
    expect(validate(d).some((e) => /bulge/i.test(e))).toBe(true);
    expect(parseDesign(JSON.parse(JSON.stringify({ ...d, sponsons: sponsonsOf(d).map((s) => ({ ...s, bulge: 9 })) })))!.sponsons![0].bulge).toBe(1.6);
  });

  it('has two sponson guns and a beam and wrap tracks', () => {
    const d = markVPreset();
    expect(sponsonsOf(d).map((s) => s.side).sort()).toEqual(['left', 'right']);
    expect(sponsonsOf(d).every((s) => s.gun.caliber === 57)).toBe(true);
    expect(d.turrets).toEqual([]);
    expect(d.beam).toBe(true);
    expect(d.running.style).toBe('wrap');
    expect(d.hull.upper).not.toBeNull();
    expect(d.parts.some((p) => p.kind === 'cupola' && p.mount.body === 'upper')).toBe(true);
  });

  it('is heavy but not absurd, and within the first budget', () => {
    const s = computeStats(markVPreset());
    expect(s.mass).toBeLessThan(computeStats(casematePreset()).mass * 2.5);
    expect(s.cost).toBeLessThanOrEqual(LEVELS[0].budget);
  });
});

/** Open Field with one enemy design in place of the grunt. */
const duelLevel = (enemy: () => ReturnType<typeof scoutPreset>): LevelDef => ({
  ...LEVELS[0],
  enemies: [{ ...LEVELS[0].enemies[0], design: enemy() }],
});

describe('Mark V balance (headless, timeouts count as losses)', () => {
  const SEEDS = [1, 2, 3, 4];
  // The pilot AI always faces the enemy head-on, so the sponsons seldom bear: a rate, not each seed.
  // Seeds 1..4: Scout 2 wins, Assault Gun 0 wins (its 60 mm front and 75 mm gun outclass 12 mm plates).
  it('Mark V against a Scout is a fair fight', async () => {
    let wins = 0;
    for (const seed of SEEDS) wins += (await playLevel(duelLevel(scoutPreset), markVPreset(), seed, 100)).won ? 1 : 0;
    expect(wins).toBeGreaterThanOrEqual(1);
    expect(wins).toBeLessThanOrEqual(3);
  }, 300000);

  it('Mark V does not walk over an Assault Gun', async () => {
    let wins = 0;
    for (const seed of SEEDS) wins += (await playLevel(duelLevel(casematePreset), markVPreset(), seed, 100)).won ? 1 : 0;
    expect(wins).toBeLessThanOrEqual(2);
  }, 300000);

  it('Mark V beats level 1', async () => {
    for (const seed of SEEDS) expect((await playLevel(LEVELS[0], markVPreset(), seed, 100)).won).toBe(true);
  }, 300000);
});
