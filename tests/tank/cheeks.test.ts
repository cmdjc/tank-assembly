import { describe, expect, it } from 'vitest';
import { applyShell, createDamageState } from '../../src/tank/damage';
import { computeStats, deckY, internalFits, ringFits, validate } from '../../src/tank/design';
import {
  bounds,
  buildSolid,
  cheekSpan,
  clipToCheeks,
  contains,
  hullSolids,
  plateThickness,
  raySolid,
  raySolids,
  turretSolidOf,
  type Face,
  type Solid,
} from '../../src/tank/geometry';
import { stalkerDesign } from '../../src/tank/levels';
import { resnapParts } from '../../src/tank/mounting';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Cheek, Design, Internal, Shape, V3 } from '../../src/tank/types';

/** 4 m long, 1 m high, 2 m wide. */
const BOX: Shape = [
  { z: 2, y: 0, w: 1 },
  { z: 2, y: 1, w: 1 },
  { z: -2, y: 1, w: 1 },
  { z: -2, y: 0, w: 1 },
];
const NOSE: Shape = [...BOX, { z: 3, y: 0.4, w: 0.8 }];

function solid(shape: Shape, cheek?: Cheek): Solid {
  const s = buildSolid(shape, cheek);
  if (!s) throw new Error('shape did not build');
  return s;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cheeksOf = (s: Solid): Face[] => s.faces.filter((f) => f.cls === 'cheek');

/** Convex, closed, outward and counter-clockwise. */
function expectSound(s: Solid): void {
  const verts = s.faces.flatMap((f) => f.verts);
  const sum: V3 = [0, 0, 0];
  for (const f of s.faces) {
    expect(Math.hypot(...f.normal)).toBeCloseTo(1);
    expect(f.area).toBeGreaterThan(0);
    for (const v of verts) expect(dot(f.normal, sub(v, f.verts[0]))).toBeLessThan(1e-6);
    for (let i = 0; i < f.verts.length; i++) {
      const [a, b, c] = [0, 1, 2].map((k) => f.verts[(i + k) % f.verts.length]);
      expect(Math.hypot(...sub(a, b))).toBeGreaterThan(1e-5);
      expect(dot(cross(sub(b, a), sub(c, b)), f.normal)).toBeGreaterThan(-1e-9);
    }
    for (let k = 0; k < 3; k++) sum[k] += f.normal[k] * f.area;
  }
  // A closed surface's area-weighted normals cancel.
  for (const v of sum) expect(v).toBeCloseTo(0, 5);
}

describe('cheek cut', () => {
  const cheek = { depth: 1, width: 0.5 };

  it('cuts a vertical plate across each front corner', () => {
    const s = solid(BOX, cheek);
    expectSound(s);
    const faces = cheeksOf(s);
    expect(faces).toHaveLength(2);
    expect(s.faces).toHaveLength(8);
    // Each removed corner is a triangle of 0.5 x 1 in plan, 1 m high.
    expect(s.volume).toBeCloseTo(8 - 2 * 0.25);
    for (const f of faces) {
      expect(f.normal[1]).toBeCloseTo(0);
      expect(Math.abs(f.normal[0])).toBeCloseTo(1 / Math.hypot(1, 0.5));
      expect(f.normal[2]).toBeCloseTo(0.5 / Math.hypot(1, 0.5));
      expect(f.area).toBeCloseTo(Math.hypot(1, 0.5));
    }
    expect(faces.map((f) => Math.sign(f.normal[0])).sort()).toEqual([-1, 1]);
    expect(contains(s, [0.95, 0.5, 1.9])).toBe(false);
    expect(contains(s, [-0.95, 0.5, 1.9])).toBe(false);
    expect(contains(s, [0.45, 0.5, 1.9])).toBe(true);
    expect(contains(s, [0.95, 0.5, 0.9])).toBe(true);
    expect(s.faces.find((f) => f.cls === 'front')!.area).toBeCloseTo(1);
  });

  it('is exactly the plain solid when depth or width is zero, negative or not a number', () => {
    for (const shape of [BOX, NOSE]) {
      const plain = buildSolid(shape);
      for (const none of [
        undefined,
        { depth: 0, width: 0 },
        { depth: 1, width: 0 },
        { depth: 0, width: 0.5 },
        { depth: -1, width: 0.5 },
        { depth: NaN, width: 0.5 },
        { depth: 1, width: Infinity },
      ]) {
        expect(buildSolid(shape, none)).toEqual(plain);
        expect(cheekSpan(shape, none)).toBeNull();
      }
    }
  });

  it('meets in a pointed nose at full width and stops at the rear at full depth', () => {
    const s = solid(BOX, { depth: 4, width: 1 });
    expectSound(s);
    expect(s.faces.map((f) => f.cls).sort()).toEqual(['bottom', 'cheek', 'cheek', 'rear', 'top']);
    expect(s.volume).toBeCloseTo(4);
    expect(bounds(s)).toEqual({ min: [-1, 0, -2], max: [1, 1, 2] });
    // Anything larger is clamped to the same solid.
    expect(solid(BOX, { depth: 99, width: 99 })).toEqual(s);
    expect(cheekSpan(BOX, { depth: 99, width: 99 })).toEqual({ front: 2, rear: -2, half: 1, depth: 4, width: 1 });
  });

  it('stays sound on a sloped nose with uneven widths, whatever the size', () => {
    for (const depth of [0.01, 0.3, 1, 2.5, 5]) {
      for (const width of [0.01, 0.2, 0.5, 0.8, 1]) {
        const s = solid(NOSE, { depth, width });
        expectSound(s);
        expect(s.volume).toBeLessThanOrEqual(solid(NOSE).volume + 1e-9);
      }
    }
    for (const shape of [leePreset().turrets[0].shape, scoutPreset().hull.shape, casematePreset().hull.shape]) {
      for (const depth of [0.05, 0.55, 3]) for (const width of [0.05, 0.45, 2]) expectSound(solid(shape, { depth, width }));
    }
  });

  it('copes with a cut through an existing corner', () => {
    expectSound(solid(NOSE, { depth: 1, width: 1 }));
    expectSound(solid(BOX, { depth: 4, width: 0.5 }));
  });

  it('is what a ray hits', () => {
    const s = solid(BOX, cheek);
    const hit = raySolid(s, [0.75, 0.5, 5], [0.75, 0.5, 0])!;
    expect(hit.face.cls).toBe('cheek');
    expect(hit.point[2]).toBeCloseTo(1.5);
    expect(raySolid(s, [0.2, 0.5, 5], [0.2, 0.5, 0])!.face.cls).toBe('front');
  });

  it('trims a line to the part that is still on the solid', () => {
    const s = solid(BOX, cheek);
    const [a, b] = clipToCheeks(s, [1, 1, 2], [-1, 1, 2])!;
    expect(a[0]).toBeCloseTo(0.5);
    expect(b[0]).toBeCloseTo(-0.5);
    expect(clipToCheeks(s, [1, 1, 2], [1, 0, 2])).toBeNull(); // the old corner edge is gone
    expect(clipToCheeks(solid(BOX), [1, 1, 2], [-1, 1, 2])).toEqual([[1, 1, 2], [-1, 1, 2]]);
  });

  it('uses the front thickness for a cheek plate until one is set', () => {
    const a = { front: 60, side: 30, rear: 20, top: 10 };
    expect(plateThickness(a, 'cheek')).toBe(60);
    expect(plateThickness({ ...a, cheek: 45 }, 'cheek')).toBe(45);
    expect(plateThickness(a, 'bottom')).toBe(10);
    expect(plateThickness(a, 'side')).toBe(30);
  });
});

/** A scout with a box hull: front plate at z = 2, sides at x = 1, deck at y = 1. */
function boxDesign(): Design {
  const d = scoutPreset();
  d.hull.shape = structuredClone(BOX);
  return resnapParts(d);
}

describe('cheeks on a design', () => {
  it('cuts hull, superstructure and turret separately', () => {
    const d = leePreset();
    const count = () => [...hullSolids(d).map((s) => cheeksOf(s).length), cheeksOf(turretSolidOf(d)!).length];
    expect(count()).toEqual([0, 0, 0]);
    d.hull.cheek = { depth: 0.6, width: 0.4 };
    expect(count()).toEqual([2, 0, 0]);
    d.hull.upperCheek = { depth: 0.6, width: 0.4 };
    d.turrets[0].cheek = { depth: 0.3, width: 0.3 };
    expect(count()).toEqual([2, 2, 2]);
  });

  it('changes nothing when zero', () => {
    const d = leePreset();
    const z = leePreset();
    z.hull.cheek = { depth: 0, width: 0.4 };
    z.hull.upperCheek = { depth: 0.5, width: 0 };
    z.turrets[0].cheek = { depth: 0, width: 0 };
    z.hull.armor.cheek = 200;
    z.turrets[0].armor.cheek = 10;
    expect(computeStats(z)).toEqual(computeStats(d));
    expect(validate(z)).toEqual(validate(d));
    expect(hullSolids(z)).toEqual(hullSolids(d));
  });

  it('weighs and prices the cheek plate by its own thickness', () => {
    const d = boxDesign();
    d.hull.cheek = { depth: 1, width: 0.5 };
    d.hull.armor.cheek = 100;
    const thick = computeStats(d);
    d.hull.armor.cheek = 50;
    const thin = computeStats(d);
    const area = 2 * Math.hypot(1, 0.5) * 1;
    expect(thick.mass - thin.mass).toBeCloseTo(area * 0.05 * 7850, 3);
    expect(thick.cost).toBeGreaterThan(thin.cost);
  });

  it('counts the cheek in the armor a level shot meets', () => {
    const d = boxDesign();
    d.hull.armor = { front: 60, side: 40, rear: 20, top: 10, cheek: 20 };
    d.hull.cheek = { depth: 1, width: 0.5 };
    const n = Math.hypot(1, 0.5);
    const a = computeStats(d).armor;
    expect(a.front).toBeCloseTo((20 * n) / 0.5);
    expect(a.side).toBeCloseTo(20 * n);
    expect(a.rear).toBe(20);
  });

  it('does not let an internal poke through a cheek', () => {
    const d = boxDesign();
    const rack: Internal = { id: 'corner', kind: 'ammo', pos: [0.7, 0.5, 1.6], axis: 'z', mount: 'hull', rounds: 10 };
    d.internals = [...d.internals.filter((i) => i.kind !== 'ammo'), rack];
    expect(validate(d)).toEqual([]);
    expect(internalFits(d, rack)).toBe(true);
    d.hull.cheek = { depth: 1.5, width: 0.8 };
    expect(internalFits(d, rack)).toBe(false);
    expect(validate(resnapParts(d))).toEqual(['Ammo rack "corner" does not fit inside the hull.']);
  });

  it('checks internals in the turret against the turret cheeks', () => {
    const d = scoutPreset();
    const rack: Internal = { id: 'ready', kind: 'ammo', pos: [0.3, 0.2, 0.3], axis: 'z', mount: 't1', rounds: 3 };
    d.internals.push(rack);
    expect(validate(d)).toEqual([]);
    d.turrets[0].cheek = { depth: 1.2, width: 0.65 };
    expect(validate(d)).toContain('Ammo rack "ready" does not fit inside the turret.');
  });

  it('needs the whole turret ring behind the hull cheeks', () => {
    const d = boxDesign();
    d.turrets[0].ringZ = 1.3;
    const solids = () => hullSolids(d);
    expect(ringFits(solids(), 1.3, 0.6)).toBe(true);
    d.hull.cheek = { depth: 2, width: 1 };
    expect(ringFits(solids(), 1.3, 0.6)).toBe(false);
    expect(validate(d)).toContain('The turret ring does not fit on a level part of the hull deck.');
    expect(deckY(d)).toBe(1); // the deck height on the centreline does not move
    // A circle that clears the cheek plates fits, though its bounding square would not.
    d.hull.cheek = { depth: 1, width: 0.5 };
    expect(ringFits(solids(), 1.3, 0.6)).toBe(true);
    expect(ringFits(solids(), 1.6, 0.6)).toBe(false);
  });

  it('mounts the hull gun on a pointed nose, at the point', () => {
    const d = casematePreset();
    d.hull.shape = structuredClone(BOX);
    d.casemate!.y = 0.5;
    d.internals = [];
    d.hull.cheek = { depth: 1, width: 1 };
    const hit = raySolids(hullSolids(d), [0, 0.5, 100], [0, 0.5, -100])!;
    expect(hit.face.cls).toBe('cheek');
    expect(hit.point[2]).toBeCloseTo(2);
    expect(validate(d).filter((e) => e.includes('hull gun'))).toEqual([]);
  });

  it('rejects cheek values out of range', () => {
    const d = boxDesign();
    d.hull.upper = structuredClone(BOX);
    d.hull.cheek = { depth: -1, width: 0.5 };
    d.hull.upperCheek = { depth: 1, width: NaN };
    d.turrets[0].cheek = { depth: 99, width: 0.5 };
    d.hull.armor.cheek = 5;
    d.turrets[0].armor.cheek = 500;
    const errors = validate(d).join('\n');
    expect(errors).toContain('Hull cheek depth');
    expect(errors).toContain('Superstructure cheek width');
    expect(errors).toContain('Turret cheek depth');
    expect(errors).toContain('Hull cheek armor');
    expect(errors).toContain('Turret cheek armor');
  });
});

describe('shells on a cheek', () => {
  /** A level shot from straight ahead into the right-hand cheek. */
  function shoot(cheek: Cheek, thickness: number, penetration: number, mantlet?: number) {
    const d = boxDesign();
    d.hull.armor = { front: 10, side: 10, rear: 10, top: 10, cheek: thickness };
    d.hull.cheek = cheek;
    const x = 1 - cheek.width / 2;
    const hit = raySolids(hullSolids(d), [x, 0.5, 5], [x, 0.5, 0])!;
    expect(hit.face.cls).toBe('cheek');
    return applyShell(
      d,
      createDamageState(d),
      { solid: 'hull', face: hit.face, point: hit.point, dir: [0, 0, -1], mantlet },
      { penetration, damage: 40, caliber: 75 },
      () => 1,
    ).result;
  }

  it('meets the cheek thickness at the cheek angle', () => {
    // cos = 0.5 / hyp(1, 0.5) = 0.447, so 60 mm counts as 134 mm.
    expect(shoot({ depth: 1, width: 0.5 }, 60, 133)).toBe('bounced');
    expect(shoot({ depth: 1, width: 0.5 }, 60, 136)).toBe('penetrated');
    // A blunter cheek of the same plate is easier to get through.
    expect(shoot({ depth: 0.2, width: 0.5 }, 60, 70)).toBe('penetrated');
  });

  it('ricochets off a very sharp cheek', () => {
    expect(shoot({ depth: 1, width: 0.25 }, 10, 500)).toBe('ricochet');
  });

  it('lets a mantlet in the way count, as on a front plate', () => {
    expect(shoot({ depth: 1, width: 0.5 }, 30, 80)).toBe('penetrated');
    expect(shoot({ depth: 1, width: 0.5 }, 30, 80, 60)).toBe('bounced');
  });
});

describe('cheeks on the presets', () => {
  it('shows them on the assault gun, and so on the stalker built from it', () => {
    for (const d of [casematePreset(), stalkerDesign()]) {
      expect(cheeksOf(hullSolids(d)[0])).toHaveLength(2);
      expect(validate(d)).toEqual([]);
    }
  });
});
