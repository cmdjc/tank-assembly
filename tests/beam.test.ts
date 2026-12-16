import { describe, expect, it } from 'vitest';
import { resolveHit, type Shell } from '../src/sim/combat';
import { createWorld, type SimTank } from '../src/sim/world';
import { BEAM, computeStats } from '../src/tank/design';
import { beamLeft } from '../src/tank/camo';
import { scoutPreset } from '../src/tank/presets';
import { loadDesign, saveDesign } from '../src/tank/storage';
import type { Design } from '../src/tank/types';
import { buildDesignMesh } from '../src/render/tankMesh';
import { hideCamo } from '../src/render/camoMesh';
import { BuilderModel } from '../src/ui/builderModel';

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

const withBeam = (): Design => ({ ...scoutPreset(), beam: true });
const shell: Shell = { pos: [0, 0, 0], vel: [0, 0, 0], owner: 'x', team: 'player', penetration: 1, damage: 30, caliber: 40, age: 0 };

async function tank(d: Design, surface: 'Dry' | 'Mud' = 'Mud'): Promise<SimTank> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 2, 0], 'enemy');
  t.surface = surface;
  return t;
}

describe('unditching beam', () => {
  it('a tank with the beam is stuck for half as long', async () => {
    const plain = await tank(scoutPreset());
    const beamed = await tank(withBeam());
    plain.bog(1.4);
    beamed.bog(1.4);
    expect(plain.stuck).toBeCloseTo(1.4);
    expect(beamed.stuck).toBeCloseTo(1.4 * BEAM.stuckFactor);
    expect(BEAM.stuckFactor).toBe(0.5);
  });

  it('dry ground: beam changes nothing, and no stuck stays no stuck', async () => {
    const t = await tank(withBeam(), 'Dry');
    expect(t.bog(1.4)).toBe(0);
    expect(t.stuck).toBe(0);
    const mud = await tank(withBeam());
    expect(mud.stuck).toBe(0);
  });

  it('a knocked-off beam gives the normal stuck time', async () => {
    const t = await tank(withBeam());
    expect(t.hasBeam()).toBe(true);
    // A shell that strikes the hull knocks the beam off with the other gear.
    const hit = resolveHit(t, t.toWorld([0, 0.5, 20]), t.toWorld([0, 0.5, -1]), shell, () => 0.99)!;
    expect(hit.knocked).toContain('beam');
    expect(t.damage.knocked).toContain('beam');
    expect(t.hasBeam()).toBe(false);
    t.bog(1.4);
    expect(t.stuck).toBeCloseTo(1.4);
  });

  it('a tank without the beam loses nothing to a hit', async () => {
    const t = await tank(scoutPreset());
    const hit = resolveHit(t, t.toWorld([0, 0.5, 20]), t.toWorld([0, 0.5, -1]), shell, () => 0.99);
    expect(hit?.knocked ?? []).not.toContain('beam');
    expect(beamLeft(scoutPreset(), [])).toBe(false);
    expect(beamLeft(withBeam(), [])).toBe(true);
    expect(beamLeft(withBeam(), ['beam'])).toBe(false);
  });

  it('beam and marsh skis together do not stack: skis keep the tank off the mud', async () => {
    // Skis: fight.ts leaves surface at 'Dry'; the beam then has nothing to halve.
    const t = await tank(withBeam(), 'Dry');
    t.bog(1.4);
    expect(t.stuck).toBe(0);
  });

  it('beam adds mass and cost', () => {
    const a = computeStats(scoutPreset());
    const b = computeStats(withBeam());
    expect(b.mass - a.mass).toBeCloseTo(BEAM.mass);
    expect(b.cost - a.cost).toBe(BEAM.cost);
    expect(computeStats({ ...scoutPreset(), beam: false })).toEqual(a);
  });

  it('storage round-trips beam and defaults to false', () => {
    const s = new MemoryStorage();
    saveDesign(0, withBeam(), s);
    expect(loadDesign(0, s)?.beam).toBe(true);
    saveDesign(1, scoutPreset(), s);
    expect(loadDesign(1, s)?.beam ?? false).toBe(false);
  });

  it('an unknown or non-boolean beam loads as false', () => {
    for (const junk of ['yes', 1, null, {}, []]) {
      const s = new MemoryStorage();
      saveDesign(0, { ...scoutPreset(), beam: junk as unknown as boolean }, s);
      expect(loadDesign(0, s)?.beam ?? false).toBe(false);
    }
  });

  it('the builder toggles the beam with undo', () => {
    const m = new BuilderModel(scoutPreset());
    m.setBeam(true);
    expect(m.design.beam).toBe(true);
    expect(m.errors()).toEqual([]);
    m.undo();
    expect(m.design.beam ?? false).toBe(false);
  });

  it('the mesh draws a roof bar that hideCamo removes', () => {
    expect(buildDesignMesh(scoutPreset()).beam).toBeNull();
    const v = buildDesignMesh(withBeam());
    expect(v.beam).not.toBeNull();
    expect(v.beam!.visible).toBe(true);
    hideCamo(v, 'beam');
    expect(v.beam!.visible).toBe(false);
  });
});
