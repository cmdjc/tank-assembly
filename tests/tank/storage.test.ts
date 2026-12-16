import { describe, expect, it } from 'vitest';
import { listDesigns, loadDesign, loadProgress, saveDesign, saveProgress } from '../../src/tank/storage';
import { casematePreset, leePreset, markVPreset, scoutPreset } from '../../src/tank/presets';
import { validate } from '../../src/tank/design';
import { defaultParts } from '../../src/tank/mounting';
import type { Design } from '../../src/tank/types';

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

const KEY = (slot: number) => `tank-assembly:v2:design:${slot}`;
/** Saves a design, lets the caller damage the JSON, and loads it back. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function damaged(mutate: (j: any) => void, base: Design = leePreset()): Design | null {
  const s = new MemoryStorage();
  const j = JSON.parse(JSON.stringify(base));
  mutate(j);
  s.setItem(KEY(0), JSON.stringify(j));
  return loadDesign(0, s);
}

describe('design storage', () => {
  it('round-trips every preset', () => {
    for (const make of [scoutPreset, casematePreset, leePreset]) {
      const s = new MemoryStorage();
      const d = make();
      expect(saveDesign(2, d, s)).toBe(true);
      expect(loadDesign(2, s)).toEqual(d);
    }
  });

  it('keeps slots apart and lists them', () => {
    const s = new MemoryStorage();
    saveDesign(0, scoutPreset(), s);
    saveDesign(4, leePreset(), s);
    expect(listDesigns(s).map((d) => d?.name ?? null)).toEqual(['Scout', null, null, null, 'Lee']);
  });

  it('loads an empty or invalid slot as null', () => {
    const s = new MemoryStorage();
    expect(loadDesign(0, s)).toBeNull();
    for (const slot of [-1, 5, 1.5, NaN]) expect(loadDesign(slot, s)).toBeNull();
    expect(saveDesign(7, scoutPreset(), s)).toBe(false);
  });

  it('rejects corrupt JSON and wrong shapes', () => {
    const s = new MemoryStorage();
    for (const raw of ['{', 'null', '[]', '"x"', '42', '{}']) {
      s.setItem(KEY(0), raw);
      expect(loadDesign(0, s)).toBeNull();
    }
  });

  it('rejects the wrong version and missing parts', () => {
    expect(damaged((j) => (j.version = 1))).toBeNull();
    expect(damaged((j) => delete j.hull)).toBeNull();
    expect(damaged((j) => delete j.running)).toBeNull();
    expect(damaged((j) => delete j.internals)).toBeNull();
    expect(damaged((j) => delete j.name)).toBeNull();
    expect(damaged((j) => delete j.hull.armor)).toBeNull();
  });

  it('treats the old shape without `upper` or `ends` as invalid', () => {
    expect(damaged((j) => delete j.hull.upper)).toBeNull();
    expect(damaged((j) => delete j.running.ends)).toBeNull();
    expect(damaged((j) => delete j.running.ends.front)).toBeNull();
  });

  it('rejects unknown styles and kinds', () => {
    expect(damaged((j) => (j.running.wheelStyle = 'hover'))).toBeNull();
    expect(damaged((j) => (j.running.sprocket = 'middle'))).toBeNull();
    expect(damaged((j) => (j.internals[0].kind = 'reactor'))).toBeNull();
    expect(damaged((j) => (j.internals[0].axis = 'y'))).toBeNull();
    expect(damaged((j) => (j.internals[0].mount = 'roof'))).toBeNull();
  });

  it('storage defaults running.style to wheels and keeps wrap', () => {
    expect(damaged(() => {})!.running.style).toBeUndefined();
    expect(damaged((j) => (j.running.style = 'wheels'))!.running.style).toBe('wheels');
    expect(damaged((j) => (j.running.style = 'wrap'))!.running.style).toBe('wrap');
    expect(damaged((j) => (j.running.style = 'hover'))).toBeNull();
  });

  it('rejects duplicate internal ids', () => {
    expect(damaged((j) => (j.internals[1].id = j.internals[0].id))).toBeNull();
    expect(damaged((j) => (j.internals[0].id = ''))).toBeNull();
  });

  it('rejects non-finite and out-of-range numbers', () => {
    expect(damaged((j) => (j.hull.shape[0].z = null))).toBeNull(); // JSON turns NaN into null
    expect(damaged((j) => (j.hull.shape[0].z = '2'))).toBeNull();
    expect(damaged((j) => (j.hull.armor.front = 5000))).toBeNull();
    expect(damaged((j) => (j.running.wheelCount = 2))).toBeNull();
    expect(damaged((j) => (j.running.wheelCount = 4.5))).toBeNull();
    expect(damaged((j) => (j.running.ends.front.z = 9))).toBeNull();
    expect(damaged((j) => (j.turrets[0].gun.caliber = 400))).toBeNull();
    expect(damaged((j) => (j.casemate.y = 1e9))).toBeNull();
    expect(damaged((j) => (j.internals[0].cylinders = 40))).toBeNull();
    expect(damaged((j) => (j.internals[0].pos[1] = null))).toBeNull();
    expect(damaged((j) => (j.internals[0].pos = [0, 0]))).toBeNull();
    expect(damaged((j) => (j.hull.shape = j.hull.shape.slice(0, 3)))).toBeNull();
  });

  it('rejects shapes that are not solids', () => {
    expect(damaged((j) => j.hull.shape.push({ z: 0, y: 0.4, w: 0.1 }), scoutPreset())).toBeNull();
    expect(damaged((j) => (j.turrets[0].shape[1] = { ...j.turrets[0].shape[0] }))).toBeNull();
  });

  it('drops unknown fields', () => {
    const d = damaged((j) => {
      j.cheat = 1;
      j.hull.armor.extra = 9;
      j.internals[0].secret = true;
    });
    expect(d).toEqual(leePreset());
  });

  it('does not throw when storage does', () => {
    const bad = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    } as unknown as Storage;
    expect(loadDesign(0, bad)).toBeNull();
    expect(saveDesign(0, scoutPreset(), bad)).toBe(false);
    expect(loadProgress(bad)).toEqual({ levelsCompleted: 0 });
    expect(() => saveProgress({ levelsCompleted: 1 }, bad)).not.toThrow();
    expect(() => saveDesign(0, undefined as unknown as Design, new MemoryStorage())).not.toThrow();
  });

  it('keeps progress between 0 and 3', () => {
    const s = new MemoryStorage();
    expect(loadProgress(s)).toEqual({ levelsCompleted: 0 });
    saveProgress({ levelsCompleted: 2 }, s);
    expect(loadProgress(s)).toEqual({ levelsCompleted: 2 });
    saveProgress({ levelsCompleted: 99 }, s);
    expect(loadProgress(s).levelsCompleted).toBe(3);
    s.setItem('tank-assembly:v2:progress', '{"levelsCompleted":"x"}');
    expect(loadProgress(s)).toEqual({ levelsCompleted: 0 });
    s.setItem('tank-assembly:v2:progress', 'junk');
    expect(loadProgress(s)).toEqual({ levelsCompleted: 0 });
  });
});

describe('cheek storage', () => {
  const withCheeks = (): Design => {
    const d = leePreset();
    d.hull.cheek = { depth: 0.6, width: 0.4 };
    d.hull.upperCheek = { depth: 0.3, width: 0.2 };
    d.hull.armor.cheek = 80;
    d.turrets[0].cheek = { depth: 0.4, width: 0.3 };
    d.turrets[0].armor.cheek = 45;
    return d;
  };

  it('round-trips cheeks', () => {
    const s = new MemoryStorage();
    const d = withCheeks();
    saveDesign(1, d, s);
    expect(loadDesign(1, s)).toEqual(d);
  });

  it('loads a save without cheek fields as a tank without cheeks', () => {
    const old = damaged((j) => {
      delete j.hull.cheek;
      delete j.hull.upperCheek;
      delete j.hull.armor.cheek;
      delete j.turrets[0].cheek;
      delete j.turrets[0].armor.cheek;
    }, withCheeks())!;
    expect(old.hull.cheek).toBeUndefined();
    expect(old.hull.upperCheek).toBeUndefined();
    expect(old.hull.armor.cheek).toBeUndefined();
    expect(old.turrets[0].cheek).toBeUndefined();
  });

  it('rejects bad cheek values', () => {
    const bad: unknown[] = [null, 5, [], {}, { depth: 1 }, { depth: -0.1, width: 0.2 }, { depth: 1, width: 'x' }, { depth: 1e9, width: 0.2 }, { depth: 1, width: null }];
    for (const value of bad) {
      expect(damaged((j) => (j.hull.cheek = value), withCheeks())).toBeNull();
      expect(damaged((j) => (j.hull.upperCheek = value), withCheeks())).toBeNull();
      expect(damaged((j) => (j.turrets[0].cheek = value), withCheeks())).toBeNull();
    }
    for (const value of [null, 0, 500, '40']) {
      expect(damaged((j) => (j.hull.armor.cheek = value), withCheeks())).toBeNull();
      expect(damaged((j) => (j.turrets[0].armor.cheek = value), withCheeks())).toBeNull();
    }
  });
});

describe('fitted part storage', () => {
  it('gives a save from before parts the default ones', () => {
    for (const make of [scoutPreset, casematePreset, leePreset]) {
      const old = damaged((j) => delete j.parts, make())!;
      expect(old.parts).toEqual(defaultParts(make()));
      expect(validate(old)).toEqual([]);
    }
  });

  it('keeps a design with no parts fitted as it is', () => {
    expect(damaged((j) => (j.parts = []))!.parts).toEqual([]);
  });

  it('round-trips every setting', () => {
    const s = new MemoryStorage();
    const d = leePreset();
    d.parts[0] = { ...d.parts[0], scale: 1.3 };
    const sight = d.parts.find((p) => p.kind === 'sight')!;
    if (sight.kind === 'sight') sight.magnification = 6.5;
    saveDesign(3, d, s);
    expect(loadDesign(3, s)).toEqual(d);
  });

  it('drops unknown part fields', () => {
    const d = damaged((j) => {
      j.parts[0].cheat = 1;
      j.parts[0].mount.extra = 2;
      j.parts[0].gun = 'turret'; // not a sight
    });
    expect(d).toEqual(leePreset());
  });

  it('rejects bad part values', () => {
    const at = (kind: string, mutate: (p: any) => void): Design | null => damaged((j) => mutate(j.parts.find((p: any) => p.kind === kind)));
    expect(damaged((j) => (j.parts = null))).toBeNull();
    expect(damaged((j) => (j.parts = {}))).toBeNull();
    expect(damaged((j) => (j.parts = [null]))).toBeNull();
    expect(damaged((j) => (j.parts = Array.from({ length: 9 }, (_, i) => ({ ...j.parts[0], id: `p${i}` }))))).toBeNull();
    expect(at('driver', (p) => (p.kind = 'radio'))).toBeNull();
    expect(at('driver', (p) => (p.type = 'hatch'))).toBeNull();
    expect(at('cupola', (p) => (p.type = 'iron'))).toBeNull();
    expect(at('sight', (p) => (p.type = 'slit'))).toBeNull();
    expect(at('sight', (p) => (p.gun = 'aa'))).toBeNull();
    expect(at('sight', (p) => (p.magnification = 40))).toBeNull();
    expect(at('sight', (p) => delete p.magnification)).toBeNull();
    expect(at('driver', (p) => (p.scale = 0))).toBeNull();
    expect(at('driver', (p) => (p.id = ''))).toBeNull();
    expect(at('driver', (p) => (p.id = 'engine'))).toBeNull();
    expect(at('driver', (p) => (p.mount.body = 'wheel'))).toBeNull();
    expect(at('driver', (p) => (p.mount.pos = [0, 0]))).toBeNull();
    expect(at('driver', (p) => (p.mount.pos[0] = 99))).toBeNull();
    expect(at('driver', (p) => (p.mount.normal = [0, 0, 0]))).toBeNull();
    expect(at('driver', (p) => (p.mount.normal = [0, null, 1]))).toBeNull();
    expect(at('driver', (p) => delete p.mount)).toBeNull();
  });
});

describe('design storage versions', () => {
  /** What a version 2 save looked like: one optional `turret`, mounts and slots naming 'turret'. */
  function v2Json(base: Design = leePreset()) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const j: any = JSON.parse(JSON.stringify(base));
    j.version = 2;
    const first = j.turrets[0] ?? null;
    delete j.turrets;
    j.turret = first && (({ id: _id, parent: _p, ...rest }) => rest)(first);
    return j;
  }
  const load = (j: unknown) => {
    const s = new MemoryStorage();
    s.setItem(KEY(0), JSON.stringify(j));
    return loadDesign(0, s);
  };

  it('writes version 3 with a turrets list', () => {
    const s = new MemoryStorage();
    saveDesign(0, leePreset(), s);
    const j = JSON.parse(s.getItem(KEY(0))!);
    expect(j.version).toBe(3);
    expect(j.turret).toBeUndefined();
    expect(j.turrets[0]).toMatchObject({ id: 't1', parent: null });
  });

  it('migrates a version 2 turret to t1 on the hull deck', () => {
    const d = load(v2Json())!;
    expect(d.version).toBe(3);
    expect(d.turrets.map((t) => [t.id, t.parent])).toEqual([['t1', null]]);
    expect(d).toEqual(leePreset());
  });

  it('migrates a version 2 turretless design to an empty list', () => {
    const d = load(v2Json(casematePreset()))!;
    expect(d.turrets).toEqual([]);
    expect(d).toEqual(casematePreset());
  });

  it('migrates mounts and gun slots named turret to t1', () => {
    const base = leePreset();
    const j = v2Json(base);
    j.internals[0].mount = 't1';
    j.parts[0].mount.body = 'turret';
    j.parts[1].kind = 'sight';
    j.parts[1].type = 'iron';
    j.parts[1].gun = 'turret';
    j.parts[1].magnification = 3;
    const d = load(j)!;
    expect(d.internals[0].mount).toBe('t1');
    expect(d.parts[0].mount.body).toBe('t1');
    const sight = d.parts[1];
    expect(sight.kind === 'sight' && sight.gun).toBe('t1');
  });

  it('round-trips a version 3 design with stacked turrets', () => {
    const d = leePreset();
    d.turrets = [d.turrets[0], { ...d.turrets[0], id: 't2', parent: 't1' }];
    d.internals[0].mount = 't2';
    d.parts[0].mount.body = 't2';
    const s = new MemoryStorage();
    saveDesign(1, d, s);
    expect(loadDesign(1, s)).toEqual(d);
  });

  it('rejects a version 3 design with duplicate turret ids or a bad mount id', () => {
    const d = leePreset();
    const dup = JSON.parse(JSON.stringify({ ...d, turrets: [d.turrets[0], d.turrets[0]] }));
    expect(load(dup)).toBeNull();
    const badMount = JSON.parse(JSON.stringify(d));
    badMount.internals[0].mount = 'nope';
    expect(load(badMount)).toBeNull();
  });

  it('rejects a version 3 design with a non-string parent', () => {
    const j = JSON.parse(JSON.stringify(leePreset()));
    j.turrets[0].parent = 5;
    expect(load(j)).toBeNull();
  });
});

