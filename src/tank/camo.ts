// Camouflage: what paint, foliage, nets and smoke launchers are. Starting values. Pure.
import { size } from './parts';
import type { Cover, DecoyType, Design, Foliage, Muffler, NetCover, Paint, SmokeType, V3 } from './types';

/** The tank green: the side plates' colour on an unpainted model. */
const TANK_GREEN = 0x5c7a4a;
export const MAX_PAINT_COLORS = 3;
export const MAX_FOLIAGE = 12;

/** What a knocked-off unditching beam is called in `knocked`. */
export const BEAM_ID = 'beam';

/** True while the tank carries its beam: fitted, and not yet knocked off. */
export const beamLeft = (d: Pick<Design, 'beam'>, knocked: readonly string[]): boolean => !!d.beam && !knocked.includes(BEAM_ID);

export const defaultPaint = (): Paint => ({ pattern: 'solid', colors: [TANK_GREEN], scale: 1 });

/** The camouflage of a tank with nothing fitted. */
export const plainCamo = (): Pick<Design, 'paint' | 'foliage' | 'nets' | 'smoke'> => ({
  paint: defaultPaint(),
  foliage: [],
  nets: 'none',
  smoke: 'none',
});

/** The colours that can be seen on the tank. */
export const paintColors = (p: Paint): number[] => (p.pattern === 'solid' ? p.colors.slice(0, 1) : [...p.colors]);

/** A bunch at size 1: a ball of this radius (m), its mass (kg) and cost. */
export const FOLIAGE_SPEC = { radius: 0.25, mass: 6, cost: 10 } as const;

export function foliageSpec(f: Foliage): { mass: number; cost: number } {
  const k = size(f.scale);
  return { mass: FOLIAGE_SPEC.mass * k * k, cost: FOLIAGE_SPEC.cost * k };
}

/**
 * What a bunch hits and hides: a ball half sunk into its plate, in the frame of its mount (turret
 * bunches: turret coordinates, turning with the turret).
 */
export function foliageSphere(f: Foliage): { center: V3; radius: number } {
  const radius = FOLIAGE_SPEC.radius * size(f.scale);
  const { pos, normal } = f.mount;
  return { center: pos.map((v, i) => v + (normal[i] * radius) / 2) as V3, radius };
}

export type NetPart = 'hull' | 'turret';

export const NET_SPECS: Record<NetPart, { mass: number; cost: number }> = {
  hull: { mass: 60, cost: 120 },
  turret: { mass: 35, cost: 70 },
};

export const netParts = (n: NetCover): NetPart[] => (n === 'both' ? ['hull', 'turret'] : n === 'none' ? [] : [n]);

/** What a knocked-off net is called; a knocked-off bunch goes by its own id. */
export const netId = (part: NetPart): string => `net-${part}`;

/** The foliage and nets still on a tank that has lost the pieces in `knocked`. */
export function coverLeft(d: Pick<Design, 'foliage' | 'nets'>, knocked: readonly string[]): Cover {
  const nets = netParts(d.nets).filter((p) => !knocked.includes(netId(p)));
  return {
    foliage: d.foliage.filter((f) => !knocked.includes(f.id)),
    nets: nets.length === 2 ? 'both' : (nets[0] ?? 'none'),
  };
}

export const SMOKE_SPECS: Record<SmokeType, { name: string; salvos: number; mass: number; cost: number }> = {
  none: { name: 'No launchers', salvos: 0, mass: 0, cost: 0 },
  light: { name: 'Light launchers', salvos: 2, mass: 35, cost: 150 },
  heavy: { name: 'Heavy launchers', salvos: 3, mass: 50, cost: 220 },
  dense: { name: 'Dense launchers', salvos: 3, mass: 70, cost: 320 },
  engine: { name: 'Engine smoke', salvos: 4, mass: 40, cost: 200 },
};

/** What knocked-off mud and skirts are called in `knocked`. */
export const MUD_ID = 'mud';
export const SKIRTS_ID = 'skirts';
/** What a destroyed blanket is called in `knocked`. */
export const BLANKET_ID = 'blanket';
/** The blanket's behaviour (sim): seconds to throw it, turret traverse kept, extra optics loss, and the most loss it may cause. */
export const BLANKET = { DEPLOY: 3, TRAVERSE: 0.5, OBSTRUCTION: 0.5, MAX_LOSS: 0.9 } as const;
/** Skirts cost a little top speed. */
export const SKIRT_SPEED_FACTOR = 0.97;

/** Simple stealth gear: kg and credits. */
export const STEALTH_GEAR = {
  mud: { mass: 40, cost: 15 },
  skirts: { mass: 300, cost: 60 },
  flashHider: { mass: 15, cost: 50 },
  silencer: { mass: 40, cost: 120 },
  blanket: { mass: 80, cost: 90 },
} as const;

/** Engine power kept (`powerFactor`) and engine noise made (`noise`, 1 = none fitted). */
export const MUFFLER_SPECS: Record<Muffler, { name: string; mass: number; cost: number; powerFactor: number; noise: number }> = {
  none: { name: 'None', mass: 0, cost: 0, powerFactor: 1, noise: 1 },
  muffler: { name: 'Muffler', mass: 30, cost: 80, powerFactor: 0.97, noise: 0.6 },
  quiet: { name: 'Quiet engine', mass: 90, cost: 260, powerFactor: 0.88, noise: 0.35 },
};

/** `uses`: how many decoys can be dropped in a fight. */
export const DECOY_SPECS: Record<DecoyType, { name: string; uses: number; mass: number; cost: number }> = {
  none: { name: 'None', uses: 0, mass: 0, cost: 0 },
  light: { name: 'Light decoy', uses: 1, mass: 25, cost: 70 },
  heavy: { name: 'Heavy decoy', uses: 2, mass: 45, cost: 130 },
};

/** Paint that adapts to the ground costs this much more than any other. */
export const ADAPTIVE_PAINT_COST = 400;
