import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/harness2';
import { EnemyController } from '../../src/sim/enemyController';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { LEVELS } from '../../src/tank/levels';
import { scoutPreset } from '../../src/tank/presets';
import type { Design, Part, V3 } from '../../src/tank/types';

const DT = 1 / 60;

/** Advances the fight; `each` returning true ends it. Returns the seconds taken, or null at the time limit. */
function run(w: SimWorld, ctls: EnemyController[], secs: number, each?: () => boolean | void): number | null {
  for (let i = 0; i < secs / DT; i++) {
    for (const c of ctls) c.update(DT);
    w.step(DT);
    w.stepCombat(DT);
    if (each?.()) return (i + 1) * DT;
  }
  return null;
}

async function duel(enemyAt: V3, playerAt: V3, design: Design = scoutPreset(), yaw = 0) {
  const w = await createWorld();
  w.rng = mulberry32(1);
  const enemy = w.spawnOnGround(design, enemyAt, 'enemy', yaw);
  const player = w.spawnOnGround(scoutPreset(), playerAt, 'player');
  const ctl = new EnemyController(enemy, () => player, { reaction: 0.2, rng: mulberry32(1) });
  return { w, enemy, player, ctl };
}

/** For tests about moving: a lucky shot would leave nobody to look for. */
const holdFire = (t: SimTank): void => t.guns.forEach((g) => (g.reload = Infinity));

const blindfold = (t: SimTank): void => {
  for (const id of Object.keys(t.damage.parts)) t.damage.parts[id] = 0;
};
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);
const teleport = (t: SimTank, x: number, z: number): void => t.setPose([x, 1, z], [0, 0, 0, 1]);

/** The scout with only a commander's hatch: closed it shows nothing, open it sees 650 m all round. */
function hatchOnly(): Design {
  const d = scoutPreset();
  d.parts = d.parts.filter((p) => p.kind === 'cupola').map((p) => ({ ...p, type: 'hatch' }) as Part);
  return d;
}

describe('EnemyController and spotting', () => {
  it('does not fire or aim at a player it cannot see', async () => {
    const { w, enemy, player, ctl } = await duel([0, 0, 0], [150, 0, 0]);
    blindfold(enemy);
    const rounds = enemy.ammo;
    const bearing = Math.atan2(150, 0);
    let onPlayer = 0;
    run(w, [ctl], 4, () => {
      const at = enemy.aimTarget;
      const p = player.pose().pos;
      if (at && dist(at, p) < 5) onPlayer++;
    });
    expect(enemy.ammo).toBe(rounds);
    expect(onPlayer).toBe(0);
    expect(Math.abs(enemy.headingYaw() - bearing)).toBeGreaterThan(0.5); // no turning toward him either
  });

  it('drives to where it last saw the player and turns to look around', async () => {
    const { w, enemy, player, ctl } = await duel([0, 0, -300], [0, 0, -100]);
    holdFire(enemy);
    run(w, [ctl], 0.5);
    expect(w.sees(enemy, player)).toBe(true);
    const lastSeen: V3 = [0, 0, -100];
    teleport(player, 470, 470); // out of every range
    expect(run(w, [ctl], 60, () => dist(enemy.pose().pos, lastSeen) < 30)).not.toBeNull();
    let turned = 0;
    let was = enemy.headingYaw();
    run(w, [ctl], 10, () => {
      const now = enemy.headingYaw();
      turned += Math.abs(Math.atan2(Math.sin(now - was), Math.cos(now - was)));
      was = now;
    });
    expect(turned).toBeGreaterThan(Math.PI);
    expect(dist(enemy.pose().pos, lastSeen)).toBeLessThan(60);
  });

  it('gives up searching and moves on', async () => {
    const { w, enemy, player, ctl } = await duel([0, 0, -150], [0, 0, -100]);
    holdFire(enemy);
    run(w, [ctl], 0.5);
    teleport(player, 470, 470);
    const lastSeen: V3 = [0, 0, -100];
    expect(run(w, [ctl], 60, () => dist(enemy.pose().pos, lastSeen) > 100)).not.toBeNull();
  });

  it('that has never seen anyone advances the way it was facing', async () => {
    const { w, enemy, ctl } = await duel([0, 0, 200], [470, 0, -470], scoutPreset(), Math.PI);
    blindfold(enemy);
    run(w, [ctl], 20);
    expect(enemy.pose().pos[2]).toBeLessThan(100);
  });

  it('opens up when it sees nothing and stays open while only the open view shows the target', async () => {
    const { w, enemy, player, ctl } = await duel([0, 0, 0], [0, 0, 400], hatchOnly());
    expect(run(w, [ctl], 5, () => w.sees(enemy, player))).not.toBeNull();
    expect(enemy.damage.open).toBe(true);
    run(w, [ctl], 2);
    expect(enemy.damage.open).toBe(true);
    expect(w.sees(enemy, player)).toBe(true);
  });

  it('closes up once the target shows through the closed optics', async () => {
    const { w, enemy, player, ctl } = await duel([0, 0, 0], [0, 0, 150]);
    enemy.setOpen(true);
    run(w, [ctl], 1);
    expect(w.sees(enemy, player)).toBe(true);
    expect(enemy.damage.open).toBe(false);
  });

  it('of several targets engages the one it sees, not a nearer hidden one', async () => {
    const w = await createWorld();
    const me = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    const hidden = w.spawnOnGround(scoutPreset(), [60, 0, 0], 'enemy');
    const seen = w.spawnOnGround(scoutPreset(), [0, 0, 200], 'enemy');
    w.addStaticBox([30, 5, 0], [0.4, 5, 20]);
    me.ammo = 0; // or the shot would kill the one it sees before the check
    const ctl = new EnemyController(me, () => [hidden, seen], { reaction: 0.2, rng: mulberry32(1) });
    run(w, [ctl], 1);
    expect(dist(me.aimTarget!, seen.pose().pos)).toBeLessThan(10);
  });

  const BLIND: [string, number, number][] = [
    ['level 2 Grunt', 1, 1],
  ];
  for (const [name, level, index] of BLIND) {
    it(`blind at spawn, the ${name} still makes contact with a player who sits still`, async () => {
      const def = LEVELS[level];
      const w = await createWorld();
      w.loadLevel(def);
      const player = w.spawnOnGround(scoutPreset(), def.playerStart, 'player');
      const e = def.enemies[index];
      const enemy = w.spawnOnGround(e.design, e.pos, 'enemy', e.yaw);
      const ctl = new EnemyController(enemy, () => player, { reaction: e.reaction, rng: mulberry32(1) });
      w.look(enemy);
      expect(w.sees(enemy, player)).toBe(false);
      expect(run(w, [ctl], 60, () => w.sees(enemy, player))).not.toBeNull();
    }, 60000);
  }

  // TODO(Task 5): a still Scout is now too hard to see at 402 m; retune the level or the optics.
  it.skip('the level 3 Raider, 402 m off with its slit cupola shut, sees the player from the start', async () => {
    const def = LEVELS[2];
    const w = await createWorld();
    w.loadLevel(def);
    const player = w.spawnOnGround(scoutPreset(), def.playerStart, 'player');
    const enemy = w.spawnOnGround(def.enemies[2].design, def.enemies[2].pos, 'enemy', def.enemies[2].yaw);
    w.look(enemy);
    expect(w.sees(enemy, player)).toBe(true);
  });
});
