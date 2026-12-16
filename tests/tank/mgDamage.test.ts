import { describe, expect, it } from 'vitest';
import { applyMgResult, resolveMgHit } from '../../src/tank/mgDamage';
import { createDamageState, HP, PART_HP, status } from '../../src/tank/damage';
import { mgSpec } from '../../src/tank/parts';
import { leePreset } from '../../src/tank/presets';
import { BEAM_ID, netId } from '../../src/tank/camo';
import { buildSolid, raySolid } from '../../src/tank/geometry';
import type { Design, Gun, Part, V3 } from '../../src/tank/types';

const mg = (caliber: number): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });
const spec = mgSpec(mg(7.7));
const hullFace = (d: Design) => {
  const h = raySolid(buildSolid(d.hull.shape)!, [0, 0.8, 8], [0, 0.8, 0])!;
  return { face: h.face, point: h.point, dir: [0, 0, -1] as V3 };
};
const slit = (id = 'v1'): Part => ({
  id,
  kind: 'driver',
  type: 'slit',
  scale: 1,
  mount: { body: 'hull', pos: [0, 0.8, 2.45], normal: [0, -0.18428853505018578, 0.9828721869343218] },
});
const periscope = (): Part => ({ ...slit('p1'), type: 'periscope' } as Part);
const block = (): Part => ({ ...slit('b1'), type: 'block' } as Part);
const withParts = (...parts: Part[]): Design => {
  const d = leePreset();
  d.parts = parts;
  return d;
};
const at = (d: Design, over: Record<string, unknown> = {}) => ({ point: [0, 0.8, 1] as V3, dir: [0, 0, -1] as V3, solid: 'hull', ...over });
const never = () => 0.99;

