import { describe, expect, it } from 'vitest';
import {
  defaultPaint,
  foliageSphere,
  FOLIAGE_SPEC,
  foliageSpec,
  MAX_FOLIAGE,
  NET_SPECS,
  netParts,
  paintColors,
  SMOKE_SPECS,
} from '../../src/tank/camo';
import { computeStats, validate } from '../../src/tank/design';
import { LEVELS } from '../../src/tank/levels';
import { mountPoint, onSurface, partName, resnapParts, snapToSurface } from '../../src/tank/mounting';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import { loadDesign, saveDesign } from '../../src/tank/storage';
import type { Design, Foliage, V3 } from '../../src/tank/types';
import { BuilderModel } from '../../src/ui/builderModel';

/** A bunch snapped to the armor nearest `point` (hull coordinates). */
function bunch(d: Design, id: string, point: V3, normal?: V3, scale = 1): Foliage {
  const f: Foliage = { id, kind: 'foliage', scale, mount: { body: 'hull', pos: [0, 0, 0], normal: [0, 1, 0] } };
  return { ...f, mount: snapToSurface(d, f, point, normal)! };
}

/** The scout with a bunch on the turret side and one on the hull's rear deck. */
function leafy(): Design {
  const d = scoutPreset();
  d.foliage = [bunch(d, 'foliage-1', [0.7, 1.3, 0], [1, 0, 0]), bunch(d, 'foliage-2', [0.5, 1.1, -1.6], [0, 1, 0])];
  return d;
}

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

