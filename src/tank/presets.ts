// Starting tanks. Each call returns a fresh object.
import { plainCamo } from './camo';
import { defaultParts, snapToSurface, type PartChoices } from './mounting';
import { MG_GUN } from './parts';
import type { Design, Running, Shape } from './types';

/** A plain-painted design with viewports, a cupola and sights placed on its armor. */
export function withParts(d: Omit<Design, 'parts' | keyof ReturnType<typeof plainCamo>>, choices?: PartChoices): Design {
  const design: Design = { ...d, ...plainCamo(), parts: [] };
  design.parts = defaultParts(design, choices);
  return design;
}

const NO_ENDS = (): Running['ends'] => ({ front: { z: 0, y: 0 }, rear: { z: 0, y: 0 } });

/** Side profile with one half width: [z, y] points. */
const profile = (w: number, points: [number, number][]): Shape => points.map(([z, y]) => ({ z, y, w }));

/** Fast light tank with a small turret. */
export function scoutPreset(): Design {
  return withParts({
    version: 3,
    name: 'Scout',
    hull: {
      shape: profile(0.9, [
        [1.7, 0], [2.3, 0.45], [1.35, 1], [-1.9, 1], [-2.2, 0.6], [-1.8, 0],
      ]),
      upper: null,
      armor: { front: 35, side: 25, rear: 20, top: 12 },
    },
    running: { wheelCount: 4, wheelRadius: 0.38, wheelStyle: 'large', sprocket: 'rear', trackWidth: 0.35, ends: NO_ENDS() },
    turrets: [
      {
        id: 't1',
        parent: null,
          shape: [
            { z: 0.75, y: 0, w: 0.65 },
            { z: 0.5, y: 0.55, w: 0.48 },
            { z: -0.65, y: 0.55, w: 0.52 },
            { z: -0.8, y: 0, w: 0.65 },
          ],
          ringZ: 0,
          ringX: 0,
          mountYaw: 0,
          ringRadius: 0.6,
          armor: { front: 40, side: 25, rear: 20, top: 12 },
          gun: { type: 'cannon', caliber: 50, length: 45, mantlet: 45 },
          gunY: 0.28,
      },
    ],
    casemate: null,
    internals: [
      { id: 'engine', kind: 'engine', pos: [0, 0.4, -1.3], axis: 'z', mount: 'hull', cylinders: 8, bore: 110, stroke: 130 },
      { id: 'fuel-left', kind: 'fuel', pos: [0.65, 0.45, 0], axis: 'z', mount: 'hull', length: 1, radius: 0.2 },
      { id: 'fuel-right', kind: 'fuel', pos: [-0.65, 0.45, 0], axis: 'z', mount: 'hull', length: 1, radius: 0.2 },
      { id: 'ammo', kind: 'ammo', pos: [0, 0.35, 0.5], axis: 'z', mount: 'hull', rounds: 30 },
    ],
  });
}

/** Low turretless assault gun with a thick sloped front. */
export function casematePreset(): Design {
  return withParts({
    version: 3,
    name: 'Assault Gun',
    hull: {
      shape: profile(1.05, [
        [2, 0], [2.6, 0.55], [1.2, 1.35], [-1.3, 1.35], [-2.4, 0.9], [-2.1, 0],
      ]),
      upper: null,
      // Thick enough that the cut corners weigh what the plain ones did.
      armor: { front: 60, side: 30, rear: 20, top: 15, cheek: 75 },
      cheek: { depth: 0.8, width: 0.45 },
    },
    running: { wheelCount: 6, wheelRadius: 0.3, wheelStyle: 'bogie', sprocket: 'front', trackWidth: 0.4, ends: NO_ENDS() },
    turrets: [],
    casemate: { gun: { type: 'cannon', caliber: 75, length: 40, mantlet: 70 }, y: 0.85 },
    internals: [
      { id: 'engine', kind: 'engine', pos: [0, 0.48, -1.55], axis: 'z', mount: 'hull', cylinders: 6, bore: 120, stroke: 140 },
      { id: 'fuel-left', kind: 'fuel', pos: [0.75, 0.45, -0.2], axis: 'z', mount: 'hull', length: 1, radius: 0.22 },
      { id: 'fuel-right', kind: 'fuel', pos: [-0.75, 0.45, -0.2], axis: 'z', mount: 'hull', length: 1, radius: 0.22 },
      { id: 'ammo', kind: 'ammo', pos: [0, 0.4, -0.4], axis: 'z', mount: 'hull', rounds: 30 },
    ],
  }, { cupola: 'periscope', casemateSight: 'periscope' });
}

