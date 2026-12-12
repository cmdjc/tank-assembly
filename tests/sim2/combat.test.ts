import { describe, it, expect } from 'vitest';
import { GUN, type HitEvent, type Shell } from '../../src/sim2/combat';
import { createWorld, SimTank, SimWorld } from '../../src/sim2/world';
import { buildSolid, contains } from '../../src/tank/geometry';
import { gunSpec } from '../../src/tank/parts';
import { casematePreset, leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const deg = (r: number): number => (r * 180) / Math.PI;

async function setup(d: Design = scoutPreset(), team: 'player' | 'enemy' = 'player'): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], team);
  for (let i = 0; i < 180; i++) w.step(DT);
  return { w, t };
}

function combat(w: SimWorld, secs: number): HitEvent[] {
  const out: HitEvent[] = [];
  for (let i = 0; i < Math.round(secs / DT); i++) out.push(...w.stepCombat(DT));
  return out;
}

function ahead(t: SimTank, dist: number, up = 1.2): V3 {
  const p = t.pose().pos;
  const yaw = t.headingYaw();
  return [p[0] + Math.sin(yaw) * dist, up, p[2] + Math.cos(yaw) * dist];
}

function gun(t: SimTank, slot: 'turret' | 'casemate') {
  return t.guns.find((g) => g.slot === slot)!;
}

/** Smallest distance from p to the path of the first shell until it is gone. */
function flyPast(w: SimWorld, p: V3): number {
  let best = Infinity;
  let last: V3 | null = null;
  for (let i = 0; i < 600; i++) {
    const s = w.shells[0];
    if (s) {
      const a: V3 = last ?? s.pos;
      const b: V3 = s.pos;
      for (let k = 0; k <= 20; k++) {
        const q = [0, 1, 2].map((j) => a[j] + ((b[j] - a[j]) * k) / 20);
        best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
      }
      last = [...s.pos];
    } else if (last) break;
    w.stepCombat(DT);
  }
  return best;
}