/** Saves a design, lets the caller change the JSON, and loads it back. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function damaged(mutate: (j: any) => void, base: Design = leafy()): Design | null {
  const s = new MemoryStorage();
  const j = JSON.parse(JSON.stringify(base));
  mutate(j);
  s.setItem('tank-assembly:v2:design:0', JSON.stringify(j));
  return loadDesign(0, s);
}

const PLAIN = { paint: { pattern: 'solid', colors: [0x5c7a4a], scale: 1 }, foliage: [], nets: 'none', smoke: 'none' };

describe('plain tanks', () => {
  it('start in the tank green with nothing fitted', () => {
    for (const d of [scoutPreset(), casematePreset(), leePreset()]) expect(d).toMatchObject(PLAIN);
  });

  it('go to war as enemies with no foliage or nets', () => {
    // Their paint suits the level and a few carry smoke launchers (levels.ts); nothing else is fitted.
    for (const d of LEVELS.flatMap((l) => l.enemies.map((e) => e.design))) {
      expect(d).toMatchObject({ foliage: [], nets: 'none' });
    }
  });

  it('get their own paint each time', () => {
    const a = defaultPaint();
    a.colors.push(1);
    expect(defaultPaint().colors).toEqual([0x5c7a4a]);
  });

  it('shows one colour when solid and all of them in a pattern', () => {
    const colors = [1, 2, 3];
    expect(paintColors({ pattern: 'solid', colors, scale: 1 })).toEqual([1]);
    for (const pattern of ['stripes', 'blotches', 'splinter'] as const) {
      expect(paintColors({ pattern, colors, scale: 1 })).toEqual(colors);
    }
  });
});

describe('foliage mounts', () => {
  it('sits on any plate that does not face down', () => {
    const d = scoutPreset();
    const places: [V3, V3][] = [
      [[0, 0.5, 9], [0, 0, 1]],
      [[9, 0.6, 0], [1, 0, 0]],
      [[0, 0.6, -9], [0, 0, -1]],
      [[0.4, 1.1, -1.5], [0, 1, 0]],
      [[0.3, 9, 0], [0, 1, 0]],
    ];
    for (const [point, normal] of places) {
      const f = bunch(d, 'f', point, normal);
      expect(onSurface(d, f)).toBe(true);
      expect(f.mount.normal[1]).toBeGreaterThanOrEqual(-0.3);
    }
    expect(bunch(d, 'f', [0.3, 9, 0], [0, 1, 0]).mount.body).toBe('turret');
    expect(partName(bunch(d, 'f', [9, 0.6, 0]))).toBe('Foliage "f"');
  });

  it('is a ball half sunk into the plate, bigger with size', () => {
    const d = leafy();
    const f = d.foliage[1];
    const s = foliageSphere({ ...f, scale: 1.5 });
    expect(s.radius).toBeCloseTo(FOLIAGE_SPEC.radius * 1.5);
    s.center.forEach((v, i) => expect(v).toBeCloseTo(f.mount.pos[i] + (f.mount.normal[i] * s.radius) / 2));
  });

  it('weighs and costs more when bigger', () => {
    expect(foliageSpec({ ...leafy().foliage[0], scale: 1.5 })).toEqual({
      mass: FOLIAGE_SPEC.mass * 2.25,
      cost: FOLIAGE_SPEC.cost * 1.5,
    });
  });

  it('follows the armor when it moves', () => {
    const d = leafy();
    const moved = structuredClone(d);
    for (const p of moved.hull.shape) p.y += 0.2;
    const next = resnapParts(moved);
    expect(next.foliage.map((f) => onSurface(next, f))).toEqual([true, true]);
    expect(next.foliage[0].mount).toEqual(d.foliage[0].mount); // the turret moved as a whole
    expect(next.foliage[1].mount.pos[1]).toBeCloseTo(d.foliage[1].mount.pos[1] + 0.2);
    expect(resnapParts(d)).toBe(d);
  });
});

describe('camouflage stats', () => {
  const fitted = (change: (d: Design) => void) => {
    const d = leafy();
    d.foliage = [];
    const before = computeStats(d);
    change(d);
    return { before, after: computeStats(d) };
  };

  it('paint is free and weightless', () => {
    const { before, after } = fitted((d) => (d.paint = { pattern: 'splinter', colors: [1, 2, 3], scale: 2 }));
    expect(after).toEqual(before);
  });

  it('adds each bunch of foliage', () => {
    const { before, after } = fitted((d) => (d.foliage = leafy().foliage));
    expect(after.mass - before.mass).toBeCloseTo(2 * FOLIAGE_SPEC.mass);
    expect(after.cost - before.cost).toBe(2 * FOLIAGE_SPEC.cost);
    expect(after.turretTurnRate).toBeLessThan(before.turretTurnRate);
  });

  it('adds the nets over hull and turret', () => {
    expect(netParts('none')).toEqual([]);
    expect(netParts('both')).toEqual(['hull', 'turret']);
    for (const nets of ['hull', 'turret', 'both'] as const) {
      const { before, after } = fitted((d) => (d.nets = nets));
      const covered = netParts(nets).map((p) => NET_SPECS[p]);
      expect(after.mass - before.mass).toBeCloseTo(covered.reduce((s, n) => s + n.mass, 0));
      expect(after.cost - before.cost).toBe(covered.reduce((s, n) => s + n.cost, 0));
      if (nets === 'hull') expect(after.turretTurnRate).toBe(before.turretTurnRate);
      else expect(after.turretTurnRate).toBeLessThan(before.turretTurnRate);
    }
  });

  it('adds smoke launchers with two or three salvos', () => {
    expect([SMOKE_SPECS.none.salvos, SMOKE_SPECS.light.salvos, SMOKE_SPECS.heavy.salvos]).toEqual([0, 2, 3]);
    for (const smoke of ['light', 'heavy'] as const) {
      const { before, after } = fitted((d) => (d.smoke = smoke));
      expect(after.mass - before.mass).toBeCloseTo(SMOKE_SPECS[smoke].mass);
      expect(after.cost - before.cost).toBe(SMOKE_SPECS[smoke].cost);
    }
  });
});

describe('camouflage validation', () => {
  const errors = (change: (d: Design) => void): string[] => {
    const d = leafy();
    change(d);
    return validate(d);
  };

  it('accepts everything fitted', () => {
    expect(
      errors((d) => {
        d.paint = { pattern: 'blotches', colors: [0, 0xffffff, 0x123456], scale: 0.5 };
        d.nets = 'both';
        d.smoke = 'heavy';
      }),
    ).toEqual([]);
  });

  it('wants one to three real colours and a size in range', () => {
    for (const colors of [[], [1, 2, 3, 4], [-1], [0x1000000], [1.5], [NaN]]) {
      expect(errors((d) => (d.paint.colors = colors))).toEqual(['Paint needs one to three colours.']);
    }
    expect(errors((d) => (d.paint.scale = 9))).toEqual(['Paint pattern size must be between 0.5 and 2.']);
  });

  it('limits the number and size of bunches', () => {
    const many = (n: number) => errors((d) => (d.foliage = Array.from({ length: n }, (_, i) => ({ ...d.foliage[0], id: `f${i}` }))));
    expect(many(MAX_FOLIAGE)).toEqual([]);
    expect(many(MAX_FOLIAGE + 1)).toEqual([`At most ${MAX_FOLIAGE} bunches of foliage can be fitted.`]);
    expect(errors((d) => (d.foliage[0].scale = 5))).toEqual(['Foliage "foliage-1" size must be between 0.6 and 1.6.']);
  });

  it('wants bunches on the armor with ids of their own', () => {
    expect(errors((d) => (d.foliage[1].mount.pos[1] += 1))).toEqual(['Foliage "foliage-2" is not mounted on the armor.']);
    expect(errors((d) => (d.foliage[1].id = 'driver'))).toEqual(['Two parts share the id "driver".']);
  });

  it('allows a turret net only with a turret', () => {
    for (const nets of ['turret', 'both'] as const) {
      const d = casematePreset();
      d.nets = nets;
      expect(validate(d)).toEqual(['A turret net needs a turret.']);
    }
    const d = casematePreset();
    d.nets = 'hull';
    expect(validate(d)).toEqual([]);
  });
});

describe('camouflage storage', () => {
  it('round-trips every setting', () => {
    const s = new MemoryStorage();
    const d = leafy();
    d.paint = { pattern: 'stripes', colors: [0x111111, 0x222222], scale: 1.7 };
    d.nets = 'both';
    d.smoke = 'light';
    saveDesign(0, d, s);
    expect(loadDesign(0, s)).toEqual(d);
  });

  it('loads a save from before camouflage as a plain tank', () => {
    const old = damaged((j) => {
      delete j.paint;
      delete j.foliage;
      delete j.nets;
      delete j.smoke;
    }, leePreset());
    expect(old).toEqual(leePreset());
  });

  it('drops unknown fields', () => {
    const d = damaged((j) => {
      j.paint.cheat = 1;
      j.foliage[0].type = 'oak';
      j.foliage[0].mount.extra = 2;
    });
    expect(d).toEqual(leafy());
  });

  it('rejects bad values', () => {
    const bad: ((j: any) => void)[] = [
      (j) => (j.paint = null),
      (j) => (j.paint = []),
      (j) => (j.paint.pattern = 'tartan'),
      (j) => (j.paint.colors = 'green'),
      (j) => (j.paint.colors = []),
      (j) => (j.paint.colors = [1, 2, 3, 4]),
      (j) => (j.paint.colors = ['#000000']),
      (j) => (j.paint.colors = [-1]),
      (j) => (j.paint.colors = [0x1000000]),
      (j) => (j.paint.colors = [0.5]),
      (j) => (j.paint.scale = 0),
      (j) => delete j.paint.scale,
      (j) => (j.foliage = null),
      (j) => (j.foliage = {}),
      (j) => (j.foliage = [null]),
      (j) => (j.foliage = Array.from({ length: MAX_FOLIAGE + 1 }, (_, i) => ({ ...j.foliage[0], id: `f${i}` }))),
      (j) => (j.foliage[0].kind = 'driver'),
      (j) => (j.foliage[0].scale = 9),
      (j) => (j.foliage[0].id = 'engine'),
      (j) => (j.foliage[0].id = j.parts[0].id),
      (j) => (j.foliage[0].mount.pos[0] = 99),
      (j) => delete j.foliage[0].mount,
      (j) => (j.nets = 'all'),
      (j) => (j.nets = null),
      (j) => (j.smoke = true),
      (j) => (j.smoke = 'toString'),
    ];
    bad.forEach((mutate, i) => expect(damaged(mutate), `case ${i}`).toBeNull());
  });
});

describe('camouflage in the builder', () => {
  it('keeps foliage on the armor through reshapes', () => {
    const m = new BuilderModel(leafy());
    const before = m.design.foliage[1].mount.pos[1];
    m.design.hull.shape.forEach((p, i) => {
      if (p.y === 1) m.movePoint('hull', i, { y: 1.2 });
    });
    expect(m.design.foliage[1].mount.pos[1]).toBeCloseTo(before + 0.2);
    expect(m.errors().filter((e) => e.startsWith('Foliage'))).toEqual([]);
  });

  it('takes turret foliage and netting off with the turret and puts them back', () => {
    const d = leafy();
    d.nets = 'both';
    const m = new BuilderModel(d);
    m.setTurret(false);
    expect(m.design.foliage).toEqual([d.foliage[1]]);
    expect(m.design.nets).toBe('hull');
    m.setTurret(true);
    expect(m.design.foliage.map((f) => [f.id, f.mount.body])).toEqual([['foliage-2', 'hull'], ['foliage-1', 'turret']]);
    expect(m.design.foliage.every((f) => onSurface(m.design, f))).toBe(true);
    expect(mountPoint(m.design, m.design.foliage[1].mount)[0]).toBeGreaterThan(0.4);
    expect(m.design.nets).toBe('both');
  });

  it('leaves a net changed while there was no turret alone', () => {
    const d = scoutPreset();
    d.nets = 'turret';
    const m = new BuilderModel(d);
    m.setTurret(false);
    expect(m.design.nets).toBe('none');
    m.update((draft) => void (draft.nets = 'hull'));
    m.setTurret(true);
    expect(m.design.nets).toBe('hull');
  });

  it('forgets the old turret\'s camouflage when another design is loaded', () => {
    const d = leafy();
    d.nets = 'both';
    const m = new BuilderModel(d);
    m.setTurret(false);
    m.load(casematePreset());
    m.setTurret(true);
    expect(m.design.foliage).toEqual([]);
    expect(m.design.nets).toBe('none');
  });

  it('gives a fitted part an id no bunch has', () => {
    const d = scoutPreset();
    d.parts = d.parts.filter((p) => p.kind !== 'cupola');
    d.foliage = [bunch(d, 'cupola', [9, 0.6, 0])];
    const m = new BuilderModel(d);
    m.setPart('cupola', 'ring');
    expect(m.design.parts.find((p) => p.kind === 'cupola')!.id).toBe('cupola-2');
  });
});
