import { describe, expect, it } from 'vitest';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { LEVELS } from '../../src/tank/levels';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { levelScenery } from '../../src/tank/scenery';
import { Terrain } from '../../src/tank/terrain';
import type { Design, V3 } from '../../src/tank/types';
import { run, trackGaps, upY } from '../helpers/simRun';

const PRESETS: [string, () => Design][] = [
  ['scout', scoutPreset],
  ['casemate', casematePreset],
  ['lee', leePreset],
];

/** A uniform slope rising toward +z, flat below z = 0. */
const ramp = (grade: number): Terrain => new Terrain((_x, z) => Math.max(0, z) * grade);

async function level2(): Promise<SimWorld> {
  const w = await createWorld();
  w.loadLevel(LEVELS[1]);
  return w;
}

describe('loadLevel', () => {
  it('has flat terrain and no props before a level is loaded', async () => {
    const w = await createWorld();
    expect(w.terrain.heightAt(3, 20)).toBe(0);
    expect(w.stones).toEqual([]);
    expect(w.trees).toEqual([]);
  });

  it('takes the terrain, obstacles, stones and standing trees from the level', async () => {
    for (const level of LEVELS) {
      const w = await createWorld();
      w.loadLevel(level);
      const s = levelScenery(level);
      expect(w.terrain.vertices).toEqual(s.terrain.vertices);
      expect(w.stones).toEqual(s.stones);
      expect(w.trees).toEqual(s.trees.map((t) => ({ ...t, fallen: null })));
      expect(w.obstacles.map((o) => o.center)).toEqual(level.obstacles.map((o) => o.center));
    }
  });

  it('refuses to load once tanks are spawned', async () => {
    const w = await createWorld();
    w.spawnTank(scoutPreset(), [0, 0.6, 0], 'player');
    expect(() => w.loadLevel(LEVELS[1])).toThrow(/before/i);
  });
});

describe('spawnOnGround', () => {
  it('puts the tracks just above flat ground, facing the given way', async () => {
    const w = await createWorld();
    const t = w.spawnOnGround(scoutPreset(), [3, 99, -4], 'enemy', 1);
    const rest = -Math.min(...t.trackPoints().map((p) => p[1]));
    expect(t.pose().pos[0]).toBeCloseTo(3, 5);
    expect(t.pose().pos[1]).toBeCloseTo(rest + 0.05, 5);
    expect(t.pose().pos[2]).toBeCloseTo(-4, 5);
    expect(t.headingYaw()).toBeCloseTo(1, 5);
    expect(t.team).toBe('enemy');
  });

  it.each(PRESETS)('%s sits on a slope without starting inside it', async (_name, make) => {
    const w = await createWorld();
    w.setTerrain(ramp(0.25));
    const t = w.spawnOnGround(make(), [0, 0, 30], 'player');
    const gaps = trackGaps(w, t);
    expect(Math.min(...gaps)).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeLessThan(0.1);
  });
});

describe('driving on terrain', () => {
  it.each(PRESETS)('%s climbs a level 2 hill and rests on it', async (_name, make) => {
    const w = await level2();
    const t = w.spawnOnGround(make(), [0, 0, 0], 'player');
    run(w, 1);
    t.setInput({ throttle: 0.4, steer: 0 });
    run(w, 10, () => {
      if (t.pose().pos[2] > 13) t.setInput({ throttle: 0, steer: 0 });
    });
    run(w, 3);
    const rest = t.pose().pos;
    expect(rest[2]).toBeGreaterThan(12);
    expect(rest[2]).toBeLessThan(20);
    expect(w.terrain.heightAt(rest[0], rest[2])).toBeGreaterThan(0.5);

    let lo = rest[1];
    let hi = rest[1];
    run(w, 3, () => {
      lo = Math.min(lo, t.pose().pos[1]);
      hi = Math.max(hi, t.pose().pos[1]);
    });
    const after = t.pose().pos;
    expect(hi - lo).toBeLessThan(0.02); // no bouncing
    expect(Math.hypot(after[0] - rest[0], after[2] - rest[2])).toBeLessThan(0.05); // no rolling back
    for (const gap of trackGaps(w, t)) expect(Math.abs(gap)).toBeLessThan(0.15);
    expect(upY(t)).toBeGreaterThan(0.95);
  });

  it('never sinks or jumps while crossing level 2 hills at full throttle', async () => {
    const w = await level2();
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    run(w, 1);
    t.setInput({ throttle: 1, steer: 0 });
    let lowest = Infinity;
    let highest = 0;
    run(w, 4, () => {
      const p = t.pose().pos;
      const h = p[1] - w.terrain.heightAt(p[0], p[2]);
      lowest = Math.min(lowest, h);
      highest = Math.max(highest, h);
    });
    expect(t.pose().pos[2]).toBeGreaterThan(20);
    expect(lowest).toBeGreaterThan(0.2);
    expect(highest).toBeLessThan(1.5);
  });

  it('a wreck does not roll down a slope', async () => {
    const w = await createWorld();
    w.setTerrain(ramp(0.25));
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 30], 'player');
    t.mobility.engine = false;
    run(w, 3);
    const z = t.pose().pos[2];
    run(w, 3);
    expect(Math.abs(t.pose().pos[2] - z)).toBeLessThan(0.05);
  });

  it('puts a tank that got under the ground back on it', async () => {
    const w = await level2();
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 20], 'player');
    run(w, 1);
    const good = t.pose();
    const ground = w.terrain.heightAt(0, 20);
    t.setPose([0, ground - 1.5, 20], good.quat);
    run(w, 1);
    expect(t.pose().pos[1]).toBeGreaterThan(ground);
  });

  it('rights a tank that rolled over on a hill', async () => {
    const w = await level2();
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 13], 'player');
    t.setPose([0, w.terrain.heightAt(0, 13) + 2.5, 13], [0, 0, 1, 0]);
    run(w, 7);
    const p = t.pose().pos;
    expect(upY(t)).toBeGreaterThan(0.9);
    expect(p[1]).toBeGreaterThan(w.terrain.heightAt(p[0], p[2]));
  });
});
