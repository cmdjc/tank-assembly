import { groundColor, hexOfLinear, linearOfHex, type RGB } from '../../src/tank/groundColor';
import { levelScenery } from '../../src/tank/scenery';
import { describe, expect, it } from 'vitest';
import { computeStats, validate } from '../../src/tank/design';
import { canEnter, completeLevel, isLevelAvailable, LEVELS } from '../../src/tank/levels';
import { leePreset, scoutPreset } from '../../src/tank/presets';

describe('levels', () => {
  it('has three levels with budgets 5000, 8000, 12000 and the old terrain kinds', () => {
    expect(LEVELS.map((l) => l.budget)).toEqual([5000, 8000, 12000]);
    expect(LEVELS.map((l) => l.terrain)).toEqual(['flat', 'hills', 'cover']);
    expect(LEVELS.map((l) => l.id)).toEqual([1, 2, 3]);
  });

  for (const level of LEVELS) {
    level.enemies.forEach((e, i) => {
      it(`level ${level.id} enemy ${i} (${e.design.name}) is valid and cheaper than the budget`, () => {
        expect(validate(e.design)).toEqual([]);
        expect(computeStats(e.design).cost).toBeLessThan(level.budget);
      });
    });
  }

  it('enemy counts and obstacles ramp up', () => {
    expect(LEVELS.map((l) => l.enemies.length)).toEqual([1, 2, 3]);
    expect(LEVELS[0].obstacles).toEqual([]);
    expect(LEVELS[1].obstacles).toEqual([]); // real hills replaced the ramps
    expect(LEVELS[2].obstacles.length).toBeGreaterThan(0);
  });

  it('every level has its own layout seed', () => {
    const seeds = LEVELS.map((l) => l.seed);
    expect(seeds.every(Number.isInteger)).toBe(true);
    expect(new Set(seeds).size).toBe(LEVELS.length);
  });

  it('completeLevel never lowers progress and clamps', () => {
    expect(completeLevel({ levelsCompleted: 0 }, 1).levelsCompleted).toBe(1);
    expect(completeLevel({ levelsCompleted: 2 }, 1).levelsCompleted).toBe(2);
    expect(completeLevel({ levelsCompleted: 0 }, 99).levelsCompleted).toBe(3);
    expect(completeLevel({ levelsCompleted: NaN }, 1).levelsCompleted).toBe(1);
  });

  it('level N needs N-1 completed levels', () => {
    expect(isLevelAvailable({ levelsCompleted: 0 }, 1)).toBe(true);
    expect(isLevelAvailable({ levelsCompleted: 0 }, 2)).toBe(false);
    expect(isLevelAvailable({ levelsCompleted: 2 }, 3)).toBe(true);
    expect(isLevelAvailable({ levelsCompleted: 3 }, 4)).toBe(false);
    expect(isLevelAvailable({ levelsCompleted: 3 }, 1.5)).toBe(false);
  });
});

describe('canEnter', () => {
  it('allows an affordable, valid design on an unlocked level', () => {
    expect(canEnter(LEVELS[0], scoutPreset(), { levelsCompleted: 0 })).toBeNull();
  });
  it('names the lock', () => {
    expect(canEnter(LEVELS[1], scoutPreset(), { levelsCompleted: 0 })).toMatch(/level 1/i);
  });
  it('names the budget when exceeded', () => {
    const msg = canEnter(LEVELS[0], leePreset(), { levelsCompleted: 0 });
    expect(msg).toMatch(/over budget/i);
    expect(msg).toContain('5000');
  });
  it('names the first design error', () => {
    const d = scoutPreset();
    d.internals = [];
    expect(canEnter(LEVELS[0], d, { levelsCompleted: 0 })).toBeTruthy();
  });
});

describe('enemy paint', () => {
  it('is one plain coat that fits the level’s ground', () => {
    for (const level of LEVELS) {
      const { terrain } = levelScenery(level);
      const sum = [0, 0, 0];
      let n = 0;
      for (let x = -180; x <= 180; x += 12) {
        for (let z = -230; z <= 250; z += 12) {
          groundColor(terrain, x, z).forEach((v, i) => (sum[i] += v));
          n++;
        }
      }
      const mean = linearOfHex(hexOfLinear(sum.map((v) => v / n) as RGB));
      for (const { design } of level.enemies) {
        expect(design.paint.pattern).toBe('solid');
        const paint = linearOfHex(design.paint.colors[0]);
        for (let i = 0; i < 3; i++) expect(Math.abs(paint[i] - mean[i])).toBeLessThan(0.02);
      }
    }
  });
});
