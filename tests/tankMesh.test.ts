import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh, disposeObject, type TankVisual } from '../src/render/tankMesh';
import { internalBox, turretPivot } from '../src/tank/design';
import { bounds, buildSolid, contains, lowerSolid, raySolid, turretSolidOf, type Solid } from '../src/tank/geometry';
import { gunSpec } from '../src/tank/parts';
import { casematePreset, leePreset, scoutPreset } from '../src/tank/presets';
import type { Design, Shape } from '../src/tank/types';

const PRESETS = [scoutPreset, casematePreset, leePreset];

function mesh(o: THREE.Object3D, name: string): THREE.Mesh {
  const m = o.getObjectByName(name);
  if (!(m instanceof THREE.Mesh)) throw new Error(`no mesh ${name}`);
  return m;
}

function expectVertsInSolid(m: THREE.Mesh, solid: Solid): void {
  const pos = m.geometry.getAttribute('position');
  const triangles = solid.faces.reduce((n, f) => n + f.verts.length - 2, 0);
  expect(pos.count).toBe(triangles * 3); // every face of every class is drawn
  for (let i = 0; i < pos.count; i++) {
    expect(contains(solid, [pos.getX(i), pos.getY(i), pos.getZ(i)], 1e-4)).toBe(true);
  }
}

function box(o: THREE.Object3D): THREE.Box3 {
  o.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(o, true);
}

/** Box of a mesh in its parent's frame. */
function localBox(m: THREE.Mesh): THREE.Box3 {
  m.geometry.computeBoundingBox();
  return m.geometry.boundingBox!.clone().translate(m.position);
}

