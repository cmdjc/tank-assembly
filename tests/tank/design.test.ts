import { describe, expect, it } from 'vitest';
import { cloneDesign, computeStats, deckY, internalBox, maxCaliber, turretPivot, validate } from '../../src/tank/design';
import { buildSolid, hullSolids, raySolids, topOfSolids } from '../../src/tank/geometry';
import { ammoSpec, engineSpec, fuelSpec, gunSpec } from '../../src/tank/parts';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Internal, Shape } from '../../src/tank/types';

type Kind<K> = Extract<Internal, { kind: K }>;
const find = <K extends Internal['kind']>(d: Design, kind: K) => d.internals.find((i) => i.kind === kind) as Kind<K>;
const box = (y = 1): Shape => [
  { z: 2, y: 0, w: 1 },
  { z: 2, y, w: 1 },
  { z: -2, y, w: 1 },
  { z: -2, y: 0, w: 1 },
];
const numbers = (v: unknown): number[] =>
  typeof v === 'number' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(numbers) : [];

describe('component formulas', () => {
  it('sizes an engine from its cylinders', () => {
    const e = engineSpec({ cylinders: 4, bore: 100, stroke: 100 });
    expect(e.litres).toBeCloseTo(Math.PI);
    expect(e.power).toBeCloseTo(18 * Math.PI);
    expect(e.mass).toBeCloseTo(100 + 25 * Math.PI);
    expect(e.length).toBeCloseTo(0.58);
    expect(e.radius).toBeCloseTo(0.27);
    expect(e.burn).toBeCloseTo(0.144 * Math.PI);
  });

  it('sizes fuel, ammo and guns', () => {
    expect(fuelSpec({ length: 1, radius: 0.2 }).litres).toBeCloseTo(40 * Math.PI);
    expect(fuelSpec({ length: 1, radius: 0.2 }).mass).toBeCloseTo(30 + 32 * Math.PI);
    const a = ammoSpec({ rounds: 4 }, 100);
    expect(a.length).toBeCloseTo(0.65);
    expect(a.radius).toBeCloseTo(0.1495);
    expect(a.mass).toBeCloseTo(48 * (100 / 75) ** 3);
    const g = gunSpec({ type: 'cannon', caliber: 75, length: 40, mantlet: 50 });
    expect(g).toMatchObject({ damage: 75, reload: 3, shellSpeed: 460, barrel: 3 });
    expect(g.penetration).toBeCloseTo(105);
    expect(g.mass).toBeCloseTo(787.5);
  });

  it('grows power, burn and size with bore', () => {
    const small = engineSpec({ cylinders: 6, bore: 100, stroke: 120 });
    const big = engineSpec({ cylinders: 6, bore: 140, stroke: 120 });
    for (const k of ['power', 'burn', 'length', 'mass'] as const) expect(big[k]).toBeGreaterThan(small[k]);
  });
});

describe('design geometry', () => {
  it('boxes a cylinder along its axis', () => {
    const d = scoutPreset();
    const fuel: Internal = { id: 'f', kind: 'fuel', pos: [0, 1, 2], axis: 'z', mount: 'hull', length: 1, radius: 0.2 };
    expect(internalBox(fuel, d)).toEqual({ min: [-0.2, 0.8, 1.5], max: [0.2, 1.2, 2.5] });
    expect(internalBox({ ...fuel, axis: 'x' }, d)).toEqual({ min: [-0.5, 0.8, 1.8], max: [0.5, 1.2, 2.2] });
  });

  it('takes the largest caliber for ammo', () => {
    const d = leePreset();
    expect(maxCaliber(d)).toBe(Math.max(d.turrets[0].gun.caliber, d.casemate!.gun.caliber));
  });

  it('puts the turret pivot on the deck', () => {
    const d = scoutPreset();
    expect(deckY(d)).toBeCloseTo(1);
    expect(turretPivot(d)).toEqual([0, deckY(d), d.turrets[0].ringZ]);
    expect(deckY(casematePreset())).toBeNull();
    expect(turretPivot(casematePreset())).toBeNull();
  });

  it('clones deeply', () => {
    const d = scoutPreset();
    const c = cloneDesign(d);
    expect(c).toEqual(d);
    c.hull.shape[0].z += 1;
    c.internals[0].pos[0] += 1;
    expect(d).toEqual(scoutPreset());
  });
});

