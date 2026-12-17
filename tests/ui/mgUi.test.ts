import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDesignMesh } from '../../src/render/tankMesh';
import { alignGuns, GUN } from '../../src/sim/combat';
import { createWorld, type SimTank, type SimWorld } from '../../src/sim/world';
import { createDamageState } from '../../src/tank/damage';
import { COAX_X, gunSpec, mgSpec } from '../../src/tank/parts';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { bowSlot, coaxSlot, cupolaSlot } from '../../src/tank/turrets';
import type { Design, Gun, Internal, V3 } from '../../src/tank/types';
import { aimLimit, componentRows, controlsHelp, gunLabel, gunSlots, hasMgs, reloadOf, ringColor, ringScale, ringSpeed } from '../../src/ui/hudModel';
import { canAttack } from '../../src/ui/lastChance';
import { createFireKey, createThrottle, createTracerGate, mgAimOf, mgHitText } from '../../src/ui/mgFire';

const H = 1 / 60;
const mg = (caliber = 7.7): Gun => ({ kind: 'mg', caliber, length: 60, mantlet: 10 });
const box = (rounds = 500): Internal => ({ id: 'mgb', kind: 'mgbox', pos: [0, 0.2, 0.9], axis: 'z', mount: 'hull', rounds });

/** Lee with every kind of MG mount: bow, cupola, coax, both sponsons, a hull MG and a heavy-MG turret t2. */
function allMg(): Design {
  const d = leePreset();
  d.internals.push(box());
  d.casemate = { gun: mg(), y: d.casemate!.y };
  d.sponsons = [
    { side: 'left', z: 0, y: 0.9, bulge: 0.5, gun: mg(), armor: 12 },
    { side: 'right', z: 0, y: 0.9, bulge: 0.5, gun: mg(), armor: 12 },
  ];
  d.bowGun = { gun: mg(), y: d.casemate.y };
  d.turrets[0].coax = mg();
  const cup = d.parts.find((p) => p.kind === 'cupola')!;
  if (cup.kind === 'cupola') cup.mg = mg();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: null, ringZ: -1, coax: undefined, gun: mg(12.7) }];
  return d;
}
const cupolaId = (d: Design): string => d.parts.find((p) => p.kind === 'cupola')!.id;

async function spawn(d: Design): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, [0, 0.6, 0], 'player');
  for (let i = 0; i < 120; i++) w.step(H);
  return { w, t };
}
const gunOf = (t: SimTank, slot: string) => t.guns.find((g) => g.slot === slot)!;
const aimLocal = (t: SimTank, p: V3): void => {
  t.aimAt(t.toWorld(p));
  alignGuns(t, null);
};

