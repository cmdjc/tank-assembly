import { describe, expect, it } from 'vitest';
import { resolveHit, type HitEvent, type Shell } from '../../src/sim/combat';
import { createWorld, type SimTank } from '../../src/sim/world';
import { PART_HP } from '../../src/tank/damage';
import { partSpec } from '../../src/tank/optics';
import { scoutPreset } from '../../src/tank/presets';
import type { CupolaType, Design, Part, SightType, V3, ViewportType } from '../../src/tank/types';

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const DOWN: V3 = [0, -1, 0];
const AFT: V3 = [0, 0, -1];

const find = (d: Design, kind: Part['kind']): Part => d.parts.find((p) => p.kind === kind)!;

/** The scout with the given part types, where the preset puts them. */
function scout(types: { driver?: ViewportType; cupola?: CupolaType; sight?: SightType } = {}): Design {
  const d = scoutPreset();
  for (const p of d.parts) {
    if (p.kind === 'driver') p.type = types.driver ?? p.type;
    if (p.kind === 'cupola') p.type = types.cupola ?? p.type;
    if (p.kind === 'sight') p.type = types.sight ?? p.type;
  }
  return d;
}

async function spawn(d: Design): Promise<SimTank> {
  const w = await createWorld();
  return w.spawnTank(d, [0, 0.6, 0], 'enemy');
}

/** A shell flying from hull-local `from` along `dir` for `length` metres. */
function shoot(t: SimTank, from: V3, dir: V3, penetration: number, length = 6, damage = 50): HitEvent | null {
  const a = t.toWorld(from);
  const b = t.toWorld(add(from, dir, length));
  const shell: Shell = { pos: a, vel: [0, 0, 0], owner: 'x', team: 'player', penetration, damage, caliber: 50, age: 0 };
  return resolveHit(t, a, b, shell, () => 0.99);
}

/** Half way up a turret part, in hull coordinates, with the turret turned by `yaw`. */
function middle(t: SimTank, p: Part, yaw = 0): V3 {
  const [x, y, z] = add(p.mount.pos, p.mount.normal, partSpec(p).size.height / 2);
  const pivot = t.turretPivotLocal()!;
  return [pivot[0] + x * Math.cos(yaw) + z * Math.sin(yaw), pivot[1] + y, pivot[2] - x * Math.sin(yaw) + z * Math.cos(yaw)];
}

/** A level shot from 3 m ahead of `target`. */
const fromAhead = (t: SimTank, target: V3, pen: number): HitEvent | null => shoot(t, add(target, AFT, -3), AFT, pen);

