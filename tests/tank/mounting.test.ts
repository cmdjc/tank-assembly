import { describe, expect, it } from 'vitest';
import { cloneDesign, computeStats, turretPivot, validate } from '../../src/tank/design';
import { bulwarkDesign, gruntDesign, raiderDesign, stalkerDesign } from '../../src/tank/levels';
import { defaultParts, mountPoint, onSurface, resnapParts, snapToSurface } from '../../src/tank/mounting';
import { partSpec } from '../../src/tank/optics';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Part, PartKind, Shape, V3 } from '../../src/tank/types';

const of = <K extends PartKind>(d: Design, kind: K) => d.parts.filter((p) => p.kind === kind) as Extract<Part, { kind: K }>[];
const driver = (d: Design) => of(d, 'driver')[0];
const cupola = (d: Design) => of(d, 'cupola')[0];
const MAKERS = [scoutPreset, casematePreset, leePreset, gruntDesign, raiderDesign, stalkerDesign, bulwarkDesign];
const box = (w: number, y: number, front = 2, rear = -2): Shape => [
  { z: front, y: 0, w },
  { z: front, y, w },
  { z: rear, y, w },
  { z: rear, y: 0, w },
];
/** A plain box hull without a turret, with its parts snapped on. */
function boxTank(): Design {
  const d = casematePreset();
  d.hull.shape = box(1, 1);
  delete d.hull.cheek;
  return resnapParts(d);
}

describe('fitted parts of the stock tanks', () => {
  for (const make of MAKERS) {
    const d = make();
    it(`${d.name}: a driver viewport, a cupola and a sight per gun, all on the armor`, () => {
      expect(of(d, 'driver')).toHaveLength(1);
      expect(of(d, 'cupola')).toHaveLength(1);
      expect(of(d, 'sight').map((s) => s.gun).sort()).toEqual(
        [d.casemate ? 'casemate' : null, d.turret ? 'turret' : null].filter(Boolean),
      );
      for (const p of d.parts) expect(onSurface(d, p), p.id).toBe(true);
      expect(validate(d)).toEqual([]);
    });
  }
});

describe('mounting', () => {
  it('gives the hull-frame point of a mount', () => {
    const d = scoutPreset();
    const pivot = turretPivot(d)!;
    const c = cupola(d);
    expect(c.mount.body).toBe('turret');
    expect(mountPoint(d, c.mount)).toEqual(c.mount.pos.map((v, i) => v + pivot[i]));
    expect(mountPoint(d, driver(d).mount)).toEqual(driver(d).mount.pos);
  });

  it('snaps a point to the nearest face the part may use', () => {
    const d = boxTank();
    const front = snapToSurface(d, driver(d), [0.4, 0.5, 2.3])!;
    expect(front).toEqual({ body: 'hull', pos: [0.4, 0.5, 2], normal: [0, 0, 1] });
    // A cupola only goes on a roof.
    const roof = snapToSurface(d, cupola(d), [0.4, 0.5, 2.3])!;
    expect(roof.pos[1]).toBeCloseTo(1);
    expect(roof.normal).toEqual([0, 1, 0]);
  });

  it('snaps onto the turret, in turret coordinates', () => {
    const d = scoutPreset();
    const pivot = turretPivot(d)!;
    const m = snapToSurface(d, cupola(d), [0, pivot[1] + 2, pivot[2]])!;
    expect(m.body).toBe('turret');
    expect(m.pos[1]).toBeCloseTo(0.55);
    expect(onSurface(d, { ...cupola(d), mount: m })).toBe(true);
  });

  it('keeps a turret gun sight on the turret and a hull gun sight on the hull', () => {
    const d = leePreset();
    const [turretSight, hullSight] = ['turret', 'casemate'].map((g) => of(d, 'sight').find((s) => s.gun === g)!);
    expect(snapToSurface(d, turretSight, [0, 0, 3])!.body).toBe('turret');
    expect(['hull', 'upper']).toContain(snapToSurface(d, hullSight, [0, 3, 0])!.body);
  });

  it('knows what is not on the surface', () => {
    const d = boxTank();
    const p = driver(d);
    const at = (pos: V3, normal: V3 = [0, 0, 1]): boolean => onSurface(d, { ...p, mount: { body: 'hull', pos, normal } });
    expect(at([0, 0.5, 2])).toBe(true);
    expect(at([0, 0.5, 2.3])).toBe(false); // floating
    expect(at([0, 0.5, 1.5])).toBe(false); // buried
    expect(at([1.5, 0.5, 2])).toBe(false); // beside the plate
    expect(at([0, 0.5, 2], [1, 0, 0])).toBe(false); // wrong way round
    expect(at([0, 0.5, -2], [0, 0, -1])).toBe(false); // a viewport does not look backwards
    expect(onSurface(d, { ...p, mount: { body: 'turret', pos: [0, 0.5, 2], normal: [0, 0, 1] } })).toBe(false);
  });

  it('counts a shallow glacis as a front plate, though the deck is not one', () => {
    const d = boxTank();
    // A wedge nose: the glacis is some 70 degrees from the vertical and the plate under it faces down.
    d.hull.shape = [
      { z: -2, y: 0, w: 1 },
      { z: -2, y: 1, w: 1 },
      { z: 0.5, y: 1, w: 1 },
      { z: 2.4, y: 0.35, w: 1 },
      { z: 2, y: 0, w: 1 },
    ];
    d.parts = defaultParts(d);
    expect(d.parts.map((p) => p.kind)).toEqual(['driver', 'cupola', 'sight']);
    for (const p of d.parts) expect(onSurface(d, p), p.id).toBe(true);
    expect(driver(d).mount.normal[2]).toBeGreaterThan(0.25);
    expect(onSurface(d, { ...driver(d), mount: { body: 'hull', pos: [0, 1, -1], normal: [0, 1, 0] } })).toBe(false);
  });

  it('refuses a spot buried in the superstructure or under the turret ring', () => {
    const d = leePreset();
    const c = cupola(d);
    const up: V3 = [0, 1, 0];
    // The lower deck under the superstructure.
    expect(onSurface(d, { ...c, mount: { body: 'hull', pos: [0, 0.8, 0], normal: up } })).toBe(false);
    // The superstructure roof inside the ring.
    expect(onSurface(d, { ...c, mount: { body: 'upper', pos: [0, 1.45, -0.3], normal: up } })).toBe(false);
    expect(onSurface(d, { ...c, mount: { body: 'upper', pos: [0, 1.45, -1.2], normal: up } })).toBe(true);
    const snapped = snapToSurface({ ...d, turret: d.turret }, c, [0, 1.45, -0.3], up)!;
    if (snapped.body !== 'turret') expect(onSurface(d, { ...c, mount: snapped })).toBe(true);
  });
});

