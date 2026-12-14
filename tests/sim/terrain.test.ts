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

/** Level 2's ground without its props, so that no stone is in the way. */
async function hills(): Promise<SimWorld> {
  const w = await createWorld();
  w.setTerrain(levelScenery(LEVELS[1]).terrain);
  return w;
}

/** The flank of level 2's east ridge climbs toward +x, about 11 degrees here. */
const EAST = Math.PI / 2;

describe('driving on terrain', () => {
  it.each(PRESETS)('%s climbs a level 2 ridge and rests on it', async (_name, make) => {
    const w = await hills();
    const t = w.spawnOnGround(make(), [180, 0, 60], 'player', EAST);
    run(w, 1);
    const from = t.pose().pos[1];
    t.setInput({ throttle: 0.4, steer: 0 });
    run(w, 10, () => {
      if (t.pose().pos[0] > 193) t.setInput({ throttle: 0, steer: 0 });
    });
    run(w, 3);
    const rest = t.pose().pos;
    expect(rest[0]).toBeGreaterThan(192);
    expect(rest[0]).toBeLessThan(200);
    expect(rest[1] - from).toBeGreaterThan(1.5);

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

  it('never sinks or jumps while crossing level 2 slopes at full throttle', async () => {
    const w = await hills();
    const t = w.spawnOnGround(scoutPreset(), [180, 0, 60], 'player', EAST);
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
    expect(t.pose().pos[0]).toBeGreaterThan(200);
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
    const w = await hills();
    const t = w.spawnOnGround(scoutPreset(), [200, 0, 60], 'player');
    run(w, 1);
    const good = t.pose();
    const ground = w.terrain.heightAt(200, 60);
    t.setPose([200, ground - 1.5, 60], good.quat);
    run(w, 1);
    expect(t.pose().pos[1]).toBeGreaterThan(ground);
  });

  it('rights a tank that rolled over on a hill', async () => {
    const w = await hills();
    const t = w.spawnOnGround(scoutPreset(), [200, 0, 60], 'player');
    t.setPose([200, w.terrain.heightAt(200, 60) + 2.5, 60], [0, 0, 1, 0]);
    run(w, 7);
    const p = t.pose().pos;
    expect(upY(t)).toBeGreaterThan(0.9);
    expect(p[1]).toBeGreaterThan(w.terrain.heightAt(p[0], p[2]));
  });
});

describe('driving below the zero level', () => {
  it('crosses the floor of the level 2 valley, which lies deeper than 5 m', async () => {
    const w = await createWorld();
    w.loadLevel(LEVELS[1]);
    expect(w.terrain.heightAt(0, 0)).toBeLessThan(-5);
    const t = w.spawnOnGround(scoutPreset(), [0, 0, -60], 'player');
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 15);
    expect(t.pose().pos[2]).toBeGreaterThan(20);
  });
});
