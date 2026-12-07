import type { PartDef } from './types';

export const CATALOG: PartDef[] = [
  { id: 'hull-light', kind: 'hull', name: 'Light Hull', size: [4, 2, 6], mass: 800, hp: 300, unlockedAfter: 0 },
  { id: 'hull-heavy', kind: 'hull', name: 'Heavy Hull', size: [6, 2, 8], mass: 1800, hp: 700, unlockedAfter: 2 },
  { id: 'track-light', kind: 'track', name: 'Light Track', size: [1, 2, 6], mass: 300, hp: 120, unlockedAfter: 0, grip: 0.8 },
  { id: 'track-heavy', kind: 'track', name: 'Heavy Track', size: [1, 2, 8], mass: 550, hp: 250, unlockedAfter: 1, grip: 1.0 },
  { id: 'turret-ring', kind: 'turretRing', name: 'Turret Ring', size: [2, 1, 2], mass: 200, hp: 150, unlockedAfter: 0, turnRate: 1.5 },
  { id: 'gun-light', kind: 'gun', name: 'Light Gun', size: [1, 1, 3], mass: 250, hp: 100, unlockedAfter: 0, damage: 20, reload: 1.2, shellSpeed: 60 },
  { id: 'gun-heavy', kind: 'gun', name: 'Heavy Gun', size: [1, 1, 4], mass: 500, hp: 160, unlockedAfter: 1, damage: 60, reload: 3, shellSpeed: 50 },
  { id: 'armor-plate', kind: 'armor', name: 'Armor Plate', size: [2, 2, 1], mass: 300, hp: 400, unlockedAfter: 0 },
  { id: 'engine-small', kind: 'engine', name: 'Small Engine', size: [2, 1, 2], mass: 250, hp: 100, unlockedAfter: 0, power: 150 },
  { id: 'engine-large', kind: 'engine', name: 'Large Engine', size: [3, 1, 2], mass: 500, hp: 160, unlockedAfter: 3, power: 400 },
];

const BY_ID = new Map(CATALOG.map((p) => [p.id, p]));

export function getPart(id: string): PartDef | undefined {
  return BY_ID.get(id);
}