describe('resnapParts', () => {
  it('returns the same design when every part is still on the armor', () => {
    const d = leePreset();
    expect(resnapParts(d)).toBe(d);
  });

  it('follows a roof that rises, falls or narrows', () => {
    for (const [w, y] of [[1, 1.4], [1, 0.7], [0.5, 1]] as const) {
      const d = cloneDesign(boxTank());
      d.hull.shape = box(w, y);
      const out = resnapParts(d);
      expect(cupola(out).mount.pos[1]).toBeCloseTo(y);
      expect(cupola(out).mount.normal).toEqual([0, 1, 0]);
      for (const p of out.parts) expect(onSurface(out, p), p.id).toBe(true);
    }
  });

  it('keeps a part on its own face when another is nearer', () => {
    const d = cloneDesign(boxTank());
    const p = driver(d);
    p.type = 'periscope'; // may sit on the roof or the front
    p.mount = { body: 'hull', pos: [0, 1, 1.9], normal: [0, 1, 0] };
    d.hull.shape = box(1, 1.3); // the front plate is now 0.1 m away, the roof 0.3 m
    expect(driver(resnapParts(d)).mount).toEqual({ body: 'hull', pos: [0, 1.3, 1.9], normal: [0, 1, 0] });
  });

  it('follows the armor when cheeks are cut', () => {
    for (const make of [scoutPreset, casematePreset, leePreset]) {
      const d = make();
      const cheek = { depth: 1.5, width: 0.9 };
      d.hull.cheek = cheek;
      if (d.hull.upper) d.hull.upperCheek = cheek;
      if (d.turret) d.turret.cheek = { depth: 0.6, width: 0.45 };
      const out = resnapParts(d);
      for (const p of out.parts) expect(onSurface(out, p), `${d.name} ${p.id}`).toBe(true);
    }
  });

  it('drops the sight of a removed gun and moves the cupola off a removed turret', () => {
    const d = leePreset();
    d.turret = null;
    const out = resnapParts(d);
    expect(of(out, 'sight').map((s) => s.gun)).toEqual(['casemate']);
    expect(['hull', 'upper']).toContain(cupola(out).mount.body);
    for (const p of out.parts) expect(onSurface(out, p), p.id).toBe(true);
  });

  it('moves parts off a removed superstructure', () => {
    const d = leePreset();
    d.hull.upper = null;
    d.turret = null;
    d.parts.find((p) => p.kind === 'driver')!.mount = { body: 'upper', pos: [-0.4, 1.1, 1.4], normal: [0, 0.7, 0.7] };
    const out = resnapParts(d);
    expect(driver(out).mount.body).toBe('hull');
    for (const p of out.parts) expect(onSurface(out, p), p.id).toBe(true);
  });

  it('does not change its input', () => {
    const d = boxTank();
    d.hull.shape = box(1, 1.3);
    const before = structuredClone(d);
    resnapParts(d);
    expect(d).toEqual(before);
  });
});

