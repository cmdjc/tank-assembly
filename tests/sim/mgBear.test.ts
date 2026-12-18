import { describe, expect, it } from 'vitest';
import { alignGuns, GUN } from '../../src/sim/combat';
import type { Bullet } from '../../src/sim/bullets';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { leePreset, markVFemalePreset } from '../../src/tank/presets';
import { bowSlot, coaxSlot, cupolaSlot, sponsonSlot } from '../../src/tank/turrets';
import type { Design, Gun, V3 } from '../../src/tank/types';

const H = 1 / 60;
const RAD = Math.PI / 180;
const mg = (caliber: number): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });

async function spawn(d: Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], 'player');
  for (let i = 0; i < 120; i++) w.step(H);
  return { w, t };
}
const gunOf = (t: SimTank, slot: string) => t.guns.find((g) => g.slot === slot)!;
const aimLocal = (t: SimTank, p: V3, h: number | null = null): void => {
  t.aimAt(t.toWorld(p));
  alignGuns(t, h);
};
/** A hull-local point `dist` m from a gun's mount, on bearing `yaw` and `pitch` degrees up. */
const from = (t: SimTank, slot: string, yaw: number, pitch = 0, dist = 40): V3 => {
  const m = gunOf(t, slot).mount;
  const flat = dist * Math.cos(pitch * RAD);
  return [m[0] + flat * Math.sin(yaw * RAD), m[1] + dist * Math.sin(pitch * RAD), m[2] + flat * Math.cos(yaw * RAD)];
};
/** Holds the key for `steps` fixed steps; returns the slot of every bullet spawned. */
function hold(w: SimWorld, t: SimTank, steps: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < steps; i++) {
    t.fireMgs(true, (_: Bullet, slot) => out.push(slot));
    w.stepCombat(H);
  }
  return out;
}
const L = sponsonSlot('left');
const R = sponsonSlot('right');

