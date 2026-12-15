import { describe, expect, it } from 'vitest';
import { cameraFloor, chasePosition, cursorPoint, impactPoint, pickPoint, rangeText, sightMark } from '../../src/ui/fight';
import { shellDrop } from '../../src/tank/ballistics';
import type { HitEvent } from '../../src/sim/combat';
import { createWorld } from '../../src/sim/world';
import { gunSpec } from '../../src/tank/parts';
import { scoutPreset } from '../../src/tank/presets';
import { mulberry32 } from '../helpers/harness2';
import { DT, run } from '../helpers/simRun';
import type { Cover } from '../../src/sim/combat';
import { Terrain } from '../../src/tank/terrain';
import type { V3 } from '../../src/tank/types';

const cover = (c: Partial<Cover> = {}): Cover => ({ terrain: new Terrain(), stones: [], obstacles: [], ...c });
/** A round hill at (0, 20), 3 m high. */
const hill = new Terrain((x, z) => Math.max(0, 3 - Math.hypot(x, z - 20) / 4));
const unit = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

describe('pickPoint', () => {
  it('lands on a hill, not on the y = 0 plane behind it', () => {
    const p = pickPoint([0, 6, 0], unit(0, -4, 20), [], cover({ terrain: hill }));
    expect(p[1]).toBeGreaterThan(1);
    expect(p[1]).toBeCloseTo(hill.heightAt(p[0], p[2]), 5);
    expect(p[2]).toBeLessThan(20);
  });

  it('stops on a stone', () => {
    const p = pickPoint([0, 1, 0], [0, 0, 1], [], cover({ stones: [{ x: 0, z: 10, r: 1.5, h: 2 }] }));
    expect(p[2]).toBeCloseTo(8.5);
    expect(p[1]).toBeCloseTo(1);
  });

  it('stops on a box obstacle', () => {
    const wall = { center: [0, 1, 12] as V3, half: [2, 1, 0.5] as V3, yaw: 0, pitch: 0 };
    expect(pickPoint([0, 1, 0], [0, 0, 1], [], cover({ obstacles: [wall] }))[2]).toBeCloseTo(11.5);
  });

  it('gives a far point when nothing is in the way', () => {
    expect(pickPoint([0, 3, 0], [0, 0, 1], [], cover(), 50)).toEqual([0, 3, 50]);
  });
});

describe('cursorPoint', () => {
  // The chase camera's view: behind and above the player's tank, looking forward and a little down.
  const eye: V3 = [0, 6, -10];
  const tank: V3 = [0, 1.3, 0];
  const at = (p: V3): V3 => unit(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);

  it('ignores a stone between the camera and the player tank', () => {
    const stones = [{ x: 0, z: -5, r: 1.5, h: 6 }];
    const dir = at([0, 2, 20]);
    expect(pickPoint(eye, dir, [], cover({ stones }))[2]).toBeLessThan(0);
    const p = cursorPoint(eye, dir, tank, [], cover({ stones }));
    pickPoint(eye, dir, [], cover()).forEach((v, i) => expect(p[i]).toBeCloseTo(v));
    expect(p[2]).toBeGreaterThan(20);
  });

  it('ignores a wall between the camera and the player tank', () => {
    const wall = { center: [0, 3, -4] as V3, half: [2, 3, 0.5] as V3, yaw: 0, pitch: 0 };
    expect(cursorPoint(eye, at([0, 2, 20]), tank, [], cover({ obstacles: [wall] }))[2]).toBeGreaterThan(20);
  });

  it('ignores a stone the ray enters nearer than the tank and leaves farther away', () => {
    const stones = [{ x: 2, z: 0, r: 2.5, h: 4 }];
    expect(cursorPoint(eye, at([0, 0, 10]), tank, [], cover({ stones }))[2]).toBeCloseTo(10);
  });

  it('never aims back at ground behind the tank', () => {
    const p = cursorPoint(eye, at([0, 0, -5]), tank, [], cover());
    expect(p[2]).toBeGreaterThan(0);
  });

  it('keeps the aim forward when the cursor crosses the rear deck', () => {
    for (const z of [-0.4, 0, 0.4]) {
      expect(cursorPoint(eye, at([0, 0, z]), tank, [], cover())[2]).toBeGreaterThan(1);
    }
  });

  it('ignores a crest behind the tank that hides the ground beyond', () => {
    const ridge = new Terrain((_x, z) => (z === -10 ? 8 : 0));
    expect(ridge.raycastGround([0, 1.3, 0], [0, 1.3, -20])).not.toBeNull(); // there is a crest behind the tank
    const p = cursorPoint(eye, at([0, 0, 10]), tank, [], cover({ terrain: ridge }));
    expect(p[2]).toBeCloseTo(10);
  });

  it('still picks ground, stones and walls beyond the tank', () => {
    expect(cursorPoint(eye, at([0, 0, 20]), tank, [], cover())[2]).toBeCloseTo(20);
    const stones = [{ x: 0, z: 10, r: 1.5, h: 4 }];
    expect(cursorPoint(eye, at([0, 1, 10]), tank, [], cover({ stones }))[2]).toBeCloseTo(8.5);
  });

  it('leaves a ray from a muzzle stopping at near cover', () => {
    const stones = [{ x: 0, z: 2, r: 1, h: 3 }];
    expect(pickPoint([0, 1.5, 0], [0, 0, 1], [], cover({ stones }))[2]).toBeCloseTo(1);
  });
});

