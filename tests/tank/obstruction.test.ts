import { describe, expect, it } from 'vitest';
import { coverLeft, plainCamo } from '../../src/tank/camo';
import { OBSTRUCTION, obscured, obstruction } from '../../src/tank/obstruction';
import { partView } from '../../src/tank/optics';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { eyesOf, type Looker } from '../../src/tank/spotting';
import { LIMITS, type Design, type Foliage, type Part } from '../../src/tank/types';

const partOf = (d: Design, kind: Part['kind']): Part => d.parts.find((p) => p.kind === kind)!;

/** A bunch sitting where the part is. */
const bunchOn = (p: Part, scale = 1, id = 'f1'): Foliage => ({ id, kind: 'foliage', scale, mount: { ...p.mount } });

const bare = { foliage: [], nets: 'none' as const };

describe('obstructed viewports, cupolas and sights', () => {
  it('nothing fitted takes nothing away', () => {
    for (const p of scoutPreset().parts) expect(obstruction(p, bare)).toBe(0);
  });

  it('foliage over a part narrows its view, one bunch never blinding it', () => {
    const d = scoutPreset();
    for (const p of d.parts) {
      const loss = obstruction(p, { foliage: [bunchOn(p, LIMITS.foliageScale[0])], nets: 'none' });
      expect(loss).toBeGreaterThan(0.05);
      const big = obstruction(p, { foliage: [bunchOn(p, LIMITS.foliageScale[1])], nets: 'none' });
      expect(big).toBeGreaterThan(loss);
      expect(big).toBeLessThan(0.7);
    }
  });

  it('is proportional to how far the bunch is over the part', () => {
    const d = scoutPreset();
    const p = partOf(d, 'driver');
    const at = (dx: number): number =>
      obstruction(p, { foliage: [{ ...bunchOn(p), mount: { ...p.mount, pos: [p.mount.pos[0] + dx, p.mount.pos[1], p.mount.pos[2]] } }], nets: 'none' });
    expect(at(0.3)).toBeGreaterThan(0);
    expect(at(0.3)).toBeLessThan(at(0));
    expect(at(1.5)).toBe(0);
  });

  it('takes the upper block and the hull as one: they share a frame and a net', () => {
    const p = partOf(scoutPreset(), 'driver');
    const on = (body: 'hull' | 'upper'): Part => ({ ...p, mount: { ...p.mount, body } });
    const f = bunchOn(on('hull'));
    for (const part of [on('hull'), on('upper')]) {
      expect(obstruction(part, { foliage: [f], nets: 'none' })).toBeGreaterThan(0);
      expect(obstruction(part, { foliage: [], nets: 'hull' })).toBe(OBSTRUCTION.NET);
    }
  });

  it('a bunch on the other body does not count', () => {
    const p = partOf(scoutPreset(), 'driver');
    const f = bunchOn(p);
    expect(obstruction(p, { foliage: [{ ...f, mount: { ...f.mount, body: 'turret' } }], nets: 'none' })).toBe(0);
  });

  it('a net narrows the parts of what it covers, slightly', () => {
    const d = scoutPreset();
    const driver = partOf(d, 'driver');
    const cupola = partOf(d, 'cupola');
    expect(obstruction(driver, { foliage: [], nets: 'hull' })).toBe(OBSTRUCTION.NET);
    expect(obstruction(cupola, { foliage: [], nets: 'hull' })).toBe(0);
    expect(obstruction(cupola, { foliage: [], nets: 'turret' })).toBe(OBSTRUCTION.NET);
    expect(obstruction(driver, { foliage: [], nets: 'both' })).toBe(OBSTRUCTION.NET);
    expect(OBSTRUCTION.NET).toBeLessThanOrEqual(0.15);
  });

  it('never takes a whole view, however much is piled on', () => {
    const p = partOf(scoutPreset(), 'driver');
    const foliage = Array.from({ length: 12 }, (_, i) => bunchOn(p, 1.5, `f${i}`));
    expect(obstruction(p, { foliage, nets: 'both' })).toBe(OBSTRUCTION.MAX);
    expect(OBSTRUCTION.MAX).toBeLessThan(1);
  });

  it('cuts arcs and range; an all-round view keeps its circle', () => {
    const d = scoutPreset();
    const front = partView(partOf(d, 'driver'), false);
    expect(obscured(front, 0)).toEqual(front);
    const half = obscured(front, 0.4);
    expect(half.azimuth).toBeCloseTo(front.azimuth * 0.6);
    expect(half.elevation).toBeCloseTo(front.elevation * 0.6);
    expect(half.range).toBeCloseTo(front.range * 0.8);
    const round = partView(partOf(d, 'cupola'), false);
    const cut = obscured(round, 0.4);
    expect(cut.azimuth).toBe(round.azimuth);
    expect(cut.elevation).toBeCloseTo(round.elevation * 0.6);
    expect(cut.range).toBeCloseTo(round.range * 0.6);
  });

  it('narrows what the crew spot with', () => {
    const d = leePreset();
    const p = partOf(d, 'driver');
    const looker: Looker = {
      design: d,
      parts: Object.fromEntries(d.parts.map((x) => [x.id, 100])),
      open: false,
      turretYaw: 0,
      turretOrigin: [0, 2, 0],
      guns: [],
      toWorld: (v) => v,
    };
    const view = (l: Looker): number => eyesOf(l).find((e) => e.partId === p.id)!.view.range;
    const clear = view(looker);
    expect(view({ ...looker, cover: { foliage: [bunchOn(p)], nets: 'none' } })).toBeLessThan(clear);
    expect(view({ ...looker, cover: bare })).toBe(clear);
  });
});

describe('cover left after hits', () => {
  const d: Design = {
    ...scoutPreset(),
    ...plainCamo(),
    nets: 'both',
    foliage: ['a', 'b'].map((id) => ({ id, kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } })),
  };

  it('is what was fitted, less what was knocked off', () => {
    expect(coverLeft(d, [])).toMatchObject({ nets: 'both' });
    expect(coverLeft(d, []).foliage).toHaveLength(2);
    expect(coverLeft(d, ['a', 'net-hull'])).toEqual({ foliage: [d.foliage[1]], nets: 'turret' });
    expect(coverLeft(d, ['net-turret']).nets).toBe('hull');
    expect(coverLeft(d, ['net-turret', 'net-hull']).nets).toBe('none');
  });
});
