import { describe, it, expect } from 'vitest';
import { createWorld, SimWorld } from '../src/sim/world';
import type { HitEvent } from '../src/sim/combat';
import { makeStarterDesign } from '../src/logic/design';

const DT = 1 / 60;

function tick(w: SimWorld, secs: number, hits: HitEvent[] = []): HitEvent[] {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    w.step(DT);
    hits.push(...w.stepCombat(DT));
  }
  return hits;
}

describe('static obstacles', () => {
  it('a box wall stops a shell; without the wall the shell hits', async () => {
    for (const wall of [false, true]) {
      const w = await createWorld();
      const a = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');
      const b = w.spawnTank(makeStarterDesign(), [0, 0.5, 15], 'enemy');
      const hp0 = { ...b.state.hp };
      if (wall) w.addStaticBox([1, 2, 9], [4, 2, 0.25]);
      tick(w, 1);
      expect(a.fire()).toBe(true);
      const hits = tick(w, 1.5);
      expect(hits.length).toBe(wall ? 0 : 1);
      expect(w.shells).toHaveLength(0);
      if (wall) expect(b.state.hp).toEqual(hp0);
    }
  });

  it('a ramp does not block shells', async () => {
    const w = await createWorld();
    const a = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');
    w.spawnTank(makeStarterDesign(), [0, 0.5, 15], 'enemy');
    w.addStaticBox([1, 0.2, 9], [4, 0.1, 2], 0, (12 * Math.PI) / 180);
    tick(w, 1);
    a.fire();
    expect(tick(w, 1.5).length).toBe(1);
  });

  it('a tank drives up a gentle ramp at full throttle without NaN or getting stuck', async () => {
    const w = await createWorld();
    const t = w.spawnTank(makeStarterDesign(), [0, 0.5, 0], 'player');
    const pitch = (12 * Math.PI) / 180;
    // Slab rising toward +z; the low end of the top surface is roughly at ground level.
    w.addStaticBox([1, 0.85, 8], [4, 0.25, 5], 0, pitch);
    t.setInput({ throttle: 1, steer: 0 });
    let maxY = 0;
    for (let i = 0; i < 8 * 60; i++) {
      w.step(DT);
      const p = t.pose();
      expect(p.pos.every(Number.isFinite)).toBe(true);
      maxY = Math.max(maxY, p.pos[1]);
    }
    expect(maxY).toBeGreaterThan(1.2);
    expect(t.pose().pos[2]).toBeGreaterThan(8);
  });
});