describe('impactPoint', () => {
  const stone = { x: 0, z: 400, r: 1.5, h: 6 };

  it('follows the drop of the shell out to long range', () => {
    const p = impactPoint([0, 3, 0], [0, 0, 1], 400, [], cover({ stones: [stone] }));
    expect(p[2]).toBeCloseTo(398.5, 1);
    expect(p[1]).toBeCloseTo(3 - shellDrop(398.5, 400), 2);
  });

  it('lands on the ground where a level shot comes down to it', () => {
    // 0.3 m of drop at 400 m/s: after sqrt(2 * 0.3) s, 310 m out.
    const p = impactPoint([0, 0.3, 0], [0, 0, 1], 400, [], cover());
    // The shell comes down at a grazing angle, so a millimetre of height is most of a metre of range.
    expect(Math.abs(p[2] - 400 * Math.sqrt(0.6))).toBeLessThan(1);
    expect(p[1]).toBeCloseTo(0, 2);
  });
});

describe('chase camera', () => {
  it('sits behind and above the tank on flat ground', () => {
    const p = chasePosition([0, 1, 0], 0, cover());
    expect(p[0]).toBeCloseTo(0);
    expect(p[1]).toBeCloseTo(1 + 1.3 + 4.5);
    expect(p[2]).toBeCloseTo(-10);
  });

  it('rises until the ground behind the tank no longer hides it', () => {
    const ridge = new Terrain((_x, z) => (z === -10 ? 7 : 0));
    const p = chasePosition([0, 1, 0], 0, cover({ terrain: ridge }));
    expect(p[1]).toBeGreaterThanOrEqual(ridge.heightAt(p[0], p[2]) + 1);
    expect(ridge.raycastGround([0, 2.3, 0], p)).toBeNull();
  });

  it('keeps at least a metre above the ground, stones and walls', () => {
    const high = new Terrain(() => 4);
    expect(cameraFloor(cover({ terrain: high }), 3, 3)).toBeCloseTo(5);
    const stones = [{ x: 0, z: 0, r: 1.5, h: 2 }];
    expect(cameraFloor(cover({ stones }), 0.5, 0)).toBeGreaterThan(2);
    expect(cameraFloor(cover({ stones }), 5, 0)).toBeCloseTo(1);
    const obstacles = [{ center: [0, 1, 0] as V3, half: [2, 1, 0.5] as V3, yaw: 0, pitch: 0 }];
    expect(cameraFloor(cover({ obstacles }), 1, 0)).toBeGreaterThan(2);
  });
});

