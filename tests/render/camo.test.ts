import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { hideCamo, smokeMuzzles } from '../../src/render/camoMesh';
import { PaintMaterial } from '../../src/render/paint';
import { buildDesignMesh, disposeObject, type TankVisual } from '../../src/render/tankMesh';
import { foliageSphere, type NetPart } from '../../src/tank/camo';
import { contains, hullSolids, lowerSolid, turretSolidOf, type Solid } from '../../src/tank/geometry';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Foliage, PaintPattern, V3 } from '../../src/tank/types';
import { BuilderModel } from '../../src/ui/builderModel';

const DESERT = [0xc2a56b, 0x8f6b45, 0x7d7f52];

const painted = (pattern: PaintPattern, preset = leePreset): Design => ({ ...preset(), paint: { pattern, colors: [...DESERT], scale: 1.5 } });

function kitted(preset = leePreset, bunches = 6): Design {
  const m = new BuilderModel(preset());
  for (let i = 0; i < bunches; i++) m.addFoliage();
  m.setNets(m.design.turret ? 'both' : 'hull');
  m.setSmoke('heavy');
  return structuredClone(m.design);
}

const mesh = (o: THREE.Object3D, name: string): THREE.Mesh => o.getObjectByName(name) as THREE.Mesh;
const meshes = (o: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  o.traverseVisible((n) => void (n instanceof THREE.Mesh && out.push(n)));
  return out;
};
const triangles = (o: THREE.Object3D): number =>
  meshes(o).reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3, 0);
/** Vertices in the frame of the parent: these meshes are only ever moved, not turned. */
const points = (o: THREE.Object3D): V3[] =>
  meshes(o).flatMap((m) => {
    const p = m.geometry.getAttribute('position');
    return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).add(m.position).toArray() as V3);
  });
const positions = (v: TankVisual): string =>
  meshes(v.root)
    .map((m) => Array.from(m.geometry.getAttribute('position').array).map((n) => n.toFixed(4)).join())
    .join('|');

/** How a compiled shader would read; three calls this with its own chunks. */
function compile(m: PaintMaterial): { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string } {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms);
  return shader;
}

