import { describe, expect, it } from 'vitest';
import { concealment, CONCEALMENT, type ConcealmentScene, type ConcealmentTarget, type Cover } from '../../src/tank/concealment';
import { groundColor, hexOfLinear } from '../../src/tank/groundColor';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { Terrain } from '../../src/tank/terrain';
import type { Design, Foliage, Paint, V3 } from '../../src/tank/types';

const terrain = new Terrain();
/** A spot of the flat ground, and the colour there. */
const HERE: V3 = [0, 0.6, 0];
const GROUND = hexOfLinear(groundColor(terrain, 0, 0));
const EYE: V3 = [0, 2.6, -200];
const open: ConcealmentScene = { terrain, bushes: [], trees: [] };

const painted = (colors: number[], pattern: Paint['pattern'] = 'solid', base: Design = scoutPreset()): Design => ({
  ...base,
  paint: { pattern, colors, scale: 1 },
});
const bunches = (n: number, scale = 1): Foliage[] =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, kind: 'foliage', scale, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } }));

const target = (design: Design, over: Partial<ConcealmentTarget> = {}): ConcealmentTarget => ({
  design,
  pos: HERE,
  motion: 0,
  revealed: false,
  foliage: design.foliage,
  nets: design.nets,
  ...over,
});
const of = (t: ConcealmentTarget, scene = open, eye: V3 | null = EYE) => concealment(t, eye, scene);

/** The best a tank can do without vegetation: low, still, matching paint, nets and foliage. */
const hidden = (): Design => ({ ...painted([GROUND, GROUND + 0x020202], 'blotches', casematePreset()), foliage: bunches(12), nets: 'hull' });

describe('paint', () => {
  const paint = (d: Design): number => of(target(d)).paint;

  it('scores the match to the ground there', () => {
    expect(paint(painted([GROUND]))).toBeGreaterThan(0.7 * CONCEALMENT.SOLID);
    expect(paint(painted([GROUND]))).toBeLessThanOrEqual(CONCEALMENT.SOLID);
    expect(paint(painted([0x222222]))).toBe(0);
    expect(paint(painted([0xffffff]))).toBe(0);
    const plain = paint(scoutPreset());
    expect(plain).toBeGreaterThanOrEqual(0);
    expect(plain).toBeLessThan(paint(painted([GROUND])));
  });

  it('rewards a pattern that breaks up the outline, in colours that fit', () => {
    expect(paint(painted([GROUND, GROUND + 0x020202], 'splinter'))).toBeGreaterThan(paint(painted([GROUND])));
    expect(paint(painted([GROUND, 0xffffff], 'splinter'))).toBeLessThan(paint(painted([GROUND])));
    expect(paint(painted([0x222222, 0xffffff], 'stripes'))).toBe(0);
    // A solid paint shows only its first colour.
    expect(paint(painted([0x222222, GROUND]))).toBe(0);
  });

  it('is judged against the ground behind the tank as the observer sees it, too', () => {
    // Level ground coloured differently by height, so that a raised strip beyond the tank counts.
    const ridge = new Terrain((_x, z) => (z === 10 ? 12 : 0));
    const behind = concealment(target(painted([GROUND])), EYE, { ...open, terrain: ridge }).paint;
    const front = concealment(target(painted([GROUND])), [0, 2.6, 200], { ...open, terrain: ridge }).paint;
    expect(behind).not.toBeCloseTo(front, 3);
  });
});

describe('stillness', () => {
  it('counts a still tank and not a moving one', () => {
    expect(of(target(scoutPreset())).still).toBe(1);
    expect(of(target(scoutPreset(), { motion: 5 })).still).toBe(0);
    const creeping = of(target(scoutPreset(), { motion: 0.9 })).still;
    expect(creeping).toBeGreaterThan(0);
    expect(creeping).toBeLessThan(1);
  });

  it('gives away much of what paint, cover and bushes hide, but not a small size', () => {
    const scene = { ...open, bushes: [{ x: 0, z: -4, r: 1.5, h: 2 }] };
    const still = of(target(hidden()), scene);
    const moving = of(target(hidden(), { motion: 5 }), scene);
    expect(moving.factor).toBeGreaterThan(still.factor + 0.25);
    expect(moving.size).toBe(still.size);
  });
});

describe('size', () => {
  it('favours a low or small tank over a tall one', () => {
    const size = (d: Design): number => of(target(d)).size;
    expect(size(scoutPreset())).toBeGreaterThan(size(leePreset()));
    expect(size(casematePreset())).toBeGreaterThan(size(leePreset()));
    for (const d of [scoutPreset(), casematePreset(), leePreset()]) {
      expect(size(d)).toBeGreaterThanOrEqual(0);
      expect(size(d)).toBeLessThanOrEqual(1);
    }
  });
});

describe('foliage and nets', () => {
  const cover = (c: Partial<Cover>): number => of(target(scoutPreset(), c)).cover;

  it('hide more the more there is', () => {
    expect(cover({})).toBe(0);
    expect(cover({ foliage: bunches(4) })).toBeGreaterThan(0);
    expect(cover({ foliage: bunches(8) })).toBeGreaterThan(cover({ foliage: bunches(4) }));
    expect(cover({ foliage: bunches(4, 1.5) })).toBeGreaterThan(cover({ foliage: bunches(4, 0.6) }));
    expect(cover({ nets: 'hull' })).toBeGreaterThan(cover({ nets: 'turret' }));
    expect(cover({ nets: 'both' })).toBeGreaterThan(cover({ nets: 'hull' }));
    expect(cover({ nets: 'both', foliage: bunches(12, 1.6) })).toBe(1);
  });
});