describe('defaultParts', () => {
  it('fits a visor, a slit cupola and a telescopic sight per gun', () => {
    const d = leePreset();
    d.parts = [];
    d.parts = defaultParts(d);
    expect(d.parts.map((p) => `${p.kind}:${p.type}`)).toEqual(['driver:visor', 'cupola:slit', 'sight:telescopic', 'sight:telescopic']);
    expect(validate(d)).toEqual([]);
  });

  it('does not reuse the id of an internal', () => {
    const d = scoutPreset();
    d.internals[3].id = 'driver';
    const ids = [...d.internals, ...defaultParts(d)].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('fitted parts in validation', () => {
  const errors = (mutate: (d: Design) => void, make = leePreset): string[] => {
    const d = make();
    mutate(d);
    return validate(d);
  };

  it('requires exactly one driver viewport', () => {
    const msg = 'The tank needs exactly one driver viewport.';
    expect(errors((d) => void (d.parts = d.parts.filter((p) => p.kind !== 'driver')))).toContain(msg);
    expect(errors((d) => void d.parts.push({ ...driver(d), id: 'driver-2' }))).toContain(msg);
  });

  it('allows at most one cupola, and none at all', () => {
    expect(errors((d) => void (d.parts = d.parts.filter((p) => p.kind !== 'cupola')))).toEqual([]);
    expect(errors((d) => void d.parts.push({ ...cupola(d), id: 'cupola-2' }))).toContain('Only one commander cupola can be fitted.');
  });

  it('allows at most one sight per gun, and only for a gun the tank has', () => {
    expect(errors((d) => void (d.parts = d.parts.filter((p) => p.kind !== 'sight')))).toEqual([]);
    expect(errors((d) => void d.parts.push({ ...of(d, 'sight')[0], id: 'spare' }))).toContain('The turret gun can have only one sight.');
    expect(
      errors((d) => void d.parts.push({ ...of(d, 'sight')[0], id: 'spare', gun: 'casemate' }), scoutPreset),
    ).toContainEqual(expect.stringMatching(/"spare".*no hull gun/));
  });

  it('names a part that is off the armor', () => {
    expect(errors((d) => void (driver(d).mount.pos = [0, 3, 0]))).toContain('Driver viewport "driver" is not mounted on the armor.');
  });

  it('checks the size and magnification settings and the ids', () => {
    expect(errors((d) => void (driver(d).scale = 3))).toContainEqual(expect.stringMatching(/size must be between 0.75 and 1.5/));
    expect(errors((d) => void (of(d, 'sight')[0].magnification = 20))).toContainEqual(expect.stringMatching(/magnification must be between 2 and 8/));
    expect(errors((d) => void (cupola(d).id = 'driver'))).toContain('Two parts share the id "driver".');
  });
});

describe('fitted parts in stats', () => {
  it('adds their mass and cost', () => {
    const d = leePreset();
    const bare = { ...d, parts: [] as Part[] };
    const [a, b] = [computeStats(bare), computeStats(d)];
    const mass = d.parts.reduce((sum, p) => sum + partSpec(p).mass, 0);
    const cost = d.parts.reduce((sum, p) => sum + partSpec(p).cost, 0);
    expect(mass).toBeGreaterThan(100);
    expect(b.mass - a.mass).toBeCloseTo(mass);
    expect(Math.abs(b.cost - a.cost - cost)).toBeLessThanOrEqual(1);
    expect(b.turretTurnRate).toBeLessThan(a.turretTurnRate);
  });

  it('keeps every stock tank in the levels it fit before', () => {
    expect(computeStats(scoutPreset()).cost).toBeLessThanOrEqual(5000);
    expect(computeStats(casematePreset()).cost).toBeLessThanOrEqual(5000);
    expect(computeStats(leePreset()).cost).toBeLessThanOrEqual(8000);
  });
});
