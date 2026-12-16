import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/harness2';
import { createWorld } from '../../src/sim/world';
import { scoutPreset } from '../../src/tank/presets';
import { SMOKE, SMOKE_BEHAVIOUR, smokeBlocks, smokeFade, smokeRadius } from '../../src/tank/smoke';
import type { SmokeType, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const spawn = async (smoke: SmokeType) => {
  const w = await createWorld();
  w.rng = mulberry32(1);
  const a = w.spawnOnGround({ ...scoutPreset(), smoke }, [0, 0, 0], 'player');
  for (let i = 0; i < 30; i++) w.step(DT);
  return { w, a };
};
const run = (w: Awaited<ReturnType<typeof createWorld>>, secs: number): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
};

describe('smoke radius and fade take the cloud values', () => {
  it('defaults keep the old numbers', () => {
    expect(smokeRadius(5)).toBe(SMOKE.RADIUS);
    expect(smokeRadius(15)).toBe(0);
    expect(smokeFade(14)).toBeCloseTo(0.5);
  });
  it('own radius and life apply', () => {
    expect(smokeRadius(5, 7, 10)).toBe(7);
    expect(smokeRadius(10, 7, 10)).toBe(0);
    expect(smokeFade(9, 10)).toBeCloseTo(0.5);
  });
  it('a dense cloud blocks a sight line at 20 s but a light one does not', () => {
    const from: V3 = [-30, 1.5, 0];
    const to: V3 = [30, 1.5, 0];
    const mk = (type: 'dense' | 'light') => [
      { id: 1, pos: [0, 1.5, 0] as V3, age: 20, life: SMOKE_BEHAVIOUR[type].life, radius: SMOKE_BEHAVIOUR[type].radius },
    ];
    expect(smokeBlocks(mk('dense'), from, to)).toBe(true);
    expect(smokeBlocks(mk('light'), from, to)).toBe(false);
  });
});

describe('smoke types in the sim', () => {
  it('dense smoke lasts 25 s and light still 15 s', async () => {
    for (const [type, life] of [['dense', 25], ['light', 15]] as const) {
      const { w, a } = await spawn(type);
      expect(a.fireSmoke()).toBe(true);
      expect(w.smoke[0]).toMatchObject({ life, radius: 10 });
      run(w, life - 1);
      expect(w.smoke).toHaveLength(1);
      run(w, 1.5);
      expect(w.smoke).toHaveLength(0);
    }
  });

  it('dense smoke is placed 16 m ahead with cooldown 8', async () => {
    const { w, a } = await spawn('dense');
    a.fireSmoke();
    expect(Math.hypot(w.smoke[0]!.pos[0], w.smoke[0]!.pos[2])).toBeCloseTo(16, 0);
    expect(a.smokeCooldown).toBe(8);
  });

  it('engine smoke forms 6 m behind the hull with radius 7, life 10, cooldown 5 and 4 salvos', async () => {
    const { w, a } = await spawn('engine');
    expect(a.smokeLeft).toBe(4);
    const p = a.pose().pos;
    const f = a.toWorld([0, 0, 1]);
    const o = a.toWorld([0, 0, 0]);
    expect(a.fireSmoke()).toBe(true);
    const c = w.smoke[0]!;
    expect(c).toMatchObject({ radius: 7, life: 10 });
    expect(a.smokeCooldown).toBe(5);
    const behind = (c.pos[0] - p[0]) * (f[0] - o[0]) + (c.pos[2] - p[2]) * (f[2] - o[2]);
    expect(behind).toBeCloseTo(-6, 0);
    expect(Math.hypot(c.pos[0] - p[0], c.pos[2] - p[2])).toBeCloseTo(6, 0);
    let fired = 1;
    for (let i = 0; i < 6; i++) {
      run(w, 5.1);
      if (a.fireSmoke()) fired++;
    }
    expect(fired).toBe(4);
  });
});
