// The colour of the ground, shared by the renderer (which draws it) and the sim (which judges how well
// a tank's paint matches it). Colours are linear RGB, as the renderer computes with them. Pure.
import type { Terrain } from './terrain';

export type RGB = [number, number, number];

const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** A 0xrrggbb colour in linear RGB. */
export const linearOfHex = (hex: number): RGB => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((c) => toLinear(c / 255)) as RGB;

/** The nearest 0xrrggbb colour. */
export const hexOfLinear = (c: RGB): number =>
  c.reduce((hex, v) => hex * 256 + Math.round(toSrgb(Math.max(0, Math.min(1, v))) * 255), 0);

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const smooth = (lo: number, hi: number, v: number): number => {
  const t = clamp01((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

/** Smooth 0..1 value noise with features about one unit across. */
export function noise(x: number, z: number): number {
  const hash = (i: number, j: number): number => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const u = smooth(0, 1, x - ix);
  const v = smooth(0, 1, z - iz);
  return lerp(lerp(hash(ix, iz), hash(ix + 1, iz), u), lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), u), v);
}

const GROUND = {
  grassDeep: linearOfHex(0x557f31),
  grass: linearOfHex(0x78a03f),
  grassDry: linearOfHex(0xa3a84e),
  crest: linearOfHex(0xb5a562),
  earth: linearOfHex(0x8d744b),
};

/** How steep the ground is at (x, z), and its rise along x and z. */
function slope(t: Terrain, x: number, z: number): { dx: number; dz: number; steep: number } {
  const dx = (t.heightAt(x + 1, z) - t.heightAt(x - 1, z)) / 2;
  const dz = (t.heightAt(x, z + 1) - t.heightAt(x, z - 1)) / 2;
  return { dx, dz, steep: Math.hypot(dx, dz) };
}

/** Bare earth 0..1: slopes and a few patches. */
export function bareness(t: Terrain, x: number, z: number): number {
  return clamp01(smooth(0.12, 0.3, slope(t, x, z).steep) * 0.6 + smooth(0.68, 0.86, noise(x / 28 + 31, z / 28 + 17)) * 0.8);
}

/**
 * The ground colour at (x, z). The slopes are gentle, so relief is exaggerated here: slopes facing the
 * sun are lighter, those facing away darker, hill tops dry out and valleys are lush. Features are no
 * finer than the 10 m between terrain vertices can show.
 */
export function groundColor(t: Terrain, x: number, z: number): RGB {
  const y = t.heightAt(x, z);
  const { dx, dz } = slope(t, x, z);
  let out: RGB = [...GROUND.grassDeep];
  const toward = (c: RGB, k: number): void => {
    out = [lerp(out[0], c[0], k), lerp(out[1], c[1], k), lerp(out[2], c[2], k)];
  };
  toward(GROUND.grass, smooth(0.25, 0.75, noise(x / 48, z / 48) * 0.65 + noise(x / 26, z / 26) * 0.35));
  toward(GROUND.grassDry, smooth(0.52, 0.8, noise(x / 95 + 5, z / 95 + 9)) * 0.75);
  toward(GROUND.crest, smooth(3, 13, y) * 0.75);
  toward(GROUND.grassDeep, smooth(1, 7, -y) * 0.6);
  toward(GROUND.earth, bareness(t, x, z));
  // The sun stands toward +x, -z (see the renderer's lights), so ground rising away from it catches light.
  const lit = Math.max(0.6, Math.min(1.35, 1 + (-dx * 0.85 + dz * 0.5) * 1.8 + (noise(x / 11, z / 11) - 0.5) * 0.14));
  return [out[0] * lit, out[1] * lit, out[2] * lit];
}
