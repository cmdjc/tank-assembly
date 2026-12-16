import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/harness2';
import { EnemyController } from '../../src/sim/enemyController';
import { createWorld, HEARD_STALE, type SimTank, type SimWorld } from '../../src/sim/world';
import { DECOY } from '../../src/tank/decoy';
import { scoutPreset } from '../../src/tank/presets';
import type { DecoyType, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const run = (w: SimWorld, secs: number, each?: () => void): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) {
    each?.();
    w.step(DT);
    w.stepCombat(DT);
  }
};

/** Owner (player) at the origin facing +z; observer (enemy) `gap` m to the side, looking away unless `yaw` says otherwise. */
async function pair(decoy: DecoyType = 'heavy', gap = 100, yaw = Math.PI / 2) {
  const w = await createWorld();
  w.rng = mulberry32(1);
  const own = w.spawnOnGround({ ...scoutPreset(), decoy }, [0, 0, 0], 'player');
  const obs = w.spawnOnGround(scoutPreset(), [gap, 0, 12], 'enemy', yaw);
  run(w, 0.5);
  return { w, own, obs };
}
const kill = (t: SimTank): void => void Object.defineProperty(t, 'dead', { get: () => true });
/** A small cloud on the owner so the enemy does not see it, leaving the line to the decoy clear. */
const hide = (w: SimWorld, own: SimTank): void => {
  const p = own.pose().pos;
  w.smoke.push({ id: 900, pos: [p[0], 1.5, p[2]], age: 3, radius: 5, life: 1e9 });
};
const contactOf = (w: SimWorld, obs: SimTank, own: SimTank) => w.contact(obs, own);

describe('deploying a decoy', () => {
  it('heavy has 2 uses, light 1, none 0', async () => {
    for (const [type, uses] of [['heavy', 2], ['light', 1], ['none', 0]] as const) {
      const { own } = await pair(type);
      expect(own.decoysLeft).toBe(uses);
    }
  });

  it('drops 12 m ahead at ground level, cooldown 10 s, lasts 20 s', async () => {
    const { w, own } = await pair('heavy');
    let hook = 0;
    own.onDecoy = () => hook++;
    expect(own.deployDecoy()).toBe(true);
    expect(hook).toBe(1);
    const d = w.decoys[0]!;
    expect(d.owner).toBe(own.uid);
    expect(Math.hypot(d.pos[0], d.pos[2])).toBeCloseTo(12, 0);
    expect(d.pos[1]).toBeCloseTo(w.terrain.heightAt(d.pos[0], d.pos[2]), 1);
    expect(own.decoyCooldown).toBe(DECOY.COOLDOWN);
    expect(own.decoysLeft).toBe(1);
    expect(own.deployDecoy()).toBe(false);
    run(w, 19);
    expect(w.decoys).toHaveLength(1);
    run(w, 1.2);
    expect(w.decoys).toHaveLength(0);
  });

  it('returns false with none left, cooling down or dead', async () => {
    const a = await pair('none');
    expect(a.own.deployDecoy()).toBe(false);
    const b = await pair('light');
    expect(b.own.deployDecoy()).toBe(true);
    run(b.w, 11);
    expect(b.own.deployDecoy()).toBe(false);
    const c = await pair('heavy');
    kill(c.own);
    expect(c.own.deployDecoy()).toBe(false);
  });
});

describe('the lure', () => {
  it('gives an enemy with a clear line a lure contact at the decoy, not visible, never seen', async () => {
    const { w, own, obs } = await pair('heavy');
    own.deployDecoy();
    hide(w, own);
    const d = w.decoys[0]!;
    w.look(obs);
    w.hear(obs);
    const c = contactOf(w, obs, own)!;
    expect(c.lure).toBe(true);
    expect(c.heard).toBe(false);
    expect(c.visible).toBe(false);
    expect(c.lastPos).toEqual(d.pos);
    expect(w.sees(obs, own)).toBe(false);
  });

  it('beyond 400 m or without a line there is no lure', async () => {
    const far = await pair('heavy', 450);
    far.own.deployDecoy();
    far.w.look(far.obs);
    far.w.hear(far.obs);
    expect(contactOf(far.w, far.obs, far.own)?.lure).not.toBe(true);

    const { w, own, obs } = await pair('heavy');
    own.deployDecoy();
    const d = w.decoys[0]!;
    w.smoke.push({ id: 1, pos: [d.pos[0] + 40, 1.5, d.pos[2]] as V3, age: 3, life: 15, radius: 10 });
    w.look(obs);
    w.hear(obs);
    expect(contactOf(w, obs, own)?.lure).not.toBe(true);
  });

  it('does not block sight', async () => {
    const { w, own, obs } = await pair('heavy');
    own.deployDecoy();
    const d = w.decoys[0]!;
    expect(w.blocked([d.pos[0] - 20, d.pos[1] + 1, d.pos[2]], [d.pos[0] + 20, d.pos[1] + 1, d.pos[2]])).toBe(false);
    expect(obs.dead).toBe(false);
  });

  it('never overrides a visible contact', async () => {
    const { w, own, obs } = await pair('heavy', 60, -Math.PI / 2);
    own.deployDecoy();
    w.look(obs);
    w.hear(obs);
    const c = contactOf(w, obs, own)!;
    expect(c.visible).toBe(true);
    expect(c.lure).not.toBe(true);
    expect(c.lastPos).toEqual(own.pose().pos);
  });

  it('a dead owner or an expired decoy lures nobody', async () => {
    const a = await pair('heavy');
    a.own.deployDecoy();
    kill(a.own);
    a.w.look(a.obs);
    a.w.hear(a.obs);
    expect(contactOf(a.w, a.obs, a.own)?.lure).not.toBe(true);

    const b = await pair('heavy');
    b.own.deployDecoy();
    run(b.w, 20.5);
    b.w.look(b.obs);
    b.w.hear(b.obs);
    expect(contactOf(b.w, b.obs, b.own)?.lure).not.toBe(true);
  });

  it('the lure is stale 15 s after the last refresh', async () => {
    const { w, own, obs } = await pair('heavy');
    own.deployDecoy();
    hide(w, own);
    w.look(obs);
    w.hear(obs);
    const t0 = contactOf(w, obs, own)!.lastSeen;
    run(w, 5);
    expect(contactOf(w, obs, own)!.lastSeen).toBeGreaterThan(t0); // refreshed while it lives
    expect(HEARD_STALE).toBe(15);
  });

  it('the AI drives toward the decoy position', async () => {
    const { w, own, obs } = await pair('heavy', 100);
    obs.guns.forEach((g) => (g.reload = Infinity));
    own.deployDecoy();
    // Move the owner away so the enemy cannot see it; only the lure is known.
    own.setPose([0, 0.5, -150], own.pose().quat);
    hide(w, own);
    const d = w.decoys[0]!;
    const ctl = new EnemyController(obs, () => own, { reaction: 0.2, rng: mulberry32(1) });
    w.look(obs);
    w.hear(obs);
    const dist = (): number => Math.hypot(obs.pose().pos[0] - d.pos[0], obs.pose().pos[2] - d.pos[2]);
    expect(w.sees(obs, own)).toBe(false);
    expect(contactOf(w, obs, own)?.lure).toBe(true);
    const start = dist();
    run(w, 6, () => ctl.update(DT));
    expect(dist()).toBeLessThan(start - 15);
  });
});
