import { describe, expect, it } from 'vitest';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { computeStats } from '../../src/tank/design';
import { boundsOf } from '../../src/tank/geometry';
import { LEVELS } from '../../src/tank/levels';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { levelScenery, type Stone } from '../../src/tank/scenery';
import { Terrain } from '../../src/tank/terrain';
import type { Design } from '../../src/tank/types';
import { run, upY } from '../helpers/simRun';

const PRESETS: [string, () => Design][] = [
  ['scout', scoutPreset],
  ['casemate', casematePreset],
  ['lee', leePreset],
];

/** How far the stone reaches into the box round the hull and tracks, seen from above. */
function overlap(t: SimTank, s: Stone): number {
  const boxes = [boundsOf(t.hullSolids)!, ...t.trackBoxes];
  const lo = (i: number): number => Math.min(...boxes.map((b) => b.min[i]));
  const hi = (i: number): number => Math.max(...boxes.map((b) => b.max[i]));
  const [x, , z] = t.toLocal([s.x, t.pose().pos[1], s.z]);
  return s.r - Math.hypot(Math.max(0, lo(0) - x, x - hi(0)), Math.max(0, lo(2) - z, z - hi(2)));
}

async function spawned(make: () => Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnOnGround(make(), [0, 0, 0], 'player');
  run(w, 2);
  return { w, t };
}

/** Full throttle into the stone for `secs`; returns the worst overlap, rise and tilt on the way. */
function ram(w: SimWorld, t: SimTank, s: Stone, secs = 6): { deepest: number; rise: number; minUp: number } {
  const y = t.pose().pos[1];
  let deepest = -Infinity;
  let rise = 0;
  let minUp = 1;
  t.setInput({ throttle: 1, steer: 0 });
  run(w, secs, () => {
    deepest = Math.max(deepest, overlap(t, s));
    rise = Math.max(rise, t.pose().pos[1] - y);
    minUp = Math.min(minUp, upY(t));
  });
  return { deepest, rise, minUp };
}

describe('stones and tanks', () => {
  it.each(PRESETS)('a stone stops a driving %s without launching it', async (_name, make) => {
    const { w, t } = await spawned(make);
    const s = { x: 0, z: 14, r: 1.2, h: 1.5 };
    w.addStone(s);
    const { deepest, rise, minUp } = ram(w, t, s);
    expect(deepest).toBeGreaterThan(-0.1); // it got there
    expect(deepest).toBeLessThan(0.35); // the solver gives a little on impact
    expect(overlap(t, s)).toBeLessThan(0.15);
    expect(t.pose().pos[2]).toBeLessThan(s.z - s.r);
    expect(rise).toBeLessThan(0.25);
    expect(minUp).toBeGreaterThan(0.95);
    expect(Math.abs(t.speed())).toBeLessThan(0.5);
  });

  it.each(PRESETS)('a stone in line with one %s track is not driven through', async (_name, make) => {
    const { w, t } = await spawned(make);
    const track = t.trackBoxes[0];
    const r = (track.max[0] - track.min[0]) / 2 - 0.02;
    const s = { x: (track.min[0] + track.max[0]) / 2, z: 14, r, h: 1.5 };
    expect(s.x - s.r).toBeGreaterThan(boundsOf(t.hullSolids)!.max[0]); // the hull alone would miss it
    w.addStone(s);
    const { deepest, rise, minUp } = ram(w, t, s);
    expect(deepest).toBeGreaterThan(-0.1);
    expect(deepest).toBeLessThan(0.35);
    expect(rise).toBeLessThan(0.25);
    expect(minUp).toBeGreaterThan(0.95);
  });

  it.each(PRESETS)('the suspension of a %s does not see stones', async (_name, make) => {
    const { w, t } = await spawned(make);
    // With the bumper (the last collider) off, only the suspension rays could feel the stone.
    const body = w.rapier.bodies.getAll().find((b) => b.isDynamic())!;
    body.collider(body.numColliders() - 1).setEnabled(false);
    w.addStone({ x: 0, z: 10, r: 2, h: 0.3 });
    const y = t.pose().pos[1];
    let rise = 0;
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 5, () => (rise = Math.max(rise, t.pose().pos[1] - y)));
    expect(t.pose().pos[2]).toBeGreaterThan(14); // drove straight over it
    expect(rise).toBeLessThan(0.05);
  });

  it.each(PRESETS)('a %s hitting a stone uphill at speed does not rear up', async (_name, make) => {
    for (const grade of [0.1, 0.23]) {
      const w = await createWorld();
      w.setTerrain(new Terrain((_x, z) => Math.max(0, z - 2) * grade));
      const t = w.spawnOnGround(make(), [0, 0, 0], 'player');
      const s = { x: 0, z: 18, r: 1.2, h: 1.5 };
      w.addStone(s);
      run(w, 1);
      t.setInput({ throttle: 1, steer: 0 });
      let rear = 0;
      let deepest = -Infinity;
      run(w, 8, () => {
        const nose = Math.asin(t.toWorld([0, 0, 1])[1] - t.pose().pos[1]);
        rear = Math.max(rear, nose - Math.atan(grade));
        deepest = Math.max(deepest, overlap(t, s));
      });
      expect(deepest).toBeGreaterThan(-0.1);
      expect(overlap(t, s)).toBeLessThan(0.15);
      expect((rear * 180) / Math.PI).toBeLessThan(10);
    }
  });

  it('stops a tank on a level 2 hill', async () => {
    const w = await createWorld();
    w.setTerrain(levelScenery(LEVELS[1]).terrain);
    // Facing up the flank of the east ridge.
    const t = w.spawnOnGround(scoutPreset(), [180, 0, 60], 'player', Math.PI / 2);
    const s = { x: 195, z: 60, r: 1.2, h: 1.5 };
    w.addStone(s);
    run(w, 1);
    const { deepest, minUp } = ram(w, t, s);
    expect(deepest).toBeGreaterThan(-0.1);
    expect(overlap(t, s)).toBeLessThan(0.15);
    expect(minUp).toBeGreaterThan(0.9);
    expect(t.pose().pos[0]).toBeLessThan(s.x - s.r);
  });

  it.each(PRESETS)('the bumper leaves the %s mass and inertia alone', async (_name, make) => {
    const { w, t } = await spawned(make);
    const d = t.design;
    const hull = boundsOf(t.hullSolids)!;
    const m = computeStats(d).mass;
    const width = 2 * (hull.max[0] + d.running.trackWidth);
    const height = hull.max[1] - hull.min[1] + d.running.wheelRadius;
    const length = hull.max[2] - hull.min[2];
    const body = w.rapier.bodies.getAll().find((b) => b.isDynamic())!;
    expect(body.mass() / m).toBeCloseTo(1, 4);
    // Rapier lists the principal moments in its own axis order.
    const sorted = (v: number[]): number[] => v.sort((p, q) => p - q);
    const got = body.principalInertia();
    const want = sorted([height * height + length * length, width * width + length * length, width * width + height * height]);
    sorted([got.x, got.y, got.z]).forEach((v, i) => expect(v / ((want[i] * m) / 12)).toBeCloseTo(1, 4));
    expect(body.numColliders()).toBe(t.hullSolids.length + 1);
  });
});
