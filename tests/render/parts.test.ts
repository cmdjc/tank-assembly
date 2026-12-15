import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, disposeObject, setPartsOpen, type TankVisual } from '../../src/render/tankMesh';
import { rayPart } from '../../src/tank/partHit';
import { canOpen, CUPOLA_SPECS, DRIVER_SPECS, SIGHT_SPECS } from '../../src/tank/optics';
import { casematePreset, leePreset, scoutPreset, withParts } from '../../src/tank/presets';
import type { CupolaType, Design, Part, PartKind, SightType, V3, ViewportType } from '../../src/tank/types';

const TYPES = {
  driver: Object.keys(DRIVER_SPECS) as ViewportType[],
  cupola: Object.keys(CUPOLA_SPECS) as CupolaType[],
  sight: Object.keys(SIGHT_SPECS) as SightType[],
};

/** A Scout with one part of the kind set to the type, placed by the usual rules. */
function fitted(kind: PartKind, type: string): { d: Design; part: Part } {
  const { parts: _, ...bare } = scoutPreset();
  const d = withParts(bare, {
    driver: kind === 'driver' ? (type as ViewportType) : undefined,
    cupola: kind === 'cupola' ? (type as CupolaType) : undefined,
    turretSight: kind === 'sight' ? (type as SightType) : undefined,
  });
  return { d, part: d.parts.find((p) => p.kind === kind)! };
}

const meshes = (o: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  o.traverseVisible((n) => void (n instanceof THREE.Mesh && out.push(n)));
  return out;
};
const triangles = (o: THREE.Object3D): number =>
  meshes(o).reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3, 0);

/** Vertices of the visible meshes, in the frame of the group's parent. */
function vertices(group: THREE.Object3D): THREE.Vector3[] {
  group.parent!.updateWorldMatrix(true, true);
  const back = group.parent!.matrixWorld.clone().invert();
  return meshes(group).flatMap((m) => {
    const pos = m.geometry.getAttribute('position');
    const to = back.clone().multiply(m.matrixWorld);
    return Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(to));
  });
}
const signature = (v: TankVisual, id: string): string =>
  vertices(v.parts.get(id)!)
    .map((p) => p.toArray().map((n) => n.toFixed(3)).join(','))
    .join(';');
/** Furthest the part stands out from its plate. */
const proud = (v: TankVisual, p: Part): number =>
  Math.max(...vertices(v.parts.get(p.id)!).map((q) => q.sub(new THREE.Vector3(...p.mount.pos)).dot(new THREE.Vector3(...p.mount.normal))));

describe('viewport, cupola and sight models', () => {
  for (const kind of ['driver', 'cupola', 'sight'] as const) {
    it(`draws each ${kind} type differently, standing out from the armor and cheaply`, () => {
      const seen = new Set<string>();
      for (const type of TYPES[kind]) {
        const { d, part } = fitted(kind, type);
        const v = buildDesignMesh(d);
        const group = v.parts.get(part.id)!;
        expect(group, type).toBeDefined();
        expect(proud(v, part), type).toBeGreaterThan(0.025);
        expect(meshes(group).length, type).toBeLessThanOrEqual(3);
        expect(triangles(group), type).toBeLessThanOrEqual(900);
        seen.add(signature(v, part.id));
      }
      expect(seen.size).toBe(TYPES[kind].length);
    });
  }

  it('changes what is seen when a part that opens is opened, and back again', () => {
    for (const kind of ['driver', 'cupola', 'sight'] as const) {
      for (const type of TYPES[kind]) {
        const { d, part } = fitted(kind, type);
        const v = buildDesignMesh(d);
        const closed = signature(v, part.id);
        setPartsOpen(v, true);
        if (canOpen(part)) expect(signature(v, part.id), type).not.toBe(closed);
        else expect(signature(v, part.id), type).toBe(closed);
        setPartsOpen(v, false);
        expect(signature(v, part.id), type).toBe(closed);
      }
    }
  });

  it('shows the commander in an open ring, and in a hatch only when it is open', () => {
    const head = (v: TankVisual): boolean => meshes(v.root).some((m) => m.name === 'commander');
    expect(head(buildDesignMesh(fitted('cupola', 'ring').d))).toBe(true);
    const v = buildDesignMesh(fitted('cupola', 'hatch').d);
    expect(head(v)).toBe(false);
    setPartsOpen(v, true);
    expect(head(v)).toBe(true);
  });

  it('opens one part alone', () => {
    const d = scoutPreset();
    const v = buildDesignMesh(d);
    const [driver, cupola] = ['driver', 'cupola'].map((k) => d.parts.find((p) => p.kind === k)!.id);
    const [a, b] = [signature(v, driver), signature(v, cupola)];
    setPartsOpen(v, true, driver);
    expect(signature(v, driver)).not.toBe(a);
    expect(signature(v, cupola)).toBe(b);
  });

  it('puts turret parts on the turret, so they turn with it, and hull parts on the hull', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    expect(v.parts.size).toBe(d.parts.length);
    for (const p of d.parts) {
      const group = v.parts.get(p.id)!;
      expect(group.parent, p.id).toBe(p.mount.body !== 'hull' && p.mount.body !== 'upper' ? v.turret : v.root);
      group.position.toArray().forEach((n, a) => expect(n).toBeCloseTo(p.mount.pos[a]));
    }
    const hullGun = d.parts.find((p) => p.kind === 'sight' && p.gun === 'casemate')!;
    expect(v.parts.get(hullGun.id)!.parent).toBe(v.root);
  });

  it('grows with the size setting', () => {
    const { d, part } = fitted('cupola', 'slit');
    const before = proud(buildDesignMesh(d), part);
    part.scale = 1.5;
    expect(proud(buildDesignMesh(d), part)).toBeGreaterThan(before * 1.3);
  });

  it('draws parts on side plates, cheeks and glacis outside the armor', () => {
    const d = casematePreset();
    const plates: [V3, V3][] = [
      [[1.05, 0.9, 0], [1, 0, 0]],
      [[0.8, 0.9, 1.6], [0.707, 0, 0.707]],
      [[0, 1, 1.8], [0, 0.868, 0.496]],
    ];
    for (const [pos, normal] of plates) {
      for (const type of TYPES.sight) {
        const part: Part = { id: 's', kind: 'sight', type, gun: 'casemate', magnification: 4, scale: 1, mount: { body: 'hull', pos, normal } };
        const v = buildDesignMesh({ ...d, parts: [part] });
        expect(proud(v, part), `${type} ${normal}`).toBeGreaterThan(0.04);
      }
    }
  });

  it('fades the parts in x-ray, skips unusable ones and frees them all', () => {
    const d = scoutPreset();
    for (const m of meshes(buildDesignMesh(d, { xray: true }).parts.get(d.parts[0].id)!)) {
      expect((m.material as THREE.Material).transparent).toBe(true);
    }
    d.parts[0].mount.pos = [NaN, 0, 0];
    d.turrets = []; // the cupola and sight are still bolted to it
    const v = buildDesignMesh(d);
    expect(v.parts.size).toBe(0);
    const full = buildDesignMesh(leePreset());
    let disposed = 0;
    const all = [...full.parts.values()].flatMap((g) => g.getObjectsByProperty('type', 'Mesh') as THREE.Mesh[]);
    all.forEach((m) => m.geometry.addEventListener('dispose', () => disposed++));
    disposeObject(full.root);
    expect(disposed).toBe(all.length);
  });
});