describe('aiming and shells', () => {
  it('a shell passes within 0.3 m of an aim point 20 m away', async () => {
    const { w, t } = await setup();
    const target: V3 = ahead(t, 20, 1.5);
    t.aimAt(target);
    combat(w, 3);
    expect(t.fire('turret')).toBe(true);
    expect(flyPast(w, target)).toBeLessThan(0.3);
  });

  it('low and high targets change pitch and clamp at the limits', async () => {
    const { w, t } = await setup();
    t.aimAt(ahead(t, 20, 3.5));
    combat(w, 3);
    const mid = gun(t, 'turret').pitch;
    expect(mid).toBeGreaterThan(0.02);
    expect(mid).toBeLessThan(GUN.ELEV_MAX);
    t.aimAt(ahead(t, 5, 60));
    combat(w, 5);
    expect(gun(t, 'turret').pitch).toBeCloseTo(GUN.ELEV_MAX, 5);
    t.aimAt(ahead(t, 5, -30));
    combat(w, 5);
    expect(gun(t, 'turret').pitch).toBeCloseTo(GUN.ELEV_MIN, 5);
  });

  it('elevates at a limited rate', async () => {
    const { w, t } = await setup();
    t.aimAt(ahead(t, 5, 60));
    combat(w, 0.1);
    expect(gun(t, 'turret').pitch).toBeLessThan(0.1);
  });

  it('the turret gun traverses to the rear; the casemate stops at its arc', async () => {
    const { w, t } = await setup(leePreset());
    const p = t.pose().pos;
    t.aimAt([p[0], 1.5, p[2] - 20]);
    combat(w, 8);
    expect(Math.cos(gun(t, 'turret').yaw)).toBeLessThan(-0.999);
    expect(Math.abs(t.turretYaw)).toBeCloseTo(Math.PI, 2);
    expect(Math.abs(gun(t, 'casemate').yaw)).toBeLessThanOrEqual(GUN.CASEMATE_ARC + 1e-9);
    t.aimAt([p[0] + 20, 1.5, p[2]]);
    combat(w, 8);
    expect(gun(t, 'casemate').yaw).toBeCloseTo(GUN.CASEMATE_ARC, 5);
    expect(deg(GUN.CASEMATE_ARC)).toBeCloseTo(10, 6);
  });

  it('a casemate-only tank aiming behind keeps its shell inside the arc', async () => {
    const { w, t } = await setup(casematePreset());
    const p = t.pose().pos;
    t.aimAt([p[0], 1.5, p[2] - 20]);
    combat(w, 5);
    expect(t.fire('casemate')).toBe(true);
    const m = t.muzzle('casemate')!;
    const fwd: V3 = [Math.sin(t.headingYaw()), 0, Math.cos(t.headingYaw())];
    expect(m.dir[0] * fwd[0] + m.dir[2] * fwd[2]).toBeGreaterThan(Math.cos(GUN.CASEMATE_ARC + 0.01));
    expect(w.shells[0].vel[0] * fwd[0] + w.shells[0].vel[2] * fwd[2]).toBeGreaterThan(0);
  });

  it('hull tilt is included in the aim', async () => {
    const { w, t } = await setup();
    t.setPose([0, 0.6, 0], [Math.sin(0.1), 0, 0, Math.cos(0.1)]); // nose down about 11 degrees
    const target = ahead(t, 20, 1.5);
    t.aimAt(target);
    combat(w, 4);
    const m = t.muzzle('turret')!;
    const to = [target[0] - m.pos[0], target[1] - m.pos[1], target[2] - m.pos[2]];
    const cos = (m.dir[0] * to[0] + m.dir[1] * to[1] + m.dir[2] * to[2]) / Math.hypot(...to);
    expect(cos).toBeGreaterThan(0.9995);
  });

  it('the muzzle sits at the end of the barrel', async () => {
    const { t } = await setup();
    const d = t.design.turret!;
    const m = t.muzzle('turret')!;
    const hull = t.toWorld([0, 0, 0]);
    expect(Math.hypot(m.pos[0] - hull[0], m.pos[2] - hull[2])).toBeGreaterThan(gunSpec(d.gun).barrel * 0.5);
    expect(Math.hypot(...m.dir)).toBeCloseTo(1, 6);
    expect(t.muzzle('casemate')).toBeNull();
  });

  it('a rotated turret is hit where it is drawn', async () => {
    const w = await createWorld();
    const target = w.spawnTank(leePreset(), [0, 0.6, 0], 'enemy');
    for (let i = 0; i < 180; i++) w.step(DT);
    target.turretYaw = Math.PI / 2;
    const solid = buildSolid(target.design.turret!.shape)!;
    const pivot = target.turretPivotLocal()!;
    // The turret long axis now points along local +x; shoot below the barrel (which would take the hit).
    const aim = target.toWorld([pivot[0] + 0.3, pivot[1] + 0.15, pivot[2]]);
    const shell: Shell = { pos: [aim[0] + 15, aim[1], aim[2]], vel: [-100, 0, 0], owner: 'x', team: 'player', penetration: 100, damage: 40, caliber: 40, age: 0 };
    w.shells.push(shell);
    const hits = combat(w, 1);
    expect(hits).toHaveLength(1);
    const l = target.toLocal(hits[0].point);
    const x = l[0] - pivot[0];
    const z = l[2] - pivot[2];
    const c = Math.cos(target.turretYaw);
    const s = Math.sin(target.turretYaw);
    const tl: V3 = [x * c - z * s, l[1] - pivot[1], x * s + z * c];
    expect(contains(solid, tl, 1e-3)).toBe(true);
    expect(contains(solid, tl, -1e-3)).toBe(false);
    expect(tl[2]).toBeGreaterThan(0.6); // the nose (z 0.75 at the base), not the flank
    expect(hits[0].target).toBe(target.uid);
    expect(hits[0].result).toBe('penetrated');
  });

  it('does not hit its owner or friends, but hits enemies', async () => {
    const w = await createWorld();
    const a = w.spawnTank(scoutPreset(), [0, 0.6, 0], 'player');
    w.spawnTank(scoutPreset(), [0, 0.6, 10], 'player');
    const c = w.spawnTank(scoutPreset(), [0, 0.6, 20], 'enemy');
    for (let i = 0; i < 180; i++) w.step(DT);
    a.aimAt([0, 1.2, 30]);
    combat(w, 4);
    expect(a.fire('turret')).toBe(true);
    const hits = combat(w, 2);
    expect(hits).toHaveLength(1);
    expect(hits[0].target).toBe(c.uid);
    expect(hits[0].shooter).toBe(a.uid);
  });

  it('calls onHit and removes the shell', async () => {
    const w = await createWorld();
    const a = w.spawnTank(scoutPreset(), [0, 0.6, 0], 'player');
    w.spawnTank(scoutPreset(), [0, 0.6, 15], 'enemy');
    for (let i = 0; i < 180; i++) w.step(DT);
    const seen: string[] = [];
    w.onHit = (e) => seen.push(e.target);
    a.aimAt([0, 1.2, 15]);
    combat(w, 3);
    a.fire('turret');
    combat(w, 1);
    expect(seen).toHaveLength(1);
    expect(w.shells).toHaveLength(0);
  });

  it('walls and the ground stop shells', async () => {
    const { w, t } = await setup();
    w.addStaticBox([0, 3, 12], [10, 3, 0.5]);
    w.spawnTank(scoutPreset(), [0, 0.6, 25], 'enemy');
    for (let i = 0; i < 60; i++) w.step(DT);
    t.aimAt([0, 1.5, 25]);
    combat(w, 3);
    t.fire('turret');
    expect(combat(w, 2)).toHaveLength(0);
    expect(w.shells).toHaveLength(0);
    w.shells.push({ pos: [0, 1, -10], vel: [0, -50, 0], owner: t.uid, team: 'player', penetration: 1, damage: 1, caliber: 1, age: 0 });
    combat(w, 0.1);
    expect(w.shells).toHaveLength(0);
  });

  it('reload and ammo limit fire', async () => {
    const { w, t } = await setup(leePreset());
    const start = t.ammo;
    expect(start).toBeGreaterThan(1);
    expect(t.fire('turret')).toBe(true);
    expect(t.ammo).toBe(start - 1);
    expect(gun(t, 'turret').reload).toBeGreaterThan(0);
    expect(t.fire('turret')).toBe(false);
    expect(t.fire('casemate')).toBe(true); // its own reload
    combat(w, 10);
    expect(gun(t, 'turret').reload).toBe(0);
    t.ammo = 0;
    expect(t.fire('turret')).toBe(false);
    expect(t.fire('casemate')).toBe(false);
  });

  it('fire() is false for a missing slot and for a disabled gun', async () => {
    const { t } = await setup(scoutPreset());
    expect(t.fire('casemate')).toBe(false);
    gun(t, 'turret').disabled = true;
    expect(t.fire('turret')).toBe(false);
  });

  it('ignores non-finite aim points', async () => {
    const { w, t } = await setup();
    t.aimAt([NaN, 1, 5]);
    combat(w, 1);
    expect(Number.isFinite(gun(t, 'turret').yaw)).toBe(true);
  });
});
