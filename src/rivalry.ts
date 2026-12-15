import { cloneDesign, computeStats, validate } from './tank/design';
import { turretsOf } from './tank/turrets';
import { type LevelDef, LEVELS } from './tank/levels';
import { scoutPreset } from './tank/presets';
import { mulberry32 } from './tank/scenery';
import { parseDesign } from './tank/storage';
import type { Design } from './tank/types';

export const regions = ['Wilderness', 'Village', 'Desert', 'Dense urban'] as const;
export type Region = (typeof regions)[number];
export const kits = {
  'Lucky dice': 'Prevent misfires.',
  'Marsh skis': 'Ignore mud and ice.',
  Fireflies: 'Reveal one extra detail on contact.',
};
export type Kit = keyof typeof kits;
export type Weather = 'Clear' | 'Rain' | 'Freeze';
export type Surface = 'Dry' | 'Mud' | 'Ice';
export type BattleScene = Pick<Profile, 'region' | 'surface' | 'weather' | 'wins' | 'losses' | 'draws'>;
export interface Profile {
  name: string;
  region: Region;
  seed: number;
  date: string;
  wins: number;
  losses: number;
  draws: number;
  lastDraw: boolean;
  budget: number;
  rivalBudget: number;
  tank: Design;
  rival: Design;
  kit: Kit;
  rivalKit: Kit;
  weather: Weather;
  surface: Surface;
  report: string;
  editable: boolean;
  // Stable indices into this profile's generated forest, newest day first.
  clearings: number[][];
  ruins?: string[][];
}
export function rallyScout() {
  const d = scoutPreset();
  d.paint = { pattern: 'stripes', colors: [0xe96018, 0xffd78e, 0x982f11], scale: 1.25 };
  return d;
}
export function profile(name: string, region: Region, now = new Date()): Profile {
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  const rival = scoutPreset();
  rival.name = 'Fox';
  rival.paint.colors[0] = 0x325573;
  const tank = rallyScout();
  return {
    name,
    region,
    seed: Math.floor(Math.random() * 1e8),
    date,
    wins: 0,
    losses: 0,
    draws: 0,
    lastDraw: false,
    budget: 4000,
    rivalBudget: 4000,
    tank,
    rival,
    kit: 'Lucky dice',
    rivalKit: 'Lucky dice',
    weather: 'Clear',
    surface: 'Dry',
    report: '',
    editable: true,
    clearings: [],
  };
}
export function ground(surface: Surface, weather: Weather, next: Weather): Surface {
  if (weather === 'Rain') return next === 'Freeze' ? 'Ice' : 'Mud';
  if (surface === 'Dry') return 'Dry';
  if (next === 'Freeze') return 'Ice';
  return surface === 'Ice' ? 'Mud' : 'Dry';
}
export function forecast(p: Profile): Weather {
  const r = mulberry32(p.seed + p.wins + p.losses + p.draws)();
  if (p.weather === 'Rain') return r < 0.45 ? 'Freeze' : 'Clear';
  if (p.weather === 'Freeze') return r < 0.75 ? 'Clear' : 'Freeze';
  return r < 0.5 ? 'Rain' : 'Clear';
}
// Gregorian Easter, Meeus/Jones/Butcher algorithm.
export function visitor(date: string) {
  if (date.endsWith('-12-25')) return 'Santa';
  const y = Number(date.slice(0, 4)),
    f = Math.floor,
    a = y % 19,
    b = f(y / 100),
    c = y % 100;
  const h = (19 * a + b - f(b / 4) - f((b - f((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * f(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * f((a + 11 * h + 22 * l) / 451) + 114;
  return Number(date.slice(5, 7)) === f(n / 31) && Number(date.slice(8)) === 1 + (n % 31) ? 'Easter Bunny' : '';
}

export function detail(d: Design, kit: Kit, distance: number) {
  const zoom = Math.max(
    1,
    ...d.parts.map((p) => (p.kind !== 'sight' ? 1 : p.type === 'telescopic' ? p.magnification : p.type === 'rangefinder' ? 5 : 2)),
  );
  const effective = distance / (1 + 0.2 * (zoom - 1));
  return Math.min(3, (effective < 95 ? 3 : effective < 180 ? 2 : 1) + (kit === 'Fireflies' ? 1 : 0));
}
export function report(d: Design, kit: Kit, n: number) {
  const s = computeStats(d);
  return [
    'No contact',
    turretsOf(d)[0] ? 'Turret chassis' : 'Fixed chassis',
    Math.round(s.mass / 100) / 10 + ' t · ' + Math.round(s.topSpeed * 3.6) + ' km/h',
    d.running.wheelCount + ' wheels per side · ' + Math.round(d.running.trackWidth * 100) + ' cm tracks · ' + kit,
  ]
    .slice(n ? 1 : 0, n + 1)
    .join(' / ');
}
export function advance(
  p: Profile,
  won: boolean | 'draw',
  seen: number,
  otherSeen: number,
  fallen: number[] = [],
  ruins: string[] = [],
): Profile {
  const next = structuredClone(p);
  const gift = visitor(p.date) ? 250 : 0;
  next.ruins = [ruins, ...(p.ruins ?? []).slice(0, 2)];
  next.clearings = [fallen, ...p.clearings.slice(0, 2)];
  next.lastDraw = won === 'draw';
  next.draws += Number(next.lastDraw);
  next.editable = won !== true;
  next.wins += Number(won === true);
  next.losses += Number(won === false);
  next.budget += gift + (won === false ? 450 : 0);
  next.rivalBudget += gift + (won === true ? 450 : 0);
  next.report = report(p.rival, p.rivalKit, seen);
  if (won === true) {
    // Fox only gets to use information earned in the last duel.
    const surface = ground(p.surface, p.weather, forecast(p));
    next.rivalKit = surface !== 'Dry' ? 'Marsh skis' : otherSeen < 2 ? 'Fireflies' : 'Lucky dice';
    const fast = otherSeen >= 2 && computeStats(p.tank).topSpeed > computeStats(p.rival).topSpeed;
    const mods: ((d: Design) => void)[] = [
      (d) => {
        d.hull.armor.front += 5;
      },
      (d) => {
        turretsOf(d)[0].armor.front += 5;
      },
      (d) => {
        d.running.trackWidth = Number((d.running.trackWidth + 0.03).toFixed(2));
      },
      (d) => {
        turretsOf(d)[0].gun.length += 2;
      },
    ];
    const start = fast ? 3 : otherSeen === 3 && p.kit === 'Marsh skis' ? 2 : p.wins % mods.length;
    for (let i = 0; i < mods.length; i++) {
      const d = cloneDesign(p.rival);
      mods[(start + i) % mods.length](d);
      if (parseDesign(d) && !validate(d).length && computeStats(d).cost <= next.rivalBudget) {
        next.rival = d;
        break;
      }
    }
  }
  next.weather = forecast(p);
  next.surface = ground(p.surface, p.weather, next.weather);
  next.date = new Date(Date.parse(p.date) + 86400000).toISOString().slice(0, 10);
  return next;
}

export function duel(p: Profile): LevelDef {
  const level = regionalLevel(p.region, p.seed);
  level.budget = p.budget;
  Object.assign(level.enemies[0], { design: cloneDesign(p.rival), inaccuracy: 9, reaction: 0.85 });
  return level;
}

export function regionalLevel(region: Region, seed: number): LevelDef {
  const city = region === 'Dense urban',
    town = city || region === 'Village';
  const z = city ? 85 : town ? 115 : 150;
  const level: LevelDef = {
    ...LEVELS[0],
    seed,
    name: region,
    terrain: region === 'Wilderness' ? 'wooded' : region === 'Village' ? 'village' : 'flat',
    playerStart: [0, 0.6, -z],
    enemies: [{ ...LEVELS[0].enemies[0], pos: [0, 0.6, z] }],
    obstacles: [],
  };
  const rng = mulberry32(seed);
  if (city) {
    for (let i = -5; i <= 5; i++)
      for (const side of [-1, 1])
        for (let row = 0; row < 3; row++) {
          const h = 5 + Math.floor(rng() * 10);
          level.obstacles.push({
            kind: 'box',
            center: [side * (18 + row * 33 + 5 * rng()), h, i * 32 + 4 * rng()],
            half: [10, h, 7 + 3 * rng()],
          });
        }
  } else if (town) {
    // Three loose farmsteads with a green between them. Small plots fit
    // in the gaps without crowding the center of the lane.
    for (const [x, z] of [
      [-22, -78],
      [-46, -67],
      [-27, -49],
      [34, -20],
      [17, -5],
      [49, 5],
      [25, 22],
      [-32, 49],
      [-56, 37],
      [-18, 69],
      [-45, 82],
    ]) {
      const h = 1.8 + rng() * 1.25;
      level.obstacles.push({
        kind: 'box',
        roof: { rise: 1.25 + (level.obstacles.length % 3) * 0.4, across: level.obstacles.length % 2 === 0 },
        center: [x + 6 * rng() - 3, h, z + 6 * rng() - 3],
        half: [4 + rng() * 2, h, 4 + rng() * 2],
      });
    }
  }
  return level;
}

const key = 'tank-assembly:rivals:v1';
export function profiles(store?: Storage) {
  let list: Profile[] = [];
  let saved = true;
  try {
    const data = JSON.parse((store ?? localStorage).getItem(key) ?? '[]');
    if (Array.isArray(data))
      for (const p of data) {
        if (
          !p ||
          typeof p.name !== 'string' ||
          !regions.includes(p.region) ||
          !Object.hasOwn(kits, p.kit) ||
          !Object.hasOwn(kits, p.rivalKit) ||
          typeof p.editable !== 'boolean' ||
          typeof p.report !== 'string' ||
          !['Dry', 'Ice', 'Mud'].includes(p.surface) ||
          !['Clear', 'Rain', 'Freeze'].includes(p.weather) ||
          typeof p.date !== 'string' ||
          !Number.isFinite(Date.parse(p.date)) ||
          ![p.wins, p.losses, p.seed, p.budget, p.rivalBudget].every((n) => Number.isSafeInteger(n) && n >= 0)
        )
          continue;
        const tank = parseDesign(p.tank),
          rival = parseDesign(p.rival);
        if (!tank || !rival || !turretsOf(rival)[0] || validate(tank).length || validate(rival).length) continue;
        if (computeStats(tank).cost > p.budget || computeStats(rival).cost > p.rivalBudget) continue;
        list.push({
          ...p,
          draws: Number.isSafeInteger(p.draws) && p.draws >= 0 ? p.draws : 0,
          lastDraw: p.lastDraw === true,
          tank,
          rival,
          ruins: Array.isArray(p.ruins)
            ? p.ruins
                .filter(Array.isArray)
                .slice(0, 3)
                .map((day: unknown[]) => day.filter((id) => typeof id === 'string'))
            : [],
          clearings: Array.isArray(p.clearings) ? p.clearings.filter(Array.isArray).slice(0, 3) : [],
        });
      }
  } catch {
    saved = false;
  }
  return {
    get list() {
      return list;
    },
    get saved() {
      return saved;
    },
    select(p: Profile) {
      list = [p, ...list.filter((v) => v.name !== p.name)];
      try {
        (store ?? localStorage).setItem(key, JSON.stringify(list));
        saved = true;
      } catch {
        saved = false;
      }
    },
  };
}
