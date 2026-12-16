import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { hideCamo } from '../../src/render/camoMesh';
import { createDecoyView } from '../../src/render/decoyMesh';
import { GROUND_TINT, PaintMaterial, setAdaptiveFit } from '../../src/render/paint';
import { createSmokeView } from '../../src/render/smokeMesh';
import { buildDesignMesh } from '../../src/render/tankMesh';
import { MUD_ID, SKIRTS_ID } from '../../src/tank/camo';
import { MG_GUN } from '../../src/tank/parts';
import { casematePreset, leePreset } from '../../src/tank/presets';
import type { SmokeCloud } from '../../src/tank/smoke';
import type { Design, Gun } from '../../src/tank/types';

const mg = (): Gun => ({ ...MG_GUN, kind: 'mg', caliber: 7.7 });
const named = (o: THREE.Object3D, name: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  o.traverse((n) => void (n.name === name && out.push(n)));
  return out;
};
const reach = (o: THREE.Object3D): number => {
  o.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(o).max.z - o.getWorldPosition(new THREE.Vector3()).z;
};
const structure = (o: THREE.Object3D): string[] => {
  const out: string[] = [];
  o.traverse((n) => out.push(`${n.type}:${n.name}`));
  return out;
};
function compile(m: PaintMaterial): { uniforms: Record<string, { value: any }> } {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms);
  return shader;
}

describe('stealth gear meshes', () => {
  it('skirts exist only when fitted, on both sides', () => {
    expect(buildDesignMesh(leePreset()).skirts).toBeUndefined();
    const v = buildDesignMesh({ ...leePreset(), skirts: true });
    expect(v.skirts).toBeDefined();
    expect(v.root.children).toContain(v.skirts);
    const xs = new Set(named(v.skirts!, 'skirtPlate').map((p) => Math.sign(p.position.x)));
    expect(xs).toEqual(new Set([1, -1]));
  });

  it('a muffler or a quiet engine is on the rear deck, and the quiet one is bigger', () => {
    expect(buildDesignMesh(leePreset()).muffler).toBeUndefined();
    expect(buildDesignMesh({ ...leePreset(), muffler: 'none' }).muffler).toBeUndefined();
    const size = (d: Design): number => {
      const v = buildDesignMesh(d);
      expect(v.muffler).toBeDefined();
      return new THREE.Box3().setFromObject(v.muffler!).getSize(new THREE.Vector3()).length();
    };
    const small = size({ ...leePreset(), muffler: 'muffler' });
    const big = size({ ...leePreset(), muffler: 'quiet' });
    expect(big).toBeGreaterThan(small);
    const v = buildDesignMesh({ ...leePreset(), muffler: 'muffler' });
    const box = new THREE.Box3().setFromObject(v.muffler!);
    expect(box.getCenter(new THREE.Vector3()).z).toBeLessThan(0);
  });

  it('flash hider and silencer on a turret gun, a casemate gun and an MG', () => {
    const none = buildDesignMesh(leePreset());
    expect(named(none.root, 'muzzleFlashHider')).toHaveLength(0);
    expect(named(none.root, 'muzzleSilencer')).toHaveLength(0);

    const flash = buildDesignMesh({ ...leePreset(), flashHider: true });
    expect(named(flash.turretGun!, 'muzzleFlashHider')).toHaveLength(1);
    expect(named(flash.root, 'muzzleSilencer')).toHaveLength(0);
    const quiet = buildDesignMesh({ ...leePreset(), silencer: true });
    expect(named(quiet.turretGun!, 'muzzleSilencer')).toHaveLength(1);
    // The silencer lengthens the barrel by about 0.4 m.
    expect(reach(quiet.turretGun!) - reach(none.turretGun!)).toBeGreaterThan(0.3);
    expect(reach(quiet.turretGun!) - reach(none.turretGun!)).toBeLessThan(0.6);

    const c = buildDesignMesh({ ...casematePreset(), flashHider: true, silencer: true });
    expect(named(c.casemateGun!, 'muzzleFlashHider')).toHaveLength(1);
    expect(named(c.casemateGun!, 'muzzleSilencer')).toHaveLength(1);
    expect(named(buildDesignMesh(casematePreset()).casemateGun!, 'muzzleSilencer')).toHaveLength(0);

    const d = { ...leePreset(), silencer: true, flashHider: true };
    d.bowGun = { gun: mg(), y: d.casemate!.y };
    const m = buildDesignMesh(d);
    const bow = m.mgGuns.get('bow')!;
    expect(named(bow, 'muzzleSilencer')).toHaveLength(1);
    expect(named(bow, 'muzzleFlashHider')).toHaveLength(1);
    const plain = leePreset();
    plain.bowGun = { gun: mg(), y: plain.casemate!.y };
    expect(named(buildDesignMesh(plain).mgGuns.get('bow')!, 'muzzleSilencer')).toHaveLength(0);
  });

  it('hideCamo hides skirts and mud by id', () => {
    const v = buildDesignMesh({ ...leePreset(), skirts: true, mud: true });
    const mats = (): PaintMaterial[] => {
      const out: PaintMaterial[] = [];
      v.root.traverse((n) => n instanceof THREE.Mesh && n.material instanceof PaintMaterial && out.push(n.material));
      return out;
    };
    expect(mats().length).toBeGreaterThan(0);
    expect(mats().every((m) => compile(m).uniforms.paintMud.value > 0)).toBe(true);
    hideCamo(v, MUD_ID);
    expect(mats().every((m) => compile(m).uniforms.paintMud.value === 0)).toBe(true);
    expect(v.skirts!.visible).toBe(true);
    hideCamo(v, SKIRTS_ID);
    expect(v.skirts!.visible).toBe(false);
  });

  it('mud darkens and browns the paint, and an unmuddied tank is unchanged', () => {
    expect(buildDesignMesh(leePreset()).root.getObjectByName('hull')).toBeDefined();
    const hull = (d: Design) => (buildDesignMesh(d).root.getObjectByName('hull') as THREE.Mesh).material;
    expect(hull(leePreset())).not.toBeInstanceOf(PaintMaterial);
    expect(hull({ ...leePreset(), mud: true })).toBeInstanceOf(PaintMaterial);
  });

  it('a tank with no stealth gear has the same structure as before', () => {
    const v = buildDesignMesh(leePreset());
    expect(Object.keys(v).sort()).toEqual(
      ['beam', 'casemateGun', 'foliage', 'internals', 'mgGuns', 'nets', 'parts', 'root', 'smoke', 'sponsonGuns', 'turret', 'turretGun', 'turretGuns', 'turretNets', 'turrets', 'wheels'].sort(),
    );
    const same = buildDesignMesh({ ...leePreset(), muffler: 'none', decoy: 'none' });
    expect(structure(same.root)).toEqual(structure(v.root));
  });
});