describe('MG labels, rows, rings', () => {
  it('gunLabel names each MG slot', () => {
    const d = allMg();
    expect(gunLabel(d, bowSlot)).toBe('Bow MG');
    expect(gunLabel(d, cupolaSlot(cupolaId(d)))).toBe('Cupola MG');
    expect(gunLabel(d, coaxSlot('t1'))).toBe('Coax MG (t1)');
    expect(gunLabel(d, 'sponson-left')).toBe('Left sponson MG');
    expect(gunLabel(d, 'sponson-right')).toBe('Right sponson MG');
    expect(gunLabel(d, 'casemate')).toBe('Hull MG');
    expect(gunLabel(d, 't2')).toBe('Turret MG (t2)');
    // The cannon turret keeps its old name pattern.
    expect(gunLabel(d, 't1')).toBe('Turret t1 gun');
  });

  it('gunSlots lists the cannon slots first, then every MG slot, each once', () => {
    const d = allMg();
    const slots = gunSlots(d);
    expect(slots.slice(0, 3)).toEqual(['t1', 't2', 'casemate']);
    expect(slots).toContain(bowSlot);
    expect(slots).toContain(cupolaSlot(cupolaId(d)));
    expect(slots).toContain(coaxSlot('t1'));
    expect(new Set(slots).size).toBe(slots.length);
  });

  it('componentRows has a row per MG and an MG rounds row', () => {
    const d = allMg();
    const rows = componentRows(d, createDamageState(d));
    const labels = rows.map((r) => r.label);
    for (const l of ['Bow MG', 'Cupola MG', 'Coax MG (t1)', 'Left sponson MG', 'Right sponson MG', 'Hull MG', 'Turret MG (t2)']) expect(labels).toContain(l);
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const ammo = rows.find((r) => r.id === 'mgAmmo')!;
    expect(ammo.label).toBe('MG rounds');
    expect(ammo.detail).toBe('500');
    const s = createDamageState(d);
    s.mgAmmo = 120;
    expect(componentRows(d, s).find((r) => r.id === 'mgAmmo')!.detail).toBe('120');
  });

  it('a cannon-only tank gets no MG rows and no MG slots', () => {
    const d = leePreset();
    expect(gunSlots(d)).toEqual(['t1', 'casemate']);
    const rows = componentRows(d, createDamageState(d));
    expect(rows.some((r) => r.id === 'mgAmmo' || String(r.id).startsWith('mg:') || /MG/.test(r.label))).toBe(false);
  });

  it('ringColor gives MGs their own colour and a smaller ring', () => {
    const d = allMg();
    const plain = leePreset();
    const cannon = new Set([ringColor(plain, 't1'), ringColor(plain, 'casemate'), ringColor(plain, 'sponson-left')]);
    const mgs = [bowSlot, cupolaSlot(cupolaId(d)), coaxSlot('t1'), 'sponson-left', 'sponson-right', 't2'].map((s) => ringColor(d, s));
    for (const c of mgs) expect(cannon.has(c)).toBe(false);
    expect(ringScale(d, bowSlot)).toBeLessThan(1);
    expect(ringScale(d, 't1')).toBe(1);
    expect(ringScale(d, 'casemate')).toBeLessThan(1);
    expect(ringScale(plain, 'casemate')).toBe(1);
  });

  it('the landing ring uses the bullet speed for an MG and the shell speed for a cannon', () => {
    const d = allMg();
    expect(ringSpeed(d, bowSlot)).toBe(mgSpec(mg()).bulletSpeed);
    expect(ringSpeed(d, 't2')).toBe(mgSpec(mg(12.7)).bulletSpeed);
    expect(ringSpeed(d, 't1')).toBe(gunSpec(d.turrets[0].gun).shellSpeed);
    expect(ringSpeed(d, 'nope')).toBeNull();
    expect(reloadOf(d, bowSlot)).toBeCloseTo(1 / mgSpec(mg()).rate, 9);
    expect(reloadOf(d, 't1')).toBe(gunSpec(d.turrets[0].gun).reload);
  });

  it('aimLimit names the MG slot', () => {
    const d = allMg();
    const at = (slot: string, yaw: number, pitch: number) => [{ slot, yaw, pitch, disabled: false }];
    expect(aimLimit(d, at(bowSlot, GUN.BOW_ARC, 0), bowSlot, false)).toBe('Bow MG: side aim limit');
    expect(aimLimit(d, at(bowSlot, 0, GUN.ELEV_MAX), bowSlot, false)).toBe('Bow MG: upper aim limit');
    expect(aimLimit(d, at(bowSlot, 0.1, 0), bowSlot, false)).toBe('');
    const cup = cupolaSlot(cupolaId(d));
    expect(aimLimit(d, at(cup, 3, GUN.CUPOLA_ELEV_MAX), cup, false)).toBe('Cupola MG: upper aim limit');
    expect(aimLimit(d, at(cup, 3, 0), cup, false)).toBe('');
  });
});


