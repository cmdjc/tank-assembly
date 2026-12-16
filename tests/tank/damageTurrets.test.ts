import { describe, expect, it } from 'vitest';
import { applyShell, canFire, createDamageState, enterTank, gunHp, hitGun, HP, status } from '../../src/tank/damage';
import { buildSolid, raySolid, turretSolidById } from '../../src/tank/geometry';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { turretFrameChain } from '../../src/tank/turrets';
import type { Design, Internal, V3 } from '../../src/tank/types';

const shell = (penetration: number, damage = 50) => ({ penetration, damage, caliber: 75 });

function twins(): Design {
  const d = scoutPreset();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: null, ringZ: -1 }];
  return d;
}
function stacked(): Design {
  const d = leePreset();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: 't1', ringZ: 0.3, ringRadius: 0.4 }];
  return d;
}
const rack = (id: string, mount: string, pos: V3): Internal => ({ id, kind: 'ammo', mount, pos, axis: 'z', radius: 0.15, length: 0.3, rounds: 20 }) as unknown as Internal;

describe('per-gun hp', () => {
  it('has one entry per turret gun and the casemate', () => {
    const s = createDamageState(twins());
    expect(Object.keys(s.guns).sort()).toEqual(['casemate', 't1', 't2']);
    expect(gunHp(s, 't1')).toBe(HP.gun);
    expect(gunHp(s, 'nope')).toBe(0);
  });
  it('hitting one gun leaves the other', () => {
    const d = twins();
    const s = createDamageState(d);
    expect(hitGun(s, 't2', shell(100))[0]).toContain('t2');
    expect(gunHp(s, 't2')).toBeLessThan(HP.gun);
    expect(gunHp(s, 't1')).toBe(HP.gun);
  });
  it('one gun dead: tank alive and still firing; all guns and drive dead: dead', () => {
    const d = twins();
    const s = createDamageState(d);
    s.guns.t1 = 0;
    const st = status(d, s);
    expect(st.alive).toBe(true);
    expect(canFire(d, s, 't1')).toBe(false);
    expect(canFire(d, s, 't2')).toBe(true);
    expect(st.canFire).toMatchObject({ t1: false, t2: true, turret: true });
    s.guns.t2 = 0;
    s.tracks.left = 0;
    s.tracks.right = 0;
    expect(status(d, s).alive).toBe(false);
  });
  it('unknown ids never throw', () => {
    const d = twins();
    const s = createDamageState(d);
    expect(() => hitGun(s, 'ghost', shell(100))).not.toThrow();
    expect(canFire(d, s, 'ghost')).toBe(false);
    expect(() => enterTank(d, s, { solid: 'ghost', point: [0, 1, 0], dir: [0, -1, 0] }, 100, shell(100), () => 0)).not.toThrow();
  });
});

describe('hit.solid names the turret', () => {
  it('uses the struck turret armour', () => {
    const d = twins();
    d.turrets[1].armor = { front: 300, side: 300, rear: 300, top: 300 };
    const s = createDamageState(d);
    const solid = turretSolidById(d, 't2')!;
    const h = raySolid(solid, [0, 3, 0], [0, 0, 0])!;
    const hit = { solid: 't2', face: h.face, point: h.point, dir: [0, -1, 0] as V3 };
    expect(applyShell(d, s, hit, shell(50), () => 0).result).not.toBe('penetrated');
    d.turrets[1].armor = { front: 1, side: 1, rear: 1, top: 1 };
    expect(applyShell(d, s, hit, shell(500), () => 0).result).toBe('penetrated');
    void buildSolid;
  });
});

describe('a child turret hit continues through the ring', () => {
  it('reaches an ammo rack in the parent turret, in the parent frame', () => {
    const d = stacked();
    const [f1, f2] = turretFrameChain(d, 't2');
    d.internals = [rack('a1', 't1', [0, f2.origin[1] - f1.origin[1] - 0.3, 0])];
    const run = (yaw: number): string[] =>
      enterTank(d, createDamageState(d), { solid: 't2', point: [0.3, 0.8, 0], dir: [0, -1, 0], turretYaws: { t2: yaw } }, 500, shell(500), () => 0.99);
    // t2 stands 0.3 m ahead of t1's centre; the shell is 0.3 m to t2's side, so only yaw lines it up with the rack
    expect(run(0)).toEqual([]);
    expect(run(Math.PI / 2)).toEqual(['Ammo rack']);
  });
  it('continues into the hull through both rings', () => {
    const d = stacked();
    const [f1, f2] = turretFrameChain(d, 't2');
    const hullY = f1.origin[1];
    d.internals = [{ ...rack('a1', 'hull', [0, hullY - 0.2, 0]) }];
    const s = createDamageState(d);
    const hit = { solid: 't2', point: [0, 0.8, 0] as V3, dir: [0, -1, 0] as V3 };
    void f2;
    expect(enterTank(d, s, hit, 500, shell(500), () => 0.99)).toEqual(['Ammo rack']);
  });
});

describe('turret ammo feeds its own group', () => {
  it('a rack on t2 does not feed t1; a rack on t1 feeds t2 above it', () => {
    const d = stacked();
    d.internals = [rack('a1', 't2', [0, 0.3, 0])];
    const s = createDamageState(d);
    expect(canFire(d, s, 't2')).toBe(true);
    expect(canFire(d, s, 't1')).toBe(false);
    d.internals = [rack('a1', 't1', [0, 0.3, 0])];
    expect(canFire(d, createDamageState(d), 't1')).toBe(true);
    expect(canFire(d, createDamageState(d), 't2')).toBe(true);
  });
  it('a destroyed turret rack stops feeding; hull ammo feeds everyone', () => {
    const d = twins();
    d.internals = [rack('a1', 't2', [0, 0.3, 0]), rack('h', 'hull', [0, 0.3, 0])];
    const s = createDamageState(d);
    s.internals.a1 = 0;
    expect(canFire(d, s, 't2')).toBe(true);
    s.internals.h = 0;
    expect(canFire(d, s, 't2')).toBe(false);
  });
});
