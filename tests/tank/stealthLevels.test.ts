import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/harness2';
import { createWorld } from '../../src/sim/world';
import { computeStats, validate } from '../../src/tank/design';
import { LEVELS } from '../../src/tank/levels';
import { engineNoise, hearRange } from '../../src/tank/noise';
import { scoutPreset } from '../../src/tank/presets';
import { parseDesign } from '../../src/tank/storage';
import type { Design } from '../../src/tank/types';

const enemies = (level: number) => LEVELS[level - 1].enemies.map((e) => e.design);
const named = (level: number, name: string): Design => enemies(level).find((d) => d.name === name)!;

describe('enemy gear in the levels', () => {
  it('level 3 medium tank has a muffler and mud', () => {
    const d = named(3, 'Bulwark');
    expect(d.muffler).toBe('muffler');
    expect(d.mud).toBe(true);
  });
  it('level 2 light tank has a flash hider', () => {
    expect(named(2, 'Grunt').flashHider).toBe(true);
  });
  it('one level 3 sentry carries a blanket', () => {
    expect(enemies(3).filter((d) => d.blanket)).toHaveLength(1);
  });
  it('no level 1 enemy carries any gear', () => {
    expect(enemies(1).every((d) => !d.blanket && !d.muffler && !d.flashHider && !d.mud)).toBe(true);
  });
  it('every enemy design validates and stays inside its level budget', () => {
    for (const level of LEVELS) {
      for (const d of level.enemies.map((e) => e.design)) {
        expect(validate(d), `${level.id} ${d.name}`).toEqual([]);
        expect(computeStats(d).cost, `${level.id} ${d.name}`).toBeLessThanOrEqual(level.budget);
      }
    }
  });
  it('geared enemy designs round-trip storage', () => {
    for (const level of LEVELS) {
      for (const d of level.enemies.map((e) => e.design)) {
        expect(parseDesign(JSON.parse(JSON.stringify(d)))).toEqual(d);
      }
    }
  });
});

describe('hearing the geared tanks', () => {
  const geared = (): Design => ({ ...scoutPreset(), muffler: 'muffler', mud: true, flashHider: true });

  it('a geared, sneaking player tank is heard at a shorter distance than a plain tank at the same speed', () => {
    for (const speed of [0, 6, 12]) {
      const plain = hearRange(engineNoise(scoutPreset(), undefined, speed, {}));
      const quiet = hearRange(engineNoise(geared(), undefined, speed, { sneak: true }));
      expect(quiet).toBeLessThan(plain * 0.5);
    }
  });

  it('in the sim an enemy hears the plain tank but not the geared sneaking one at the same distance', async () => {
    const w = await createWorld();
    w.rng = mulberry32(5);
    const obs = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'enemy');
    const plain = w.spawnOnGround(scoutPreset(), [0, 0, 120], 'player', Math.PI);
    const quiet = w.spawnOnGround(geared(), [60, 0, 120], 'player', Math.PI);
    for (const id of Object.keys(obs.damage.parts)) obs.damage.parts[id] = 0;
    for (let i = 0; i < 30; i++) w.step(1 / 60);
    quiet.setSneak(true);
    plain.speed = () => 10;
    quiet.speed = () => 10;
    expect(hearRange(plain.noise())).toBeGreaterThan(Math.hypot(0, 120));
    expect(hearRange(quiet.noise())).toBeLessThan(Math.hypot(60, 120));
    w.look(obs);
    w.hear(obs);
    expect(w.contact(obs, plain)?.heard).toBe(true);
    expect(w.contact(obs, quiet)).toBeNull();
  });

  it('the player does not hear a geared enemy beyond its own hearRange', async () => {
    const w = await createWorld();
    w.rng = mulberry32(6);
    const me = w.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    const foe = w.spawnOnGround(named(3, 'Bulwark'), [0, 0, 100], 'enemy', Math.PI);
    for (const id of Object.keys(me.damage.parts)) me.damage.parts[id] = 0;
    for (let i = 0; i < 30; i++) w.step(1 / 60);
    foe.speed = () => 3;
    const range = hearRange(foe.noise());
    expect(range).toBeLessThan(100);
    w.look(me);
    w.hear(me);
    expect(w.contact(me, foe)).toBeNull();
    const near = w.spawnOnGround(named(3, 'Bulwark'), [-(range - 5), 0, 0], 'enemy', Math.PI);
    near.speed = () => 3;
    w.look(me);
    w.hear(me);
    expect(w.contact(me, near)?.heard).toBe(true);
  });
});
