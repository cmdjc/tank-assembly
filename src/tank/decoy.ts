// Decoys: a dummy dropped ahead of a tank that lures enemies who have a line to it. Starting values.
import type { V3 } from './types';

export const DECOY = {
  /** Dropped this far (m) ahead along the hull heading. */
  DISTANCE: 12,
  /** Seconds it stands. */
  LIFE: 20,
  /** Seconds between two drops of one tank. */
  COOLDOWN: 10,
  /** Enemies lure from this far (m) with a clear line. */
  RANGE: 400,
} as const;

export interface Decoy {
  id: number;
  /** uid of the tank that dropped it. */
  owner: string;
  /** World position on the ground. */
  pos: V3;
  /** Seconds since it was dropped. */
  age: number;
}
