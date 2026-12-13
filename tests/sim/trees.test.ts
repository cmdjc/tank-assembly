import { describe, expect, it } from 'vitest';
import type { Shell } from '../../src/sim/combat';
import { createWorld, type SimWorld } from '../../src/sim/world';
import { boundsOf } from '../../src/tank/geometry';
import { scoutPreset } from '../../src/tank/presets';
import type { V3 } from '../../src/tank/types';
import { DT, run } from '../helpers/simRun';

const SPEED = 300;
const tree = { x: 0, z: 12, r: 0.3, h: 5 };

function shoot(w: SimWorld, from: V3, dir: V3): void {
  const s: Shell = {
    pos: [...from],
    vel: [dir[0] * SPEED, dir[1] * SPEED, dir[2] * SPEED],
    owner: 'gunner',
    team: 'player',
    penetration: 100,
    damage: 50,
    caliber: 50,
    age: 0,
  };
  w.shells.push(s);
}

function combat(w: SimWorld, secs: number): void {
  for (let i = 0; i < Math.round(secs / DT); i++) w.stepCombat(DT);
}

async function planted(): Promise<SimWorld> {
  const w = await createWorld();
  w.addTree(tree);
  return w;
}

describe('trees and tanks', () => {
  it('driving into a tree fells it away from the tank and does not slow it', async () => {
    const drive = async (withTree: boolean): Promise<{ w: SimWorld; z: number }> => {
      const w = await createWorld();
      if (withTree) w.addTree(tree);
      const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
      run(w, 1);
      expect(w.trees[0]?.fallen ?? null).toBeNull();
      t.setInput({ throttle: 1, steer: 0 });
      run(w, 4);
      return { w, z: t.pose().pos[2] };
    };
    const clear = await drive(false);
    const hit = await drive(true);
    expect(hit.z).toBe(clear.z);
    const fallen = hit.w.trees[0].fallen!;
    expect(fallen.z).toBeGreaterThan(0.99);
    expect(Math.hypot(fallen.x, fallen.z)).toBeCloseTo(1, 5);
  });

  it('a tree reached only by the edge of a track falls; one just beyond does not', async () => {
    const w = await createWorld();
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    const half = boundsOf(t.hullSolids)!.max[0] + t.design.running.trackWidth;
    w.addTree({ x: half + 0.2, z: 0, r: 0.3, h: 5 });
    w.addTree({ x: -half - 0.5, z: 0, r: 0.3, h: 5 });
    w.step(DT);
    expect(w.trees[0].fallen!.x).toBeGreaterThan(0.99);
    expect(w.trees[1].fallen).toBeNull();
  });

  it('a tree hit in reverse falls backwards', async () => {
    const w = await createWorld();
    w.addTree({ ...tree, z: -10 });
    const t = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    run(w, 1);
    t.setInput({ throttle: -1, steer: 0 });
    run(w, 4);
    expect(w.trees[0].fallen!.z).toBeLessThan(-0.99);
  });
});

describe('trees and shells', () => {
  it('a shell through the trunk fells the tree along its path and flies on', async () => {
    const w = await planted();
    shoot(w, [0, 1, 0], [0, 0, 1]);
    combat(w, 0.1);
    expect(w.trees[0].fallen).toEqual({ x: 0, z: 1 });
    expect(w.shells).toHaveLength(1);
    expect(w.shells[0].vel[2]).toBeCloseTo(SPEED, 5);
    expect(w.shells[0].pos[2]).toBeGreaterThan(20);
  });

  it('a fallen tree stays as it fell', async () => {
    const w = await planted();
    shoot(w, [-10, 1, 12], [1, 0, 0]);
    combat(w, 0.1);
    expect(w.trees[0].fallen).toEqual({ x: 1, z: 0 });
    shoot(w, [0, 1, 0], [0, 0, 1]);
    combat(w, 0.1);
    expect(w.trees[0].fallen).toEqual({ x: 1, z: 0 });
  });

  it.each([
    ['through the canopy', 1, 3, true],
    ['under the canopy beside the trunk', 1, 1, false],
    ['wide of the canopy', 1.3, 3, false],
    ['over the top', 0, 5.2, false],
  ] as const)('a shell %s', async (_name, x, y, falls) => {
    const w = await planted();
    shoot(w, [x, y, 0], [0, 0, 1]);
    combat(w, 0.1);
    expect(w.trees[0].fallen !== null).toBe(falls);
  });

  it('a tree behind the stone that stops the shell stands', async () => {
    const w = await createWorld();
    w.addStone({ x: 0, z: 10, r: 0.6, h: 2 });
    w.addTree(tree);
    // The first move is 5 m long: from in front of the stone to past the tree.
    shoot(w, [0, 1, 8], [0, 0, 1]);
    combat(w, 0.1);
    expect(w.trees[0].fallen).toBeNull();
  });

  it('a tree in front of the stone that stops the shell falls', async () => {
    const w = await planted();
    w.addStone({ x: 0, z: 14, r: 0.6, h: 2 });
    shoot(w, [0, 1, 11], [0, 0, 1]);
    combat(w, 0.1);
    expect(w.trees[0].fallen).not.toBeNull();
    expect(w.shells).toEqual([]);
  });

  it('a tree behind the tank that the shell hits stands', async () => {
    const w = await createWorld();
    w.spawnOnGround(scoutPreset(), [0, 0, 8], 'enemy', Math.PI);
    run(w, 2);
    w.addTree(tree);
    shoot(w, [0, 1, 0], [0, 0, 1]);
    combat(w, 0.1);
    expect(w.shells).toEqual([]);
    expect(w.trees[0].fallen).toBeNull();
  });
});
