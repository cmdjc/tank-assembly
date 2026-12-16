import { describe, expect, it } from 'vitest';
import { alignGuns, fromTurretChain } from '../../src/sim/combat';
import { createWorld } from '../../src/sim/world';
import { COAX_X, isMg } from '../../src/tank/parts';
import { validate } from '../../src/tank/design';
import { leePreset } from '../../src/tank/presets';
import { parseDesign } from '../../src/tank/storage';
import { coaxSlot, sponsonSlot, turretById } from '../../src/tank/turrets';
import type { Design, Gun } from '../../src/tank/types';

const H = 1 / 60;
const mg = (caliber = 7.7): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });

/** Lee: a high-velocity cannon in a turret moved and turned, a coax on it, an MG sponson and an MG box. */
function mixed(): Design {
  const d = leePreset();
  const t = turretById(d, 't1')!;
  t.gun = { type: 'highVelocity', caliber: 40, length: 50, mantlet: 55 };
  t.ringX = 0.2;
  t.ringZ = -0.2;
  t.mountYaw = 0.6;
  t.coax = mg();
  d.sponsons = [{ side: 'left', z: 0, y: 0.9, bulge: 0.5, gun: mg(), armor: 12 }];
  d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.45, 1.2], axis: 'z', mount: 'hull', rounds: 1000 });
  return d;
}

describe('machine guns beside gun types and turret placement', () => {
  it('validates and round-trips storage with type, kind, position and heading intact', () => {
    const d = mixed();
    expect(validate(d)).toEqual([]);
    const back = parseDesign(JSON.parse(JSON.stringify(d)))!;
    expect(back).not.toBeNull();
    const t = turretById(back, 't1')!;
    expect(t.gun.type).toBe('highVelocity');
    expect(isMg(t.coax!)).toBe(true);
    expect(t.coax!.type).toBeUndefined();
    expect(t.ringX).toBeCloseTo(0.2);
    expect(t.mountYaw).toBeCloseTo(0.6);
    expect(back.sponsons![0].gun.kind).toBe('mg');
  });

  it('puts the coax mount in the moved and turned turret frame, and F fires only the MGs, a click only the cannon', async () => {
    const w = await createWorld();
    const t = w.spawnTank(mixed(), [0, 0.6, 0], 'player');
    for (let i = 0; i < 120; i++) w.step(H);
    const coax = t.guns.find((g) => g.slot === coaxSlot('t1'))!;
    const main = t.guns.find((g) => g.slot === 't1')!;
    expect(coax.frame).toBe('t1');
    // Both sit in the turret frame: the coax is COAX_X to the side of the main gun, and the frame is placed at ring x/z.
    const c = fromTurretChain(t, 't1', coax.mount);
    const m = fromTurretChain(t, 't1', main.mount);
    expect(Math.hypot(c[0] - m[0], c[2] - m[2])).toBeGreaterThan(COAX_X - 0.02);
    expect(Math.hypot(c[0] - m[0], c[2] - m[2])).toBeLessThan(COAX_X + 0.2);
    // The turret starts on its heading, and so does the coax.
    expect(coax.yaw).toBeCloseTo(0.6);
    t.aimAt(t.toWorld([0, 1, 40]));
    alignGuns(t, null);
    expect(coax.yaw).toBeCloseTo(main.yaw);

    const bullets: unknown[] = [];
    const shellsBefore = w.shells.length;
    t.fireMgs(true, (b) => bullets.push(b));
    expect(bullets.length).toBeGreaterThanOrEqual(2); // the coax and the sponson
    expect(w.shells.length).toBe(shellsBefore);
    const shots = t.fireTurrets();
    expect(shots).toBe(true);
    expect(w.shells.length).toBe(shellsBefore + 1); // the one cannon
  });

  it('an MG with a stray type loads as an MG and the type is dropped', () => {
    const d = mixed();
    const raw = JSON.parse(JSON.stringify(d));
    raw.turrets[0].coax.type = 'howitzer';
    raw.sponsons[0].gun.type = 'autocannon';
    const back = parseDesign(raw)!;
    expect(back).not.toBeNull();
    expect(isMg(turretById(back, 't1')!.coax!)).toBe(true);
    expect(turretById(back, 't1')!.coax!.type).toBeUndefined();
    expect(back.sponsons![0].gun.type).toBeUndefined();
    expect(validate({ ...d, sponsons: [{ ...d.sponsons![0], gun: { ...mg(), type: 'howitzer' } }] })).toEqual([]);
    void sponsonSlot;
  });

  it('old saves of each kind still load', () => {
    const cannonOld = JSON.parse(JSON.stringify(leePreset()));
    delete cannonOld.turrets[0].gun.type;
    delete cannonOld.casemate.gun.type;
    expect(turretById(parseDesign(cannonOld)!, 't1')!.gun.type).toBe('cannon');
    const mgOld = JSON.parse(JSON.stringify(mixed()));
    delete mgOld.turrets[0].gun.type;
    expect(parseDesign(mgOld)).not.toBeNull();
  });
});
