import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDesignMesh, setMgAim } from '../../src/render/tankMesh';
import { mgFlash, mgTracer } from '../../src/render/tracers';
import { BOW_GUN_X, MG_GUN, mgBoxSpec, mgSpec } from '../../src/tank/parts';
import { leePreset } from '../../src/tank/presets';
import { coaxSlot, cupolaSlot } from '../../src/tank/turrets';
import type { Design, Gun } from '../../src/tank/types';

const mg = (caliber = 7.7): Gun => ({ ...MG_GUN, kind: 'mg', caliber });
const named = (o: THREE.Object3D, name: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  o.traverse((n) => void (n.name === name && out.push(n)));
  return out;
};
const isDescendant = (child: THREE.Object3D, ancestor: THREE.Object3D): boolean => {
  for (let n = child.parent; n; n = n.parent) if (n === ancestor) return true;
  return false;
};

/** Lee with a bow gun, a cupola MG and a coax. */
function armed(): Design {
  const d = leePreset();
  d.turrets[0].coax = mg();
  d.bowGun = { gun: mg(), y: d.casemate!.y };
  const cup = d.parts.find((p) => p.kind === 'cupola')!;
  if (cup.kind === 'cupola') cup.mg = mg();
  return d;
}
const cupolaId = (d: Design): string => d.parts.find((p) => p.kind === 'cupola')!.id;

describe('machine guns in the mesh', () => {
  it('a design with a bow gun, a cupola MG and a coax has a group for each slot', () => {
    const d = armed();
    const v = buildDesignMesh(d);
    expect([...v.mgGuns.keys()].sort()).toEqual(['bow', cupolaSlot(cupolaId(d)), coaxSlot(d.turrets[0].id)].sort());
  });
  it('setMgAim moves only that group', () => {
    const d = armed();
    const v = buildDesignMesh(d);
    setMgAim(v, 'bow', 0.3, 0.2);
    const bow = v.mgGuns.get('bow')!;
    expect(bow.rotation.y).toBeCloseTo(0.3);
    expect(bow.rotation.x).toBeCloseTo(-0.2);
    for (const [slot, g] of v.mgGuns) if (slot !== 'bow') expect([g.rotation.y, g.rotation.x]).toEqual([0, 0]);
  });
  it('setMgAim on an unknown slot does nothing', () => {
    const v = buildDesignMesh(armed());
    expect(() => setMgAim(v, 'nope', 1, 1)).not.toThrow();
    for (const g of v.mgGuns.values()) expect([g.rotation.y, g.rotation.x]).toEqual([0, 0]);
  });
  it('a heavy-MG turret draws a thin barrel', () => {
    const d = leePreset();
    d.turrets[0].gun = mg(12.7);
    const v = buildDesignMesh(d);
    const group = v.turretGuns.get(d.turrets[0].id)!;
    expect(named(group, 'mantlet')).toHaveLength(0);
    expect(named(group, 'mgBarrel')).toHaveLength(1);
    const box = new THREE.Box3().setFromObject(named(group, 'mgBarrel')[0]);
    expect(box.max.z - box.min.z).toBeCloseTo(mgSpec(d.turrets[0].gun).barrel, 1);
    expect(box.max.x - box.min.x).toBeLessThan(0.1);
    expect(v.mgGuns.get(d.turrets[0].id)).toBe(group);
  });
  it('a casemate MG is thin and keyed by its slot', () => {
    const d = leePreset();
    d.casemate = { gun: mg(), y: d.casemate!.y };
    const v = buildDesignMesh(d);
    expect(named(v.casemateGun!, 'mgBarrel')).toHaveLength(1);
    expect(v.mgGuns.get('casemate')).toBe(v.casemateGun);
  });
  it('a design with no MG has the same structure as before', () => {
    const v = buildDesignMesh(leePreset());
    expect(v.mgGuns.size).toBe(0);
    expect(named(v.root, 'mgGun')).toHaveLength(0);
    expect(named(v.root, 'mgBarrel')).toHaveLength(0);
  });
  it('the bow gun sits at x = BOW_GUN_X on the hull', () => {
    const d = armed();
    const v = buildDesignMesh(d);
    const bow = v.mgGuns.get('bow')!;
    expect(bow.parent).toBe(v.root);
    expect(bow.position.x).toBeCloseTo(BOW_GUN_X);
    expect(bow.position.y).toBeCloseTo(d.bowGun!.y);
  });
  it('the cupola MG is a descendant of the cupola part group', () => {
    const d = armed();
    const v = buildDesignMesh(d);
    expect(isDescendant(v.mgGuns.get(cupolaSlot(cupolaId(d)))!, v.parts.get(cupolaId(d))!)).toBe(true);
  });
  it('the coax is inside its turret group, beside the main gun', () => {
    const d = armed();
    const v = buildDesignMesh(d);
    const coax = v.mgGuns.get(coaxSlot(d.turrets[0].id))!;
    expect(isDescendant(coax, v.turrets.get(d.turrets[0].id)!)).toBe(true);
    expect(coax.position.x).not.toBe(0);
  });
  it('an mgbox draws as a box of its extent, in xray', () => {
    const d = leePreset();
    d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 400 });
    const m = buildDesignMesh(d, { xray: true }).internals.get('mgb')!;
    expect(m).toBeInstanceOf(THREE.Mesh);
    const size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
    const { length, radius } = mgBoxSpec({ rounds: 400 });
    expect(size.z).toBeCloseTo(length);
    expect(size.x).toBeCloseTo(2 * radius);
    expect((m.geometry as THREE.BufferGeometry).type).toBe('BoxGeometry');
  });
});

describe('MG tracer and flash', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  it('mgTracer adds an object and later removes it', () => {
    const scene = new THREE.Scene();
    const t = mgTracer(scene, [0, 1, 0], [0, 1, 20]);
    expect(scene.children).toContain(t);
    vi.advanceTimersByTime(1000);
    expect(scene.children).not.toContain(t);
  });
  it('mgFlash adds an object and later removes it', () => {
    const scene = new THREE.Scene();
    const f = mgFlash(scene, [1, 1, 1]);
    expect(f.position.toArray()).toEqual([1, 1, 1]);
    expect(scene.children).toContain(f);
    vi.advanceTimersByTime(1000);
    expect(scene.children).toHaveLength(0);
  });
  it('a zero-length tracer adds nothing harmful', () => {
    const scene = new THREE.Scene();
    expect(() => mgTracer(scene, [0, 0, 0], [0, 0, 0])).not.toThrow();
  });
});