describe('machine gun storage', () => {
  const mgGun = { kind: 'mg', caliber: 7.7, length: 60, mantlet: 10 };
  const mgBox = { id: 'mgb', kind: 'mgbox', pos: [0, 0.3, -1], axis: 'z', mount: 'hull', rounds: 300 };

  it('round-trips kind mg and mgbox and old saves load unchanged', () => {
    const s = new MemoryStorage();
    const d = casematePreset();
    d.casemate = { ...d.casemate!, gun: { kind: 'mg', caliber: 7.7, length: 60, mantlet: 10 } };
    d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.3, -1], axis: 'z', mount: 'hull', rounds: 300 });
    expect(saveDesign(0, d, s)).toBe(true);
    expect(loadDesign(0, s)).toEqual(d);
    const old = leePreset();
    expect(saveDesign(1, old, s)).toBe(true);
    const back = loadDesign(1, s)!;
    expect(back).toEqual(old);
    expect(JSON.stringify(back)).not.toContain('"kind":"mg"');
  });

  it('an unknown gun kind is dropped and the gun is a cannon', () => {
    const r = damaged((j) => {
      j.casemate.gun.kind = 'laser';
    }, casematePreset());
    expect(r).not.toBeNull();
    expect(r!.casemate!.gun.kind).toBeUndefined();
  });

  it('kind mg with a non-numeric caliber rejects the save', () => {
    expect(damaged((j) => { j.casemate.gun = { ...mgGun, caliber: 'big' }; }, casematePreset())).toBeNull();
  });

  it('an MG caliber outside 7..15 rejects the save (cannon limits do not apply)', () => {
    expect(damaged((j) => { j.casemate.gun = { ...mgGun, caliber: 30 }; }, casematePreset())).toBeNull();
    expect(damaged((j) => { j.casemate.gun = { ...mgGun, caliber: 12.7 }; }, casematePreset())).not.toBeNull();
  });

  it('mgbox with bad rounds rejects the save', () => {
    for (const rounds of [null, 'x', 50, 5000, 150.5]) {
      expect(damaged((j) => { j.internals.push({ ...mgBox, rounds }); }, casematePreset())).toBeNull();
    }
    expect(damaged((j) => { j.internals.push(mgBox); }, casematePreset())).not.toBeNull();
  });

  it('unknown internal kinds are still rejected', () => {
    expect(damaged((j) => { j.internals.push({ ...mgBox, kind: 'radio' }); }, casematePreset())).toBeNull();
  });

  it('an MG sponson gun clamps to the MG limits', () => {
    const d = markVPreset();
    expect(d.sponsons?.length).toBeGreaterThan(0);
    const r = damaged((j) => { j.sponsons[0].gun = { ...mgGun, caliber: 30 }; }, d);
    expect(r?.sponsons?.[0]?.gun).toEqual({ ...mgGun, caliber: 15 });
  });
});
