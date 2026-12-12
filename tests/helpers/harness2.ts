import { EnemyController } from '../../src/sim2/enemyController';
import { createWorld, type SimTank } from '../../src/sim2/world';
import type { LevelDef } from '../../src/tank/levels';
import type { Design } from '../../src/tank/types';

const DT = 1 / 60;

export function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FightResult {
  /** All enemies dead and the player alive. A timeout is a loss. */
  won: boolean;
  timedOut: boolean;
  /** Seconds of simulated time. */
  time: number;
  playerAlive: boolean;
  enemiesAlive: number;
  playerAmmo: number;
  playerFuel: number;
}

/** Headless fight: the same AI drives the player's tank (accurate, quick), against a level's enemies. */
export async function playLevel(
  level: LevelDef,
  design: Design,
  seed: number,
  maxSeconds = 90,
  log?: (m: string) => void,
): Promise<FightResult> {
  const w = await createWorld();
  let time = 0;
  if (log) {
    w.onHit = (e) => {
      const idx = (uid: string): number => w.tanks.findIndex((t) => t.uid === uid);
      log(`${idx(e.shooter)}->${idx(e.target)} ${e.result} [${e.damaged.join(',')}] ${e.killed ? 'KILL' : ''} t=${time.toFixed(1)}`);
    };
  }
  const rng = mulberry32(seed);
  w.rng = rng;
  for (const o of level.obstacles) w.addStaticBox(o.center, o.half, o.yaw ?? 0, o.kind === 'ramp' ? (o.pitch ?? 0) : 0);
  const player = w.spawnTank(design, level.playerStart, 'player');
  const enemies: SimTank[] = [];
  const controllers: EnemyController[] = [];
  for (const e of level.enemies) {
    const t = w.spawnTank(e.design, e.pos, 'enemy');
    const yaw = e.yaw ?? 0;
    t.setPose(e.pos, [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
    enemies.push(t);
    controllers.push(new EnemyController(t, () => player, { rng, inaccuracy: e.inaccuracy ?? 0, reaction: e.reaction ?? 0.4 }));
  }
  const alive = (t: SimTank): boolean => t.status().alive;
  const nearest = (): SimTank | undefined => {
    const p = player.pose().pos;
    let best: SimTank | undefined;
    let bd = Infinity;
    for (const e of enemies) {
      if (!alive(e)) continue;
      const q = e.pose().pos;
      const d = Math.hypot(q[0] - p[0], q[2] - p[2]);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  };
  const pilot = new EnemyController(player, nearest, { rng, inaccuracy: 0.5, reaction: 0.2, preferredRange: 20 });
  while (time < maxSeconds && alive(player) && enemies.some(alive)) {
    pilot.update(DT);
    controllers.forEach((c) => c.update(DT));
    w.step(DT);
    w.stepCombat(DT);
    time += DT;
  }
  const playerAlive = alive(player);
  const enemiesAlive = enemies.filter(alive).length;
  return {
    won: playerAlive && enemiesAlive === 0,
    timedOut: playerAlive && enemiesAlive > 0,
    time,
    playerAlive,
    enemiesAlive,
    playerAmmo: player.ammo,
    playerFuel: player.fuel,
  };
}