describe('parts as hit targets', () => {
  it('a part standing above the roof is hit where the shell misses the turret', async () => {
    const d = scout();
    const t = await spawn(d);
    const cupola = find(d, 'cupola');
    const e = fromAhead(t, middle(t, cupola), 100)!;
    expect(e.result).toBe('penetrated');
    expect(e.damaged).toEqual(['Cupola']);
    expect(e.part).toBe('Cupola');
    expect(t.damage.parts[cupola.id]).toBeLessThan(PART_HP);

    const bare = scout();
    bare.parts = [];
    expect(fromAhead(await spawn(bare), middle(t, cupola), 100)).toBeNull();
  });

  it('a shell just beside a part misses it', async () => {
    const d = scout();
    const t = await spawn(d);
    const cupola = find(d, 'cupola');
    const { size } = partSpec(cupola);
    const radius = size.shape === 'cylinder' ? size.radius : 0;
    expect(fromAhead(t, add(middle(t, cupola), [1, 0, 0], radius + 0.02), 100)).toBeNull();
    expect(fromAhead(t, add(middle(t, cupola), [0, 1, 0], size.height / 2 + 0.02), 100)).toBeNull();
    expect(fromAhead(t, add(middle(t, cupola), [1, 0, 0], radius - 0.02), 100)).not.toBeNull();
  });

  it("meets the part's own thickness", async () => {
    const d = scout({ cupola: 'armored' }); // 80 mm, on a 12 mm roof
    const t = await spawn(d);
    const cupola = find(d, 'cupola');
    const e = fromAhead(t, middle(t, cupola), 60)!;
    expect(e.result).toBe('bounced');
    expect(e.part).toBe('Cupola');
    expect(e.damaged).toEqual([]);
    expect(t.damage.parts[cupola.id]).toBe(PART_HP);
    expect(fromAhead(t, middle(t, cupola), 100)!.result).toBe('penetrated');
  });

  it('a glancing shell ricochets off a part', async () => {
    const d = scout({ cupola: 'armored' });
    const t = await spawn(d);
    const cupola = find(d, 'cupola');
    const { size } = partSpec(cupola);
    const radius = size.shape === 'cylinder' ? size.radius : 0;
    const e = fromAhead(t, add(middle(t, cupola), [1, 0, 0], radius * 0.98), 500)!;
    expect(e.result).toBe('ricochet');
    expect(e.part).toBe('Cupola');
  });

  it('a closed armoured cupola or sight bounces what an open one does not', async () => {
    for (const kind of ['cupola', 'sight'] as const) {
      const d = scout({ cupola: 'armored', sight: 'armored' });
      const t = await spawn(d);
      const p = find(d, kind);
      // Above the roof for the cupola; straight into the face of the sight.
      const target = middle(t, p);
      const shot = (): HitEvent => fromAhead(t, target, 50)!;
      expect(shot().result, kind).toBe('bounced');
      expect(t.damage.parts[p.id]).toBe(PART_HP);
      t.damage.open = true;
      const e = shot();
      expect(e.result, kind).toBe('penetrated');
      expect(e.damaged).toContain(kind === 'cupola' ? 'Cupola' : 'Gun sight');
      expect(t.damage.parts[p.id]).toBeLessThan(PART_HP);
    }
  });

  it('repeated hits destroy a part, which stays destroyed and stops neither driving nor firing', async () => {
    const d = scout();
    const t = await spawn(d);
    const cupola = find(d, 'cupola');
    const before = t.status();
    fromAhead(t, middle(t, cupola), 100);
    expect(t.damage.parts[cupola.id]).toBe(PART_HP - 60);
    fromAhead(t, middle(t, cupola), 100);
    expect(t.damage.parts[cupola.id]).toBe(0);
    expect(fromAhead(t, middle(t, cupola), 100)!.damaged).toEqual(['Cupola']);
    expect(t.damage.parts[cupola.id]).toBe(0);
    expect(t.status()).toEqual(before);
  });

  it('a turret part turns with the turret', async () => {
    const d = scout();
    const t = await spawn(d);
    const cupola = find(d, 'cupola');
    const forward = middle(t, cupola);
    // Half round: the cupola moves from the left rear of the roof to the right front.
    t.turretYaw = Math.PI;
    expect(fromAhead(t, forward, 100)).toBeNull();
    const e = fromAhead(t, middle(t, cupola, Math.PI), 100)!;
    expect(e.damaged).toEqual(['Cupola']);
  });

  it('a shell through the side of a cupola passes over the roof and leaves the inside alone', async () => {
    const d = scout();
    const t = await spawn(d);
    const e = fromAhead(t, middle(t, find(d, 'cupola')), 500)!;
    expect(e.damaged).toEqual(['Cupola']);
  });

  it('a shell down through a cupola goes in by the opening under it, not through the roof', async () => {
    const d = scout({ cupola: 'armored' });
    d.turret!.armor.top = 200;
    const cupola = find(d, 'cupola');
    const [x, , z] = cupola.mount.pos;
    d.internals.push({ id: 'ready', kind: 'ammo', pos: [x, 0.25, z], axis: 'z', mount: 'turret', rounds: 3 });
    const t = await spawn(d);
    const top = add(middle(t, cupola), [0, 1, 0], 2);
    const e = shoot(t, top, DOWN, 130)!;
    expect(e.result).toBe('penetrated');
    expect(e.damaged.slice(0, 2)).toEqual(['Cupola', 'Ammo rack']);
    expect(e.plate).toBeUndefined();
  });

  it('a sight stands on a whole plate, which the shell must still beat', async () => {
    const d = scout();
    const sight = find(d, 'sight');
    const [x, y] = sight.mount.pos;
    d.internals.push({ id: 'ready', kind: 'ammo', pos: [x, y, 0.1], axis: 'z', mount: 'turret', rounds: 3 });
    const t = await spawn(d);
    // 30 mm of sight, then about 49 mm of mantlet.
    const weak = fromAhead(t, middle(t, sight), 60)!;
    expect(weak.result).toBe('penetrated');
    expect(weak.damaged).toEqual(['Gun sight']);
    expect(weak.plate).toBeUndefined(); // the plate held, so it is not reported as penetrated
    expect(fromAhead(t, middle(t, sight), 200)!.damaged.slice(0, 2)).toEqual(['Gun sight', 'Ammo rack']);
  });

  it('follows through to the plate even when the step ends in the part', async () => {
    const d = scout();
    const sight = find(d, 'sight');
    const [x, y] = sight.mount.pos;
    d.internals.push({ id: 'ready', kind: 'ammo', pos: [x, y, 0.1], axis: 'z', mount: 'turret', rounds: 3 });
    const t = await spawn(d);
    const tip = add(middle(t, sight), sight.mount.normal, partSpec(sight).size.height / 2);
    const e = shoot(t, add(tip, AFT, -3), AFT, 200, 3.01)!;
    expect(e.damaged.slice(0, 2)).toEqual(['Gun sight', 'Ammo rack']);
  });
});

