// Noise: how far a tank's engine and guns can be heard. Pure, no randomness.
import { MUFFLER_SPECS } from './camo';
import { computeStats } from './design';
import type { Stats } from './design';
import type { Design } from './types';

/** How far (m) a noise of 1 carries: a 200 kW engine flat out. */
export const HEAR_RANGE = 300;
/** Engine noise while sneaking, and the share of noise skirts muffle. */
export const SNEAK_NOISE = 0.3;
export const SKIRTS_NOISE_CUT = 0.4;
/** How far (m) a shot carries, per gun kind; x SILENCER_FACTOR with a silencer. */
export const SHOT_NOISE = { cannon: 700, mg: 250 } as const;
export const SILENCER_FACTOR = 0.3;
/** The loudest engine noise: base 0.4 + 0.6 at 200 kW, flat out, no gear. */
export const LOUDEST = 1;
/** `noiseLabel` thresholds, as shares of LOUDEST: below QUIET_BELOW is Quiet, from LOUD_FROM up is Loud. */
export const QUIET_BELOW = 0.25 * LOUDEST;
export const LOUD_FROM = 0.6 * LOUDEST;

/**
 * Engine noise: base (power) x load (0.25 standing, 1 flat out) x muffler x skirts x sneak.
 * `stats.power` is the muffler-reduced power from `computeStats`. A dead engine is silent.
 */
export function engineNoise(
  design: Design,
  stats: Pick<Stats, 'power' | 'topSpeed'> | undefined,
  speed: number,
  opts: { sneak?: boolean; engineAlive?: boolean } = {},
): number {
  if (opts.engineAlive === false) return 0;
  const { power, topSpeed } = stats ?? computeStats(design);
  const base = 0.4 + 0.6 * Math.min(1, Math.max(0, power) / 200);
  const frac = topSpeed > 0 ? Math.min(1, Math.abs(speed) / topSpeed) : 0;
  const muffler = MUFFLER_SPECS[design.muffler ?? 'none'].noise;
  const skirts = design.skirts ? 1 - SKIRTS_NOISE_CUT : 1;
  const sneak = opts.sneak ? SNEAK_NOISE : 1;
  return Math.max(0, base * (0.25 + 0.75 * frac) * muffler * skirts * sneak);
}

/** Metres at which an engine noise can be heard. */
export const hearRange = (noise: number): number => HEAR_RANGE * Math.max(0, noise);

/** Metres at which a shot from this tank can be heard. */
export const shotNoiseRange = (design: Design, gunKind: 'cannon' | 'mg'): number =>
  SHOT_NOISE[gunKind] * (design.silencer ? SILENCER_FACTOR : 1);

export type NoiseLabel = 'Quiet' | 'Normal' | 'Loud';

export const noiseLabel = (noise: number): NoiseLabel => (noise < QUIET_BELOW ? 'Quiet' : noise < LOUD_FROM ? 'Normal' : 'Loud');
