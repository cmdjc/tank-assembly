import { describe, expect, it } from 'vitest';
import { createWorld, type SimWorld } from '../../src/sim/world';
import { hearRange } from '../../src/tank/noise';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import { leePreset } from '../../src/tank/presets';
import { groundColor, hexOfLinear } from '../../src/tank/groundColor';
import { Terrain } from '../../src/tank/terrain';
import type { Design } from '../../src/tank/types';
import { AMBUSH_BONUS, type HitEvent } from '../../src/sim/combat';

const DT = 1 / 60;
const run = (w: SimWorld, secs: number): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
};

async function drive(sneak: boolean): Promise<number> {
  const w = await createWorld();
  const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
  t.setSneak(sneak);
  t.setInput({ throttle: 1, steer: 0 });
  let top = 0;
  for (let i = 0; i < 60 * 12; i++) {
    w.step(DT);
    top = Math.max(top, Math.abs(t.speed()));
  }
  return top;
}

describe('sneak', () => {
  it('halves the speed cap and cuts hearing range to 0.3', async () => {
    const full = await drive(false);
    const slow = await drive(true);
    expect(slow).toBeLessThan(0.55 * full);
    expect(slow).toBeGreaterThan(0.3 * full);
    const w = await createWorld();
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    t.speed = () => 5;
    const plain = hearRange(t.noise());
    t.setSneak(true);
    expect(t.sneaking()).toBe(true);
    expect(hearRange(t.noise())).toBeCloseTo(plain * 0.3, 6);
    t.setSneak(false);
    expect(t.sneaking()).toBe(false);
  });

  it('sneak blocked for 3 s after firing', async () => {
    const w = await createWorld();
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    run(w, 0.5);
    t.setSneak(true);
    expect(t.sneaking()).toBe(true);
    t.guns[0].reload = 0;
    expect(t.fire(t.guns[0].slot)).toBe(true);
    expect(t.sneaking()).toBe(false);
    t.setSneak(true);
    expect(t.sneaking()).toBe(false);
    run(w, 2.5);
    t.setSneak(true);
    expect(t.sneaking()).toBe(false);
    run(w, 0.7);
    t.setSneak(true);
    expect(t.sneaking()).toBe(true);
  });
});

describe('ambush end to end', () => {
  it('a camouflaged shooter outside the target sight fires: HitEvent.ambush and damage x1.5', async () => {
    const d: Design = casematePreset();
    const ground = hexOfLinear(groundColor(new Terrain(), 0, 0));
    d.paint = { pattern: 'blotches', colors: [ground, ground + 0x020202], scale: 1 };
    d.nets = 'hull';
    d.foliage = Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } }));
    const w = await createWorld();
    const a = w.spawnOnGround(d, [0, 0, 0], 'player');
    // Within shell range, but the target faces away with no sight on the shooter.
    const b = w.spawnOnGround(scoutPreset(), [0, 0, 120], 'enemy');
    for (const id of Object.keys(b.damage.parts)) b.damage.parts[id] = 0;
    run(w, 1);
    expect(w.sees(b, a)).toBe(false);
    a.aimTarget = b.pose().pos;
    const hits: HitEvent[] = [];
    for (let i = 0; i < 60 * 8 && !hits.length; i++) {
      a.aimTarget = [b.pose().pos[0], b.pose().pos[1] + 0.8, b.pose().pos[2]];
      if (i % 30 === 0) {
        a.guns[0].reload = 0;
        a.fire(a.guns[0].slot);
      }
      w.step(DT);
      hits.push(...w.stepCombat(DT).filter((h) => h.ambush));
    }
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].ambush).toBe(true);
    expect(AMBUSH_BONUS).toBe(1.5);
  });
});

describe('no gear, no sneak', () => {
  it('a plain tank is unchanged: not sneaking, default reveal, ambiguous-free noise', async () => {
    const w = await createWorld();
    const t = w.spawnOnGround(leePreset(), [0, 0, 0], 'player');
    expect(t.sneaking()).toBe(false);
    expect(t.revealSeconds).toBe(3);
    expect(t.flashRange).toBe(1000);
  });
});

describe('ambush damage on real shells', () => {
  it('the first shell of a hidden unseen shooter does AMBUSH_BONUS x the damage of a re-fire, same penetration', async () => {
    const d: Design = casematePreset();
    const ground = hexOfLinear(groundColor(new Terrain(), 0, 0));
    d.paint = { pattern: 'blotches', colors: [ground, ground + 0x020202], scale: 1 };
    d.nets = 'hull';
    d.foliage = Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } }));
    const w = await createWorld();
    const a = w.spawnOnGround(d, [0, 0, 0], 'player');
    const b = w.spawnOnGround(scoutPreset(), [0, 0, 100], 'enemy');
    for (const id of Object.keys(b.damage.parts)) b.damage.parts[id] = 0;
    run(w, 1);
    expect(w.sees(b, a)).toBe(false);
    expect(w.concealment(a).amount).toBeGreaterThanOrEqual(0.2);
    const events: HitEvent[] = [];
    const shells: { damage: number; penetration: number; ambush?: boolean }[] = [];
    const shoot = (): void => {
      a.guns[0].reload = 0;
      a.ammo = 10;
      const n = w.shells.length;
      a.aimTarget = [b.pose().pos[0], b.pose().pos[1] + 0.8, b.pose().pos[2]];
      expect(a.fire(a.guns[0].slot)).toBe(true);
      const s = w.shells[w.shells.length - 1];
      expect(w.shells.length).toBe(n + 1);
      shells.push({ damage: s.damage, penetration: s.penetration, ambush: s.ambush });
      for (let i = 0; i < 60 * 3 && events.length < shells.length; i++) {
        w.step(DT);
        events.push(...w.stepCombat(DT).filter((h) => h.target === b.uid));
      }
    };
    shoot();
    shoot();
    expect(events.length).toBe(2);
    expect(events[0].ambush).toBe(true);
    expect(events[1].ambush).toBeFalsy();
    expect(shells[0].damage).toBeCloseTo(shells[1].damage * AMBUSH_BONUS, 6);
    expect(shells[0].penetration).toBe(shells[1].penetration);
  });
});
