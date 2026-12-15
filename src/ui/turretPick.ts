// Which drawn turret group a builder pick or drag means: the selected turret's. Pure.
import type * as THREE from 'three';
import type { TankVisual } from '../render/tankMesh';

type Drawn = Pick<TankVisual, 'turrets' | 'turretGuns' | 'casemateGun'>;

/** The gun group of a slot: the selected turret's for 'turret'; null if it is not drawn. */
export function gunGroupFor(v: Drawn | null, slot: 'turret' | 'casemate', turretId: string | null): THREE.Group | null {
  if (!v) return null;
  if (slot === 'casemate') return v.casemateGun ?? null;
  return (turretId !== null && v.turretGuns.get(turretId)) || null;
}

/** True if the turret with this id is drawn. */
export const turretDrawn = (v: Pick<TankVisual, 'turrets'> | null, turretId: string | null): boolean =>
  v !== null && turretId !== null && v.turrets.has(turretId);
