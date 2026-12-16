import { leePreset } from '../../src/tank/presets';
import type { Design } from '../../src/tank/types';

/** Level 2 (budget 8000): the Lee with thicker plates and a longer turret gun. */
export function recommendedLevel2(): Design {
  const d = leePreset();
  d.name = 'Lee Mk2';
  d.hull.armor = { front: 70, side: 40, rear: 30, top: 15 };
  d.turrets[0].armor = { front: 60, side: 35, rear: 30, top: 15 };
  d.turrets[0].gun = { type: 'cannon', caliber: 45, length: 55, mantlet: 65 };
  return d;
}

/**
 * Level 3 (budget 12000): the Lee with a 12-cylinder engine (speed to close the gap and reposition),
 * plates thick enough to bounce most enemy shells from the front, and a 75 mm turret gun.
 */
export function recommendedLevel3(): Design {
  const d = leePreset();
  d.name = 'Lee Heavy';
  d.hull.armor = { front: 110, side: 55, rear: 40, top: 20 };
  d.turrets[0].armor = { front: 100, side: 50, rear: 40, top: 20 };
  d.turrets[0].gun = { type: 'cannon', caliber: 75, length: 50, mantlet: 110 };
  d.casemate!.gun = { type: 'cannon', caliber: 75, length: 45, mantlet: 100 };
  const engine = d.internals.find((i) => i.kind === 'engine');
  if (engine && engine.kind === 'engine') engine.cylinders = 12;
  return d;
}
