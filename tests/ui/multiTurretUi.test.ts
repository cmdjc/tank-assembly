import { describe, expect, it } from 'vitest';
import { createWorld } from '../../src/sim/world';
import { createDamageState } from '../../src/tank/damage';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import type { Design, Part } from '../../src/tank/types';
import { aimLimit, componentRows, gunLabel, gunSlots, gunWorks, healthFraction, leftClickFires, ringColor } from '../../src/ui/hudModel';
import { LastChance } from '../../src/ui/lastChance';
import { chooseView, sightsOf, station, type ViewChoice } from '../../src/ui/views';

/** Scout with a second turret t2 (own sight) and a hull gun. */
function twins(): Design {
  const d = leePreset();
  d.turrets = [d.turrets[0], { ...structuredClone(d.turrets[0]), id: 't2', parent: null, ringZ: -1 }];
  const sight = d.parts.find((p) => p.kind === 'sight' && p.gun === d.turrets[0].id)!;
  d.parts.push({ ...structuredClone(sight), id: 'sight-t2', gun: 't2' } as Part);
  return d;
}

describe('guns of a design', () => {
  it('has one slot per turret gun and the hull gun, one ring colour each', () => {
    expect(gunSlots(twins())).toEqual(['t1', 't2', 'casemate']);
    expect(gunSlots(scoutPreset())).toEqual(['t1']);
    const colours = gunSlots(twins()).map((s) => ringColor(twins(), s));
    expect(new Set(colours).size).toBe(3);
  });
  it('names guns as before with one turret, by id with several', () => {
    expect(gunLabel(leePreset(), leePreset().turrets[0].id)).toBe('Turret gun');
    expect(gunLabel(leePreset(), 'casemate')).toBe('Hull gun');
    expect(gunLabel(twins(), 't2')).toBe('Turret t2 gun');
  });
  it('left click fires the turrets, or the hull gun without any', () => {
    expect(leftClickFires(twins())).toBe('turrets');
    const d = leePreset();
    d.turrets = [];
    expect(leftClickFires(d)).toBe('casemate');
  });
});

describe('component rows with two turrets', () => {
  it('lists a gun and a sight row per turret', () => {
    const d = twins();
    const ids = componentRows(d, createDamageState(d)).map((r) => r.id);
    expect(ids).toContain('turretGun');
    expect(ids).toContain('turretGun:t2');
    expect(ids).toContain('casemateGun');
    expect(ids).toContain('turretSight:t2');
  });
  it('is the same as before for one turret', () => {
    const d = leePreset();
    expect(componentRows(d, createDamageState(d)).map((r) => r.id)).toEqual(['engine', 'fuel', 'ammo', 'leftTrack', 'rightTrack', 'turretGun', 'casemateGun', 'viewport', 'cupola', 'turretSight', 'casemateSight']);
    expect(healthFraction(d, createDamageState(d))).toBe(1);
  });
  it('reads a gun working from the damage', () => {
    const d = twins();
    const s = createDamageState(d);
    expect(gunWorks(s, 't2')).toBe(true);
    s.guns.t2 = 0;
    expect(gunWorks(s, 't2')).toBe(false);
    expect(gunWorks(s, 't1')).toBe(true);
    expect(gunWorks(s, 'casemate')).toBe(true);
  });
});

describe('sights', () => {
  it('cycles over every sight with key 4', () => {
    const d = twins();
    expect(sightsOf(d).map((p) => (p.kind === 'sight' ? p.gun : ''))).toEqual(['t1', 't2', 'casemate']);
    let c: ViewChoice = chooseView({ name: 'chase', sight: 0 }, 'Digit4', d);
    expect(c.sight).toBe(0);
    c = chooseView(c, 'Digit4', d);
    expect(c.sight).toBe(1);
    c = chooseView(c, 'Digit4', d);
    expect(c.sight).toBe(2);
    c = chooseView(c, 'Digit4', d);
    expect(c.sight).toBe(0);
  });
  it('titles a second turret sight by turret', () => {
    const d = twins();
    const s = station(d, Object.fromEntries(d.parts.map((p) => [p.id, 100])), false, { name: 'gunner', sight: 1 });
    expect(s.part?.kind === 'sight' && s.part.gun).toBe('t2');
    expect(s.title).toContain('turret t2');
  });
});

describe('aim limit message', () => {
  const gun = (slot: string, pitch: number, yaw = 0) => ({ slot, pitch, yaw, disabled: false });
  it('stays plain with one turret', () => {
    expect(aimLimit(leePreset(), [gun('t1', -1)], 't1', false)).toBe('Lower aim limit');
  });
  it('names the turret that cannot follow', () => {
    const d = twins();
    expect(aimLimit(d, [gun('t1', 0), gun('t2', 1), gun('casemate', 0)], 't1', true)).toBe('Turret t2: upper aim limit');
    expect(aimLimit(d, [gun('t1', 0), gun('t2', 1), gun('casemate', 0)], 't1', false)).toBe('');
  });
});

describe('last chance with several guns', () => {
  it('keeps playing while any gun can fire', async () => {
    const world = await createWorld();
    try {
      const player = world.spawnOnGround(twins(), [0, 0, 0], 'player');
      const enemy = world.spawnOnGround(scoutPreset(), [0, 0, 50], 'enemy');
      player.damage.guns.t1 = 0;
      const rule = new LastChance();
      expect(rule.step(player, [enemy], false, 12)).toBeUndefined();
      expect(rule.message).toBe('');
      player.damage.guns.t2 = 0;
      player.damage.guns.casemate = 0;
      rule.step(player, [enemy], false, 0.1);
      expect(rule.message).toContain('Second chance');
    } finally {
      world.rapier.free();
    }
  });
});