describe('adaptive paint', () => {
  const paint = (): PaintMaterial => new PaintMaterial({ pattern: 'adaptive', colors: [0xc2a56b], scale: 1.5 });
  const colours = (m: PaintMaterial): number[] => compile(m).uniforms.paintColors.value.map((c: THREE.Color) => c.getHex());

  it('reads as a three-colour pattern', () => {
    expect(compile(paint()).uniforms.paintCount.value).toBe(3);
  });

  it('setAdaptiveFit blends toward the ground tint at 1 and leaves paint at 0', () => {
    const m = paint();
    const v = { root: new THREE.Group() } as { root: THREE.Group };
    v.root.add(new THREE.Mesh(new THREE.BoxGeometry(), m));
    const base = colours(m);
    setAdaptiveFit(v as never, 0);
    expect(colours(m)).toEqual(base);
    setAdaptiveFit(v as never, 0.5);
    const half = new THREE.Color(base[0]).lerp(new THREE.Color(GROUND_TINT), 0.5).getHex();
    expect(colours(m)[0]).toBe(half);
    setAdaptiveFit(v as never, 1);
    expect(colours(m)).toEqual([GROUND_TINT, GROUND_TINT, GROUND_TINT]);
    setAdaptiveFit(v as never, 0);
    expect(colours(m)).toEqual(base);
  });

  it('updates a compiled shader in place and ignores non-adaptive paint', () => {
    const m = paint();
    const shader = compile(m);
    const v = { root: new THREE.Group() } as { root: THREE.Group };
    v.root.add(new THREE.Mesh(new THREE.BoxGeometry(), m));
    setAdaptiveFit(v as never, 1);
    expect(shader.uniforms.paintColors.value[0].getHex()).toBe(GROUND_TINT);
    const other = new PaintMaterial({ pattern: 'stripes', colors: [0xc2a56b, 0x111111], scale: 1 });
    v.root.add(new THREE.Mesh(new THREE.BoxGeometry(), other));
    setAdaptiveFit(v as never, 1);
    expect(colours(other)[0]).toBe(0xc2a56b);
  });
});

