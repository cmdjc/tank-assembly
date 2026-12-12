import { describe, expect, it } from 'vitest';
import { computeStats, validate } from '../../src/tank/design';
import { completeLevel, isLevelAvailable, LEVELS } from '../../src/tank/levels';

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
    expect(LEVELS[1].obstacles.some((o) => o.kind === 'ramp')).toBe(true);
    expect(LEVELS[2].obstacles.length).toBeGreaterThan(0);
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
