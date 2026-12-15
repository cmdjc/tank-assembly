import { describe, expect, it } from 'vitest';
import { coverLeft } from '../../src/tank/camo';
import { concealment, type ConcealmentTarget } from '../../src/tank/concealment';
import { computeStats, validate } from '../../src/tank/design';
import { boundsOf, turretSolidById } from '../../src/tank/geometry';
import { allowedBodies, mountPoint, onSurface, resnapParts, snapToSurface } from '../../src/tank/mounting';
import { obstruction } from '../../src/tank/obstruction';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { Terrain } from '../../src/tank/terrain';
import { eyesOf, samplePoints, type Looker } from '../../src/tank/spotting';
import { turretOriginOf } from '../../src/tank/turrets';
import type { Design, Foliage, Part, V3 } from '../../src/tank/types';

/** The lee with a second turret standing on the first one's roof. */
function stacked(): Design {
  const d = leePreset();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringZ: 0, ringRadius: 0.4 }];
  return d;
}
const roofOf = (d: Design, id: string): V3 => {
  const o = turretOriginOf(d, id);
  return [o[0], o[1] + boundsOf([turretSolidById(d, id)!])!.max[1], o[2]];
};
const bunchOn = (d: Design, id: string, point: V3, body: string): Foliage => {
  const f: Foliage = { id, kind: 'foliage', scale: 1, mount: { body, pos: [0, 0, 0], normal: [0, 1, 0] } };
  return { ...f, mount: snapToSurface(d, f, point, [0, 1, 0])! };
};

describe('parts on any turret', () => {
  it('snaps to the roof of the second turret and reports its hull-frame position', () => {
    const d = stacked();
    const target = roofOf(d, 't2');
    const f = bunchOn(d, 'f1', target, 't2');
    expect(f.mount.body).toBe('t2');
    const p = mountPoint(d, f.mount);
    for (let i = 0; i < 3; i++) expect(p[i]).toBeCloseTo(target[i], 1);
    expect(mountPoint(d, { body: 't2', pos: [0, 0, 0], normal: [0, 1, 0] })).toEqual(turretOriginOf(d, 't2'));
    expect(onSurface(d, f)).toBe(true);
  });

  it('allows cupolas and foliage on every turret, sights only on their own', () => {
    const d = stacked();
    const cupola = d.parts.find((p) => p.kind === 'cupola')!;
    expect(allowedBodies(d, cupola)).toEqual(expect.arrayContaining(['t1', 't2', 'upper', 'hull']));
    const sight = { ...d.parts.find((p) => p.kind === 'sight')!, gun: 't2' } as Part;
    expect(allowedBodies(d, sight)).toEqual(['t2']);
  });

  it('refits a part with its own turret when that turret changes shape', () => {
    const d = stacked();
    const f = bunchOn(d, 'f1', roofOf(d, 't2'), 't2');
    d.foliage = [f];
    const before = roofOf(d, 't2')[1];
    d.turrets[1].shape = d.turrets[1].shape.map((c) => ({ ...c, y: c.y * 1.5 }));
    const out = resnapParts(d);
    expect(out.foliage[0].mount.body).toBe('t2');
    expect(onSurface(out, out.foliage[0])).toBe(true);
    expect(mountPoint(out, out.foliage[0].mount)[1]).toBeGreaterThan(before);
  });

  it('refits a part on a turret that moved with its parent', () => {
    const d = stacked();
    d.foliage = [bunchOn(d, 'f1', roofOf(d, 't2'), 't2')];
    const raised = structuredClone(d);
    raised.turrets[0].shape = raised.turrets[0].shape.map((c) => ({ ...c, y: c.y + 0.3 }));
    const out = resnapParts(raised);
    expect(out.foliage[0].mount.body).toBe('t2');
    expect(onSurface(out, out.foliage[0])).toBe(true);
  });

  it('moves a part whose turret is gone to the armor that is left, without throwing', () => {
    const d = stacked();
    d.foliage = [bunchOn(d, 'f1', roofOf(d, 't2'), 't2')];
    d.turrets = [d.turrets[0]];
    let out = d;
    expect(() => (out = resnapParts(d))).not.toThrow();
    expect(onSurface(out, out.foliage[0])).toBe(true);
    expect(out.foliage[0].mount.body).not.toBe('t2');
  });
});

describe('validation of ids', () => {
  it('rejects a part, foliage, sight or internal naming a missing turret', () => {
    const d = leePreset();
    d.foliage = [{ id: 'f9', kind: 'foliage', scale: 1, mount: { body: 'ghost', pos: [0, 1, 0], normal: [0, 1, 0] } }];
    expect(validate(d).some((e) => e.includes('ghost'))).toBe(true);
    const s = leePreset();
    const sight = s.parts.find((p) => p.kind === 'sight') as Extract<Part, { kind: 'sight' }>;
    sight.gun = 'ghost';
    expect(validate(s).some((e) => e.includes('ghost'))).toBe(true);
    const c = leePreset();
    c.parts.find((p) => p.kind === 'cupola')!.mount.body = 'ghost';
    expect(validate(c).some((e) => e.includes('ghost'))).toBe(true);
    const i = leePreset();
    i.internals.find((x) => x.kind === 'ammo')!.mount = 'ghost';
    expect(validate(i).some((e) => e.includes('ghost'))).toBe(true);
  });

  it('never throws for unknown ids', () => {
    const d = leePreset();
    d.parts.forEach((p) => (p.mount.body = 'ghost'));
    d.foliage = [{ id: 'f9', kind: 'foliage', scale: 1, mount: { body: 'ghost', pos: [0, 1, 0], normal: [0, 1, 0] } }];
    expect(() => validate(d)).not.toThrow();
    expect(() => computeStats(d)).not.toThrow();
    expect(() => resnapParts(d)).not.toThrow();
    expect(() => d.parts.forEach((p) => mountPoint(d, p.mount))).not.toThrow();
  });
});

