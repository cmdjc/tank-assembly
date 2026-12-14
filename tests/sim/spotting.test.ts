import { describe, expect, it } from 'vitest';
import { createWorld, SimTank, SimWorld } from '../../src/sim/world';
import { casematePreset, scoutPreset } from '../../src/tank/presets';
import { SPOTTING } from '../../src/tank/spotting';
import { Terrain } from '../../src/tank/terrain';
import type { Design, Part, V3 } from '../../src/tank/types';

const DT = 1 / 60;

/** The scout with only the listed parts. */
function fitted(...kinds: Part['kind'][]): Design {
  const d = scoutPreset();
  d.parts = d.parts.filter((p) => kinds.includes(p.kind));
  return d;
}
const id = (t: SimTank, kind: Part['kind']): string => t.design.parts.find((p) => p.kind === kind)!.id;

/** A player at the origin facing +z and an enemy at `pos`, on flat ground. */
async function duel(me: Design, pos: V3, them: Design = scoutPreset()): Promise<{ w: SimWorld; a: SimTank; b: SimTank }> {
  const w = await createWorld();
  const a = w.spawnOnGround(me, [0, 0, 0], 'player');
  const b = w.spawnOnGround(them, pos, 'enemy', Math.PI);
  return { w, a, b };
}
function run(w: SimWorld, secs: number): void {
  for (let i = 0; i < Math.round(secs / DT); i++) w.step(DT);
}
const looks = (w: SimWorld, a: SimTank, b: SimTank): boolean => {
  w.look(a);
  return w.sees(a, b);
};

