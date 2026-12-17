import { describe, expect, it } from 'vitest';
import { EnemyController, hullCentre } from '../../src/sim/enemyController';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { AI } from '../../src/tank/ai';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design } from '../../src/tank/types';

const DT = 1 / 60;

/** Enemy at the origin facing +z (or rotated by `yaw`), a passive player 25 m ahead. */
/** A small seeded generator (mulberry32), so a test can pin every random draw. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The enemy hears the idle player through the stone, and the world puts each heard fix a random 10 m or more from it,
 * so what the enemy does depends on the world's and the controller's random draws. Pass `seed` to pin both.
 */
async function setup(d: Design, yaw = 0, seed?: number): Promise<{ w: SimWorld; enemy: SimTank; player: SimTank; ctl: EnemyController }> {
  const w = await createWorld();
  if (seed !== undefined) w.rng = seeded(seed * 7 + 1);
  const enemy = w.spawnTank(d, [0, 0.6, 0], 'enemy');
  enemy.setPose([0, 0.6, 0], [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
  const player = w.spawnTank(scoutPreset(), [0, 0.6, 25], 'player');
  for (let i = 0; i < 120; i++) w.step(DT);
  const ctl = new EnemyController(enemy, () => player, { reaction: 0.2, inaccuracy: 0, preferredRange: 20, rng: seed === undefined ? undefined : seeded(seed) });
  return { w, enemy, player, ctl };
}

/** Counts the hits on `target`: a shell only lands once the shooter has a clear line. */
function hitsOn(w: SimWorld, target: SimTank): () => number {
  let n = 0;
  w.onHit = (e) => {
    if (e.target === target.uid) n++;
  };
  return () => n;
}

function run(w: SimWorld, ctl: EnemyController, secs: number, each?: () => void): void {
  for (let i = 0; i < secs / DT; i++) {
    ctl.update(DT);
    w.step(DT);
    w.stepCombat(DT);
    each?.();
  }
}

describe('EnemyController', () => {
  it('turret tank fires at the target', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    const rounds = enemy.ammo;
    run(w, ctl, 6);
    expect(enemy.ammo).toBeLessThan(rounds);
  });

  it('casemate-only tank facing away turns its hull until the gun bears, then fires', async () => {
    const { w, enemy, ctl } = await setup(casematePreset(), Math.PI * 0.8);
    const rounds = enemy.ammo;
    run(w, ctl, 0.5);
    expect(enemy.ammo).toBe(rounds); // still turning
    run(w, ctl, 15);
    const heading = Math.abs(enemy.headingYaw());
    expect(heading).toBeLessThan(0.3);
    expect(enemy.ammo).toBeLessThan(rounds);
  });

  it('a tank with both guns fires each', async () => {
    const { w, enemy, ctl } = await setup(leePreset());
    const calibers = new Set<number>();
    run(w, ctl, 8, () => {
      for (const s of w.shells) if (s.owner === enemy.uid) calibers.add(s.caliber);
    });
    expect(calibers).toEqual(new Set([40, 75])); // turret gun and hull gun
  });

  it('aims at the hull centre height of the target', async () => {
    const { player } = await setup(scoutPreset());
    const c = hullCentre(player);
    expect(c[1]).toBeGreaterThan(player.pose().pos[1]);
    expect(c[1]).toBeLessThan(player.pose().pos[1] + 2);
  });

  it('an out-of-ammo tank with fuel does not fire, does not crash and stays finite', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    enemy.ammo = 0;
    run(w, ctl, 10);
    expect(w.shells.filter((s) => s.owner === enemy.uid)).toHaveLength(0);
    expect(enemy.pose().pos.every(Number.isFinite)).toBe(true);
    expect(enemy.fuel).toBeGreaterThan(0);
    expect(enemy.status().alive).toBe(true);
  });

  it('a tank without fuel stays put', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    enemy.fuel = 0;
    run(w, ctl, 5);
    expect(Math.abs(enemy.pose().pos[2])).toBeLessThan(1);
  });

  it('holds fire while a stone hides the target', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    w.addStone({ x: 0, z: 12, r: 1.5, h: 4 });
    const rounds = enemy.ammo;
    run(w, ctl, 1);
    expect(enemy.ammo).toBe(rounds);
  });

  it('turret tank stuck behind a stone gets free and lands a shot', async () => {
    const { w, player, ctl } = await setup(scoutPreset());
    w.addStone({ x: 0, z: 6, r: 1.8, h: 4 });
    const hits = hitsOn(w, player);
    run(w, ctl, 30);
    expect(hits()).toBeGreaterThan(0);
  });

  it('hull-gun tank stuck behind a stone gets free and lands a shot', async () => {
    const { w, player, ctl } = await setup(casematePreset());
    w.addStone({ x: 0.5, z: 6, r: 1.8, h: 4 });
    const hits = hitsOn(w, player);
    run(w, ctl, 40);
    expect(hits()).toBeGreaterThan(0);
  });

  it('a tank stuck on a stone near the target gets past it', async () => {
    const { w, player, ctl } = await setup(leePreset());
    w.addStone({ x: 0, z: 18, r: 1.8, h: 4 });
    const hits = hitsOn(w, player);
    run(w, ctl, 14);
    expect(hits()).toBeGreaterThan(0);
  });

  it('a tank stuck on a stone near the target gets past it for every seed (heard fixes must not trap it)', async () => {
    const failing: number[] = [];
    for (let seed = 1; seed <= 100; seed++) {
      const { w, player, ctl } = await setup(leePreset(), 0, seed);
      w.addStone({ x: 0, z: 18, r: 1.8, h: 4 });
      const hits = hitsOn(w, player);
      run(w, ctl, 14);
      if (!(hits() > 0)) failing.push(seed);
    }
    expect(failing, `seeds with no hit in 14 s: ${failing.join(',')}`).toEqual([]);
  }, 120000);

  it('a tank backing into a stone gets round it and finishes its retreat', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    // Out of ammo with the player 25 m ahead: it retreats, straight into the stone behind it.
    enemy.ammo = 0;
    w.addStone({ x: 0, z: -5, r: 1.8, h: 4 });
    run(w, ctl, 20);
    expect(enemy.pose().pos[2]).toBeLessThan(-12);
  });

  it('a tank that cannot drive makes no escape manoeuvre', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    w.addStone({ x: 0, z: 12, r: 1.5, h: 4 });
    enemy.fuel = 0;
    const inputs: number[] = [];
    const set = enemy.setInput.bind(enemy);
    enemy.setInput = (i) => {
      inputs.push(Math.abs(i.throttle) + Math.abs(i.steer));
      set(i);
    };
    run(w, ctl, 6);
    expect(Math.max(...inputs)).toBe(0);
  });

  it('a tank on one track makes no escape manoeuvre', async () => {
    const { w, enemy, ctl } = await setup(scoutPreset());
    w.addStone({ x: 0, z: 6, r: 1.8, h: 4 });
    enemy.mobility.rightTrack = false;
    let lowest = 0;
    const set = enemy.setInput.bind(enemy);
    enemy.setInput = (i) => {
      lowest = Math.min(lowest, i.throttle);
      set(i);
    };
    run(w, ctl, 10);
    expect(lowest).toBe(0);
  });

  it('stops retreating at the edge of the arena', async () => {
    const w = await createWorld();
    const e = AI.EDGE_LIMIT;
    const enemy = w.spawnTank(scoutPreset(), [0, 0.6, -(e - 5)], 'enemy');
    const player = w.spawnTank(scoutPreset(), [0, 0.6, -(e - 30)], 'player');
    for (let i = 0; i < 120; i++) w.step(DT);
    enemy.ammo = 0;
    const ctl = new EnemyController(enemy, () => player, { reaction: 0.2, preferredRange: 20 });
    run(w, ctl, 15);
    expect(enemy.pose().pos[2]).toBeGreaterThan(-(e + 3));
    expect(enemy.pose().pos[2]).toBeLessThan(-(e - 2));
  });

  it('a dead target is ignored', async () => {
    const { w, enemy, player, ctl } = await setup(scoutPreset());
    player.damage.exploded = true;
    const rounds = enemy.ammo;
    run(w, ctl, 4);
    expect(enemy.ammo).toBe(rounds);
  });
});
