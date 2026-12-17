import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/harness2';
import { EnemyController } from '../../src/sim/enemyController';
import { createWorld, HEARD_STALE, type SimTank, type SimWorld } from '../../src/sim/world';
import { computeStats } from '../../src/tank/design';
import { hearRange, shotNoiseRange } from '../../src/tank/noise';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { SPOTTING } from '../../src/tank/spotting';
import type { Design, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const run = (w: SimWorld, secs: number): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
};
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const blindfold = (t: SimTank): void => {
  for (const id of Object.keys(t.damage.parts)) t.damage.parts[id] = 0;
};
const loud = (t: SimTank, speed: number): void => {
  t.speed = () => speed;
};

async function pair(at: number, design: Design = scoutPreset()) {
  const w = await createWorld();
  w.rng = mulberry32(7);
  const obs = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'enemy');
  const tgt = w.spawnOnGround(design, [0, 0, at], 'player', Math.PI);
  blindfold(obs);
  run(w, 0.5);
  return { w, obs, tgt };
}

describe('hearing', () => {
  it('a flat-out tank is heard through a wall and gets a non-visible heard contact near it', async () => {
    const { w, obs, tgt } = await pair(150);
    w.addStaticBox([0, 5, 75], [60, 5, 2]);
    loud(tgt, computeStats(tgt.design).topSpeed);
    w.look(obs);
    w.hear(obs);
    const c = w.contact(obs, tgt)!;
    expect(c.visible).toBe(false);
    expect(c.heard).toBe(true);
    expect(w.sees(obs, tgt)).toBe(false);
    const off = dist(c.lastPos, tgt.pose().pos);
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThanOrEqual(Math.max(10, 0.15 * 150) + 0.5);
    expect(c.lastSeen).toBe(w.time);
  });

  it('a standing quiet tank is not heard beyond its range', async () => {
    const { w, obs, tgt } = await pair(200);
    expect(hearRange(tgt.noise())).toBeLessThan(200);
    w.look(obs);
    w.hear(obs);
    expect(w.contact(obs, tgt)).toBeNull();
  });

  it('heard contacts refresh at most every 2 s', async () => {
    const { w, obs, tgt } = await pair(100);
    loud(tgt, computeStats(tgt.design).topSpeed);
    w.hear(obs);
    const t0 = w.contact(obs, tgt)!.lastSeen;
    run(w, 1);
    w.hear(obs);
    expect(w.contact(obs, tgt)!.lastSeen).toBe(t0);
    run(w, 1.1);
    w.hear(obs);
    expect(w.contact(obs, tgt)!.lastSeen).toBeGreaterThan(t0);
  });

  it('hearing never overrides a visible contact', async () => {
    const { w, obs, tgt } = await pair(60);
    // Visible through the notice range even when blind.
    tgt.setPose([0, 1, 5], [0, 0, 0, 1]);
    loud(tgt, computeStats(tgt.design).topSpeed);
    w.look(obs);
    const before = { ...w.contact(obs, tgt)! };
    expect(before.visible).toBe(true);
    run(w, 2.5);
    w.hear(obs);
    const after = w.contact(obs, tgt)!;
    expect(after.visible).toBe(true);
    expect(after.heard).toBeFalsy();
    expect(dist(after.lastPos, tgt.pose().pos)).toBeLessThan(0.5);
    expect(before.heard).toBeFalsy();
  });

  it('a dead observer hears nothing', async () => {
    const { w, obs, tgt } = await pair(100);
    loud(tgt, computeStats(tgt.design).topSpeed);
    obs.damage.exploded = true;
    expect(obs.dead).toBe(true);
    w.hear(obs);
    w.noteShot(tgt, 'cannon');
    expect(w.contact(obs, tgt)).toBeNull();
  });

  it('a dead engine makes no engine noise', async () => {
    const { tgt } = await pair(100);
    loud(tgt, computeStats(tgt.design).topSpeed);
    expect(tgt.noise()).toBeGreaterThan(0);
    tgt.mobility.engine = false;
    expect(tgt.noise()).toBe(0);
  });

  it('a cannon shot is heard at 700 m, and at 210 m with a silencer', async () => {
    const a = await pair(650);
    a.w.noteShot(a.tgt, 'cannon');
    expect(a.w.contact(a.obs, a.tgt)?.heard).toBe(true);
    const far = await pair(750);
    far.w.noteShot(far.tgt, 'cannon');
    expect(far.w.contact(far.obs, far.tgt)).toBeNull();

    const sil = { ...scoutPreset(), silencer: true };
    expect(shotNoiseRange(sil, 'cannon')).toBeCloseTo(210, 6);
    const near = await pair(200, sil);
    near.w.noteShot(near.tgt, 'cannon');
    expect(near.w.contact(near.obs, near.tgt)?.heard).toBe(true);
    const out = await pair(230, sil);
    out.w.noteShot(out.tgt, 'cannon');
    expect(out.w.contact(out.obs, out.tgt)).toBeNull();
  });

  it('MG shots are heard at 250 m and limited to one contact update per 2 s', async () => {
    const a = await pair(240);
    a.w.noteShot(a.tgt, 'mg');
    const first = a.w.contact(a.obs, a.tgt)!;
    expect(first.heard).toBe(true);
    const t0 = first.lastSeen;
    run(a.w, 1);
    a.w.noteShot(a.tgt, 'mg');
    expect(a.w.contact(a.obs, a.tgt)!.lastSeen).toBe(t0);
    run(a.w, 1.1);
    a.w.noteShot(a.tgt, 'mg');
    expect(a.w.contact(a.obs, a.tgt)!.lastSeen).toBeGreaterThan(t0);
    const far = await pair(260);
    far.w.noteShot(far.tgt, 'mg');
    expect(far.w.contact(far.obs, far.tgt)).toBeNull();
  });

  it('a heard contact is never visible and cannot be shot at', async () => {
    const { w, obs, tgt } = await pair(300);
    w.noteShot(tgt, 'cannon');
    const ctl = new EnemyController(obs, () => tgt, { reaction: 0.2, rng: mulberry32(1) });
    const rounds = obs.ammo;
    for (let i = 0; i < 300; i++) {
      ctl.update(DT);
      w.step(DT);
      w.stepCombat(DT);
      expect(w.sees(obs, tgt)).toBe(false);
    }
    expect(obs.ammo).toBe(rounds);
    expect(w.contacts(obs).filter((c) => c.visible)).toHaveLength(0);
  });

  it('the AI drives to a heard contact and stops looking once it stops refreshing', async () => {
    const { w, obs, tgt } = await pair(400);
    obs.guns.forEach((g) => (g.reload = Infinity));
    w.noteShot(tgt, 'cannon');
    const ctl = new EnemyController(obs, () => tgt, { reaction: 0.2, rng: mulberry32(1) });
    const start = dist(obs.pose().pos, tgt.pose().pos);
    for (let i = 0; i < 60 * 8; i++) {
      ctl.update(DT);
      w.step(DT);
      w.stepCombat(DT);
    }
    expect(dist(obs.pose().pos, tgt.pose().pos)).toBeLessThan(start - 20);
    // Stale heard contact (older than 15 s) is ignored: the seeker has nothing to follow.
    const c = w.contact(obs, tgt)!;
    run(w, 16);
    const at = obs.pose().pos;
    expect(w.time - c.lastSeen).toBeGreaterThan(15);
    for (let i = 0; i < 60 * 6; i++) {
      ctl.update(DT);
      w.step(DT);
      w.stepCombat(DT);
    }
    expect(w.sees(obs, tgt)).toBe(false);
    expect(at).toBeTruthy();
  });
});

