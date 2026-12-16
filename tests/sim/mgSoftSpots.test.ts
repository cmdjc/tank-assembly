import { describe, expect, it } from 'vitest';
import { alignGuns } from '../../src/sim/combat';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { PART_HP } from '../../src/tank/damage';
import { leePreset } from '../../src/tank/presets';
import type { Design, Part, V3 } from '../../src/tank/types';

const H = 1 / 60;

/** An MG tank (bow gun, big box) facing a Lee that carries a slit at its front, 8 m away, nose to nose. */
async function duel(sideways = 0): Promise<{ w: SimWorld; shooter: SimTank; victim: SimTank }> {
  const a = leePreset();
  a.bowGun = { gun: { kind: 'mg', caliber: 7.7, length: 60, mantlet: 10 }, y: 0.5 };
  a.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 2000 });
  const b: Design = leePreset();
  const slit: Part = { id: 'v1', kind: 'driver', type: 'slit', scale: 1, mount: { body: 'hull', pos: [0, 0.8, 2.45], normal: [0, -0.18428853505018578, 0.9828721869343218] } };
  b.parts = [slit];
  const w = await createWorld();
  w.rng = (() => { let s = 7; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); })();
  const shooter = w.spawnTank(a, [0, 0.6, 0], 'player');
  const victim = w.spawnOnGround(b, [sideways, 0.6, 8], 'enemy', Math.PI);
  for (let i = 0; i < 120; i++) w.step(H);
  return { w, shooter, victim };
}

function shoot(w: SimWorld, t: SimTank, aim: V3, steps: number): void {
  for (let i = 0; i < steps; i++) {
    t.aimAt(aim);
    alignGuns(t, H);
    t.fireMgs(true);
    w.stepCombat(H);
  }
}

describe('MG soft spots in the sim', () => {
  it('a bow MG on an open slit destroys the viewport; with the hatches closed it does not', async () => {
    for (const open of [true, false]) {
      const { w, shooter, victim } = await duel();
      victim.damage.open = open;
      const aim = victim.toWorld([0, 0.8, 2.45]);
      shoot(w, shooter, aim, 60 * 40);
      if (open) {
        expect(victim.damage.parts.v1).toBe(0);
        expect(w.mgHits.some((e) => e.partId === 'v1')).toBe(true);
      } else {
        expect(victim.damage.parts.v1).toBe(PART_HP);
        expect(w.mgHits.length).toBeGreaterThan(0);
      }
    }
  });

  it('bullets chip a struck track', async () => {
    const { w, shooter, victim } = await duel(1.4);
    shoot(w, shooter, victim.toWorld([1.4, 0.2, 0]), 60 * 10);
    const chipped = victim.damage.tracks.left + victim.damage.tracks.right;
    expect(chipped).toBeLessThan(2 * 150);
    expect(w.mgHits.some((e) => e.trackChip)).toBe(true);
    expect(shooter.damage.tracks.left).toBe(150);
  });
});
