export type PartKind = 'hull' | 'track' | 'turretRing' | 'gun' | 'armor' | 'engine';

export interface PartDef {
  id: string;
  kind: PartKind;
  name: string;
  /** Size in 0.5 m cells along x, y, z before rotation. */
  size: [number, number, number];
  /** Mass in kg. */
  mass: number;
  hp: number;
  unlockedAfter: 0 | 1 | 2 | 3;
  /** Engine power in kW. */
  power?: number;
  /** Gun damage per shell. */
  damage?: number;
  /** Gun reload in seconds. */
  reload?: number;
  /** Shell speed in m/s. */
  shellSpeed?: number;
  /** Turret ring turn rate in rad/s. */
  turnRate?: number;
  /** Track grip, 0..1. */
  grip?: number;
}

/** `pos` is the minimum corner cell; `rot` is 90 degree steps about y. */
export interface PlacedPart {
  uid: string;
  defId: string;
  pos: [number, number, number];
  rot: 0 | 1 | 2 | 3;
}

export interface TankDesign {
  name: string;
  parts: PlacedPart[];
}