/** Medium tank in the M3 Lee mould: a 75 mm hull gun and a small turret on top. */
export function leePreset(): Design {
  return withParts({
    version: 3,
    name: 'Lee',
    hull: {
      // Flat lower nose with the superstructure set back on top of it.
      shape: profile(1.15, [
        [2.3, 0], [2.45, 0.8], [-2.25, 0.8], [-2.45, 0.5], [-2.2, 0],
      ]),
      upper: profile(1.05, [
        [1.9, 0.6], [1.0, 1.45], [-1.5, 1.45], [-1.9, 0.9], [-1.9, 0.6],
      ]),
      armor: { front: 55, side: 35, rear: 30, top: 15 },
    },
    running: { wheelCount: 6, wheelRadius: 0.35, wheelStyle: 'large', sprocket: 'front', trackWidth: 0.45, ends: NO_ENDS() },
    turrets: [
      {
        id: 't1',
        parent: null,
          shape: [
            { z: 0.75, y: 0, w: 0.7 },
            { z: 0.5, y: 0.65, w: 0.5 },
            { z: -0.6, y: 0.65, w: 0.55 },
            { z: -0.85, y: 0, w: 0.7 },
          ],
          ringZ: -0.3,
          ringX: 0,
          mountYaw: 0,
          ringRadius: 0.65,
          armor: { front: 50, side: 35, rear: 30, top: 15 },
          gun: { type: 'cannon', caliber: 40, length: 50, mantlet: 55 },
          gunY: 0.32,
      },
    ],
    casemate: { gun: { type: 'cannon', caliber: 75, length: 32, mantlet: 60 }, y: 0.5 },
    internals: [
      { id: 'engine', kind: 'engine', pos: [0, 0.45, -1.45], axis: 'z', mount: 'hull', cylinders: 8, bore: 130, stroke: 150 },
      { id: 'fuel-left', kind: 'fuel', pos: [0.82, 0.5, -0.2], axis: 'z', mount: 'hull', length: 1.2, radius: 0.25 },
      { id: 'fuel-right', kind: 'fuel', pos: [-0.82, 0.5, -0.2], axis: 'z', mount: 'hull', length: 1.2, radius: 0.25 },
      { id: 'ammo', kind: 'ammo', pos: [0, 0.45, 0], axis: 'z', mount: 'hull', rounds: 36 },
    ],
  }, { casemateSight: 'periscope' });
}

/**
 * Heavy rhomboid tank in the Mark V mould: wrap-around tracks, no turret, a raised commander's cab, a
 * 57 mm gun in a sponson on each side and an unditching beam. Thin plates and a small engine: slow.
 */
export function markVPreset(): Design {
  const d = withParts({
    version: 3,
    name: 'Mark V',
    hull: {
      shape: profile(1, [
        [4, 0.2], [3, 1.6], [-3, 1.6], [-4, 0.2], [-2.5, 0], [2.5, 0],
      ]),
      // The cab sits on the roof, rear half.
      upper: profile(0.8, [
        [-0.4, 1.4], [-0.7, 2], [-2.4, 2], [-2.6, 1.4],
      ]),
      armor: { front: 14, side: 12, rear: 10, top: 10 },
    },
    running: { style: 'wrap', wheelCount: 4, wheelRadius: 0.38, wheelStyle: 'large', sprocket: 'rear', trackWidth: 0.5, ends: NO_ENDS() },
    turrets: [],
    casemate: { gun: { type: 'cannon', caliber: 57, length: 25, mantlet: 20 }, y: 0.9 },
    sponsons: (['left', 'right'] as const).map((side) => ({
      side,
      z: 0,
      y: 1,
      bulge: 1.1,
      gun: { type: 'cannon', caliber: 57, length: 23, mantlet: 20 },
      armor: 12,
    })),
    beam: true,
    internals: [
      { id: 'engine', kind: 'engine', pos: [0, 0.6, -1.5], axis: 'z', mount: 'hull', cylinders: 6, bore: 110, stroke: 130 },
      { id: 'fuel-left', kind: 'fuel', pos: [0.6, 0.6, 1.2], axis: 'z', mount: 'hull', length: 1, radius: 0.2 },
      { id: 'fuel-right', kind: 'fuel', pos: [-0.6, 0.6, 1.2], axis: 'z', mount: 'hull', length: 1, radius: 0.2 },
      { id: 'ammo', kind: 'ammo', pos: [0, 0.6, 0.6], axis: 'z', mount: 'hull', rounds: 40 },
    ],
  }, { cupola: null });
  // The cupola goes on the cab roof, not the hull roof.
  const cupola = { id: 'cupola', kind: 'cupola' as const, type: 'hatch' as const, scale: 1, mount: { body: 'hull', pos: [0, 0, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number] } };
  const mount = snapToSurface(d, cupola, [0, 2, -1.5], [0, 1, 0]);
  if (mount) d.parts.push({ ...cupola, mount });
  return d;
}

/** The Mark V "female": the same hull, wrap tracks, cab and beam, but machine guns only (no cannon, no shells). */
export function markVFemalePreset(): Design {
  const d = markVPreset();
  const mg = { kind: 'mg' as const, caliber: 7.7, length: MG_GUN.length, mantlet: MG_GUN.mantlet };
  d.name = 'Mark V (female)';
  d.casemate = null;
  d.parts = d.parts.filter((p) => !(p.kind === 'sight' && p.gun === 'casemate'));
  d.sponsons = (d.sponsons ?? []).map((s) => ({ ...s, gun: { ...mg } }));
  d.bowGun = { gun: { ...mg }, y: 0.9 };
  d.internals = d.internals.filter((i) => i.kind !== 'ammo');
  d.internals.push({ id: 'mgbox', kind: 'mgbox', pos: [0, 0.6, 0.6], axis: 'z', mount: 'hull', rounds: 1000 });
  return d;
}