describe('sightMark', () => {
  // A sight a little above and beside its barrel, whose tip is 3 m ahead.
  const eye: V3 = [0.3, 2.4, 0];
  const muzzle = { pos: [0, 2, 3] as V3, dir: [0, 0, 1] as V3 };
  const wall = { center: [0, 1, 400] as V3, half: [5, 3, 0.5] as V3, yaw: 0, pitch: 0 };

  it('marks where the shell lands, below the bore line, ranged from the sight', () => {
    const mark = sightMark(eye, muzzle, 400, [], cover({ obstacles: [wall] }));
    const y = 2 - shellDrop(396.5, 400);
    expect(mark.point[0]).toBeCloseTo(0);
    expect(mark.point[1]).toBeCloseTo(y, 2);
    expect(mark.point[2]).toBeCloseTo(399.5, 1);
    expect(mark.range).toBeCloseTo(Math.hypot(0.3, eye[1] - y, 399.5), 1);
  });

  it('comes down to the ground with a level gun, where the bore line never would', () => {
    const mark = sightMark(eye, muzzle, 400, [], cover());
    // 2 m of drop takes 2 s.
    expect(mark.point[1]).toBeCloseTo(0, 2);
    expect(Math.abs(mark.point[2] - 803)).toBeLessThan(2);
    expect(mark.range).not.toBeNull();
  });

  it('keeps a mark far down the path, without a range, for open sky', () => {
    const mark = sightMark(eye, { pos: muzzle.pos, dir: unit(0, 1, 20) }, 400, [], cover());
    expect(mark.range).toBeNull();
    expect(mark.point[2]).toBeGreaterThan(1000);
  });

  it('reads in whole metres, or dashes when there is nothing to measure', () => {
    expect(rangeText(399.6)).toBe('400 m');
    expect(rangeText(null)).toBe('--- m');
  });
});

describe('sightMark against fired shells', () => {
  /** Lays a scout's gun on `local` of an enemy scout `distance` away, then fires: the aim, the mark and the hit. */
  async function shoot(distance: number, local: V3): Promise<{ aim: V3; mark: V3; hit: V3 }> {
    const w = await createWorld();
    w.rng = mulberry32(5);
    const a = w.spawnOnGround(scoutPreset(), [0, 0, -distance / 2], 'player');
    const b = w.spawnOnGround(scoutPreset(), [0, 0, distance / 2], 'enemy', Math.PI);
    run(w, 2);
    const eye = a.eyes().find((e) => a.design.parts.some((p) => p.id === e.partId && p.kind === 'sight'))!;
    const to = b.toWorld(local);
    // The point the cursor would pick: the surface seen through the sight.
    const aim = pickPoint(eye.pos, unit(to[0] - eye.pos[0], to[1] - eye.pos[1], to[2] - eye.pos[2]), [b], w);
    a.aimAt(aim);
    for (let i = 0; i < 200; i++) w.stepCombat(DT);
    const speed = gunSpec(a.design.turret!.gun).shellSpeed;
    const mark = sightMark(eye.pos, a.muzzle('turret')!, speed, [b], w).point;
    expect(a.fire('turret')).toBe(true);
    const hits: HitEvent[] = [];
    for (let i = 0; i < 180; i++) hits.push(...w.stepCombat(DT));
    w.rapier.free();
    expect(hits).toHaveLength(1);
    return { aim, mark, hit: hits[0].point };
  }
  const apart = (p: V3, q: V3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

  // 0.23 m of drop at 300 m and 0.52 m at 450 m, which the bore line leaves out.
  it.each([300, 450])('marks the aim point and the hit at %i m with the gun laid', async (distance) => {
    const { aim, mark, hit } = await shoot(distance, [0, 0.5, 0]);
    expect(apart(mark, hit)).toBeLessThan(0.1);
    expect(apart(mark, aim)).toBeLessThan(0.1);
  });
});
