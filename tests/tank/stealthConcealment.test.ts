import { describe, expect, it } from 'vitest';
import { MUD_ID } from '../../src/tank/camo';
import { concealment, CONCEALMENT, type ConcealmentScene, type ConcealmentTarget } from '../../src/tank/concealment';
import { groundColor, hexOfLinear } from '../../src/tank/groundColor';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import { Terrain } from '../../src/tank/terrain';
import type { Design, V3 } from '../../src/tank/types';

const terrain = new Terrain();
const HERE: V3 = [0, 0.6, 0];
const GROUND = hexOfLinear(groundColor(terrain, 0, 0));
const EYE: V3 = [0, 2.6, -200];
const open: ConcealmentScene = { terrain, bushes: [], trees: [] };

const target = (design: Design, over: Partial<ConcealmentTarget> = {}): ConcealmentTarget => ({
  design,
  pos: HERE,
  motion: 0,
  revealed: false,
  foliage: design.foliage,
  nets: design.nets,
  ...over,
});
const painted = (colors: number[]): Design => ({ ...scoutPreset(), paint: { pattern: 'solid', colors, scale: 1 } });
const adaptive = (): Design => ({ ...casematePreset(), paint: { pattern: 'adaptive', colors: [0x335522, 0x554433, 0x223311], scale: 1 } });
const of = (t: ConcealmentTarget, eye: V3 | null = EYE, heightAt?: (x: number, z: number) => number) => concealment(t, eye, open, heightAt);

describe('stealth concealment inputs', () => {
  it('a design with no gear gives the numbers it always did', () => {
    const c = of(target(scoutPreset()));
    expect(c.paint).toBeCloseTo(0.0578632, 6);
    expect(c.hullDown).toBe(0);
    expect(c.still).toBe(1);
    // Optional inputs left out or set to nothing change nothing.
    expect(of(target(scoutPreset(), { sneak: false, stillFor: 0, knocked: [] }))).toEqual(c);
  });

  it('mud raises the paint score by the 0.3 rule and is gone when knocked', () => {
    const plain = of(target(painted([GROUND]))).paint;
    const d = { ...painted([GROUND]), mud: true };
    expect(of(target(d)).paint).toBeCloseTo(1 - (1 - plain) * 0.7, 6);
    expect(of(target(d, { knocked: [MUD_ID] })).paint).toBe(plain);
    expect(of(target(d)).factor).toBeLessThan(of(target(painted([GROUND]))).factor);
  });

  it('adaptive paint ramps over 4 s still', () => {
    const d = adaptive();
    const at = (s: number): number => of(target(d, { stillFor: s })).paint;
    expect(at(0)).toBe(0);
    expect(at(2)).toBeCloseTo(0.25, 6);
    expect(at(4)).toBeCloseTo(CONCEALMENT.ADAPT_MATCH ** 2, 6);
    expect(at(10)).toBe(at(4));
    expect(of(target(d)).paint).toBe(0);
  });

  it('hull-down is 0 on flat ground and grows behind a ridge', () => {
    const t = target(scoutPreset());
    expect(of(t, EYE, () => 0).hullDown).toBe(0);
    expect(of(t, null, () => 5).hullDown).toBe(0);
    // Ground rising toward the observer (at -z): 3 m ahead is higher than under the tank.
    const slope = (_x: number, z: number): number => Math.max(0, -z) * 0.2;
    const low = of(t, EYE, slope).hullDown;
    const ridge = of(t, EYE, (_x, z) => (z < -1 ? 10 : 0));
    expect(low).toBeGreaterThan(0);
    expect(low).toBeLessThan(1);
    expect(ridge.hullDown).toBe(1);
    expect(ridge.factor).toBeLessThan(of(t, EYE, () => 0).factor);
  });

  it('sneak keeps 60 percent of standing still', () => {
    const moving = target(scoutPreset(), { motion: 5 });
    expect(of(moving).still).toBe(0);
    expect(of({ ...moving, sneak: true }).still).toBeCloseTo(0.6, 6);
    const still = target(scoutPreset());
    expect(of({ ...still, sneak: true }).still).toBe(1);
  });
});