describe('presets', () => {
  it.each<[string, () => Design, number, boolean, boolean]>([
    ['scout', scoutPreset, 5000, true, false],
    ['casemate', casematePreset, 5000, false, true],
    ['lee', leePreset, 8000, true, true],
  ])('%s is valid, affordable and has the right guns', (_n, make, cap, turret, casemate) => {
    const d = make();
    expect(validate(d)).toEqual([]);
    const s = computeStats(d);
    expect(s.cost).toBeLessThanOrEqual(cap);
    expect(d.turrets.length > 0).toBe(turret);
    expect(!!d.casemate).toBe(casemate);
    expect(s.guns.map((g) => g.slot)).toEqual([...(turret ? ['t1'] : []), ...(casemate ? ['casemate'] : [])]);
    expect(new Set(d.internals.map((i) => i.id)).size).toBe(d.internals.length);
  });

  it.each([scoutPreset, casematePreset, leePreset])('%o has a sloped glacis', (make) => {
    const front = hullSolids(make()).flatMap((x) => x.faces).filter((f) => f.cls === 'front');
    expect(front.some((f) => f.normal[1] > 0.7)).toBe(true);
  });
});

describe('computeStats', () => {
  const boxed = () => {
    const d = scoutPreset();
    d.hull.shape = box();
    d.hull.armor = { front: 50, side: 40, rear: 30, top: 20 };
    return d;
  };

  it('reads effective armor off a box', () => {
    expect(computeStats(boxed()).armor).toEqual({ front: 50, side: 40, rear: 30 });
  });

  it('raises mass, cost and front armor with a thicker front plate', () => {
    const a = computeStats(boxed());
    const d = boxed();
    d.hull.armor.front = 80;
    const b = computeStats(d);
    expect(b.mass - a.mass).toBeCloseTo(2 * 0.03 * 7850); // 2 m2 plate, 30 mm more
    expect(b.cost).toBeGreaterThan(a.cost);
    expect(b.armor.front).toBeCloseTo(80);
  });

  it('raises front armor when the front plate is sloped', () => {
    const d = boxed();
    d.hull.shape[1] = { z: 1, y: 1, w: 1 };
    expect(computeStats(d).armor.front).toBeCloseTo(50 * Math.SQRT2);
  });

  it('derives drive, fuel, ammo and gun figures', () => {
    const d = scoutPreset();
    const s = computeStats(d);
    const e = engineSpec(find(d, 'engine'));
    expect(s.power).toBeCloseTo(e.power);
    expect(s.powerToWeight).toBeCloseTo(e.power / s.mass);
    expect(s.topSpeed).toBeCloseTo(Math.min(80 * Math.sqrt(e.power / s.mass), 14));
    expect(s.grip).toBeCloseTo(0.6 + 0.5 * d.running.trackWidth);
    const litres = d.internals.reduce((n, i) => n + (i.kind === 'fuel' ? fuelSpec(i).litres : 0), 0);
    expect(s.fuel).toBeCloseTo(litres);
    expect(s.range).toBeCloseTo((litres / e.burn) * s.topSpeed);
    expect(s.ammo).toBe(find(d, 'ammo').rounds);
    expect(s.guns[0].penetration).toBeCloseTo(gunSpec(d.turrets[0].gun).penetration);
    expect(s.turretTurnRate).toBeGreaterThanOrEqual(0.3);
    expect(s.turretTurnRate).toBeLessThanOrEqual(1.8);
    expect(computeStats(casematePreset()).turretTurnRate).toBe(0);
  });

  it('gives every preset a range of roughly 1.5 to 2.5 km', () => {
    for (const d of [scoutPreset(), casematePreset(), leePreset()]) {
      const r = computeStats(d).range;
      expect(r, d.name).toBeGreaterThan(1500);
      expect(r, d.name).toBeLessThan(2500);
    }
  });

  it('turns a light turret faster than a medium one, neither pinned at the cap', () => {
    const light = computeStats(scoutPreset()).turretTurnRate;
    const medium = computeStats(leePreset()).turretTurnRate;
    expect(light).toBeLessThan(1.8);
    expect(medium).toBeLessThan(light);
    expect(medium).toBeGreaterThanOrEqual(0.3);
  });

  it('caps speed by wheel style', () => {
    const d = scoutPreset();
    d.running.wheelStyle = 'bogie';
    find(d, 'engine').bore = 170;
    expect(computeStats(d).topSpeed).toBe(9);
  });

  it.each<[string, (d: Design) => void]>([
    ['unbuildable hull', (d) => { d.hull.shape = []; }],
    ['unbuildable turret', (d) => { d.turrets[0].shape = d.turrets[0].shape.slice(0, 2); }],
    ['NaN everywhere', (d) => {
      d.hull.shape[0].z = NaN;
      d.hull.armor.front = NaN;
      d.running.wheelRadius = NaN;
      d.running.trackWidth = Infinity;
      d.turrets[0].gun.caliber = NaN;
      d.turrets[0].ringZ = NaN;
      find(d, 'engine').bore = Infinity;
      find(d, 'fuel').radius = NaN;
      find(d, 'ammo').rounds = NaN;
    }],
    ['huge values', (d) => { find(d, 'engine').bore = 1e308; d.turrets[0].gun.caliber = 1e308; }],
    ['no internals', (d) => { d.internals = []; }],
  ])('stays finite with %s', (_n, mutate) => {
    const d = scoutPreset();
    mutate(d);
    const all = numbers(computeStats(d));
    expect(all.length).toBeGreaterThan(10);
    expect(all.every(Number.isFinite)).toBe(true);
    expect(() => validate(d)).not.toThrow();
  });
});

