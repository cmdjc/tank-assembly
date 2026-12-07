import { describe, it, expect } from 'vitest';
import { LEVELS, completeLevel, isLevelAvailable, availableParts, newlyUnlocked, type LevelDef } from '../src/logic/levels';
import { computeStats, makeStarterDesign, validateDesign } from '../src/logic/design';
import { capabilities } from '../src/logic/damage';
import { createWorld, type SimTank } from '../src/sim/world';
import { EnemyController } from '../src/sim/enemyController';
import { CATALOG } from '../src/parts/catalog';

const DT = 1 / 60;

function mulberry32(a: number): () => number {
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
async function playLevel(level: LevelDef, seed: number, maxSeconds = 90) {
  const w = await createWorld();
  for (const o of level.obstacles)
    w.addStaticBox(o.center, o.half, o.yaw ?? 0, o.kind === 'ramp' ? (o.pitch ?? 0) : 0);
  const player = w.spawnTank(makeStarterDesign(), level.playerStart, 'player');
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
    playerHp: Object.values(player.state.hp).reduce((a, b) => a + b, 0),
  };
}

describe('levels data', () => {
  it('has 3 levels with ids 1..3 and sane terrain', () => {
    expect(LEVELS.map((l) => l.id)).toEqual([1, 2, 3]);
    expect(LEVELS.map((l) => l.terrain)).toEqual(['flat', 'hills', 'cover']);
    expect(LEVELS.map((l) => l.enemies.length)).toEqual([1, 2, 3]);
    expect(LEVELS[0].obstacles).toHaveLength(0);
    expect(LEVELS[1].obstacles.some((o) => o.kind === 'ramp')).toBe(true);
    expect(LEVELS[2].obstacles.filter((o) => o.kind === 'box').length).toBeGreaterThanOrEqual(3);
  });

  it('every enemy design validates', () => {
    for (const l of LEVELS)
      for (const e of l.enemies) {
        const r = validateDesign(e.design);
        expect(r.errors, `${l.name}/${e.design.name}`).toEqual([]);
        expect(r.valid).toBe(true);
      }
  });

  it('player start is 30-40 m from every enemy', () => {
    for (const l of LEVELS)
      for (const e of l.enemies) {
        const d = Math.hypot(e.pos[0] - l.playerStart[0], e.pos[2] - l.playerStart[2]);
        expect(d).toBeGreaterThanOrEqual(30);
        expect(d).toBeLessThanOrEqual(40);
      }
  });

  it('level 3 uses a heavy hull and heavy gun and is stronger than level 1', () => {
    const ids = LEVELS[2].enemies.flatMap((e) => e.design.parts.map((p) => p.defId));
    expect(ids).toContain('hull-heavy');
    expect(ids).toContain('gun-heavy');
    const total = (l: LevelDef, f: (d: ReturnType<typeof computeStats>) => number) =>
      l.enemies.reduce((a, e) => a + f(computeStats(e.design)), 0);
    expect(total(LEVELS[2], (s) => s.hp)).toBeGreaterThan(total(LEVELS[0], (s) => s.hp));
    expect(total(LEVELS[2], (s) => s.dps)).toBeGreaterThan(total(LEVELS[0], (s) => s.dps));
  });

  it('level 1 enemy is weaker than the starter tank', () => {
    const s = computeStats(makeStarterDesign());
    const e = computeStats(LEVELS[0].enemies[0].design);
    expect(e.hp).toBeLessThan(s.hp);
    expect(e.dps).toBeLessThanOrEqual(s.dps);
  });
});

describe('progression', () => {
  it('completeLevel raises, never lowers, clamps', () => {
    expect(completeLevel({ levelsCompleted: 0 }, 1)).toEqual({ levelsCompleted: 1 });
    expect(completeLevel({ levelsCompleted: 2 }, 1)).toEqual({ levelsCompleted: 2 });
    expect(completeLevel({ levelsCompleted: 1 }, 3)).toEqual({ levelsCompleted: 3 });
    expect(completeLevel({ levelsCompleted: 1 }, 99)).toEqual({ levelsCompleted: 3 });
    expect(completeLevel({ levelsCompleted: 1 }, -4)).toEqual({ levelsCompleted: 1 });
    expect(completeLevel({ levelsCompleted: 1 }, NaN)).toEqual({ levelsCompleted: 1 });
  });

  it('completeLevel does not mutate its input', () => {
    const p = { levelsCompleted: 0 };
    completeLevel(p, 2);
    expect(p.levelsCompleted).toBe(0);
  });

  it('isLevelAvailable: level N needs N-1 completed', () => {
    expect(isLevelAvailable({ levelsCompleted: 0 }, 1)).toBe(true);
    expect(isLevelAvailable({ levelsCompleted: 0 }, 2)).toBe(false);
    expect(isLevelAvailable({ levelsCompleted: 1 }, 2)).toBe(true);
    expect(isLevelAvailable({ levelsCompleted: 2 }, 3)).toBe(true);
    expect(isLevelAvailable({ levelsCompleted: 3 }, 3)).toBe(true);
    expect(isLevelAvailable({ levelsCompleted: 3 }, 4)).toBe(false);
    expect(isLevelAvailable({ levelsCompleted: 3 }, 0)).toBe(false);
  });

  it('availableParts follows unlockedAfter', () => {
    const ids = (n: number) => availableParts({ levelsCompleted: n }).map((p) => p.id);
    expect(ids(0)).toEqual(CATALOG.filter((p) => p.unlockedAfter === 0).map((p) => p.id));
    expect(ids(1)).toContain('gun-heavy');
    expect(ids(1)).not.toContain('hull-heavy');
    expect(ids(3)).toHaveLength(CATALOG.length);
  });

  it('newlyUnlocked lists the difference', () => {
    expect(newlyUnlocked({ levelsCompleted: 0 }, { levelsCompleted: 1 }).map((p) => p.id).sort()).toEqual(
      ['gun-heavy', 'track-heavy'],
    );
    expect(newlyUnlocked({ levelsCompleted: 2 }, { levelsCompleted: 2 })).toEqual([]);
    expect(newlyUnlocked({ levelsCompleted: 2 }, { levelsCompleted: 1 })).toEqual([]);
  });
});

describe('level 1 is winnable by the starter tank (headless)', () => {
  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}`, async () => {
      const r = await playLevel(LEVELS[0], seed);
      console.log(`L1 seed ${seed}:`, JSON.stringify(r));
      expect(r.enemiesAlive).toBe(0);
      expect(r.playerAlive).toBe(true);
      expect(r.time).toBeLessThan(90);
    }, 60000);
  }
});
