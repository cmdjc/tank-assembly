import { describe, it, expect } from 'vitest';
import { LEVELS, availableParts } from '../src/logic/levels';
import { makeStarterDesign, validateDesign } from '../src/logic/design';
import type { PlacedPart, TankDesign } from '../src/parts/types';
import { playLevel } from './helpers/harness';

const P = (uid: string, defId: string, pos: [number, number, number]): PlacedPart => ({ uid, defId, pos, rot: 0 });

/**
 * Starter tank plus an armor plate in front of the muzzle. Shells ignore their own tank, so the plate
 * soaks enemy fire aimed at the gun and turret ring without blocking the player's shots.
 * Uses only parts available from the start (unlockedAfter 0).
 */
function guardian(): TankDesign {
  const s = makeStarterDesign();
  return { name: 'Guardian', parts: [...s.parts, P('shield', 'armor-plate', [1, 2, 7])] };
}

/**
 * Heavy hull, heavy tracks, twin small engines, heavy gun and a three-plate armor wall in front of the muzzle.
 * Needs parts unlocked after level 2 (heavy hull) at most; the large engine (level 3) is not used.
 */
function bastion(): TankDesign {
  return {
    name: 'Bastion',
    parts: [
      P('hull', 'hull-heavy', [0, 0, 0]),
      P('track-l', 'track-heavy', [-1, 0, 0]),
      P('track-r', 'track-heavy', [6, 0, 0]),
      P('engine-a', 'engine-small', [1, 2, 0]),
      P('engine-b', 'engine-small', [3, 2, 0]),
      P('ring', 'turret-ring', [2, 2, 3]),
      P('gun', 'gun-heavy', [2, 2, 5]),
      P('wall-c', 'armor-plate', [2, 2, 9]),
      P('wall-l', 'armor-plate', [0, 2, 9]),
      P('wall-r', 'armor-plate', [4, 2, 9]),
    ],
  };
}

/** Index = level id; each design is buildable with the parts unlocked before that level. */
export const RECOMMENDED_DESIGNS: Record<1 | 2 | 3, TankDesign> = {
  1: makeStarterDesign(),
  2: guardian(),
  3: bastion(),
};

const SEEDS = [1, 2, 3];
const L3_TIME_LIMIT = 150;

describe('recommended designs', () => {
  for (const id of [1, 2, 3] as const) {
    const d = RECOMMENDED_DESIGNS[id];
    it(`level ${id}: ${d.name} validates and only uses parts unlocked before the level`, () => {
      expect(validateDesign(d).errors).toEqual([]);
      const allowed = new Set(availableParts({ levelsCompleted: id - 1 }).map((p) => p.id));
      for (const p of d.parts) expect(allowed.has(p.defId), `${p.defId} locked at level ${id}`).toBe(true);
    });
  }

  it('the level 3 design uses a part that is locked at the start', () => {
    const atStart = new Set(availableParts({ levelsCompleted: 0 }).map((p) => p.id));
    expect(RECOMMENDED_DESIGNS[3].parts.some((p) => !atStart.has(p.defId))).toBe(true);
  });
});

describe('level balance (headless scripted player)', () => {
  for (const id of [1, 2, 3] as const) {
    for (const seed of SEEDS) {
      it(`${RECOMMENDED_DESIGNS[id].name} beats level ${id}, seed ${seed}`, async () => {
        const limit = id === 3 ? L3_TIME_LIMIT : 90;
        const r = await playLevel(LEVELS[id - 1], RECOMMENDED_DESIGNS[id], seed, limit);
        console.log(`balance L${id} ${RECOMMENDED_DESIGNS[id].name} seed ${seed}:`, JSON.stringify(r));
        expect(r.enemiesAlive).toBe(0);
        expect(r.playerAlive).toBe(true);
        expect(r.time).toBeLessThan(limit);
      }, 120000);
    }
  }

  it('the starter design does not trivially win level 3 (progression matters)', async () => {
    const results = [];
    for (const seed of SEEDS) results.push(await playLevel(LEVELS[2], makeStarterDesign(), seed, L3_TIME_LIMIT));
    const lost = results.filter((r) => !r.playerAlive || r.enemiesAlive > 0).length;
    const hurt = results.filter((r) => r.playerHpFraction < 0.6).length;
    console.log('balance L3 starter:', JSON.stringify(results.map((r) => [r.playerAlive, r.enemiesAlive, r.playerHpFraction])));
    expect(lost >= 2 || hurt >= 2).toBe(true);
  }, 120000);
});