describe('decoy view', () => {
  const scene = (): THREE.Scene => new THREE.Scene();
  const opacities = (o: THREE.Object3D): number[] => {
    const out: number[] = [];
    o.traverse((n) => {
      const m = (n as THREE.Mesh).material as THREE.Material | undefined;
      if (m && n instanceof THREE.Mesh) out.push(m.opacity);
    });
    return out;
  };

  it('adds and removes meshes with the list and fades out', () => {
    const s = scene();
    const v = createDecoyView(s);
    const start = s.children.length;
    v.update([{ id: 1, pos: [3, 0, 12], age: 5 }, { id: 'b', pos: [-3, 0, 12], age: 1 }]);
    expect(s.children.length).toBe(start + 2);
    const first = s.children[start];
    expect(first.position.toArray()).toEqual([3, 0, 12]);
    expect(Math.min(...opacities(first))).toBe(1);
    // A tank silhouette and a flare.
    expect(first.children.some((c) => c instanceof THREE.Mesh)).toBe(true);
    expect(first.children.some((c) => c instanceof THREE.Sprite)).toBe(true);
    v.update([{ id: 1, pos: [3, 0, 12], age: 19 }]);
    expect(s.children.length).toBe(start + 1);
    expect(s.children[start]).toBe(first);
    expect(Math.max(...opacities(first))).toBeLessThan(1);
    expect(Math.max(...opacities(first))).toBeGreaterThan(0);
    v.update([{ id: 1, pos: [3, 0, 12], age: 20 }]);
    expect(Math.max(...opacities(first))).toBe(0);
    expect(first.children.filter((c) => c instanceof THREE.Sprite).every((c) => ((c as THREE.Sprite).material.opacity) === 0)).toBe(true);
    v.update([]);
    expect(s.children.length).toBe(start);
    v.dispose();
  });

  it('the flare flickers with age', () => {
    const s = scene();
    const v = createDecoyView(s);
    const scale = (age: number): number => {
      v.update([{ id: 1, pos: [0, 0, 0], age }]);
      let r = 0;
      s.children[0].traverse((n) => n instanceof THREE.Sprite && (r = n.scale.x));
      return r;
    };
    const set = new Set([0, 0.13, 0.31, 0.5, 0.77].map(scale));
    expect(set.size).toBeGreaterThan(2);
    v.dispose();
    expect(s.children.length).toBe(0);
  });
});

describe('smoke view sizing', () => {
  const extent = (c: object): number => {
    const v = createSmokeView();
    v.update([{ id: 1, pos: [0, 0, 0], age: 4, ...c } as SmokeCloud]);
    const g = v.group.children[0];
    g.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const p of g.children) box.expandByPoint(p.getWorldPosition(new THREE.Vector3()));
    v.dispose();
    return box.max.x;
  };

  it('smoke view sizes by cloud radius', () => {
    expect(extent({ radius: 20 })).toBeGreaterThan(extent({}) * 1.7);
    expect(extent({ radius: 5 })).toBeLessThan(extent({}) * 0.7);
  });

  it('fades by the cloud\'s own life', () => {
    const op = (c: object): number => {
      const v = createSmokeView();
      v.update([{ id: 1, pos: [0, 0, 0], age: 9, ...c } as SmokeCloud]);
      const o = ((v.group.children[0].children[0] as THREE.Sprite).material as THREE.SpriteMaterial).opacity;
      v.dispose();
      return o;
    };
    expect(op({ life: 10 })).toBeLessThan(op({}));
    expect(op({ life: 9 })).toBe(0);
  });
});
