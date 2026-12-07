import { getPart } from '../parts/catalog';
import type { PartDef, PlacedPart, TankDesign } from '../parts/types';

export type Cell = [number, number, number];

export interface TankStats {
  mass: number;
  cog: [number, number, number];
  hp: number;
  power: number;
  powerToWeight: number;
  topSpeed: number;
  dps: number;
  reload: number;
  turnRate: number;
}

const CELL_M = 0.5;
/** topSpeed (m/s) = SPEED_K * sqrt(power kW per kg), capped by avg grip * GRIP_SPEED. */
const SPEED_K = 25;
const GRIP_SPEED = 12;

/** Occupied cells. `pos` is the min corner; odd `rot` swaps the x and z extents. Unknown id gives []. */
export function cellsOf(p: PlacedPart): Cell[] {
  const def = getPart(p.defId);
  if (!def) return [];
  const [sx, sy, sz] = def.size;
  const odd = p.rot % 2 === 1;
  const w = odd ? sz : sx;
  const d = odd ? sx : sz;
  const cells: Cell[] = [];
  for (let x = 0; x < w; x++)
    for (let y = 0; y < sy; y++)
      for (let z = 0; z < d; z++) cells.push([p.pos[0] + x, p.pos[1] + y, p.pos[2] + z]);
  return cells;
}

const key = (c: Cell): string => `${c[0]},${c[1]},${c[2]}`;

interface Known {
  part: PlacedPart;
  def: PartDef;
  cells: Cell[];
}

function known(d: TankDesign): Known[] {
  const out: Known[] = [];
  for (const part of d.parts) {
    const def = getPart(part.defId);
    if (def) out.push({ part, def, cells: cellsOf(part) });
  }
  return out;
}

const NEIGHBORS: Cell[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

function touches(a: Known, cellIndex: Map<string, number>, ai: number): number[] {
  const out = new Set<number>();
  for (const c of a.cells) {
    for (const n of NEIGHBORS) {
      const j = cellIndex.get(key([c[0] + n[0], c[1] + n[1], c[2] + n[2]]));
      if (j !== undefined && j !== ai) out.add(j);
    }
  }
  return [...out];
}

export function validateDesign(d: TankDesign): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  for (const p of d.parts) {
    if (!getPart(p.defId)) errors.push(`Unknown part id "${p.defId}" (part ${p.uid})`);
  }
  const ks = known(d);
  const ofKind = (kind: PartDef['kind']) => ks.filter((k) => k.def.kind === kind);

  // Cell ownership; overlaps are collected per pair.
  const cellIndex = new Map<string, number>();
  const overlapPairs = new Set<string>();
  ks.forEach((k, i) => {
    for (const c of k.cells) {
      const prev = cellIndex.get(key(c));
      if (prev !== undefined && prev !== i) overlapPairs.add(`${Math.min(prev, i)}:${Math.max(prev, i)}`);
      else cellIndex.set(key(c), i);
    }
  });

  const hulls = ofKind('hull');
  if (hulls.length !== 1) {
    errors.push(`Design needs exactly one hull (found ${hulls.length})`);
  } else {
    const xs = hulls[0].cells.map((c) => c[0]);
    const center = (Math.min(...xs) + Math.max(...xs) + 1) / 2;
    const trackX = (k: Known) => {
      const tx = k.cells.map((c) => c[0]);
      return (Math.min(...tx) + Math.max(...tx) + 1) / 2;
    };
    const tracks = ofKind('track');
    if (!tracks.some((t) => trackX(t) < center)) errors.push('Needs at least one track on the left side of the hull');
    if (!tracks.some((t) => trackX(t) > center)) errors.push('Needs at least one track on the right side of the hull');
  }

  if (ofKind('engine').length < 1) errors.push('Needs at least one engine');

  const rings = ofKind('turretRing');
  if (rings.length !== 1) {
    errors.push(`Design needs exactly one turret ring (found ${rings.length})`);
  } else {
    const ring = rings[0];
    if (hulls.length === 1) {
      const hullTop = Math.max(...hulls[0].cells.map((c) => c[1]));
      const ringBottom = Math.min(...ring.cells.map((c) => c[1]));
      const hullIdx = ks.indexOf(hulls[0]);
      const onTop =
        ringBottom === hullTop + 1 &&
        ring.cells.some((c) => c[1] === ringBottom && cellIndex.get(key([c[0], c[1] - 1, c[2]])) === hullIdx);
      if (!onTop) errors.push('Turret ring must sit on top of the hull');
    }
    const ringIdx = ks.indexOf(ring);
    const attached = ofKind('gun').some((g) => touches(g, cellIndex, ks.indexOf(g)).includes(ringIdx));
    if (!attached) errors.push('Needs at least one gun attached to the turret ring');
  }

  for (const pair of overlapPairs) {
    const [a, b] = pair.split(':').map(Number);
    errors.push(`Parts overlap: ${ks[a].part.uid} and ${ks[b].part.uid}`);
  }

  if (hulls.length === 1) {
    const start = ks.indexOf(hulls[0]);
    const seen = new Set<number>([start]);
    const queue = [start];
    while (queue.length) {
      const i = queue.pop()!;
      for (const j of touches(ks[i], cellIndex, i)) {
        if (!seen.has(j)) {
          seen.add(j);
          queue.push(j);
        }
      }
    }
    ks.forEach((k, i) => {
      if (!seen.has(i)) errors.push(`Part ${k.part.uid} (${k.def.name}) is not connected to the hull`);
    });
  }

  return { valid: errors.length === 0, errors };
}