describe('a machine gun fires only when it can bear', () => {
  it('has a 4 degree tolerance', () => {
    expect(GUN.BEAR_TOLERANCE).toBeCloseTo(4 * RAD);
  });

  it('bears before any aim point is set', async () => {
    const { t } = await spawn(markVFemalePreset());
    expect(t.guns.map((g) => g.bears)).toEqual(t.guns.map(() => true));
  });

  it('Mark V female: cursor to the left, only the left sponson fires and only its rounds are spent', async () => {
    const { w, t } = await spawn(markVFemalePreset());
    aimLocal(t, [40, 1, 0]);
    expect([gunOf(t, L).bears, gunOf(t, R).bears, gunOf(t, bowSlot).bears]).toEqual([true, false, false]);
    const before = t.damage.mgAmmo;
    const out = hold(w, t, 60);
    expect(new Set(out)).toEqual(new Set([L]));
    expect(before - t.damage.mgAmmo).toBe(out.length);
  });

  it('dead ahead at range every gun bears', async () => {
    const { w, t } = await spawn(markVFemalePreset());
    aimLocal(t, [0, 1, 60]);
    expect(new Set(hold(w, t, 30))).toEqual(new Set([L, R, bowSlot]));
  });

  it('the bow gun bears to just past its arc, not further', async () => {
    const { t } = await spawn(markVFemalePreset());
    for (const [yaw, bears] of [[28, true], [-28, true], [30, false], [-30, false]] as const) {
      aimLocal(t, from(t, bowSlot, yaw));
      expect([yaw, gunOf(t, bowSlot).bears]).toEqual([yaw, bears]);
    }
  });

  it('a gun still turning toward a reachable point fires', async () => {
    const { w, t } = await spawn(markVFemalePreset());
    aimLocal(t, from(t, bowSlot, 20), H);
    expect(gunOf(t, bowSlot).yaw).toBeLessThan(10 * RAD);
    expect(gunOf(t, bowSlot).bears).toBe(true);
    expect(hold(w, t, 1)).toContain(bowSlot);
  });

  it('elevation limits count too', async () => {
    const { t } = await spawn(markVFemalePreset());
    aimLocal(t, from(t, bowSlot, 0, 40));
    expect(gunOf(t, bowSlot).bears).toBe(false);
    aimLocal(t, from(t, bowSlot, 0, 15));
    expect(gunOf(t, bowSlot).bears).toBe(true);
  });

  it('a casemate MG has its own arc', async () => {
    const d = leePreset();
    d.casemate = { gun: mg(7.7), y: d.casemate!.y };
    const { t } = await spawn(d);
    aimLocal(t, from(t, 'casemate', 13));
    expect(gunOf(t, 'casemate').bears).toBe(true);
    aimLocal(t, from(t, 'casemate', 16));
    expect(gunOf(t, 'casemate').bears).toBe(false);
  });

  it('a cupola MG is limited by pitch only', async () => {
    const d = leePreset();
    const c = d.parts.find((p) => p.kind === 'cupola')!;
    if (c.kind === 'cupola') c.mg = mg(7.7);
    const { t } = await spawn(d);
    const slot = cupolaSlot(c.id);
    aimLocal(t, [0, 30, -40]);
    expect(gunOf(t, slot).bears).toBe(true);
    aimLocal(t, [0, 400, 10]);
    expect(gunOf(t, slot).bears).toBe(false);
  });

  it('a turret MG and a coax share the turret gun elevation limits', async () => {
    const d = leePreset();
    d.turrets[0].coax = mg(7.7);
    const { t } = await spawn(d);
    const id = d.turrets[0].id;
    aimLocal(t, [0, 2, -40]);
    expect([gunOf(t, id).bears, gunOf(t, coaxSlot(id)).bears]).toEqual([true, true]);
    aimLocal(t, [0, 60, 40]);
    expect([gunOf(t, id).bears, gunOf(t, coaxSlot(id)).bears]).toEqual([false, false]);
    const heavy = leePreset();
    heavy.turrets[0].gun = mg(12.7);
    const b = await spawn(heavy);
    aimLocal(b.t, [0, 60, 40]);
    expect(gunOf(b.t, id).bears).toBe(false);
  });

  it('a coax keeps aiming honestly after its turret gun is destroyed', async () => {
    const d = leePreset();
    d.turrets[0].coax = mg(7.7);
    d.internals.push({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds: 500 });
    const { w, t } = await spawn(d);
    const id = d.turrets[0].id;
    const slot = coaxSlot(id);
    aimLocal(t, [0, 2, 40]);
    t.damage.guns[id] = 0;
    const turretYaw = t.turretYaws[id];
    // Pitch follows the cursor though the turret is stuck.
    aimLocal(t, from(t, slot, 0, 12));
    expect(gunOf(t, slot).pitch).toBeGreaterThan(9 * RAD);
    expect(gunOf(t, slot).bears).toBe(true);
    expect(hold(w, t, 1)).toContain(slot);
    // Off to the side: the turret cannot turn there.
    aimLocal(t, from(t, slot, 90));
    expect(t.turretYaws[id]).toBe(turretYaw);
    expect(gunOf(t, slot).bears).toBe(false);
    expect(hold(w, t, 30)).not.toContain(slot);
    // Too high.
    aimLocal(t, from(t, slot, 0, 45));
    expect(gunOf(t, slot).bears).toBe(false);
    aimLocal(t, from(t, slot, 2, 0));
    expect(gunOf(t, slot).bears).toBe(true);
  });

  it('does not store up shots while out of arc', async () => {
    const { w, t } = await spawn(markVFemalePreset());
    aimLocal(t, [40, 1, 0]);
    hold(w, t, 120);
    aimLocal(t, [-40, 1, 0]);
    expect(hold(w, t, 1).filter((s) => s === R)).toHaveLength(1);
    expect(hold(w, t, 2)).toHaveLength(0);
  });

  it('cannons still fire at the edge of their arc', async () => {
    const { t } = await spawn(leePreset());
    aimLocal(t, [40, 1, 0]);
    t.damage.ammo = 10;
    expect(t.fireHull()).toBe(true);
  });
});