describe('nets over turrets', () => {
  it('a turret net loads every turret', () => {
    const none = computeStats({ ...stacked(), nets: 'none' }).turretTurnRates;
    const net = computeStats({ ...stacked(), nets: 'turret' }).turretTurnRates;
    expect(net.t1).toBeLessThan(none.t1);
    expect(net.t2).toBeLessThan(none.t2);
  });

  it('a turret net is valid with turrets and covers parts on each of them', () => {
    const d = stacked();
    const p = d.parts.find((x) => x.kind === 'cupola')!;
    for (const body of ['t1', 't2']) {
      const q = { ...p, mount: { ...p.mount, body } } as Part;
      expect(obstruction(q, { foliage: [], nets: 'turret' })).toBeGreaterThan(0);
      expect(obstruction(q, { foliage: [], nets: 'hull' })).toBe(0);
    }
  });
});

describe('concealment size', () => {
  const sizeOf = (d: Design): number => {
    const t: ConcealmentTarget = { design: d, pos: [0, 0.6, 0], motion: 0, revealed: false, foliage: [], nets: 'none' };
    return concealment(t, [0, 2.6, -200], { terrain: new Terrain(), bushes: [], trees: [] }).size;
  };

  it('uses the highest roof of stacked turrets', () => {
    const one = leePreset();
    const two = stacked();
    expect(sizeOf(two)).toBeLessThan(sizeOf(one));
  });

  it('counts a second turret on the deck that is taller than the first', () => {
    const d = leePreset();
    const tall = { ...structuredClone(d.turrets[0]), id: 't2', parent: null, ringZ: -1.2 };
    tall.shape = tall.shape.map((c) => ({ ...c, y: c.y * 2 }));
    d.turrets = [d.turrets[0], tall];
    expect(sizeOf(d)).toBeLessThan(sizeOf(leePreset()));
  });

  it('sample points use the highest turret roof', () => {
    const d = stacked();
    const pts = samplePoints(d, turretOriginOf(d, 't1'));
    expect(pts[0][1]).toBeCloseTo(roofOf(d, 't2')[1], 5);
  });
});

describe('eyes on a child turret', () => {
  const looker = (d: Design, over: Partial<Looker> = {}): Looker => ({
    design: d,
    parts: Object.fromEntries(d.parts.map((p) => [p.id, 100])),
    open: false,
    turretYaw: 0,
    turretOrigin: turretOriginOf(d, 't1'),
    guns: [{ slot: 't1', yaw: 0, pitch: 0 }, { slot: 't2', yaw: 0, pitch: 0 }],
    toWorld: (p) => p,
    ...over,
  });

  it('puts a part on t2 at t2 origin plus its offset, and turns it with both yaws', () => {
    const d = stacked();
    const cup = d.parts.find((p) => p.kind === 'cupola')!;
    cup.mount = { body: 't2', pos: [0.1, 0, 0], normal: [0, 1, 0] };
    const flat = eyesOf(looker(d)).find((e) => e.partId === cup.id)!;
    const o = turretOriginOf(d, 't2');
    expect(flat.pos[0]).toBeCloseTo(o[0] + 0.1, 5);
    expect(flat.pos[2]).toBeCloseTo(o[2], 5);
    expect(flat.pos[1]).toBeGreaterThan(o[1]);
    const turned = eyesOf(looker(d, { turretYaws: { t1: Math.PI, t2: 0 } })).find((e) => e.partId === cup.id)!;
    expect(turned.pos[0]).toBeCloseTo(o[0] - 0.1, 5);
  });
});

describe('foliage on a child turret', () => {
  it('is knocked off by id like any other and only blocks parts on its own body', () => {
    const d = stacked();
    d.foliage = [bunchOn(d, 'f1', roofOf(d, 't2'), 't2')];
    expect(coverLeft(d, ['f1']).foliage).toEqual([]);
    const p = d.parts.find((x) => x.kind === 'cupola')!;
    const onT2 = { ...p, mount: { ...d.foliage[0].mount } } as Part;
    const onT1 = { ...p, mount: { ...d.foliage[0].mount, body: 't1' } } as Part;
    expect(obstruction(onT2, { foliage: d.foliage, nets: 'none' })).toBeGreaterThan(0);
    expect(obstruction(onT1, { foliage: d.foliage, nets: 'none' })).toBe(0);
  });
});

describe('one turret is unchanged', () => {
  it('the scout still validates', () => {
    expect(validate(scoutPreset())).toEqual([]);
  });
});