describe('paint', () => {
  it('leaves an unpainted tank as it always looked', () => {
    const v = buildDesignMesh(leePreset());
    for (const m of meshes(v.root)) expect(m.material).not.toBeInstanceOf(PaintMaterial);
    const c = mesh(v.root, 'hull').geometry.getAttribute('color');
    const shades = new Set<string>();
    for (let i = 0; i < c.count; i++) shades.add(new THREE.Color(c.getX(i), c.getY(i), c.getZ(i)).getHexString());
    expect([...shades].sort()).toEqual(['34452c', '4d6640', '5c7a4a', '6f8f55', '7c9a60']);
    expect((mesh(v.turretGun!, 'barrel').material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x4a5240);
    // A solid paint shows only its base, whatever other colours it remembers.
    const same = buildDesignMesh({ ...leePreset(), paint: { pattern: 'solid', colors: [0x5c7a4a, 0x123456], scale: 2 } });
    expect(mesh(same.root, 'hull').material).not.toBeInstanceOf(PaintMaterial);
  });

  it('covers hull, superstructure, turret and barrels, keeping the shade of each face', () => {
    const d = painted('blotches');
    const v = buildDesignMesh(d);
    const painted_ = [mesh(v.root, 'hull'), mesh(v.root, 'upper'), mesh(v.turret!, 'turretHull'), mesh(v.turretGun!, 'barrel'), mesh(v.casemateGun!, 'mantlet')];
    for (const m of painted_) {
      const material = m.material as PaintMaterial;
      expect(material, m.name).toBeInstanceOf(PaintMaterial);
      expect(material.paint.colors).toEqual(DESERT);
      expect(material.paint.pattern).toBe('blotches');
    }
    const c = mesh(v.root, 'hull').geometry.getAttribute('color');
    const shades = [...new Set(Array.from({ length: c.count }, (_, i) => c.getX(i).toFixed(3)))].map(Number).sort();
    expect(shades.length).toBe(5);
    expect(shades).toContain(1); // the sides show the paint itself
    expect(Math.max(...shades)).toBeGreaterThan(1.3);
    expect(Math.min(...shades)).toBeLessThan(0.5);
  });

  it('runs one pattern across plates: every mesh samples it in the tank frame', () => {
    const v = buildDesignMesh(painted('splinter'));
    v.root.updateWorldMatrix(true, true);
    for (const m of meshes(v.root)) {
      if (!(m.material instanceof PaintMaterial)) continue;
      const at = m.getWorldPosition(new THREE.Vector3());
      m.material.offset.toArray().forEach((n, i) => expect(n, m.name).toBeCloseTo(at.toArray()[i]));
    }
  });

  it('gives the same pattern for the same design, and different shader inputs for different paint', () => {
    const inputs = (d: Design) => {
      const s = compile(mesh(buildDesignMesh(d).root, 'hull').material as PaintMaterial);
      return JSON.stringify(Object.entries(s.uniforms).map(([k, u]) => [k, u.value]));
    };
    for (const p of ['stripes', 'blotches', 'splinter'] as const) expect(inputs(painted(p))).toBe(inputs(painted(p)));
    const all = new Set((['solid', 'stripes', 'blotches', 'splinter'] as const).map((p) => inputs(painted(p))));
    expect(all.size).toBe(4);
    const bigger = painted('stripes');
    bigger.paint.scale = 0.5;
    expect(inputs(bigger)).not.toBe(inputs(painted('stripes')));
  });

  it('puts the pattern into the shader, and keeps it through a clone, as a wreck is darkened', () => {
    const m = mesh(buildDesignMesh(painted('stripes')).root, 'hull').material as PaintMaterial;
    const clone = m.clone();
    clone.color.multiplyScalar(0.22);
    expect(clone).toBeInstanceOf(PaintMaterial);
    expect(clone.paint).toEqual(m.paint);
    expect(clone.offset.equals(m.offset)).toBe(true);
    expect(clone.vertexColors).toBe(true);
    expect(clone.customProgramCacheKey()).toBe(m.customProgramCacheKey());
    expect(m.color.getHex()).toBe(0xffffff);
    const s = compile(clone);
    expect(s.vertexShader).toContain('vPaintPos =');
    expect(s.fragmentShader).toContain('diffuseColor.rgb *= tankPaint');
  });
});

describe('foliage', () => {
  it('draws a leafy bunch filling its sphere, on the hull or the turning turret', () => {
    const d = kitted();
    d.foliage[0].scale = 1.6;
    const v = buildDesignMesh(d);
    expect(v.foliage.size).toBe(d.foliage.length);
    expect(d.foliage.some((f) => f.mount.body === 'turret') && d.foliage.some((f) => f.mount.body !== 'turret')).toBe(true);
    for (const f of d.foliage) {
      const o = v.foliage.get(f.id)!;
      expect(o.parent, f.id).toBe(f.mount.body === 'turret' ? v.turret : v.root);
      const { center, radius } = foliageSphere(f);
      const dist = points(o).map((p) => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]));
      expect(Math.max(...dist), f.id).toBeLessThanOrEqual(radius * 1.05);
      expect(Math.max(...dist), f.id).toBeGreaterThan(radius * 0.8);
      // Leaves stay out of the plate.
      for (const p of points(o)) {
        const out = p.reduce((sum, x, i) => sum + (x - f.mount.pos[i]) * f.mount.normal[i], 0);
        expect(out).toBeGreaterThan(-0.03);
      }
      expect(meshes(o).length).toBe(1);
      expect(triangles(o)).toBeGreaterThan(80);
      expect(triangles(o)).toBeLessThanOrEqual(400);
    }
  });

  it('grows the same bunch every time', () => {
    const d = kitted();
    expect(positions(buildDesignMesh(d))).toBe(positions(buildDesignMesh(structuredClone(d))));
  });
});

/** Inside one of these solids, or no further than `margin` off it. */
const within = (solids: Solid[], p: V3, margin: number): boolean => solids.some((s) => contains(s, p, margin));

