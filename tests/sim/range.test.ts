import { describe, expect, it } from 'vitest';
import { GUN, type HitEvent } from '../../src/sim/combat';
import { EnemyController } from '../../src/sim/enemyController';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { AI } from '../../src/tank/ai';
import { shellDrop, shellPosition } from '../../src/tank/ballistics';
import { gunSpec } from '../../src/tank/parts';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { Terrain } from '../../src/tank/terrain';
import type { V3 } from '../../src/tank/types';
import { mulberry32 } from '../helpers/harness2';
import { DT, run } from '../helpers/simRun';

async function duel(distance: number, terrain?: Terrain): Promise<{ w: SimWorld; a: SimTank; b: SimTank }> {
  const w = await createWorld();
  w.rng = mulberry32(5);
  if (terrain) w.setTerrain(terrain);
  const a = w.spawnOnGround(scoutPreset(), [0, 0, -distance / 2], 'player');
  const b = w.spawnOnGround(scoutPreset(), [0, 0, distance / 2], 'enemy', Math.PI);
  run(w, 2);
  return { w, a, b };
}

/** Points the gun at `at`, fires once and returns the hits of the next three seconds. */
function fireAt(w: SimWorld, a: SimTank, at: V3): HitEvent[] {
  a.aimAt(at);
  for (let i = 0; i < 200; i++) w.stepCombat(DT);
  expect(a.fire('t1')).toBe(true);
  const hits: HitEvent[] = [];
  for (let i = 0; i < 180; i++) hits.push(...w.stepCombat(DT));
  return hits;
}

/** How far the player's shell passes above or below `at`, at the horizontal distance of `at`. */
function missHeight(w: SimWorld, a: SimTank, at: V3): number {
  a.aimAt(at);
  for (let i = 0; i < 200; i++) w.stepCombat(DT);
  a.fire('t1');
  const from = [...w.shells[0].pos];
  const want = Math.hypot(at[0] - from[0], at[2] - from[2]);
  let prev = from;
  for (let i = 0; i < 400; i++) {
    w.stepCombat(DT);
    const p = w.shells[0]?.pos;
    if (!p) break;
    const d = Math.hypot(p[0] - from[0], p[2] - from[2]);
    if (d >= want) {
      const d0 = Math.hypot(prev[0] - from[0], prev[2] - from[2]);
      return prev[1] + ((p[1] - prev[1]) * (want - d0)) / (d - d0) - at[1];
    }
    prev = [...p];
  }
  throw new Error('the shell never got there');
}

describe('long range shells', () => {
  it('flies at 300 + 4 * length m/s', () => {
    expect(gunSpec({ type: 'cannon', caliber: 40, length: 35, mantlet: 25 }).shellSpeed).toBe(440);
    expect(gunSpec({ type: 'cannon', caliber: 75, length: 50, mantlet: 25 }).shellSpeed).toBe(500);
  });

  it('drops half g t squared along its path', () => {
    expect(shellDrop(500, 500)).toBeCloseTo(0.5 * GUN.GRAVITY);
    const p = shellPosition([0, 5, 0], [0, 0, 400], 1.5);
    expect(p[2]).toBeCloseTo(600);
    expect(p[1]).toBeCloseTo(5 - 0.5 * GUN.GRAVITY * 2.25);
  });

  it('hits a tank at 400 m when aimed at its hull', async () => {
    const { w, a, b } = await duel(400);
    const hits = fireAt(w, a, b.toWorld([0, 0.5, 0]));
    expect(hits.map((h) => h.target)).toEqual([b.uid]);
  });

  it('gun elevation makes up the drop: the shell passes within 0.1 m of a point 450 m away', async () => {
    const { w, a } = await duel(20);
    // Well above the ground, so that the shell gets there, and wide of the other tank's cupola.
    expect(Math.abs(missHeight(w, a, [30, 12, 450]))).toBeLessThan(0.1);
  });

  it('does not tunnel: a shell crossing many metres per step still hits', async () => {
    const { w, b } = await duel(400);
    const at = b.toWorld([0, 0.5, 0]);
    for (const [speed, from] of [
      [600, 207],
      [3000, 123.4],
    ]) {
      w.shells.push({ pos: [at[0], at[1], at[2] - from], vel: [0, 0, speed], owner: 'x', team: 'player', penetration: 100, damage: 1, caliber: 40, age: 0 });
      const hits: HitEvent[] = [];
      for (let i = 0; i < 60; i++) hits.push(...w.stepCombat(DT));
      expect(hits.map((h) => h.target)).toEqual([b.uid]);
    }
  });

  it('is stopped by a crest one vertex wide, far away', async () => {
    const { w, a, b } = await duel(400, new Terrain((_x, z) => (z === 100 ? 4 : 0)));
    const before = structuredClone(b.damage);
    expect(fireAt(w, a, b.toWorld([0, 0.5, 0]))).toEqual([]);
    expect(w.shells).toEqual([]);
    expect(b.damage).toEqual(before);
    expect(w.blocked([0, 2, -200], [0, 2, 200])).toBe(true);
  });
});

describe('long range AI', () => {
  async function engage(distance: number, secs: number): Promise<{ enemy: SimTank; player: SimTank; hits: number; first: number }> {
    const w = await createWorld();
    w.rng = mulberry32(3);
    // Plate the scout cannot get through, so that the target outlives the test.
    const thick = leePreset();
    thick.hull.armor = { front: 200, side: 200, rear: 200, top: 100 };
    thick.turrets[0].armor = { front: 200, side: 200, rear: 200, top: 100 };
    const player = w.spawnOnGround(thick, [0, 0, -distance / 2], 'player');
    const enemy = w.spawnOnGround(scoutPreset(), [0, 0, distance / 2], 'enemy', Math.PI);
    run(w, 1);
    const ctl = new EnemyController(enemy, () => player, { reaction: 0.3, inaccuracy: 0 });
    let hits = 0;
    let first = Infinity;
    w.onHit = (e) => {
      if (e.target === player.uid) hits++;
    };
    const full = enemy.ammo;
    for (let i = 0; i < secs / DT; i++) {
      ctl.update(DT);
      w.step(DT);
      w.stepCombat(DT);
      if (first === Infinity && enemy.ammo < full) first = gap(enemy, player);
    }
    return { enemy, player, hits, first };
  }
  const gap = (a: SimTank, b: SimTank): number => Math.hypot(a.pose().pos[0] - b.pose().pos[0], a.pose().pos[2] - b.pose().pos[2]);

  it('opens fire across 400 m and hits', async () => {
    const r = await engage(400, 8);
    expect(r.first).toBeGreaterThan(350);
    expect(r.hits).toBeGreaterThan(0);
  });

  it('closes from beyond its firing range to its preferred range, firing on the way', async () => {
    const r = await engage(650, 60);
    expect(r.first).toBeLessThanOrEqual(AI.MAX_FIRE_RANGE);
    expect(r.first).toBeGreaterThan(400);
    expect(gap(r.enemy, r.player)).toBeLessThan(AI.PREFERRED_RANGE * AI.FAR_FACTOR + 5);
    expect(gap(r.enemy, r.player)).toBeGreaterThan(AI.PREFERRED_RANGE * AI.BACKOFF_FACTOR);
    expect(r.hits).toBeGreaterThan(0);
  });
});