describe('openings flush in a plate', () => {
  const at = (t: SimTank, p: Part, offset: V3, pen: number): HitEvent | null => {
    const n = p.mount.normal;
    return shoot(t, add(add(p.mount.pos, offset), n, 3), [-n[0], -n[1], -n[2]], pen);
  };
  /** Unit vector up the plate. */
  const upPlate = (n: V3): V3 => [0, n[2], -n[1]];

  it('replace the plate over their own area only', async () => {
    const d = scout({ driver: 'slit' });
    d.hull.armor.front = 200;
    const t = await spawn(d);
    const slit = find(d, 'driver');
    const up = upPlate(slit.mount.normal);
    expect(at(t, slit, [0.17, 0, 0], 100)!.result).toBe('bounced');
    expect(at(t, slit, add([0, 0, 0], up, 0.06), 100)!.result).toBe('bounced');
    expect(at(t, slit, add([0, 0, 0], up, -0.06), 100)!.part).toBeUndefined();
    expect(t.damage.parts[slit.id]).toBe(PART_HP);
    const e = at(t, slit, [0.13, 0, 0], 100)!;
    expect(e.result).toBe('penetrated');
    expect(e.damaged[0]).toBe('Viewport');
    expect(e.part).toBe('Viewport');
    expect(t.damage.parts[slit.id]).toBeLessThan(PART_HP);
  });

  it('an open visor lets through what a closed one bounces', async () => {
    const d = scout({ driver: 'visor' });
    d.hull.armor.front = 200;
    const t = await spawn(d);
    const visor = find(d, 'driver');
    const closed = at(t, visor, [0, 0, 0], 30)!;
    expect(closed.result).toBe('bounced');
    expect(closed.part).toBe('Viewport');
    t.damage.open = true;
    expect(at(t, visor, [0, 0, 0], 30)!.result).toBe('penetrated');
  });
});

describe('a box part', () => {
  it('runs its width across the facing and its depth along it', async () => {
    const d = scout({ sight: 'rangefinder' });
    const sight = find(d, 'sight');
    d.parts = [sight];
    sight.mount = { body: 'turret', pos: [0, 0.55, 0], normal: [0, 1, 0] };
    const t = await spawn(d);
    const down = (x: number, z: number): HitEvent | null => shoot(t, add(middle(t, sight), [x, 2, z]), DOWN, 14);
    expect(down(0.53, 0)!.part).toBe('Gun sight');
    expect(down(0.53, 0.09)!.part).toBe('Gun sight');
    expect(down(0.58, 0)!.part).toBeUndefined();
    expect(down(0, 0.13)!.part).toBeUndefined();
  });
});