describe('vegetation', () => {
  const veg = (bushes: { x: number; z: number; r: number; h: number }[], trees: { x: number; z: number; r: number; h: number }[] = [], eye: V3 = EYE): number =>
    concealment(target(scoutPreset()), eye, { terrain, bushes, trees: trees.map((t) => ({ ...t, fallen: null })) }).vegetation;
  const bush = (x: number, z: number) => ({ x, z, r: 1.2, h: 1.6 });
  const tree = (x: number, z: number) => ({ x, z, r: 0.3, h: 5 });

  it('counts bushes and trees between the observer and the tank, near the tank', () => {
    expect(veg([])).toBe(0);
    expect(veg([bush(0, -5)])).toBeGreaterThan(0.4);
    expect(veg([bush(0, -5), bush(1, -8)])).toBeGreaterThan(veg([bush(0, -5)]));
    expect(veg([bush(9, -5)])).toBe(0); // off the line of sight
    expect(veg([bush(0, 8)])).toBe(0); // behind the tank
    expect(veg([bush(0, -60)])).toBe(0); // too far from the tank
    expect(veg([bush(0, -196)])).toBe(0); // in front of the observer
    expect(veg([bush(0, -5)], [], [0, 2.6, 200])).toBe(0); // seen from the other side
  });

  it('needs a clump of trees: one hides little', () => {
    const one = veg([], [tree(0, -6)]);
    expect(one).toBeGreaterThan(0);
    expect(one).toBeLessThan(0.4);
    expect(veg([], [tree(0, -6), tree(0.8, -10), tree(-0.8, -14), tree(0.3, -18)])).toBe(1);
  });

  it('ignores felled trees and bushes the observer looks over', () => {
    const fallen = { x: 0, z: -6, r: 0.3, h: 5, fallen: { x: 1, z: 0 } };
    expect(concealment(target(scoutPreset()), EYE, { terrain, bushes: [], trees: [fallen] }).vegetation).toBe(0);
    expect(veg([bush(0, -5)], [], [0, 80, -40])).toBe(0);
  });

  it('without an observer, tells how screened the tank is all round', () => {
    const at = (bushes: ReturnType<typeof bush>[]): number => concealment(target(scoutPreset()), null, { ...open, bushes }).vegetation;
    expect(at([])).toBe(0);
    const one = at([bush(0, -5)]);
    expect(one).toBeGreaterThan(0);
    expect(one).toBeLessThan(veg([bush(0, -5)]));
    const ring = Array.from({ length: 16 }, (_, i) => bush(5 * Math.sin((i * Math.PI) / 8), 5 * Math.cos((i * Math.PI) / 8)));
    expect(at(ring)).toBeGreaterThan(0.7);
  });
});

describe('the factor on view range', () => {
  const clump = { ...open, bushes: [-4, -7, -10].map((z) => ({ x: 0, z, r: 1.5, h: 2 })) };

  it('is near 1 for a plain tank moving on open ground', () => {
    for (const d of [scoutPreset(), casematePreset(), leePreset()]) {
      expect(of(target(d, { motion: 5 })).factor).toBeGreaterThan(0.88);
    }
  });

  it('leaves a plain still tank in the open at its full distance, so that it can still be found', () => {
    for (let x = -200; x <= 200; x += 40) {
      for (const d of [scoutPreset(), casematePreset(), leePreset(), painted([GROUND])]) {
        expect(of(target(d, { pos: [x, 0.6, x / 2] })).factor).toBeGreaterThan(0.97);
      }
    }
  });

  it('takes a fair part off for any one kind of deliberate camouflage', () => {
    const pattern = painted([GROUND, GROUND + 0x020202], 'blotches');
    const netted = { ...painted([GROUND]), nets: 'both' as const };
    for (const d of [pattern, netted]) {
      expect(of(target(d)).factor).toBeLessThan(0.85);
      expect(of(target(d)).factor).toBeGreaterThan(0.65);
    }
    expect(of(target(scoutPreset()), clump).factor).toBeLessThan(0.8);
  });

  it('is about a half for a well camouflaged still tank, and never lower', () => {
    expect(of(target(hidden())).factor).toBeLessThan(0.56);
    const best = of(target(hidden()), clump);
    expect(best.factor).toBe(CONCEALMENT.FLOOR);
    expect(best.amount).toBe(1);
    expect(CONCEALMENT.FLOOR).toBe(0.5);
  });

  it('is the product of what each part leaves', () => {
    const c = of(target(hidden(), { nets: 'none', foliage: [] }));
    const w = CONCEALMENT.WEIGHT;
    const product = (1 - w.paint * c.paint) * (1 - w.still * c.still) * (1 - w.size * c.size) * (1 - w.cover * c.cover) * (1 - w.vegetation * c.vegetation);
    expect(c.factor).toBeCloseTo(Math.min(1, Math.max(CONCEALMENT.FLOOR, product / CONCEALMENT.ORDINARY)), 10);
    expect(c.amount).toBeCloseTo((1 - c.factor) / (1 - CONCEALMENT.FLOOR), 10);
  });

  it('is 1 for a tank that has just fired', () => {
    const c = of(target(hidden(), { revealed: true }), clump);
    expect(c).toMatchObject({ factor: 1, amount: 0, revealed: true });
  });
});
