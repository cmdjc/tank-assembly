import { expect, it } from 'vitest';
import { createWorld, type SimWorld } from '../../src/sim/world';
import { firstCover } from '../../src/sim/combat';
import { regionalLevel, profile, advance } from '../../src/rivalry';
import { levelScenery } from '../../src/tank/scenery';
import { LEVELS } from '../../src/tank/levels';
import { scoutPreset } from '../../src/tank/presets';
import { DT, run } from '../helpers/simRun';

function shot(w: SimWorld) {
  w.shells.push({
    pos: [0, 1, 0],
    vel: [0, 0, 300],
    owner: 'test',
    team: 'player',
    age: 0,
    damage: 50,
    caliber: 50,
    penetration: 100,
  });
  w.stepCombat(5 * DT);
}

it('removes foliage, then the nearest rock and finally the house, including physics and sight blockers', async () => {
  const w = await createWorld();
  const base = w.rapier.colliders.len();
  w.addBush({ x: 0, z: 2, r: 1, h: 2 });
  w.addTree({ x: 0, z: 4, r: 0.3, h: 5 });
  w.addStone({ x: 0, z: 8, r: 0.8, h: 2 });
  w.addStaticBox([0, 2, 17], [4, 2, 4]);
  const trace = () => firstCover(w, [0, 1, 0], [0, 1, 25]);
  const counts: number[] = [];
  w.onSceneryHit = (e) => counts.push(e.remaining);
  shot(w);
  expect(w.trees[0].fallen).toBeTruthy();
  expect(w.bushes).toHaveLength(0);
  expect(w.stones).toHaveLength(1);
  expect(trace()).toBeCloseTo(7.2 / 25);
  shot(w);
  expect(w.stones).toHaveLength(0);
  expect(trace()).toBeCloseTo(13 / 25);
  shot(w);
  shot(w);
  expect(w.obstacles).toHaveLength(1);
  shot(w);
  expect(counts).toEqual([0, 1, 0, 2, 1, 0]);
  expect(w.rapier.colliders.len()).toBe(base);
  expect(trace()).toBeNull();
  expect(w.ruins).toEqual(['b0', 'r0', 'w0']);
  const tank = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
  tank.setInput({ throttle: 1, steer: 0 });
  run(w, 6);
  expect(tank.pose().pos[2]).toBeGreaterThan(22);
});

it('keeps ruins for three further days without resetting their age on load', async () => {
  const w = await createWorld();
  const level = regionalLevel('Dense urban', 65);
  w.loadLevel(level);
  const box = w.obstacles[1];
  const hits = 5 + Math.floor((box.half[1] - 5) / 4);
  for (let i = 1; i < hits; i++) w.hitScenery(box, box.center, false);
  expect(w.obstacles.includes(box)).toBe(true);
  w.hitScenery(box, box.center, false);
  let p = advance(profile('Ash', 'Dense urban'), true, 0, 0, [], w.ruins);
  expect(p.ruins!.flat()).toEqual(['w1']);
  for (let i = 0; i < 3; i++) {
    const next = await createWorld();
    next.loadLevel(level);
    next.restoreRuins(p.ruins!.flat());
    expect(next.obstacles).toEqual(w.obstacles);
    expect(next.ruins).toEqual([]);
    p = advance(p, true, 0, 0, [], next.ruins);
  }
  expect(p.ruins!.flat()).toEqual([]);
});

it('frames a wooded valley with tall pines near the start and separates village plots', () => {
  const forest = levelScenery(regionalLevel('Wilderness', 1));
  expect(forest.trees.length).toBeGreaterThan(levelScenery(LEVELS[0]).trees.length + 500);
  expect(forest.terrain.heightAt(70, -110)).toBeGreaterThan(10);
  expect(forest.trees.some((t) => t.h > 8 && Math.hypot(t.x, t.z + 150) < 35)).toBe(true);
  for (let seed = 0; seed < 50; seed++) {
    const lots = regionalLevel('Village', seed).obstacles;
    expect(lots.length).toBeLessThan(15);
    for (const [i, a] of lots.entries())
      for (const b of lots.slice(i + 1)) {
        expect([0, 2].some((k) => Math.abs(a.center[k] - b.center[k]) > a.half[k] + b.half[k] + 1)).toBe(true);
      }
  }
});

it('registers hits on both roof orientations but leaves the sky above them clear', async () => {
  const w = await createWorld();
  w.loadLevel(regionalLevel('Village', 1));
  for (const o of w.obstacles) {
    const [x, y, z] = o.center;
    const top = y + o.half[1] + o.roof!.rise;
    expect(firstCover(w, [x - 1, top + 0.2, z], [x + 1, top + 0.2, z])).toBeNull();
    expect(firstCover(w, [x, top + 1, z], [x, top - 1, z])).toBeCloseTo(0.5);
  }
});
