// The camouflage choices in plain words, for the builder.
import { FOLIAGE_SPEC, foliageSpec, NET_SPECS, netParts, SMOKE_SPECS } from '../tank/camo';
import type { Foliage, NetCover, PaintPattern, SmokeType } from '../tank/types';

export const PATTERN_NAMES: Record<PaintPattern, string> = { solid: 'Solid', stripes: 'Stripes', blotches: 'Blotches', splinter: 'Splinter' };

/** Ready colour sets: base first. The green base is the unpainted tank's. */
export const PAINT_PRESETS: { id: string; label: string; colors: number[] }[] = [
  { id: 'green', label: 'Green', colors: [0x5c7a4a, 0x34452a, 0x76603c] },
  { id: 'desert', label: 'Desert', colors: [0xc8aa6e, 0x97714a, 0x7f8056] },
  { id: 'autumn', label: 'Autumn', colors: [0x8c7232, 0x76402a, 0x4f5c30] },
  { id: 'grey', label: 'Grey', colors: [0x848a8e, 0x50565c, 0xb3b7b2] },
];

const price = (mass: number, cost: number): string => `${Math.round(mass)} kg · cost ${Math.round(cost)}`;

export function describeFoliage(bunches: Foliage[]): string {
  const specs = bunches.map(foliageSpec);
  const fitted = specs.length
    ? ` ${specs.length} ${specs.length === 1 ? 'bunch' : 'bunches'}: ${price(
        specs.reduce((sum, s) => sum + s.mass, 0),
        specs.reduce((sum, s) => sum + s.cost, 0),
      )}.`
    : '';
  return `A standard bunch is ${price(FOLIAGE_SPEC.mass, FOLIAGE_SPEC.cost)}.${fitted}`;
}

export function describeNets(nets: NetCover): string {
  const parts = netParts(nets);
  if (!parts.length) {
    const { hull, turret } = NET_SPECS;
    return `No nets. A hull net is ${price(hull.mass, hull.cost)}; a turret net ${price(turret.mass, turret.cost)}.`;
  }
  const sum = (key: 'mass' | 'cost'): number => parts.reduce((n, p) => n + NET_SPECS[p][key], 0);
  return `${parts.join(' and ').replace(/^./, (c) => c.toUpperCase())} covered: ${price(sum('mass'), sum('cost'))}.`;
}

export function describeSmoke(type: SmokeType): string {
  const s = SMOKE_SPECS[type];
  if (!s.salvos) return 'No launchers: no smoke to hide in.';
  return `${s.salvos} salvos a fight: ${price(s.mass, s.cost)}.`;
}