describe('resolveMgHit', () => {
  it('a bullet on plain armor bounces and changes nothing', () => {
    const d = leePreset();
    const s = createDamageState(d);
    const before = JSON.stringify(s);
    const res = resolveMgHit(d, s, { ...hullFace(d), solid: 'hull' }, spec, never);
    expect(res.bounced).toBe(true);
    expect(res.partDamage).toBe(0);
    expect(res.knocked).toEqual([]);
    applyMgResult(s, res);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('the biggest MG never penetrates the thinnest armor on any face', () => {
    const d = leePreset();
    d.hull.armor = { front: 10, side: 10, rear: 10, top: 10, cheek: 10 };
    const big = mgSpec(mg(15));
    expect(big.penetration).toBeLessThan(10);
    const solid = buildSolid(d.hull.shape)!;
    const rays: [V3, V3][] = [
      [[0, 0.8, 9], [0, 0.8, 0]], [[0, 0.8, -9], [0, 0.8, 0]], [[9, 0.8, 0], [0, 0.8, 0]],
      [[-9, 0.8, 0], [0, 0.8, 0]], [[0, 9, 0], [0, 0.5, 0]],
    ];
    for (const [a, b] of rays) {
      const h = raySolid(solid, a, b)!;
      const dir: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const res = resolveMgHit(d, createDamageState(d), { point: h.point, dir, solid: 'hull', face: h.face }, big, never);
      expect(res.bounced).toBe(true);
    }
  });

  it('a custom spec above the plate does penetrate (the check is generic)', () => {
    const d = leePreset();
    d.hull.armor = { front: 10, side: 10, rear: 10, top: 10, cheek: 10 };
    const res = resolveMgHit(d, createDamageState(d), { ...hullFace(d), solid: 'hull' }, { ...spec, penetration: 12 }, never);
    expect(res.bounced).toBe(false);
  });

  it('a bullet in an open slit does PART_HP/25', () => {
    const d = withParts(slit());
    const s = createDamageState(d);
    s.open = true;
    const res = resolveMgHit(d, s, { ...hullFaceAt(d), solid: 'hull' }, spec, never);
    expect(res.partId).toBe('v1');
    expect(res.partDamage).toBeCloseTo(PART_HP / 25);
    applyMgResult(s, res);
    expect(s.parts.v1).toBeCloseTo(PART_HP - PART_HP / 25);
  });

  it('a slit has no cover: it takes PART_HP/25 with hatches closed and open', () => {
    const d = withParts(slit());
    for (const open of [false, true]) {
      const s = createDamageState(d);
      s.open = open;
      expect(resolveMgHit(d, s, { ...hullFaceAt(d), solid: 'hull' }, spec, never).partDamage).toBeCloseTo(PART_HP / 25);
    }
  });

  it('a visor takes PART_HP/25 only with hatches open; closed armored optics take none', () => {
    const d = withParts({ ...slit('vz'), type: 'visor' } as Part);
    const sv = createDamageState(d);
    expect(resolveMgHit(d, sv, { ...hullFaceAt(d), solid: 'hull' }, spec, never).partDamage).toBe(0);
    sv.open = true;
    expect(resolveMgHit(d, sv, { ...hullFaceAt(d), solid: 'hull' }, spec, never).partDamage).toBeCloseTo(PART_HP / 25);
    const armored: Part = { id: 'a1', kind: 'sight', type: 'armored', scale: 1, gun: 't1', magnification: 1, mount: { body: 'hull', pos: [0, 1, 1], normal: [0, 0, 1] } };
    const d2 = withParts(armored);
    const s2 = createDamageState(d2);
    expect(resolveMgHit(d2, s2, { point: [0, 1, 1], dir: [0, 0, -1], solid: 'hull', part: 'a1' }, spec, never).partDamage).toBe(0);
    s2.open = true;
    expect(resolveMgHit(d2, s2, { point: [0, 1, 1], dir: [0, 0, -1], solid: 'hull', part: 'a1' }, spec, never).partDamage).toBeCloseTo(PART_HP / 25);
  });

  it('a periscope or sight takes PART_HP/100, open or closed', () => {
    const d = withParts(periscope());
    const s = createDamageState(d);
    const res = resolveMgHit(d, s, { point: [0, 0.9, 1], dir: [0, 0, -1], solid: 'hull', part: 'p1' }, spec, never);
    expect(res.partDamage).toBeCloseTo(PART_HP / 100);
    const sight: Part = { id: 's1', kind: 'sight', type: 'periscope', scale: 1, gun: 't1', magnification: 1, mount: { body: 'hull', pos: [0, 1, 1], normal: [0, 0, 1] } };
    const d2 = withParts(sight);
    expect(resolveMgHit(d2, createDamageState(d2), { point: [0, 1, 1], dir: [0, 0, -1], solid: 'hull', part: 's1' }, spec, never).partDamage).toBeCloseTo(PART_HP / 100);
    expect(resolveMgHit(withParts(block()), createDamageState(withParts(block())), { point: [0, 1, 1], dir: [0, 0, -1], solid: 'hull', part: 'b1' }, spec, never).partDamage).toBe(0);
  });

  it('25 slit hits destroy an open viewport and it stays blind', () => {
    const d = withParts(slit());
    const s = createDamageState(d);
    s.open = true;
    for (let i = 0; i < 25; i++) applyMgResult(s, resolveMgHit(d, s, { ...hullFaceAt(d), solid: 'hull' }, spec, never));
    expect(s.parts.v1).toBeLessThanOrEqual(1e-9);
    applyMgResult(s, resolveMgHit(d, s, { ...hullFaceAt(d), solid: 'hull' }, spec, never));
    expect(s.parts.v1).toBe(0);
  });

  it('a bullet through foliage or a net knocks it off with probability 0.15', () => {
    const d = leePreset();
    d.foliage = [{ id: 'f1', kind: 'foliage', scale: 1, mount: { body: 'hull', pos: [0, 1, 0], normal: [0, 1, 0] } }];
    d.nets = 'hull';
    for (const [r, knock] of [[0.1, true], [0.149, true], [0.151, false], [0.2, false]] as const) {
      const s = createDamageState(d);
      const f = resolveMgHit(d, s, { point: [0, 1, 0], dir: [0, 0, 1], solid: 'foliage', part: 'f1' }, spec, () => r);
      expect(f.knocked).toEqual(knock ? ['f1'] : []);
      const n = resolveMgHit(d, s, { ...hullFace(d), solid: 'hull' }, spec, () => r);
      expect(n.knocked).toEqual(knock ? [netId('hull')] : []);
      applyMgResult(s, n);
      expect(s.knocked).toEqual(knock ? [netId('hull')] : []);
    }
  });

  it('the beam is never knocked off', () => {
    const d = leePreset();
    d.beam = true;
    d.nets = 'hull';
    const s = createDamageState(d);
    const res = resolveMgHit(d, s, { ...hullFace(d), solid: 'hull' }, spec, () => 0);
    expect(res.knocked).not.toContain(BEAM_ID);
    applyMgResult(s, res);
    expect(s.knocked).not.toContain(BEAM_ID);
  });

  it('a track hit chips HP.track/500', () => {
    const d = leePreset();
    const s = createDamageState(d);
    const res = resolveMgHit(d, s, { point: [1, 0.3, 0], dir: [-1, 0, 0], solid: 'track:left' }, spec, never);
    expect(res.trackChip).toBe('left');
    applyMgResult(s, res);
    expect(s.tracks.left).toBeCloseTo(HP.track - HP.track / 500);
    expect(s.tracks.right).toBe(HP.track);
  });

  it('internals and guns take nothing', () => {
    const d = leePreset();
    const s = createDamageState(d);
    const before = JSON.stringify(s);
    for (const solid of ['hull', 't1', 'casemate']) applyMgResult(s, resolveMgHit(d, s, { ...hullFace(d), solid }, spec, never));
    expect(JSON.stringify(s)).toBe(before);
  });
});

/** A point on the Lee's front plate where the slit stands, found by ray. */
function hullFaceAt(d: Design) {
  const p = d.parts[0];
  const [x, y, z] = p.mount.pos;
  const h = raySolid(buildSolid(d.hull.shape)!, [x, y, z + 6], [x, y, z - 6]);
  if (!h) throw new Error('no plate at the slit');
  return { face: h.face, point: h.point, dir: [0, 0, -1] as V3 };
}

describe('status with machine guns', () => {
  const mgTank = (): Design => {
    const d = leePreset();
    d.turrets = [];
    d.casemate = { gun: mg(7.7), y: leePreset().casemate!.y };
    d.bowGun = { gun: mg(7.7), y: 0.5 };
    d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 500 });
    return d;
  };
  it('an all-MG tank is alive with ammo and can fire the bow and casemate', () => {
    const d = mgTank();
    const s = createDamageState(d);
    s.internals = Object.fromEntries(Object.keys(s.internals).map((k) => [k, k.startsWith('eng') || d.internals.find((i) => i.id === k)?.kind !== 'engine' ? s.internals[k] : 0]));
    for (const i of d.internals) if (i.kind === 'engine') s.internals[i.id] = 0;
    const st = status(d, s);
    expect(st.canDrive).toBe(false);
    expect(st.canFire.bow).toBe(true);
    expect(st.canFire.casemate).toBe(true);
    expect(st.alive).toBe(true);
    s.mgAmmo = 0;
    const dead = status(d, s);
    expect(dead.canFire.bow).toBe(false);
    expect(dead.alive).toBe(false);
  });
  it('a destroyed bow gun is named in the reasons', () => {
    const d = mgTank();
    const s = createDamageState(d);
    s.guns.bow = 0;
    const st = status(d, s);
    expect(st.canFire.bow).toBe(false);
    expect(st.reasons).toContain('Bow machine gun destroyed');
  });
  it('a destroyed mgbox clamps mgAmmo', async () => {
    const { stepDamage } = await import('../../src/tank/damage');
    const d = mgTank();
    const s = createDamageState(d);
    expect(s.mgAmmo).toBe(500);
    s.internals.mgb = 0;
    stepDamage(d, s, 1 / 60);
    expect(s.mgAmmo).toBe(0);
  });
});
