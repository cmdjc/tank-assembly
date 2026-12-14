import { describe, expect, it } from 'vitest';
import { LEVELS } from '../../src/tank/levels';

describe('level spawns', () => {
  for (const level of LEVELS) {
    it(`level ${level.id}: the fight opens with every enemy 300 to 500 m from the player`, () => {
      const [x, , z] = level.playerStart;
      for (const e of level.enemies) {
        const d = Math.hypot(e.pos[0] - x, e.pos[2] - z);
        expect(d).toBeGreaterThanOrEqual(300);
        expect(d).toBeLessThanOrEqual(500);
      }
    });
  }
});
