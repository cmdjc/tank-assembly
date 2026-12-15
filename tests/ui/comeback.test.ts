import { test, expect } from 'vitest';
import { createWorld } from '../../src/sim/world';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import { LastChance } from '../../src/ui/lastChance';
import { samples } from '../../src/ui/sound';

test('a second gun keeps the crew in play and the enemy gets only one comeback', async () => {
  const world = await createWorld();
  try {
    const player = world.spawnOnGround(leePreset(), [0, 0, 0], 'player');
    const enemy = world.spawnOnGround(scoutPreset(), [0, 0, 50], 'enemy');
    const rule = new LastChance();
    player.damage.guns.turret = 0;
    expect(rule.step(player, [enemy], false, 12)).toBeUndefined();
    expect(rule.message).toBe('');
    enemy.ammo = 0;
    rule.step(player, [enemy], false, 3);
    expect(enemy.ammo).toBe(8);
    rule.step(player, [enemy], false, 0.1);
    enemy.ammo = 0;
    expect(rule.step(player, [enemy], false, 4)).toBe('enemy-surrender');
  } finally {
    world.rapier.free();
  }
});

test('a last shot can resolve before a draw', async () => {
  const world = await createWorld();
  try {
    const player = world.spawnOnGround(scoutPreset(), [0, 0, 0], 'player');
    const enemy = world.spawnOnGround(scoutPreset(), [0, 0, 50], 'enemy');
    player.ammo = enemy.ammo = 0;
    const rule = new LastChance();
    expect(rule.step(player, [enemy], true, 1)).toBeUndefined();
    expect(rule.step(player, [enemy], false, 0.1)).toBe('draw');
  } finally {
    world.rapier.free();
  }
});

test('sound clips are bounded with a sustained blast and separate stereo track noise', () => {
  for (const id of ['blast', 'wreck', 'tracks', 'engine', 'hiss', 'metal', 'earth'] as const) {
    const wave = samples(id, 24000, 0);
    expect(wave.every((n) => Number.isFinite(n) && Math.abs(n) <= 1)).toBe(true);
    const rms = (t: number) => Math.sqrt(wave.slice(t * 24000, t * 24000 + 2400).reduce((sum, n) => sum + n * n, 0) / 2400);
    expect(rms(0)).toBeGreaterThan(0.05);
    if (id === 'blast') {
      expect(rms(0.5)).toBeGreaterThan(0.1);
      expect(rms(2.8)).toBeLessThan(0.02);
    }
    if (id === 'tracks') expect(samples(id, 24000, 1)[500]).not.toBe(wave[500]);
  }
});
