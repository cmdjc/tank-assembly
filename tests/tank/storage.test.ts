import { describe, expect, it } from 'vitest';
import { listDesigns, loadDesign, loadProgress, saveDesign, saveProgress } from '../../src/tank/storage';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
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
    expect(damaged((j) => (j.turret.gun.caliber = 400))).toBeNull();
    expect(damaged((j) => (j.casemate.y = 1e9))).toBeNull();
    expect(damaged((j) => (j.internals[0].cylinders = 40))).toBeNull();
    expect(damaged((j) => (j.internals[0].pos[1] = null))).toBeNull();
    expect(damaged((j) => (j.internals[0].pos = [0, 0]))).toBeNull();
    expect(damaged((j) => (j.hull.shape = j.hull.shape.slice(0, 3)))).toBeNull();
  });

  it('rejects shapes that are not solids', () => {
    expect(damaged((j) => j.hull.shape.push({ z: 0, y: 0.4, w: 0.1 }), scoutPreset())).toBeNull();
    expect(damaged((j) => (j.turret.shape[1] = { ...j.turret.shape[0] }))).toBeNull();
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
    d.turret!.cheek = { depth: 0.4, width: 0.3 };
    d.turret!.armor.cheek = 45;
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
      delete j.turret.cheek;
      delete j.turret.armor.cheek;
    }, withCheeks())!;
    expect(old.hull.cheek).toBeUndefined();
    expect(old.hull.upperCheek).toBeUndefined();
    expect(old.hull.armor.cheek).toBeUndefined();
    expect(old.turret!.cheek).toBeUndefined();
  });

  it('rejects bad cheek values', () => {
    const bad: unknown[] = [null, 5, [], {}, { depth: 1 }, { depth: -0.1, width: 0.2 }, { depth: 1, width: 'x' }, { depth: 1e9, width: 0.2 }, { depth: 1, width: null }];
    for (const value of bad) {
      expect(damaged((j) => (j.hull.cheek = value), withCheeks())).toBeNull();
      expect(damaged((j) => (j.hull.upperCheek = value), withCheeks())).toBeNull();
      expect(damaged((j) => (j.turret.cheek = value), withCheeks())).toBeNull();
    }
    for (const value of [null, 0, 500, '40']) {
      expect(damaged((j) => (j.hull.armor.cheek = value), withCheeks())).toBeNull();
      expect(damaged((j) => (j.turret.armor.cheek = value), withCheeks())).toBeNull();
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
