import { describe, expect, it } from 'vitest';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { CONCEALMENT } from '../../src/tank/concealment';
import { groundColor, hexOfLinear } from '../../src/tank/groundColor';
import { LEVELS } from '../../src/tank/levels';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import { SPOTTING } from '../../src/tank/spotting';
import { Terrain } from '../../src/tank/terrain';
import type { Design } from '../../src/tank/types';

const DT = 1 / 60;
const run = (w: SimWorld, secs: number): void => {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
};

/** A low tank with nets and foliage, painted like the ground at (0, z). */
function hidden(z: number): Design {
  const d = casematePreset();
  const ground = hexOfLinear(groundColor(new Terrain(), 0, z));
  d.paint = { pattern: 'blotches', colors: [ground, ground + 0x020202], scale: 1 };
  d.nets = 'hull';
  d.foliage = Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } }));
  return d;
}

/** A scout with only its driver's viewport (260 m or so) at the origin, and an enemy `d` m ahead. */
async function duel(d: number, them: Design): Promise<{ w: SimWorld; a: SimTank; b: SimTank; range: number }> {
  const w = await createWorld();
  const me = scoutPreset();
  me.parts = me.parts.filter((p) => p.kind === 'driver');
  const a = w.spawnOnGround(me, [0, 0, 0], 'player');
  const b = w.spawnOnGround(them, [0, 0, d], 'enemy', Math.PI);
  return { w, a, b, range: a.eyes()[0].view.range };
}
const looks = (w: SimWorld, a: SimTank, b: SimTank): boolean => {
  w.look(a);
  return w.sees(a, b);
};

describe('concealment in the sim', () => {
  it('shortens the range at which a still, camouflaged tank is seen to about half', async () => {
    const { range } = await duel(100, scoutPreset());
    const near = await duel(0.45 * range, hidden(0.45 * range));
    expect(looks(near.w, near.a, near.b)).toBe(true);
    const far = await duel(0.65 * range, hidden(0.65 * range));
    expect(looks(far.w, far.a, far.b)).toBe(false);
    expect(far.w.concealment(far.b, far.a).factor).toBeLessThan(0.56);
    const plain = await duel(0.65 * range, scoutPreset());
    expect(looks(plain.w, plain.a, plain.b)).toBe(true);
  });

  it('gives a moving tank away again', async () => {
    const { range } = await duel(100, scoutPreset());
    const { w, a, b } = await duel(0.7 * range, hidden(0.7 * range));
    run(w, 1);
    expect(w.sees(a, b)).toBe(false);
    b.setInput({ throttle: 0, steer: 1 });
    run(w, 1.5);
    expect(w.concealment(b, a).still).toBeLessThan(0.5);
    expect(w.sees(a, b)).toBe(true);
    b.setInput({ throttle: 0, steer: 0 });
    run(w, 3);
    expect(w.sees(a, b)).toBe(false);
  });

  it('cancels concealment while a shot gives the tank away', async () => {
    const { range } = await duel(100, scoutPreset());
    const { w, a, b } = await duel(0.7 * range, hidden(0.7 * range));
    run(w, 0.5);
    b.fire('casemate');
    w.shells = [];
    expect(w.concealment(b, a)).toMatchObject({ factor: 1, revealed: true });
    expect(looks(w, a, b)).toBe(true);
    expect(a.wouldSee(b, false)).toBe(true);
    run(w, SPOTTING.REVEAL_SECONDS + 0.5);
    expect(w.sees(a, b)).toBe(false);
    expect(a.wouldSee(b, false)).toBe(false);
  });

  it('is deepened by bushes by the tank, which stop neither tanks, shells nor the line of fire', async () => {
    const { range } = await duel(100, scoutPreset());
    const d = 0.72 * range;
    const { w, a, b } = await duel(d, scoutPreset());
    expect(looks(w, a, b)).toBe(true);
    for (const off of [-4, -6, -8]) w.addBush({ x: 0, z: d + off, r: 1.5, h: 2.2 });
    expect(w.concealment(b, a).vegetation).toBe(1);
    expect(looks(w, a, b)).toBe(false);
    expect(w.blocked([0, 1, 0], [0, 1, d])).toBe(false);
  });

  it('still notices a concealed tank within 8 m', async () => {
    const { w, a, b } = await duel(SPOTTING.NOTICE_RANGE - 0.5, hidden(SPOTTING.NOTICE_RANGE - 0.5));
    a.damage.parts = Object.fromEntries(Object.keys(a.damage.parts).map((k) => [k, 0]));
    expect(looks(w, a, b)).toBe(true);
  });

  it('tells how concealed a tank is with no observer, for the fight screen', async () => {
    const { w, b } = await duel(100, hidden(100));
    const c = w.concealment(b);
    expect(c.amount).toBeGreaterThan(0.7);
    expect(c.amount).toBeLessThanOrEqual(1);
    expect(c.factor).toBeGreaterThanOrEqual(CONCEALMENT.FLOOR);
  });

  it('plants the level’s bushes', async () => {
    const w = await createWorld();
    w.loadLevel(LEVELS[0]);
    expect(w.bushes.length).toBeGreaterThan(100);
  });
});

