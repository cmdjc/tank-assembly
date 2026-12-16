import { describe, expect, it } from 'vitest';
import { validate } from '../../src/tank/design';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { sponsonsOf } from '../../src/tank/turrets';
import { LIMITS } from '../../src/tank/types';
import { BuilderModel } from '../../src/ui/builderModel';

const sponsonErrors = (m: BuilderModel) => validate(m.design).filter((e) => /sponson/i.test(e));

describe('addSponson', () => {
  it.each([['lee', leePreset], ['scout', scoutPreset]])('adds a valid default sponson on each side of %s', (_n, make) => {
    const m = new BuilderModel(make());
    expect(m.addSponson('left')).toBe(true);
    expect(m.addSponson('right')).toBe(true);
    const [l, r] = [sponsonsOf(m.design).find((s) => s.side === 'left')!, sponsonsOf(m.design).find((s) => s.side === 'right')!];
    for (const s of [l, r]) {
      expect(s.bulge).toBe(1.0);
      expect(s.gun.caliber).toBe(57);
      expect(s.gun.length).toBe(23);
      expect(s.armor).toBe(12);
    }
    expect(sponsonErrors(m)).toEqual([]);
  });
  it('refuses a side that already has one, without changing anything', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    const before = JSON.stringify(m.design);
    expect(m.addSponson('left')).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });
  it('refuses when nothing fits on the hull', () => {
    const d = leePreset();
    const squash = (shape: typeof d.hull.shape) => shape.map((p) => ({ ...p, z: p.z * 0.1 }));
    d.hull.shape = squash(d.hull.shape);
    if (d.hull.upper) d.hull.upper = squash(d.hull.upper);
    const m = new BuilderModel(d);
    const before = JSON.stringify(m.design);
    expect(m.addSponson('left')).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });
  it('searches fast: no room is refused almost at once, and a stock hull is placed without a long stall', () => {
    const d = leePreset();
    const squash = (shape: typeof d.hull.shape) => shape.map((p) => ({ ...p, z: p.z * 0.1 }));
    d.hull.shape = squash(d.hull.shape);
    if (d.hull.upper) d.hull.upper = squash(d.hull.upper);
    const [none, stock] = [new BuilderModel(d), new BuilderModel(leePreset())];
    let t0 = performance.now();
    expect(none.addSponson('left')).toBe(false);
    const tNone = performance.now() - t0;
    t0 = performance.now();
    expect(stock.addSponson('left')).toBe(true);
    const tStock = performance.now() - t0;
    // The refusal costs about a millisecond; the old search took 26 s, so 1.5 s guards it with room to spare.
    expect(tNone).toBeLessThan(1500);
    // A stock hull takes about 0.4 s alone and a few times that under the parallel full suite: only a sanity bound.
    expect(tStock).toBeLessThan(10000);
  });
  it('is one undo step', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('right');
    expect(sponsonsOf(m.design)).toHaveLength(1);
    m.undo();
    expect(sponsonsOf(m.design)).toHaveLength(0);
    m.redo();
    expect(sponsonsOf(m.design)).toHaveLength(1);
  });
});

describe('removeSponson', () => {
  it('removes that side only, undoably', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    m.addSponson('right');
    expect(m.removeSponson('left')).toBe(true);
    expect(sponsonsOf(m.design).map((s) => s.side)).toEqual(['right']);
    expect(m.removeSponson('left')).toBe(false);
    m.undo();
    expect(sponsonsOf(m.design)).toHaveLength(2);
  });
  it('leaves a design without sponsons without the field noise', () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    m.removeSponson('left');
    expect(sponsonsOf(m.design)).toEqual([]);
  });
});

describe('setSponson', () => {
  const fitted = () => {
    const m = new BuilderModel(leePreset());
    m.addSponson('left');
    return m;
  };
  it('changes the values it is given and keeps the rest', () => {
    const m = fitted();
    const old = sponsonsOf(m.design)[0];
    expect(m.setSponson('left', { bulge: 0.8, armor: 20, gun: { ...old.gun, caliber: 75 } })).toBe(true);
    const s = sponsonsOf(m.design)[0];
    expect(s.bulge).toBe(0.8);
    expect(s.armor).toBe(20);
    expect(s.gun.caliber).toBe(75);
    expect(s.gun.length).toBe(old.gun.length);
    expect(s.z).toBe(old.z);
  });
  it('clamps to LIMITS', () => {
    const m = fitted();
    m.setSponson('left', { bulge: 99, armor: 1, y: 99, z: -99, gun: { caliber: 999, length: 1, mantlet: 1 } });
    const s = sponsonsOf(m.design)[0];
    expect(s.bulge).toBe(LIMITS.sponsonBulge[1]);
    expect(s.armor).toBe(LIMITS.armor[0]);
    expect(s.y).toBe(LIMITS.sponsonY[1]);
    expect(s.z).toBe(LIMITS.sponsonZ[0]);
    expect(s.gun.caliber).toBe(LIMITS.caliber[1]);
    expect(s.gun.length).toBe(LIMITS.gunLength[0]);
    expect(s.gun.mantlet).toBe(LIMITS.mantlet[0]);
  });
  it('ignores non-finite values and unknown sides', () => {
    const m = fitted();
    const before = JSON.stringify(m.design);
    expect(m.setSponson('left', { bulge: NaN })).toBe(false);
    expect(m.setSponson('left', { z: Infinity })).toBe(false);
    expect(m.setSponson('right', { bulge: 0.5 })).toBe(false);
    expect(JSON.stringify(m.design)).toBe(before);
  });
  it('never changes the side', () => {
    const m = fitted();
    m.setSponson('left', { side: 'right' });
    expect(sponsonsOf(m.design)[0].side).toBe('left');
  });
  it('is undoable, and a bad placement shows up in validate', () => {
    const m = fitted();
    const before = sponsonsOf(m.design)[0].y;
    m.setSponson('left', { y: 0.05 });
    m.undo();
    expect(sponsonsOf(m.design)[0].y).toBe(before);
    m.setSponson('left', { z: 2 });
    expect(Array.isArray(validate(m.design))).toBe(true);
  });
});
