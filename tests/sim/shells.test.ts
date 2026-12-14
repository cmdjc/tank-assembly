import { describe, expect, it } from 'vitest';
import type { HitEvent, Shell } from '../../src/sim/combat';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { LEVELS } from '../../src/tank/levels';
import { scoutPreset } from '../../src/tank/presets';
import { Terrain } from '../../src/tank/terrain';
import type { V3 } from '../../src/tank/types';
import { DT, run } from '../helpers/simRun';

const SPEED = 300;

/** A player shell from `from` toward `to`. */
function shoot(w: SimWorld, from: V3, to: V3): Shell {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const k = SPEED / Math.hypot(d[0], d[1], d[2]);
  const s: Shell = {
    pos: [...from],
    vel: [d[0] * k, d[1] * k, d[2] * k],
    owner: 'gunner',
    team: 'player',
    penetration: 100,
    damage: 50,
    caliber: 50,
    age: 0,
  };
  w.shells.push(s);
  return s;
}

/** Steps combat until `secs` have passed; returns the hits. */
function combat(w: SimWorld, secs: number): HitEvent[] {
  const out: HitEvent[] = [];
  for (let i = 0; i < Math.round(secs / DT); i++) out.push(...w.stepCombat(DT));
  return out;
}

/** A world with an enemy scout at z, settled. */
async function withTarget(z: number, terrain?: Terrain): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  if (terrain) w.setTerrain(terrain);
  const t = w.spawnOnGround(scoutPreset(), [0, 0, z], 'enemy', Math.PI);
  run(w, 2);
  return { w, t };
}

const stone = { x: 0, z: 20, r: 1.2, h: 2 };
/** A crest 4 m high at z = 20, one grid cell wide each way. */
const crest = () => new Terrain((_x, z) => (z === 20 ? 4 : 0));

describe('shells and stones', () => {
  it('hits the target when nothing is in the way', async () => {
    const { w } = await withTarget(30);
    shoot(w, [0, 1, 0], [0, 1, 30]);
    expect(combat(w, 0.3)).toHaveLength(1);
  });

  it('a stone stops a shell', async () => {
    const { w, t } = await withTarget(30);
    w.addStone(stone);
    const before = structuredClone(t.damage);
    shoot(w, [0, 1, 0], [0, 1, 30]);
    expect(combat(w, 0.3)).toEqual([]);
    expect(w.shells).toEqual([]);
    expect(t.damage).toEqual(before);
  });

  it('a tank in front of a stone is hit', async () => {
    const { w } = await withTarget(15);
    w.addStone(stone);
    shoot(w, [0, 1, 0], [0, 1, 15]);
    expect(combat(w, 0.3)).toHaveLength(1);
  });

  it('a tank just behind a stone, within the same sub-step of the shell, is not damaged', async () => {
    const { w, t } = await withTarget(24);
    w.addStone({ x: 0, z: 20, r: 0.6, h: 2 });
    const before = structuredClone(t.damage);
    // The first move is 5 m long: from in front of the stone to inside the tank.
    shoot(w, [0, 1, 18], [0, 1, 24]);
    expect(combat(w, 0.2)).toEqual([]);
    expect(t.damage).toEqual(before);
  });

  it('flies over and beside a stone', async () => {
    const w = await createWorld();
    w.addStone(stone);
    for (const [from, to] of [
      [[0, 2.1, 0], [0, 2.1, 40]],
      [[1.3, 1, 0], [1.3, 1, 40]],
    ] as [V3, V3][]) {
      shoot(w, from, to);
      combat(w, 0.1);
      expect(w.shells).toHaveLength(1);
      w.shells = [];
    }
  });

  it('stops on top of a stone when plunging onto it', async () => {
    const w = await createWorld();
    w.addStone(stone);
    // Enters the top cap at z = 20 from 1 m above it, well inside the radius.
    shoot(w, [0, 3, 18], [0, 1, 22]);
    combat(w, 0.05);
    expect(w.shells).toEqual([]);
  });
});

describe('shells and terrain', () => {
  it('a crest stops a shell', async () => {
    const { w, t } = await withTarget(30, crest());
    const before = structuredClone(t.damage);
    shoot(w, [0, 1.5, 0], [0, 1.5, 30]);
    expect(combat(w, 0.3)).toEqual([]);
    expect(w.shells).toEqual([]);
    expect(t.damage).toEqual(before);
  });

  it('a tank in front of the crest is hit', async () => {
    const { w } = await withTarget(8, crest());
    shoot(w, [0, 1.2, 0], [0, 1.2, 8]);
    expect(combat(w, 0.3)).toHaveLength(1);
  });

  it('a level 2 hill stops a shell that would pass above flat ground', async () => {
    const w = await createWorld();
    w.loadLevel(LEVELS[1]);
    // The flank of the east ridge starts at x = 155 and climbs several metres.
    shoot(w, [150, 1, 60], [200, 1, 60]);
    combat(w, 0.3);
    expect(w.shells).toEqual([]);
  });

  it('a shell fired from a hill top flies on over lower ground', async () => {
    const w = await createWorld();
    w.setTerrain(crest());
    shoot(w, [0, 5, 20], [0, 5, 60]);
    combat(w, 0.1);
    expect(w.shells).toHaveLength(1);
  });
});