describe('F key', () => {
  it('holding F reports a fire request; releasing stops it', () => {
    const f = createFireKey();
    expect(f.held).toBe(false);
    f.down({ code: 'KeyF', repeat: false });
    expect(f.held).toBe(true);
    f.down({ code: 'KeyF', repeat: true });
    expect(f.held).toBe(true);
    f.up({ code: 'KeyW' });
    expect(f.held).toBe(true);
    f.up({ code: 'KeyF' });
    expect(f.held).toBe(false);
  });
  it('the held state clears on blur and on clear (pause, end)', () => {
    const f = createFireKey();
    f.down({ code: 'KeyF', repeat: false });
    f.clear();
    expect(f.held).toBe(false);
    f.down({ code: 'KeyF', repeat: false });
    f.blur();
    expect(f.held).toBe(false);
  });
  it('ignores other keys', () => {
    const f = createFireKey();
    f.down({ code: 'Space', repeat: false });
    expect(f.held).toBe(false);
  });
});

describe('tracer gate and sound throttle', () => {
  it('draws every 3rd bullet per gun', () => {
    const g = createTracerGate(3);
    const a = Array.from({ length: 7 }, () => g('bow'));
    expect(a).toEqual([true, false, false, true, false, false, true]);
    // Another gun counts on its own.
    expect(g('casemate')).toBe(true);
    expect(g('bow')).toBe(false);
  });
  it('the throttle lets a sound through at most once per gap', () => {
    const t = createThrottle(0.1);
    expect([t(0), t(0.05), t(0.1), t(0.15), t(0.31)]).toEqual([true, false, true, false, true]);
  });
});

describe('MG aim and mounts', () => {
  it('the bow gun and the cupola gun follow the cursor aim; the coax follows its turret', async () => {
    const d = allMg();
    const { t } = await spawn(d);
    const bow = gunOf(t, bowSlot);
    const cup = gunOf(t, cupolaSlot(cupolaId(d)));
    const coax = gunOf(t, coaxSlot('t1'));
    const ang = (10 * Math.PI) / 180;
    aimLocal(t, [Math.sin(ang) * 80, 1.5, Math.cos(ang) * 80]);
    expect(bow.yaw).toBeCloseTo(ang, 1);
    expect(cup.yaw).toBeCloseTo(ang, 1);
    // Behind the tank the pintle follows, the bow gun stops at its arc.
    aimLocal(t, [0, 1.5, -80]);
    expect(Math.abs(bow.yaw)).toBeLessThanOrEqual(GUN.BOW_ARC + 1e-9);
    expect(Math.abs(Math.abs(cup.yaw) - Math.PI)).toBeLessThan(0.1);
    aimLocal(t, [30, 1.5, 40]);
    expect(coax.yaw).toBeCloseTo(t.turretWorldYaw('t1'), 9);
    expect(coax.pitch).toBeCloseTo(gunOf(t, 't1').pitch, 9);
  });

  it('mgAimOf is carrier-relative: coax 0 yaw, bow hull yaw, cupola minus its turret', async () => {
    const d = allMg();
    const { t } = await spawn(d);
    aimLocal(t, [30, 1.5, 40]);
    const coax = mgAimOf(t, gunOf(t, coaxSlot('t1')));
    expect(coax.yaw).toBeCloseTo(0, 9);
    expect(coax.pitch).toBeCloseTo(gunOf(t, 't1').pitch, 9);
    const bow = gunOf(t, bowSlot);
    expect(mgAimOf(t, bow)).toEqual({ yaw: bow.yaw, pitch: bow.pitch });
    const sp = gunOf(t, 'sponson-left');
    expect(mgAimOf(t, sp)).toEqual({ yaw: sp.yaw, pitch: sp.pitch });
    const heavy = mgAimOf(t, gunOf(t, 't2'));
    expect(heavy.yaw).toBe(0);
    expect(heavy.pitch).toBeCloseTo(gunOf(t, 't2').pitch, 9);
    const cup = gunOf(t, cupolaSlot(cupolaId(d)));
    const expected = cup.yaw - (cup.frame ? t.turretWorldYaw(cup.frame) : 0);
    expect(mgAimOf(t, cup).yaw).toBeCloseTo(expected, 9);
  });

  it('COAX_X is the sim mount and the mesh offset', async () => {
    const d = allMg();
    const { t } = await spawn(d);
    expect(gunOf(t, coaxSlot('t1')).mount[0]).toBe(COAX_X);
    const v = buildDesignMesh(d);
    const coaxMesh = v.mgGuns.get(coaxSlot('t1')) as THREE.Group;
    const main = v.turretGuns.get('t1') as THREE.Group;
    expect(coaxMesh.position.x - main.position.x).toBeCloseTo(COAX_X, 9);
  });

  it('spawn reports the slot of the gun that fired', async () => {
    const d = allMg();
    const { t } = await spawn(d);
    const slots = new Set<string>();
    t.fireMgs(true, (_b, slot) => void slots.add(slot));
    expect(slots.has(bowSlot)).toBe(true);
    expect(slots.has('casemate')).toBe(true);
  });
});

