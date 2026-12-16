// Component formulas. Starting values; tune freely.
import type { Gun } from './types';

/** Keeps stats finite for any input: non-finite or negative sizes count as 0. */
export const size = (v: number): number => (Number.isFinite(v) ? Math.min(Math.max(v, 0), 1e4) : 0);

export function engineSpec(e: { cylinders: number; bore: number; stroke: number }) {
  const cylinders = size(e.cylinders);
  const bore = size(e.bore);
  const stroke = size(e.stroke);
  const litres = (cylinders * (Math.PI / 4) * bore * bore * stroke) / 1e6;
  const power = 18 * litres; // kW
  return {
    litres,
    power,
    mass: 100 + 25 * litres,
    length: 0.3 + (cylinders / 2) * bore * 1.4e-3,
    radius: 0.12 + stroke * 1.5e-3,
    burn: power * 0.008, // L/s at full throttle (gives presets a 1.5-2.5 km range)
  };
}

export function fuelSpec(f: { length: number; radius: number }) {
  const litres = Math.PI * size(f.radius) ** 2 * size(f.length) * 1000;
  return { litres, mass: 30 + 0.8 * litres };
}

/** A rack's size follows its round count and the largest caliber carried. */
export function ammoSpec(a: { rounds: number }, caliber: number) {
  const rounds = size(a.rounds);
  const c = size(caliber);
  return {
    length: c * 6e-3 + 0.05,
    radius: c * 0.65e-3 * Math.sqrt(rounds) * 1.15,
    mass: rounds * (c / 75) ** 3 * 12,
  };
}

export function gunSpec(g: Gun) {
  const caliber = size(g.caliber);
  const length = size(g.length);
  return {
    penetration: caliber * (0.6 + length / 50), // mm
    damage: caliber,
    reload: 1 + 2 * (caliber / 75) ** 2, // s
    shellSpeed: 300 + 4 * length, // m/s
    mass: 0.0035 * caliber * caliber * length,
    barrel: (caliber * length) / 1000, // m
  };
}

/** The fixed barrel length (calibers) and mantlet (mm) every machine gun is built with. */
/** The bow gun sits on the hull front this far to the left (+x) of the centre line, beside the casemate gun; metres. */
export const BOW_GUN_X = 0.45;
/** A coaxial MG sits this far to the left (+x) of its turret's main gun: the sim's mount and the mesh both use it. */
export const COAX_X = 0.14;

export const MG_GUN = { length: 60, mantlet: 10 } as const;

export const isMg = (g: Gun): boolean => g.kind === 'mg';

/** A machine gun's figures; its bullets can never penetrate: at most 7.5 mm, below the thinnest plate. */
export function mgSpec(g: Gun) {
  const caliber = size(g.caliber);
  return {
    rate: 12 - 0.4 * (caliber - 7), // rounds/s
    damage: 0.3 * caliber,
    penetration: 0.5 * caliber, // mm
    bulletSpeed: 700, // m/s
    spread: 0.6, // degrees
    mass: 0.4 * caliber,
    barrel: (caliber * 60) / 1000, // m
  };
}

/** A belt box: 5 kg plus 0.03 kg a round; it is a squarish box, `radius` its half width and height. */
export function mgBoxSpec(a: { rounds: number }) {
  const rounds = size(a.rounds);
  return {
    mass: 5 + 0.03 * rounds,
    length: 0.25 + 1e-4 * rounds,
    radius: 0.08 + 0.004 * Math.sqrt(rounds),
  };
}
