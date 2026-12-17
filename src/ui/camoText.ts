// The camouflage choices in plain words, for the builder.
import { ADAPTIVE_PAINT_COST, DECOY_SPECS, FOLIAGE_SPEC, foliageSpec, MUFFLER_SPECS, NET_SPECS, netParts, SMOKE_SPECS, STEALTH_GEAR } from '../tank/camo';
import { obstruction } from '../tank/obstruction';
import { partLabel } from '../tank/partHit';
import type { DecoyType, Design, Foliage, Muffler, NetCover, PaintPattern, Part, SmokeType } from '../tank/types';

export const PATTERN_NAMES: Record<PaintPattern, string> = { solid: 'Solid', stripes: 'Stripes', blotches: 'Blotches', splinter: 'Splinter', adaptive: 'Adaptive' };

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
  if (!s.salvos) return 'No launchers. You still get one free smoke charge per fight.';
  const effect = type === 'dense' ? ' A thicker cloud that lasts 25 s.' : type === 'engine' ? ' Smoke forms behind the hull: small, short.' : '';
  return `${s.salvos} salvos a fight: ${price(s.mass, s.cost)}.${effect}`;
}

export function describePaintPattern(pattern: PaintPattern): string {
  return pattern === 'adaptive' ? `Adaptive paint: 0 kg · cost ${ADAPTIVE_PAINT_COST}. The pattern matches the ground over 4 s standing still, and fades twice as fast on the move.` : '';
}

export const describeMud = (): string => `Mud and dust coating: ${price(STEALTH_GEAR.mud.mass, STEALTH_GEAR.mud.cost)}. Hides the tank a little more; the first shell that hits knocks it off.`;

export const describeSkirts = (): string => `Track skirts: ${price(STEALTH_GEAR.skirts.mass, STEALTH_GEAR.skirts.cost)}. Tracks make 40% less noise, top speed -3%. A hit on a track knocks them off.`;

export const describeFlashHider = (): string => `Flash hider: ${price(STEALTH_GEAR.flashHider.mass, STEALTH_GEAR.flashHider.cost)}. Tank-wide, for every gun: a shot shows you for 1.5 s instead of 3, and its flash is seen from 400 m instead of 1000.`;

export const describeSilencer = (): string => `Silencer: ${price(STEALTH_GEAR.silencer.mass, STEALTH_GEAR.silencer.cost)}. Tank-wide, for every gun: shots are heard from 30% of the distance, shells fly 8% slower.`;

export function describeMuffler(m: Muffler): string {
  const s = MUFFLER_SPECS[m];
  if (m === 'none') return 'No muffler. The engine is as loud as it comes.';
  return `${s.name}: ${price(s.mass, s.cost)}. Engine noise ${Math.round(s.noise * 100)}%, engine power ${Math.round(s.powerFactor * 100)}%.`;
}

export function describeDecoy(d: DecoyType): string {
  const s = DECOY_SPECS[d];
  if (!s.uses) return 'No decoy. A decoy is dropped with X and draws the enemy to a false spot.';
  return `${s.name}: ${s.uses} ${s.uses === 1 ? 'use' : 'uses'} a fight, ${price(s.mass, s.cost)}. Dropped ahead with X, lasts 20 s.`;
}

/** What foliage and nets take from one part's view; '' when it is clear. */
export function describeObstruction(p: Part, d: Design): string {
  const loss = obstruction(p, d);
  if (!loss) return '';
  const by = [...(obstruction(p, { foliage: d.foliage, nets: 'none' }) ? ['foliage'] : []), ...(obstruction(p, { foliage: [], nets: d.nets }) ? ['net'] : [])];
  return `${Math.round(loss * 100)}% (${by.join(' and ')})`;
}

/** Which viewports, cupola and sights the fitted foliage and nets cover, and by how much; '' if none. */
export function describeObstructions(d: Design): string {
  const covered = d.parts.flatMap((p) => {
    const taken = describeObstruction(p, d);
    return taken ? [`${partLabel(d, p).toLowerCase()} ${taken}`] : [];
  });
  return covered.length ? `Obstructed: ${covered.join(', ')}. These views are narrower and shorter.` : '';
}

export const describeBlanket = (): string =>
  `Blanket: ${price(STEALTH_GEAR.blanket.mass, STEALTH_GEAR.blanket.cost)}. Press B in a fight: stand still 3 s to throw it on. Enemy sight range falls to about a third while it is on; you cannot drive under it, your view narrows and your turret turns at half speed. Driving or firing takes it off, a hit destroys it.`;