describe('validate', () => {
  it.each<[string, () => Design, (d: Design) => void, RegExp]>([
    ['unbuildable hull', scoutPreset, (d) => { d.hull.shape = d.hull.shape.slice(0, 3); }, /hull shape/i],
    ['unbuildable turret', scoutPreset, (d) => { d.turrets[0].shape = []; }, /turret shape/i],
    ['armor limit', scoutPreset, (d) => { d.hull.armor.side = 5; }, /hull side armor/i],
    ['turret armor limit', scoutPreset, (d) => { d.turrets[0].armor.top = 300; }, /turret top armor/i],
    ['wheel radius limit', scoutPreset, (d) => { d.running.wheelRadius = 0.1; }, /wheel radius/i],
    ['fractional wheels', scoutPreset, (d) => { d.running.wheelCount = 4.5; }, /wheel count/i],
    ['caliber limit', scoutPreset, (d) => { d.turrets[0].gun.caliber = 200; }, /turret gun caliber/i],
    ['mantlet limit', casematePreset, (d) => { d.casemate!.gun.mantlet = NaN; }, /hull gun mantlet/i],
    ['bore limit', scoutPreset, (d) => { find(d, 'engine').bore = 50; }, /bore/i],
    ['rounds limit', scoutPreset, (d) => { find(d, 'ammo').rounds = 0; }, /rounds/i],
    ['hull point limit', scoutPreset, (d) => { d.hull.shape.forEach((p) => (p.w = 2.5)); }, /hull point/i],
    ['gun above turret', scoutPreset, (d) => { d.turrets[0].gunY = 3; }, /turret gun.*height/i],
    ['wheels too long', scoutPreset, (d) => { d.running.wheelCount = 8; d.running.wheelRadius = 0.5; }, /wheels do not fit/i],
    ['no engine', scoutPreset, (d) => { d.internals = d.internals.filter((i) => i.kind !== 'engine'); }, /exactly one engine/i],
    ['two engines', scoutPreset, (d) => { d.internals.push({ ...find(d, 'engine'), id: 'e2' }); }, /exactly one engine/i],
    ['no fuel', scoutPreset, (d) => { d.internals = d.internals.filter((i) => i.kind !== 'fuel'); }, /fuel tank/i],
    ['no gun', scoutPreset, (d) => { d.turrets = []; }, /at least one gun/i],
    ['no ammo', scoutPreset, (d) => { d.internals = d.internals.filter((i) => i.kind !== 'ammo'); }, /ammo rack/i],
    ['internal outside', scoutPreset, (d) => { find(d, 'ammo').pos = [0, 1.5, 0]; }, /ammo rack .* inside the hull/i],
    ['NaN position', scoutPreset, (d) => { find(d, 'ammo').pos = [NaN, 0.4, 0]; }, /ammo rack .* inside the hull/i],
    ['hull shrunk around internals', scoutPreset, (d) => {
      d.hull.shape.forEach((p) => (p.w = 0.5));
    }, /fuel tank .* inside the hull/i],
    ['turret internal without turret', casematePreset, (d) => { find(d, 'ammo').mount = 't1'; }, /no turret/i],
    ['engine in turret', scoutPreset, (d) => { find(d, 'engine').mount = 't1'; }, /only ammo/i],
    ['outside turret', scoutPreset, (d) => { const a = find(d, 'ammo'); a.mount = 't1'; a.pos = [0, 1.2, 0]; }, /inside the turret/i],
    ['overlap', scoutPreset, (d) => { find(d, 'ammo').pos = [...find(d, 'engine').pos]; }, /overlap/i],
    ['ring off the deck', scoutPreset, (d) => { d.turrets[0].ringZ = 3; }, /turret ring/i],
    ['ring wider than deck', scoutPreset, (d) => { d.turrets[0].ringRadius = 1.1; }, /turret ring/i],
    ['ring on a slope', scoutPreset, (d) => { d.turrets[0].ringZ = 1.4; }, /turret ring/i],
    ['casemate above the front', casematePreset, (d) => { d.casemate!.y = 1.8; }, /hull gun .* front/i],
  ])('reports %s', (_n, make, mutate, message) => {
    const d = make();
    mutate(d);
    expect(validate(d).join('\n')).toMatch(message);
  });

  it('allows ammo in the turret', () => {
    const d = scoutPreset();
    const a = find(d, 'ammo');
    a.rounds = 8;
    a.mount = 't1';
    a.pos = [0, 0.25, -0.35];
    expect(validate(d)).toEqual([]);
  });
});