describe('spotting', () => {
  it('sees an enemy ahead within the range of the viewport and not beyond it', async () => {
    // Inside what a still tank in plain paint leaves of the range (concealment.test.ts).
    const near = await duel(fitted('driver'), [0, 0, 165]);
    expect(looks(near.w, near.a, near.b)).toBe(true);
    const far = await duel(fitted('driver'), [0, 0, 300]);
    expect(looks(far.w, far.a, far.b)).toBe(false);
  });

  it('gives the driver only his arc, and the cupola all round', async () => {
    const driver = await duel(fitted('driver'), [0, 0, -100]);
    expect(looks(driver.w, driver.a, driver.b)).toBe(false);
    const cupola = await duel(fitted('cupola'), [0, 0, -100]);
    expect(looks(cupola.w, cupola.a, cupola.b)).toBe(true);
  });

  it('turns the gun sight with the turret', async () => {
    const { w, a, b } = await duel(fitted('sight'), [400, 0, 0]);
    expect(looks(w, a, b)).toBe(false);
    a.turretYaw = Math.PI / 2;
    expect(looks(w, a, b)).toBe(true);
    a.guns[0].pitch = (15 * Math.PI) / 180;
    expect(looks(w, a, b)).toBe(false);
  });

  it('is blocked by a wall, a stone and a crest, but not by trees', async () => {
    const wall = await duel(fitted('cupola'), [0, 0, 100]);
    wall.w.addStaticBox([0, 3, 50], [20, 3, 0.4]);
    expect(looks(wall.w, wall.a, wall.b)).toBe(false);

    const stone = await duel(fitted('cupola'), [0, 0, 100]);
    stone.w.addStone({ x: 0, z: 5, r: 4, h: 6 });
    expect(looks(stone.w, stone.a, stone.b)).toBe(false);

    const crest = await createWorld();
    crest.setTerrain(new Terrain((_x, z) => (z === 50 ? 8 : 0)));
    const a = crest.spawnOnGround(fitted('cupola'), [0, 0, 0], 'player');
    const b = crest.spawnOnGround(scoutPreset(), [0, 0, 100], 'enemy');
    expect(looks(crest, a, b)).toBe(false);

    const tree = await duel(fitted('cupola'), [0, 0, 100]);
    tree.w.addTree({ x: 0, z: 50, r: 2, h: 8 });
    expect(looks(tree.w, tree.a, tree.b)).toBe(true);
  });

  it('sees through an opened flat hatch only while it is open', async () => {
    const d = scoutPreset();
    d.parts = d.parts.filter((p) => p.kind === 'cupola').map((p) => ({ ...p, type: 'hatch' }) as Part);
    const { w, a, b } = await duel(d, [0, 0, 400]);
    expect(looks(w, a, b)).toBe(false);
    expect(a.toggleOpen()).toBe(true);
    expect(a.damage.open).toBe(true);
    expect(looks(w, a, b)).toBe(true);
    expect(a.toggleOpen()).toBe(false);
    expect(looks(w, a, b)).toBe(false);
    a.setOpen(true);
    expect(a.damage.open).toBe(true);
  });

  it('loses the view through a destroyed part', async () => {
    const { w, a, b } = await duel(fitted('cupola'), [0, 0, -100]);
    a.damage.parts[id(a, 'cupola')] = 0;
    expect(looks(w, a, b)).toBe(false);
  });

  it('sees nothing when dead, not even up close', async () => {
    const { w, a, b } = await duel(fitted('cupola'), [0, 0, 7]);
    a.damage.exploded = true;
    expect(looks(w, a, b)).toBe(false);
  });

  it('always notices a tank within 8 m, with no parts and through a wall', async () => {
    const near = await duel(fitted(), [0, 0, -7]);
    near.w.addStaticBox([0, 3, -3.5], [20, 3, 0.1]);
    expect(looks(near.w, near.a, near.b)).toBe(true);
    const off = await duel(fitted(), [0, 0, -9]);
    expect(looks(off.w, off.a, off.b)).toBe(false);
  });

  it('reveals a tank that fires for 3 s, beyond range and arc', async () => {
    const { w, a, b } = await duel(fitted('driver'), [0, 0, -400], casematePreset());
    run(w, 0.5);
    expect(w.sees(a, b)).toBe(false);
    expect(b.fire('casemate')).toBe(true);
    w.shells = [];
    run(w, 0.25);
    expect(w.sees(a, b)).toBe(true);
    run(w, SPOTTING.REVEAL_SECONDS - 0.5);
    expect(w.sees(a, b)).toBe(true);
    run(w, 0.6);
    expect(w.sees(a, b)).toBe(false);
  });

  it('does not reveal a shot behind cover, or to a tank with nothing to look through', async () => {
    const hidden = await duel(fitted('driver'), [0, 0, -100], casematePreset());
    hidden.w.addStaticBox([0, 5, -50], [40, 5, 0.4]);
    hidden.b.fire('casemate');
    hidden.w.shells = [];
    expect(looks(hidden.w, hidden.a, hidden.b)).toBe(false);

    const blind = await duel(fitted(), [0, 0, -100], casematePreset());
    blind.b.fire('casemate');
    expect(looks(blind.w, blind.a, blind.b)).toBe(false);
  });

  it('remembers where and when an enemy was last seen', async () => {
    const { w, a, b } = await duel(fitted('cupola'), [0, 0, 100]);
    expect(w.contact(a, b)).toBeNull();
    expect(w.contacts(a)).toEqual([]);
    run(w, 1);
    const seen = w.contact(a, b)!;
    expect(seen).toMatchObject({ uid: b.uid, visible: true });
    expect(seen.lastSeen).toBeGreaterThan(w.time - SPOTTING.INTERVAL - DT);
    expect(seen.lastPos[2]).toBeCloseTo(100, 0);

    a.damage.parts[id(a, 'cupola')] = 0;
    run(w, 1);
    b.setPose([0, 1, 200], [0, 0, 0, 1]);
    run(w, 1);
    const lost = w.contact(a, b)!;
    expect(lost.visible).toBe(false);
    expect(lost.lastPos[2]).toBeCloseTo(100, 0);
    expect(w.time - lost.lastSeen).toBeGreaterThan(1.9);
    expect(w.time - lost.lastSeen).toBeLessThan(2.3);
    expect(w.contacts(a)).toEqual([lost]);
  });

  it('keeps contacts per tank, of the other side only, and drops removed tanks', async () => {
    const { w, a, b } = await duel(fitted('cupola'), [0, 0, 100]);
    const friend = w.spawnOnGround(scoutPreset(), [30, 0, 0], 'player');
    run(w, 0.5);
    expect(w.contacts(a).map((c) => c.uid)).toEqual([b.uid]);
    expect(w.contact(a, friend)).toBeNull();
    w.removeTank(b);
    expect(w.contacts(a)).toEqual([]);
  });

  it('looks on its own at the spotting interval, tanks taking turns', async () => {
    const { w, a, b } = await duel(fitted('cupola'), [0, 0, 100]);
    let count = 0;
    const look = w.look.bind(w);
    w.look = (t: SimTank) => {
      if (t === a) count++;
      look(t);
    };
    run(w, 2);
    expect(w.sees(a, b)).toBe(true);
    expect(count).toBeGreaterThanOrEqual(2 / SPOTTING.INTERVAL - 1);
    expect(count).toBeLessThanOrEqual(2 / SPOTTING.INTERVAL + 1);
  });
});
