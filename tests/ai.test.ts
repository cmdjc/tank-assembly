import { describe, it, expect } from 'vitest';
import { decideAction, type AiView } from '../src/logic/ai';
import { EnemyController } from '../src/sim/enemyController';
import { createWorld, SimWorld } from '../src/sim/world';
import type { HitEvent } from '../src/sim/combat';
import { makeStarterDesign } from '../src/logic/design';
import { applyDamage } from '../src/logic/damage';

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function view(over: Partial<AiView['self']> = {}, target: [number, number, number] | null = [0, 0, 30], range = 15): AiView {
  return {
    self: { pos: [0, 0, 0], heading: 0, turretYaw: 0, canDrive: true, canFire: true, reloading: false, ...over },
    target: target ? { pos: target } : null,
    preferredRange: range,
  };
}

describe('decideAction', () => {
  const rng = seeded(1);
  it('idles without a target', () => {
    expect(decideAction(view({}, null), rng)).toEqual({ throttle: 0, steer: 0, aimAt: null, fire: false });
  });
  it('approaches when far and aligned', () => {
    const a = decideAction(view(), rng);
    expect(a.throttle).toBe(1);
    expect(a.steer).toBe(0);
  });
  it('steers toward the target using the sim convention', () => {
    // target at +x: heading must increase => steer negative
    expect(decideAction(view({}, [20, 0, 30]), rng).steer).toBeLessThan(0);
    expect(decideAction(view({}, [-20, 0, 30]), rng).steer).toBeGreaterThan(0);
    const a = decideAction(view({}, [-300, 0, 30]), rng);
    expect(Math.abs(a.steer)).toBeLessThanOrEqual(1);
  });
  it('pivots in place when the target is behind', () => {
    const a = decideAction(view({}, [0, 0, -30]), rng);
    expect(a.throttle).toBe(0);
    expect(Math.abs(a.steer)).toBeGreaterThan(0.5);
  });
  it('stops inside range but still turns', () => {
    const a = decideAction(view({}, [5, 0, 10]), rng);
    expect(a.throttle).toBe(0);
    expect(a.steer).not.toBe(0);
  });
  it('backs off when too close', () => {
    expect(decideAction(view({}, [0, 0, 5]), rng).throttle).toBe(-0.3);
  });
  it('fires only when aligned, ready and in range', () => {
    const r = () => seeded(3);
    expect(decideAction(view({}, [0, 0, 20]), r()).fire).toBe(true);
    expect(decideAction(view({ turretYaw: 0.5 }, [0, 0, 20]), r()).fire).toBe(false);
    expect(decideAction(view({}, [0, 0, 60]), r()).fire).toBe(false);
    expect(decideAction(view({ reloading: true }, [0, 0, 20]), r()).fire).toBe(false);
    expect(decideAction(view({ canFire: false }, [0, 0, 20]), r()).fire).toBe(false);
    // hull heading offset compensated by turret yaw
    expect(decideAction(view({ heading: 1, turretYaw: -1 }, [0, 0, 20]), r()).fire).toBe(true);
  });
  it('does not move when it cannot drive', () => {
    const a = decideAction(view({ canDrive: false }, [20, 0, 30]), rng);
    expect(a.throttle).toBe(0);
    expect(a.steer).toBe(0);
    expect(a.aimAt).not.toBeNull();
  });
  it('keeps aimAt within the inaccuracy radius and varies', () => {
    const r = seeded(4);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const a = decideAction(view({}, [3, 0, 30]), r, 2);
      const d = Math.hypot(a.aimAt![0] - 3, a.aimAt![2] - 30);
      expect(d).toBeLessThanOrEqual(2 + 1e-9);
      seen.add(a.aimAt!.join());
    }
    expect(seen.size).toBeGreaterThan(40);
    expect(decideAction(view({}, [3, 0, 30]), r).aimAt).toEqual([3, 0, 30]);
  });
  it('is deterministic for the same seed', () => {
    const a = decideAction(view(), seeded(9), 3);
    const b = decideAction(view(), seeded(9), 3);
    expect(a).toEqual(b);
  });
});

const DT = 1 / 60;
function run(w: SimWorld, secs: number, each?: (hits: HitEvent[]) => boolean | void): void {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    w.step(DT);
    const hits = w.stepCombat(DT);
    if (each && each(hits)) return;
  }
}

describe('EnemyController in the world', () => {
  const yawQ = (y: number): [number, number, number, number] => [0, Math.sin(y / 2), 0, Math.cos(y / 2)];

  for (const seed of [1, 2, 3]) {
    it(`engages a stationary player (seed ${seed})`, async () => {
      const w = await createWorld();
      const player = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');
      const enemy = w.spawnTank(makeStarterDesign(), [0, 0.5, 25], 'enemy');
      enemy.setPose([0, 0.5, 25], yawQ(Math.PI));
      const ctl = new EnemyController(enemy, () => player, { rng: seeded(seed), inaccuracy: 0.5 });
      const d0 = 25;
      let hit = false;
      let minD = d0;
      run(w, 20, (hits) => {
        ctl.update(DT);
        const p = enemy.pose().pos;
        minD = Math.min(minD, Math.hypot(p[0], p[2]));
        if (hits.some((h) => h.target === player.uid)) hit = true;
        return hit;
      });
      expect(hit).toBe(true);
      expect(minD).toBeLessThan(d0);
    }, 15000);

    it(`turns around when facing away (seed ${seed})`, async () => {
      const w = await createWorld();
      const player = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');
      const enemy = w.spawnTank(makeStarterDesign(), [0, 0.5, 25], 'enemy');
      enemy.setPose([0, 0.5, 25], yawQ(0)); // facing +z, away from the player
      const ctl = new EnemyController(enemy, () => player, { rng: seeded(seed), inaccuracy: 0.5 });
      let hit = false;
      run(w, 30, (hits) => {
        ctl.update(DT);
        if (hits.some((h) => h.target === player.uid)) hit = true;
        return hit;
      });
      expect(hit).toBe(true);
    }, 20000);
  }

  it('stops and stays quiet once the player is destroyed', async () => {
    const w = await createWorld();
    const player = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');
    const enemy = w.spawnTank(makeStarterDesign(), [0, 0.5, 60], 'enemy');
    enemy.setPose([0, 0.5, 60], yawQ(Math.PI));
    const ctl = new EnemyController(enemy, () => player, { rng: seeded(5) });
    run(w, 2, () => void ctl.update(DT));
    expect(Math.abs(enemy.speed())).toBeGreaterThan(0.3);
    const hull = player.design.parts.find((p) => p.defId.startsWith('hull'))!;
    applyDamage(player.state, player.design, hull.uid, 1e9);
    run(w, 3, () => void ctl.update(DT));
    expect(Math.abs(enemy.speed())).toBeLessThan(0.3);
    let fired = false;
    run(w, 3, () => {
      ctl.update(DT);
      if (w.shells.length) fired = true;
    });
    expect(fired).toBe(false);
  }, 15000);
});