describe('buildDesignMesh', () => {
  it('draws hull and turret as exactly the solids that are hit', () => {
    const cheeked = (): Design => {
      const d = leePreset();
      d.hull.cheek = { depth: 0.6, width: 0.4 };
      d.turrets[0].cheek = { depth: 0.4, width: 0.3 };
      return d;
    };
    for (const preset of [...PRESETS, cheeked]) {
      const d = preset();
      const v = buildDesignMesh(d);
      expectVertsInSolid(mesh(v.root, 'hull'), lowerSolid(d)!);
      if (d.turrets[0]) expectVertsInSolid(mesh(v.turret!, 'turretHull'), turretSolidOf(d)!);
    }
  });

  it('shades face classes differently', () => {
    const c = mesh(buildDesignMesh(scoutPreset()).root, 'hull').geometry.getAttribute('color');
    const shades = new Set<string>();
    for (let i = 0; i < c.count; i++) shades.add(`${c.getX(i)},${c.getY(i)},${c.getZ(i)}`);
    expect(shades.size).toBe(5);
  });

  it('puts the turret at its pivot and each gun group on the front plate', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    expect(v.turret!.position.toArray()).toEqual(turretPivot(d));
    const check = (g: THREE.Group, shape: Shape, y: number): void => {
      const hit = raySolid(buildSolid(shape)!, [0, y, 100], [0, y, -100])!;
      expect(g.position.x).toBe(0);
      expect(g.position.y).toBeCloseTo(y);
      expect(g.position.z).toBeCloseTo(hit.point[2]);
    };
    check(v.turretGun!, d.turrets[0].shape, d.turrets[0].gunY);
    check(v.casemateGun!, d.hull.shape, d.casemate!.y);
    expect(v.turretGun!.parent).toBe(v.turret);
    expect(v.casemateGun!.parent).toBe(v.root);
  });

  it('draws barrels of the gun spec length, forward from the gun group', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    const guns = [
      [v.turretGun!, d.turrets[0].gun],
      [v.casemateGun!, d.casemate!.gun],
    ] as const;
    for (const [group, gun] of guns) {
      const b = localBox(mesh(group, 'barrel'));
      const brake = localBox(mesh(group, 'muzzleBrake'));
      expect(b.min.z).toBeCloseTo(0, 5);
      expect(brake.min.z).toBeCloseTo(b.max.z, 5); // the brake continues the barrel
      expect(brake.max.z).toBeCloseTo(gunSpec(gun).barrel, 5);
    }
  });

  it('has no turret or turret gun for the casemate tank, no casemate gun for the scout', () => {
    const c = buildDesignMesh(casematePreset());
    expect(c.turret).toBeNull();
    expect(c.turretGun).toBeNull();
    expect(buildDesignMesh(scoutPreset()).casemateGun).toBeNull();
  });

  it('has 2 x wheelCount road wheels plus a sprocket and idler per side', () => {
    for (const preset of PRESETS) {
      const d = preset();
      const v = buildDesignMesh(d);
      expect(v.wheels).toHaveLength(2 * d.running.wheelCount + 4);
      expect(v.wheels.filter((w) => w.name === 'roadWheel')).toHaveLength(2 * d.running.wheelCount);
      expect(v.wheels.filter((w) => w.name === 'sprocket')).toHaveLength(2);
      expect(v.wheels.filter((w) => w.name === 'idler')).toHaveLength(2);
    }
  });

  it('keeps wheels and tracks outside the hull sides, reaching below the belly', () => {
    for (const style of ['large', 'bogie', 'interleaved'] as const) {
      for (const preset of PRESETS) {
        const d = preset();
        d.running.wheelStyle = style;
        const v = buildDesignMesh(d);
        const hull = bounds(buildSolid(d.hull.shape)!);
        const bands: THREE.Object3D[] = [];
        v.root.traverse((o) => void (o.name === 'track' && bands.push(o)));
        expect(bands).toHaveLength(2);
        for (const o of [...v.wheels, ...bands]) {
          const b = box(o);
          expect(Math.max(b.min.x, -b.max.x)).toBeGreaterThanOrEqual(hull.max[0] - 1e-6);
        }
        for (const band of bands) expect(box(band).min.y).toBeLessThan(hull.min[1] - d.running.wheelRadius);
      }
    }
  });

  it('puts the sprocket, larger than the idler, at the chosen end', () => {
    for (const end of ['front', 'rear'] as const) {
      const d = scoutPreset();
      d.running.sprocket = end;
      const v = buildDesignMesh(d);
      const sprocket = v.wheels.find((w) => w.name === 'sprocket')!;
      const idler = v.wheels.find((w) => w.name === 'idler')!;
      expect(Math.sign(sprocket.position.z - idler.position.z)).toBe(end === 'front' ? 1 : -1);
      expect(sprocket.userData.radius).toBeGreaterThan(idler.userData.radius);
      expect(sprocket.children.length).toBeGreaterThanOrEqual(8); // teeth
    }
  });

  it('adds internals only in x-ray, matching their boxes, with see-through armor', () => {
    const d = scoutPreset();
    d.internals.push({ id: 'rack', kind: 'ammo', pos: [0, 0.2, -0.3], axis: 'x', mount: 't1', rounds: 4 });
    const closed = buildDesignMesh(d);
    expect(closed.internals.size).toBe(0);
    expect((mesh(closed.root, 'hull').material as THREE.Material).transparent).toBe(false);

    const v: TankVisual = buildDesignMesh(d, { xray: true });
    expect([...v.internals.keys()].sort()).toEqual(d.internals.map((i) => i.id).sort());
    for (const name of ['hull', 'turretHull']) {
      expect((mesh(v.root, name).material as THREE.Material).transparent).toBe(true);
    }
    for (const i of d.internals) {
      const m = v.internals.get(i.id)!;
      expect(m.parent).toBe(i.mount !== 'hull' ? v.turret : v.root);
      const b = localBox(m);
      const want = internalBox(i, d);
      b.min.toArray().forEach((n, a) => expect(n).toBeCloseTo(want.min[a], 5));
      b.max.toArray().forEach((n, a) => expect(n).toBeCloseTo(want.max[a], 5));
    }
  });

  it('fades the wheels and tracks in x-ray so the internals show from the side', () => {
    const gear = (v: TankVisual): THREE.Mesh[] => {
      const out: THREE.Mesh[] = [];
      v.root.traverse((o) => {
        if (o instanceof THREE.Mesh && (v.wheels.includes(o) || ['track', 'axle', 'bogie'].includes(o.parent?.name ?? o.name) || ['axle', 'bogie'].includes(o.name))) out.push(o);
      });
      v.root.getObjectsByProperty('name', 'track').forEach((t) => t.traverse((o) => o instanceof THREE.Mesh && out.push(o)));
      v.wheels.forEach((w) => w.traverse((o) => o instanceof THREE.Mesh && out.push(o)));
      return out;
    };
    const solid = gear(buildDesignMesh(leePreset()));
    expect(solid.length).toBeGreaterThan(10);
    for (const m of solid) expect((m.material as THREE.Material).transparent).toBe(false);
    for (const m of gear(buildDesignMesh(leePreset(), { xray: true }))) {
      const material = m.material as THREE.Material;
      expect(material.transparent).toBe(true);
      expect(material.opacity).toBeLessThan(0.5);
    }
  });

  it('builds invalid designs with finite geometry instead of throwing', () => {
    const broken: Design = leePreset();
    broken.hull.shape = broken.hull.shape.slice(0, 3);
    broken.turrets[0].shape = [];
    broken.running.wheelCount = Number.NaN;
    broken.running.wheelRadius = Number.NaN;
    broken.casemate!.y = 50;
    const v = buildDesignMesh(broken, { xray: true });
    v.root.updateWorldMatrix(true, true);
    v.root.traverse((o) => {
      expect(o.matrixWorld.elements.every(Number.isFinite)).toBe(true);
      if (o instanceof THREE.Mesh) {
        expect(Array.from(o.geometry.getAttribute('position')?.array ?? []).every(Number.isFinite)).toBe(true);
      }
    });
  });

  it('can be disposed', () => {
    const v = buildDesignMesh(leePreset(), { xray: true });
    let disposed = 0;
    mesh(v.root, 'hull').geometry.addEventListener('dispose', () => disposed++);
    disposeObject(v.root);
    expect(disposed).toBe(1);
  });

  it('draws the superstructure inside its own solid, and none when there is none', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    const upper = mesh(v.root, 'upper');
    const solid = buildSolid(d.hull.upper!)!;
    const pos = upper.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      expect(contains(solid, [pos.getX(i), pos.getY(i), pos.getZ(i)], 1e-4)).toBe(true);
    }
    expect(buildDesignMesh(scoutPreset()).root.getObjectByName('upper')).toBeUndefined();
  });

  it('mounts the Lee hull gun on the flat lower nose', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    const nose = buildSolid(d.hull.shape)!;
    const z = raySolid(nose, [0, d.casemate!.y, 100], [0, d.casemate!.y, -100])!.point[2];
    expect(v.casemateGun!.position.z).toBeCloseTo(z, 5);
  });

  it('moves the end wheels and stretches the track with the end offsets', () => {
    const d = scoutPreset();
    const before = buildDesignMesh(d);
    const front = (v: TankVisual) => v.wheels.filter((w) => w.name === 'idler' || w.name === 'sprocket');
    const z0 = Math.max(...front(before).map((w) => w.position.z));
    d.running.ends.front = { z: 0.5, y: 0.3 };
    const after = buildDesignMesh(d);
    const moved = front(after).find((w) => w.position.z > z0 + 0.4)!;
    expect(moved.position.z).toBeCloseTo(z0 + 0.5, 5);
    const trackBox = (v: TankVisual) => box(v.root.getObjectByName('track')!);
    expect(trackBox(after).max.z).toBeGreaterThan(trackBox(before).max.z + 0.4);
  });
});

describe('wrap tracks', () => {
  it('draws one finite track band per side and no road wheels', () => {
    const d = leePreset();
    d.running.style = 'wrap';
    const v = buildDesignMesh(d);
    expect(v.wheels.filter((w) => w.name === 'roadWheel')).toHaveLength(0);
    const bands: THREE.Object3D[] = [];
    v.root.traverse((o) => { if (o.name === 'track') bands.push(o); });
    expect(bands).toHaveLength(2);
    for (const band of bands) {
      let verts = 0;
      band.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const pos = o.geometry.getAttribute('position');
        verts += pos.count;
        for (let i = 0; i < pos.count * 3; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
      });
      expect(verts).toBeGreaterThan(0);
    }
    const rollers: THREE.Object3D[] = [];
    v.root.traverse((o) => { if (o.name === 'roller') rollers.push(o); });
    expect(rollers.length).toBeGreaterThan(0);
  });

  it('wheels style is unchanged', () => {
    const d = leePreset();
    const v = buildDesignMesh(d);
    expect(v.wheels.filter((w) => w.name === 'roadWheel')).toHaveLength(2 * d.running.wheelCount);
  });
});