describe('superstructure and track ends', () => {
  const lee = (): Design => leePreset();

  it('Lee has a flat lower nose below a raised superstructure and is valid', () => {
    const d = lee();
    expect(d.hull.upper).not.toBeNull();
    expect(hullSolids(d)).toHaveLength(2);
    expect(validate(d)).toEqual([]);
  });

  it('hullSolids skips unbuildable blocks', () => {
    const d = lee();
    d.hull.upper = [{ z: 0, y: 0, w: 1 }];
    expect(hullSolids(d)).toHaveLength(1);
  });

  it('a union ray hits the lower nose below the step and the upper front above it', () => {
    const solids = hullSolids(lee());
    const low = raySolids(solids, [0, 0.4, 10], [0, 0.4, -10])!;
    expect(low.index).toBe(0);
    expect(low.face.cls).toBe('front');
    const high = raySolids(solids, [0, 1.2, 10], [0, 1.2, -10])!;
    expect(high.index).toBe(1);
    expect(high.point[2]).toBeLessThan(1.6);
    expect(raySolids(solids, [0, 5, 10], [0, 5, -10])).toBeNull();
    expect(raySolids(solids, [0, 0.4, 0], [0, 0.4, -10])).toBeNull(); // starts inside
  });

  it('topOfSolids gives the highest deck', () => {
    const solids = hullSolids(lee());
    expect(topOfSolids(solids, 2.0)!.y).toBeCloseTo(0.8 - ((2.0 - 2.45) * 0.0), 1);
    expect(topOfSolids(solids, 0)!.y).toBeCloseTo(1.45);
    expect(topOfSolids(solids, 9)).toBeNull();
  });

  it('puts the turret ring on the upper deck', () => {
    const d = lee();
    expect(deckY(d)).toBeCloseTo(1.45);
  });

  it('an internal spanning both blocks is valid, one poking out at the step is not', () => {
    const d = lee();
    const fuel = find(d, 'fuel') as Kind<'fuel'>;
    fuel.pos = [0.75, 0.7, 0.6]; // spans the step: below 0.8 is the lower block, above it the upper
    fuel.radius = 0.25;
    expect(validate(d).filter((e) => e.includes(fuel.id))).toEqual([]);
    fuel.pos = [0.8, 0.9, 2.0]; // sticks out over the nose, above the lower block, in front of the upper
    expect(validate(d).some((e) => e.includes('does not fit'))).toBe(true);
  });

  it('rejects a detached superstructure', () => {
    const d = lee();
    d.hull.upper = d.hull.upper!.map((p) => ({ ...p, y: p.y + 0.8 }));
    expect(validate(d).some((e) => e.includes('reach down'))).toBe(true);
  });

  it('upper armor mass counts but its bottom does not', () => {
    const d = lee();
    const without = lee();
    without.hull.upper = null;
    expect(computeStats(d).mass).toBeGreaterThan(computeStats(without).mass);
  });

  it('a longer track weighs and costs more; shorter less; default ends unchanged', () => {
    const base = computeStats(scoutPreset());
    const long = scoutPreset();
    long.running.ends.front.z = 0.8;
    long.running.ends.rear.y = 0.4;
    expect(computeStats(long).cost).toBeGreaterThan(base.cost);
    expect(computeStats(long).mass).toBeGreaterThan(base.mass);
    const sh = scoutPreset();
    sh.running.ends.front.z = -0.3;
    expect(computeStats(sh).mass).toBeLessThan(base.mass);
  });

  it('rejects track ends that overlap a road wheel or leave the limits', () => {
    const d = scoutPreset();
    d.running.ends.front.z = -0.4;
    d.running.ends.front.y = -0.2;
    expect(validate(d).some((e) => e.includes('track end'))).toBe(true);
    const e2 = scoutPreset();
    e2.running.ends.rear.z = 5;
    expect(validate(e2).some((e) => e.includes('Track'))).toBe(true);
  });
});
