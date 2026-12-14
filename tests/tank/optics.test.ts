import { describe, expect, it } from 'vitest';
import { canOpen, CUPOLA_SPECS, DRIVER_SPECS, partArmor, partSpec, partView, SIGHT_SPECS } from '../../src/tank/optics';
import type { CupolaType, Mount, Part, SightType, ViewportType } from '../../src/tank/types';

const mount: Mount = { body: 'hull', pos: [0, 1, 1], normal: [0, 0, 1] };
const driver = (type: ViewportType, scale = 1): Part => ({ id: 'd', kind: 'driver', type, scale, mount });
const cupola = (type: CupolaType, scale = 1): Part => ({ id: 'c', kind: 'cupola', type, scale, mount });
const sight = (type: SightType, magnification = 4, scale = 1): Part => ({
  id: 's',
  kind: 'sight',
  type,
  gun: 'turret',
  magnification,
  scale,
  mount,
});
const all: Part[] = [
  ...(Object.keys(DRIVER_SPECS) as ViewportType[]).map((t) => driver(t)),
  ...(Object.keys(CUPOLA_SPECS) as CupolaType[]).map((t) => cupola(t)),
  ...(Object.keys(SIGHT_SPECS) as SightType[]).map((t) => sight(t)),
];

describe('part specs', () => {
  it('has every type from the design', () => {
    expect(Object.keys(DRIVER_SPECS).sort()).toEqual(['block', 'periscope', 'slit', 'visor']);
    expect(Object.keys(CUPOLA_SPECS).sort()).toEqual(['armored', 'hatch', 'periscope', 'ring', 'slit']);
    expect(Object.keys(SIGHT_SPECS).sort()).toEqual(['armored', 'iron', 'periscope', 'rangefinder', 'telescopic']);
  });

  it('gives every type a positive mass, cost, armor and size', () => {
    for (const p of all) {
      const s = partSpec(p);
      for (const v of [s.mass, s.cost, s.armor]) expect(v).toBeGreaterThan(0);
      const dims = s.size.shape === 'box' ? [s.size.width, s.size.height, s.size.depth] : [s.size.radius, s.size.height];
      for (const v of dims) expect(v).toBeGreaterThan(0);
      for (const v of [s.view, s.open].filter((x) => x !== null)) {
        expect(v.azimuth).toBeGreaterThanOrEqual(0);
        expect(v.azimuth).toBeLessThanOrEqual(2 * Math.PI);
        expect(v.elevation).toBeLessThanOrEqual(Math.PI);
        expect(v.magnification).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('opens visors, hatches and armoured optics, which widens the view and weakens them', () => {
    const openable = all.filter(canOpen).map((p) => `${p.kind}:${p.type}`);
    expect(openable).toEqual([
      'driver:visor',
      'cupola:hatch',
      'cupola:slit',
      'cupola:periscope',
      'cupola:armored',
      'sight:armored',
    ]);
    for (const p of all.filter(canOpen)) {
      expect(partArmor(p, true)).toBeLessThan(partArmor(p, false));
      expect(partView(p, true).range).toBeGreaterThan(partView(p, false).range);
      expect(partView(p, true).elevation).toBeGreaterThan(partView(p, false).elevation);
    }
  });

  it('ignores "open" on a part that cannot open', () => {
    const p = sight('telescopic');
    expect(partView(p, true)).toEqual(partView(p, false));
    expect(partArmor(p, true)).toBe(partArmor(p, false));
  });

  it('sees all round from a cupola, and nothing from a closed flat hatch', () => {
    for (const t of ['slit', 'periscope', 'ring', 'armored'] as const) {
      expect(partView(cupola(t), false).azimuth).toBeCloseTo(2 * Math.PI);
    }
    expect(partView(cupola('hatch'), false).range).toBe(0);
    expect(partView(cupola('hatch'), true).azimuth).toBeCloseTo(2 * Math.PI);
  });

  it('reaches across the fight with good optics closed, not with a poor slit', () => {
    for (const p of [driver('periscope'), driver('block'), cupola('periscope'), cupola('armored'), sight('telescopic'), sight('periscope'), sight('rangefinder'), sight('armored')]) {
      expect(partView(p, false).range).toBeGreaterThanOrEqual(400);
    }
    for (const p of [driver('slit'), driver('visor'), sight('iron')]) expect(partView(p, false).range).toBeLessThan(350);
  });

  it('trades field of view for range with telescopic magnification', () => {
    const [low, high] = [partView(sight('telescopic', 2), false), partView(sight('telescopic', 8), false)];
    expect(high.magnification).toBe(8);
    expect(high.range).toBeGreaterThan(low.range);
    expect(high.azimuth).toBeLessThan(low.azimuth);
    expect(partSpec(sight('telescopic', 8)).cost).toBeGreaterThan(partSpec(sight('telescopic', 2)).cost);
    // Other sights have a fixed magnification.
    expect(partSpec(sight('periscope', 8))).toEqual(partSpec(sight('periscope', 2)));
  });

  it('grows mass, cost, size and reach with the size setting, not the plate', () => {
    const [a, b] = [partSpec(cupola('slit', 1)), partSpec(cupola('slit', 1.5))];
    expect(b.mass).toBeCloseTo(a.mass * 2.25);
    expect(b.cost).toBeCloseTo(a.cost * 1.5);
    expect(b.armor).toBe(a.armor);
    expect(b.size).toMatchObject({ shape: 'cylinder' });
    if (a.size.shape === 'cylinder' && b.size.shape === 'cylinder') expect(b.size.radius).toBeCloseTo(a.size.radius * 1.5);
    expect(b.view.range).toBeGreaterThan(a.view.range);
    expect(b.view.azimuth).toBeLessThanOrEqual(2 * Math.PI);
  });

  it('stays finite for a nonsense size or magnification', () => {
    for (const v of [NaN, -1, Infinity]) {
      const s = partSpec(sight('telescopic', v, v));
      for (const n of [s.mass, s.cost, s.view.range, s.view.azimuth]) expect(Number.isFinite(n)).toBe(true);
    }
  });
});