/**
 * Rays shot at a part from every side that can see it: how many strike the drawn model but not the
 * hit shape, and the other way round. Only what stands clear of the plate counts.
 */
function disagreement(part: Part, group: THREE.Object3D): { unhittable: number; unseen: number } {
  group.updateWorldMatrix(true, true);
  const pos = new THREE.Vector3(...part.mount.pos);
  const n = new THREE.Vector3(...part.mount.normal).normalize();
  const clear = (p: THREE.Vector3): boolean => p.clone().sub(pos).dot(n) > 0.015;
  const ray = new THREE.Raycaster();
  const counts = { drawn: 0, unhittable: 0, hittable: 0, unseen: 0 };
  const STEP = 0.0173;
  const SPAN = 0.75;
  const centre = pos.clone().addScaledVector(n, 0.3);
  for (const axis of [0, 1, 2]) {
    for (const sign of [-1, 1]) {
      const dir = new THREE.Vector3().setComponent(axis, sign);
      // Not from inside the tank.
      if (dir.dot(n) > 0.1) continue;
      const [a, b] = [new THREE.Vector3().setComponent((axis + 1) % 3, 1), new THREE.Vector3().setComponent((axis + 2) % 3, 1)];
      for (let u = -SPAN; u <= SPAN; u += STEP) {
        for (let v = -SPAN; v <= SPAN; v += STEP) {
          const from = centre.clone().addScaledVector(a, u).addScaledVector(b, v).addScaledVector(dir, -2);
          ray.set(from, dir);
          const seen = ray.intersectObject(group, true).find((h) => clear(h.point));
          const to = from.clone().addScaledVector(dir, 4);
          const hit = rayPart(part, from.toArray() as V3, to.toArray() as V3);
          const struck = hit !== null && clear(from.clone().lerp(to, hit.t));
          if (seen) {
            counts.drawn++;
            if (!hit) counts.unhittable++;
          }
          if (struck) {
            counts.hittable++;
            if (!seen) counts.unseen++;
          }
        }
      }
    }
  }
  return { unhittable: counts.unhittable / counts.drawn, unseen: counts.unseen / counts.hittable };
}

describe('periscopes and sights are hit where they are drawn', () => {
  const PLATES: Record<string, [V3, V3]> = {
    roof: [[0.2, 1.5, -0.3], [0, 1, 0]],
    front: [[0.2, 0.9, 1.8], [0, 0, 1]],
    glacis: [[0, 1, 1.8], [0, 0.868, 0.496]],
    side: [[1.05, 0.9, 0], [1, 0, 0]],
    cheek: [[-0.8, 0.9, 1.6], [-0.707, 0, 0.707]],
  };
  const level: Part[] = [
    ...TYPES.sight.map((type): Part => ({ id: type, kind: 'sight', type, gun: 'casemate', magnification: 4, scale: 1, mount: { body: 'hull', pos: [0, 0, 0], normal: [0, 1, 0] } })),
    { id: 'driver periscope', kind: 'driver', type: 'periscope', scale: 1, mount: { body: 'hull', pos: [0, 0, 0], normal: [0, 1, 0] } },
  ];
  for (const base of level) {
    it(`${base.id}, on every plate and at any size`, () => {
      for (const [plate, [pos, normal]] of Object.entries(PLATES)) {
        for (const scale of [1, 1.5]) {
          const part: Part = { ...base, scale, mount: { body: 'hull', pos, normal } };
          const v = buildDesignMesh({ ...casematePreset(), parts: [part] });
          const d = disagreement(part, v.parts.get(part.id)!);
          expect(d.unhittable, `${plate} x${scale}: drawn but cannot be hit`).toBeLessThan(0.1);
          expect(d.unseen, `${plate} x${scale}: hit where nothing is drawn`).toBeLessThan(0.2);
        }
      }
    });
  }
});
