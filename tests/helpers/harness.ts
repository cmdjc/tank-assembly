import { capabilities } from '../../src/logic/damage';
import { createWorld, type SimTank } from '../../src/sim/world';
import { EnemyController } from '../../src/sim/enemyController';
import { getPart } from '../../src/parts/catalog';
import type { TankDesign } from '../../src/parts/types';
import type { LevelDef } from '../../src/logic/levels';

function hpFrac(t: SimTank): number {
  let cur = 0;
  let max = 0;
  for (const p of t.design.parts) {
    const def = getPart(p.defId);
    if (!def) continue;
    max += def.hp;
    if (!t.state.destroyed.has(p.uid)) cur += Math.max(0, t.state.hp[p.uid] ?? 0);
  }
  return max > 0 ? cur / max : 0;
}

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

function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Headless harness: scripted starter-tank player vs a level's enemies (not product code). */
export async function playLevel(level: LevelDef, design: TankDesign, seed: number, maxSeconds = 90) {
  const w = await createWorld();
  for (const o of level.obstacles)
    w.addStaticBox(o.center, o.half, o.yaw ?? 0, o.kind === 'ramp' ? (o.pitch ?? 0) : 0);
  const player = w.spawnTank(design, level.playerStart, 'player');
  const rng = mulberry32(seed);
  const enemies: SimTank[] = [];
  const controllers: EnemyController[] = [];
  for (const e of level.enemies) {
    const t = w.spawnTank(e.design, e.pos, 'enemy');
    const yaw = e.yaw ?? 0;
    t.setPose(e.pos, [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
    enemies.push(t);
    controllers.push(
      new EnemyController(t, () => player, { rng, inaccuracy: e.inaccuracy ?? 0, reaction: e.reaction ?? 0.4 }),
    );
  }
  const alive = (t: SimTank) => capabilities(t.state, t.design).alive;
  let time = 0;
  while (time < maxSeconds && alive(player) && enemies.some(alive)) {
    const ppos = player.turretPivot();
    let target: SimTank | null = null;
    let best = Infinity;
    for (const e of enemies) {
      if (!alive(e)) continue;
      const p = e.turretPivot();
      const d = Math.hypot(p[0] - ppos[0], p[2] - ppos[2]);
      if (d < best) {
        best = d;
        target = e;
      }
    }
    if (target) {
      const tp = target.turretPivot();
      player.aimAt(tp);
      player.fire();
      const bearing = Math.atan2(tp[0] - ppos[0], tp[2] - ppos[2]);
      const err = angleDiff(bearing, player.headingYaw());
      const steer = Math.max(-1, Math.min(1, -err * 2.5));
      player.setInput({ throttle: best > 20 && Math.abs(err) < 1 ? 1 : 0, steer });
    }
    controllers.forEach((c) => c.update(DT));
    w.step(DT);
    w.stepCombat(DT);
    time += DT;
  }
  return {
    time,
    playerAlive: alive(player),
    enemiesAlive: enemies.filter(alive).length,
    playerHpFraction: hpFrac(player),
    playerDestroyed: [...player.state.destroyed],
    enemyHp: enemies.map((e) => Math.round(hpFrac(e) * 100)),
    playerPos: player.turretPivot().map((v) => Math.round(v)),
    enemyPos: enemies.filter(alive).map((e) => e.turretPivot().map((v) => Math.round(v))),
  };
}

