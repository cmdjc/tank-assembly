import { describe, expect, it } from 'vitest';
import { EnemyController, hullCentre } from '../../src/sim2/enemyController';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim2/world';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design } from '../../src/tank/types';

const DT = 1 / 60;

/** Enemy at the origin facing +z (or rotated by `yaw`), a passive player 25 m ahead. */
async function setup(d: Design, yaw = 0): Promise<{ w: SimWorld; enemy: SimTank; player: SimTank; ctl: EnemyController }> {
  const w = await createWorld();
  const enemy = w.spawnTank(d, [0, 0.6, 0], 'enemy');
  enemy.setPose([0, 0.6, 0], [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
  const player = w.spawnTank(scoutPreset(), [0, 0.6, 25], 'player');
  for (let i = 0; i < 120; i++) w.step(DT);
  const ctl = new EnemyController(enemy, () => player, { reaction: 0.2, inaccuracy: 0, preferredRange: 20 });
  return { w, enemy, player, ctl };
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

  it('a dead target is ignored', async () => {
    const { w, enemy, player, ctl } = await setup(scoutPreset());
    player.damage.exploded = true;
    const rounds = enemy.ammo;
    run(w, ctl, 4);
    expect(enemy.ammo).toBe(rounds);
  });
});