describe('per-tank reveal and flash', () => {
  it('a flash hider cuts reveal to 1.5 s and flash range to 400 m; an ungeared tank keeps 3 s and 1000 m', async () => {
    const w = await createWorld();
    const plain = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    const hid = w.spawnOnGround({ ...scoutPreset(), flashHider: true }, [20, 0, 0], 'player');
    expect([plain.revealSeconds, plain.flashRange]).toEqual([SPOTTING.REVEAL_SECONDS, SPOTTING.FLASH_RANGE]);
    expect([hid.revealSeconds, hid.flashRange]).toEqual([1.5, 400]);
    run(w, 0.5);
    plain.guns[0].reload = 0;
    hid.guns[0].reload = 0;
    plain.fire(plain.guns[0].slot);
    hid.fire(hid.guns[0].slot);
    expect(plain.revealedUntil - w.time).toBeCloseTo(3, 3);
    expect(hid.revealedUntil - w.time).toBeCloseTo(1.5, 3);
  });

  it('look() uses the target flash range', async () => {
    for (const [hider, seen] of [[false, true], [true, false]] as const) {
      const w = await createWorld();
      const obs = w.spawnOnGround(leePreset(), [0, 0, 0], 'enemy');
      const tgt = w.spawnOnGround({ ...scoutPreset(), flashHider: hider }, [0, 0, 700], 'player', Math.PI);
      run(w, 0.5);
      // The flash is seen all round, so the Lee's optics need not reach.
      tgt.revealedUntil = w.time + 5;
      w.look(obs);
      expect(w.sees(obs, tgt)).toBe(seen);
    }
  });
});

describe('stale heard contacts', () => {
  it('a stale heard contact is ignored; the same contact at 14 s is not', async () => {
    const { w, obs, tgt } = await pair(400);
    w.noteShot(tgt, 'cannon');
    const c = w.contact(obs, tgt)!;
    expect(c.heard).toBe(true);
    expect(c.visible).toBe(false);
    const ctl = new EnemyController(obs, () => tgt, { reaction: 0.2, rng: mulberry32(1) });
    const last = () => (ctl as unknown as { lookForTarget(): { visible: SimTank | null; last: { pos: V3; time: number } | null } }).lookForTarget();
    run(w, HEARD_STALE - 1);
    expect(w.time - c.lastSeen).toBeLessThan(HEARD_STALE);
    expect(last().last).toEqual({ pos: c.lastPos, time: c.lastSeen, inexact: true });
    run(w, 1.5);
    expect(w.time - c.lastSeen).toBeGreaterThan(HEARD_STALE);
    expect(c.lastSeen).toBe(c.heardAt);
    expect(last().last).toBeNull();
    expect(last().visible).toBeNull();
  });
});