describe('canAttack with machine guns', () => {
  it('an MG-only tank can attack while it has rounds and an intact MG', async () => {
    const d = scoutPreset();
    d.turrets = [];
    d.casemate = { gun: mg(), y: 1 };
    d.internals.push(box(300));
    const { t } = await spawn(d);
    t.ammo = 0;
    expect(t.damage.mgAmmo).toBe(300);
    expect(canAttack(t)).toBe(true);
    t.damage.mgAmmo = 0;
    expect(canAttack(t)).toBe(false);
    t.damage.mgAmmo = 300;
    t.damage.guns.casemate = 0;
    expect(canAttack(t)).toBe(false);
  });
  it('a cannon that can fire counts even with no MG rounds; a cannon without shells does not', async () => {
    const { t } = await spawn(leePreset());
    expect(canAttack(t)).toBe(true);
    t.ammo = 0;
    expect(canAttack(t)).toBe(false);
  });
  it('a tank with cannon and MG but no shells still attacks with the MG', async () => {
    const d = allMg();
    const { t } = await spawn(d);
    t.ammo = 0;
    expect(canAttack(t)).toBe(true);
    t.damage.mgAmmo = 0;
    expect(canAttack(t)).toBe(false);
  });
});

describe('controls text', () => {
  it('mentions F only for a tank with machine guns, and a cannon-only line is unchanged', () => {
    expect(controlsHelp(true)).toMatch(/F\b.*machine gun/i);
    expect(controlsHelp(false)).not.toMatch(/machine gun|\bF\b/);
    expect(controlsHelp(false)).toBe(
      'W/S drive  A/D steer  Mouse aim  Left click turret gun  Right click / Space hull gun  1-4 views  H hatches  G smoke  C sneak  V wipe  Z / wheel zoom  Esc pause',
    );
    expect(controlsHelp(true).startsWith(controlsHelp(false).slice(0, 60))).toBe(true);
  });
  it('a design has machine guns when mgGunsOf finds any', () => {
    expect(hasMgs(allMg())).toBe(true);
    expect(hasMgs(leePreset())).toBe(false);
  });
});

describe('MG hit text', () => {
  const base = { shooter: 'a', target: 'b', point: [0, 0, 0] as V3, mg: true as const, solid: 'hull', bounced: true };
  it('says what a burst took off, and nothing for a plain bounce', () => {
    expect(mgHitText({ ...base })).toBe('');
    expect(mgHitText({ ...base, knocked: ['foliage-1'] })).toBe('MG: foliage knocked off');
    expect(mgHitText({ ...base, knocked: ['net-roof'] })).toBe('MG: net torn off');
    expect(mgHitText({ ...base, trackChip: 'left' })).toBe('MG: track chipped');
    expect(mgHitText({ ...base, partId: 'p1', partDamage: 2 })).toBe('MG: soft spot hit');
    expect(mgHitText({ ...base, partId: 'p1', partDamage: 0 })).toBe('');
  });
});