/** Stats from all known parts; unknown parts are ignored. Never returns NaN or Infinity. */
export function computeStats(d: TankDesign): TankStats {
  const ks = known(d);
  let mass = 0, hp = 0, power = 0, dps = 0, reload = 0, turnRate = 0;
  const w: Cell = [0, 0, 0];
  const grips: number[] = [];
  for (const k of ks) {
    const { def } = k;
    mass += def.mass;
    hp += def.hp;
    // Part center in cells: min corner + extent / 2 (extent of rotated cells).
    const mins = [0, 1, 2].map((a) => Math.min(...k.cells.map((c) => c[a])));
    const maxs = [0, 1, 2].map((a) => Math.max(...k.cells.map((c) => c[a])));
    for (let a = 0; a < 3; a++) w[a] += def.mass * ((mins[a] + maxs[a] + 1) / 2) * CELL_M;
    if (def.kind === 'engine') power += def.power ?? 0;
    if (def.kind === 'gun' && def.reload && def.reload > 0) {
      dps += (def.damage ?? 0) / def.reload;
      reload = Math.max(reload, def.reload);
    }
    if (def.kind === 'turretRing') turnRate = def.turnRate ?? 0;
    if (def.kind === 'track') grips.push(def.grip ?? 0);
  }
  const cog: [number, number, number] = mass > 0 ? [w[0] / mass, w[1] / mass, w[2] / mass] : [0, 0, 0];
  const powerToWeight = mass > 0 ? power / mass : 0;
  const grip = grips.length ? grips.reduce((a, b) => a + b, 0) / grips.length : 0;
  const topSpeed = Math.min(SPEED_K * Math.sqrt(powerToWeight), grip * GRIP_SPEED);
  return { mass, cog, hp, power, powerToWeight, topSpeed, dps, reload, turnRate };
}

/** A valid tank using only unlockedAfter 0 parts. Fresh object each call. */
export function makeStarterDesign(): TankDesign {
  return {
    name: 'Starter',
    parts: [
      { uid: 'hull', defId: 'hull-light', pos: [0, 0, 0], rot: 0 },
      { uid: 'track-l', defId: 'track-light', pos: [-1, 0, 0], rot: 0 },
      { uid: 'track-r', defId: 'track-light', pos: [4, 0, 0], rot: 0 },
      { uid: 'engine', defId: 'engine-small', pos: [1, 2, 0], rot: 0 },
      { uid: 'ring', defId: 'turret-ring', pos: [1, 2, 2], rot: 0 },
      { uid: 'gun', defId: 'gun-light', pos: [1, 2, 4], rot: 0 },
      { uid: 'armor', defId: 'armor-plate', pos: [1, 0, -1], rot: 0 },
    ],
  };
}