describe('camouflage nets', () => {
  it('drapes what it covers, just off the armor, cheaply', () => {
    for (const nets of ['none', 'hull', 'turret', 'both'] as const) {
      const v = buildDesignMesh({ ...leePreset(), nets });
      expect(Object.keys(v.nets).sort()).toEqual(nets === 'none' ? [] : nets === 'both' ? ['hull', 'turret'] : [nets]);
    }
    const d = { ...leePreset(), nets: 'both' as const };
    const v = buildDesignMesh(d);
    const covered: [NetPart, Solid[], THREE.Object3D][] = [
      ['hull', hullSolids(d), v.root],
      ['turret', [turretSolidOf(d)!], v.turret!],
    ];
    for (const [part, solids, parent] of covered) {
      const net = v.nets[part]!;
      expect(net.parent).toBe(parent);
      const all = points(net);
      for (const p of all) expect(within(solids, p, 0.15), `${part} ${p}`).toBe(true);
      const outside = all.filter((p) => !within(solids, p, 0.005)).length;
      expect(outside / all.length).toBeGreaterThan(0.8);
      expect(meshes(net).length).toBeLessThanOrEqual(2);
      expect(triangles(net)).toBeLessThanOrEqual(2000);
    }
    expect(lowerSolid(d)).not.toBeNull();
  });
});

describe('smoke launchers', () => {
  const muzzles = (d: Design) => {
    const v = buildDesignMesh(d);
    v.root.updateMatrixWorld(true);
    return { v, m: smokeMuzzles(v) };
  };

  it('fits two or three tubes a side on the turret, pointing out and up', () => {
    expect(muzzles(scoutPreset()).m).toEqual([]);
    for (const [smoke, n] of [['light', 4], ['heavy', 6]] as const) {
      const d = { ...scoutPreset(), smoke };
      const { v, m } = muzzles(d);
      expect(m.length).toBe(n);
      expect(v.smoke!.parent).toBe(v.turret);
      expect(meshes(v.smoke!).length).toBe(1);
      for (const { pos, dir } of m) {
        expect(dir.y).toBeGreaterThan(0.3);
        expect(Math.sign(dir.x)).toBe(Math.sign(pos.x));
        expect(within([turretSolidOf(d)!], [pos.x, pos.y - v.turret!.position.y, pos.z - v.turret!.position.z], 0)).toBe(false);
      }
      expect(m.filter((x) => x.pos.x > 0).length).toBe(n / 2);
    }
  });

  it('turns them with the turret, and fits them on the hull of a tank without one', () => {
    const { v } = muzzles({ ...scoutPreset(), smoke: 'light' });
    const before = smokeMuzzles(v)[0].dir.clone();
    v.turret!.rotation.y = Math.PI;
    v.root.updateMatrixWorld(true);
    expect(smokeMuzzles(v)[0].dir.z).toBeCloseTo(-before.z);
    const d = { ...casematePreset(), smoke: 'light' as const };
    const hull = muzzles(d);
    expect(hull.v.smoke!.parent).toBe(hull.v.root);
    for (const { pos } of hull.m) expect(within(hullSolids(d), pos.toArray() as V3, 0)).toBe(false);
  });
});

describe('a fully fitted tank', () => {
  it('can lose a bunch or a net, fades in x-ray and is freed completely', () => {
    const d = kitted();
    const v = buildDesignMesh(d);
    const id = (d.foliage[1] as Foliage).id;
    hideCamo(v, id);
    hideCamo(v, 'net-turret');
    hideCamo(v, 'nothing');
    expect(v.foliage.get(id)!.visible).toBe(false);
    expect(v.foliage.get(d.foliage[0].id)!.visible).toBe(true);
    expect(v.nets.turret!.visible).toBe(false);
    expect(v.nets.hull!.visible).toBe(true);

    const x = buildDesignMesh(d, { xray: true });
    for (const o of [x.foliage.get(id)!, x.nets.hull!, x.smoke!]) {
      for (const m of meshes(o)) expect((m.material as THREE.Material).transparent).toBe(true);
    }

    const geometries = new Set<THREE.BufferGeometry>();
    const freed = new Set<THREE.BufferGeometry>();
    v.root.traverse((n) => {
      if (!(n instanceof THREE.Mesh) || geometries.has(n.geometry)) return;
      geometries.add(n.geometry);
      n.geometry.addEventListener('dispose', () => freed.add(n.geometry));
    });
    disposeObject(v.root);
    expect(freed.size).toBe(geometries.size);
  });

  it('adds few meshes and triangles', () => {
    for (const preset of [scoutPreset, leePreset, casematePreset]) {
      const d = kitted(preset, 12);
      const bare = buildDesignMesh(preset());
      const full = buildDesignMesh(d);
      expect(meshes(full.root).length - meshes(bare.root).length).toBeLessThanOrEqual(12 + 4 + 1);
      expect(triangles(full.root) - triangles(bare.root)).toBeLessThanOrEqual(8000);
    }
  });
});
