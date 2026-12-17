import { describe, expect, it } from 'vitest';
import { MUFFLER_SPECS } from '../../src/tank/camo';
import { computeStats } from '../../src/tank/design';
import {
  HEAR_RANGE,
  SHOT_NOISE,
  engineNoise,
  hearRange,
  noiseLabel,
  shotNoiseRange,
} from '../../src/tank/noise';
import { scoutPreset } from '../../src/tank/presets';
import type { Design } from '../../src/tank/types';

const plain = (): Design => scoutPreset();
const top = (d: Design) => computeStats(d).topSpeed;
const base = (d: Design) => 0.4 + 0.6 * Math.min(1, computeStats(d).power / 200);

describe('noise model', () => {
  it('a standing Scout is heard at the formula range (about 70 m) and flat out at about 280 m', () => {
    const d = plain();
    const s = computeStats(d);
    const idle = hearRange(engineNoise(d, s, 0));
    const flat = hearRange(engineNoise(d, s, s.topSpeed));
    expect(Math.abs(idle - HEAR_RANGE * base(d) * 0.25)).toBeLessThan(1);
    expect(Math.abs(flat - HEAR_RANGE * base(d))).toBeLessThan(1);
    expect(idle).toBeGreaterThan(60); expect(idle).toBeLessThan(80); // measured about 70 m (the plan said about 50)
    expect(flat).toBeGreaterThan(270); expect(flat).toBeLessThan(290); // measured about 280 m (the plan said about 210)
  });

  it('muffler and quiet engine scale noise by 0.6 and 0.35', () => {
    const d = plain();
    const s = computeStats(d);
    const n0 = engineNoise(d, s, 0);
    for (const m of ['muffler', 'quiet'] as const) {
      const dm = { ...d, muffler: m };
      const sm = computeStats(dm);
      const b = 0.4 + 0.6 * Math.min(1, sm.power / 200);
      expect(engineNoise(dm, sm, 0)).toBeCloseTo(b * 0.25 * MUFFLER_SPECS[m].noise, 10);
    }
    expect(MUFFLER_SPECS.muffler.noise).toBe(0.6);
    expect(MUFFLER_SPECS.quiet.noise).toBe(0.35);
    expect(n0).toBeGreaterThan(0);
  });

  it('skirts cut noise by 40 percent', () => {
    const d = plain();
    const s = { power: computeStats(d).power, topSpeed: top(d) };
    const a = engineNoise(d, s, 3);
    const b = engineNoise({ ...d, skirts: true }, s, 3);
    expect(b / a).toBeCloseTo(0.6, 10);
  });

  it('sneak multiplies by 0.3', () => {
    const d = plain();
    const a = engineNoise(d, undefined, 4);
    expect(engineNoise(d, undefined, 4, { sneak: true }) / a).toBeCloseTo(0.3, 10);
  });

  it('a dead engine is silent', () => {
    const d = plain();
    expect(engineNoise(d, undefined, top(d), { engineAlive: false })).toBe(0);
    expect(engineNoise(d, undefined, top(d), { engineAlive: true })).toBeGreaterThan(0);
  });

  it('silencer cuts shot range to 30 percent', () => {
    const d = plain();
    expect(shotNoiseRange(d, 'cannon')).toBe(SHOT_NOISE.cannon);
    expect(shotNoiseRange(d, 'mg')).toBe(250);
    expect(shotNoiseRange({ ...d, silencer: true }, 'cannon')).toBeCloseTo(210, 10);
    expect(shotNoiseRange({ ...d, silencer: true }, 'mg')).toBeCloseTo(75, 10);
  });

  it('noiseLabel boundaries', () => {
    expect(noiseLabel(0)).toBe('Quiet');
    expect(noiseLabel(0.2499)).toBe('Quiet');
    expect(noiseLabel(0.25)).toBe('Normal');
    expect(noiseLabel(0.5999)).toBe('Normal');
    expect(noiseLabel(0.6)).toBe('Loud');
    expect(noiseLabel(1)).toBe('Loud');
  });

  it('no gear and no sneak equals the plain formula', () => {
    const d = plain();
    const s = computeStats(d);
    for (const v of [0, 2, s.topSpeed / 2, s.topSpeed, s.topSpeed * 2]) {
      const expected = base(d) * (0.25 + 0.75 * Math.min(1, v / s.topSpeed));
      expect(engineNoise(d, s, v)).toBeCloseTo(expected, 10);
      expect(engineNoise(d, undefined, v)).toBeCloseTo(expected, 10);
    }
  });

  it('negative speed counts as speed', () => {
    const d = plain();
    expect(engineNoise(d, undefined, -5)).toBe(engineNoise(d, undefined, 5));
  });

  it('noise is never negative or NaN for zero topSpeed', () => {
    const d = plain();
    const n = engineNoise(d, { power: 100, topSpeed: 0 }, 5);
    expect(Number.isNaN(n)).toBe(false);
    expect(n).toBeCloseTo((0.4 + 0.3) * 0.25, 10);
    expect(hearRange(-1)).toBe(0);
    expect(engineNoise(d, { power: -50, topSpeed: 0 }, 0)).toBeGreaterThanOrEqual(0);
  });
});
