import { describe, it, expect } from 'vitest';
import { advance, profile, profiles, detail, duel, regions, ground, visitor, report } from '../src/rivalry';
import { validate, computeStats } from '../src/tank/design';
import { parseDesign } from '../src/tank/storage';
import { course, offCourse, Rally } from '../src/ui/rally';

const iris = () => profile('Iris', 'Wilderness', new Date(2026, 11, 24));

describe('rivalry', () => {
  it('moves only the losing side into the workshop and keeps the last sighting', () => {
    const first = iris();
    const next = advance(first, true, 3, 2);
    expect(next.date).toBe('2026-12-25');
    expect(next.tank).toEqual(first.tank);
    expect(next.rival).not.toEqual(first.rival);
    expect(next.rivalBudget).toBe(4450);
    expect(next.budget).toBe(4000);
    expect(next.editable).toBe(false);
    expect(next.report).toBe(report(first.rival, first.rivalKit, 3));
    const third = advance(next, false, 0, 0);
    expect(third.report).toBe('No contact');
    expect(third.rival).toEqual(next.rival);
    expect(third.budget).toBe(4700);
    expect(third.rivalBudget).toBe(4700);
    expect(third.editable).toBe(true);
    expect(first.wins).toBe(0);
  });
  it('keeps designs playable across a long season', () => {
    let p = iris();
    for (let i = 0; i < 80; i++) {
      expect(validate(p.tank)).toEqual([]);
      expect(parseDesign(p.tank)).toBeTruthy();
      expect(parseDesign(p.rival)).toBeTruthy();
      expect(validate(p.rival)).toEqual([]);
      expect(computeStats(p.rival).cost).toBeLessThanOrEqual(p.rivalBudget);
      p = advance(p, true, 1, 2);
    }
  });
  it('retains the region layout from one day to the next', () => {
    for (const region of regions) {
      const p = profile('Ray', region);
      const level = duel(p);
      expect(level.obstacles).toEqual(duel(advance(p, true, 0, 0)).obstacles);
      expect(level.enemies).toHaveLength(1);
      expect(level.obstacles.length > 0).toBe(region === 'Village' || region === 'Dense urban');
    }
  });
  it('uses range and optics to grade a sighting', () => {
    const d = iris().tank;
    for (const p of d.parts) if (p.kind === 'sight') p.type = 'iron';
    expect(detail(d, 'Lucky dice', 300)).toBe(1);
    expect(detail(d, 'Fireflies', 300)).toBe(2);
    expect(detail(d, 'Lucky dice', 55)).toBe(3);
    for (const p of d.parts)
      if (p.kind === 'sight') {
        p.type = 'telescopic';
        p.magnification = 8;
      }
    expect(detail(d, 'Lucky dice', 300)).toBe(2);
  });
  it('freezes wet ground and thaws it through mud', () => {
    expect(ground('Dry', 'Rain', 'Clear')).toBe('Mud');
    expect(ground('Dry', 'Rain', 'Freeze')).toBe('Ice');
    expect(ground('Ice', 'Freeze', 'Clear')).toBe('Mud');
    expect(ground('Mud', 'Clear', 'Clear')).toBe('Dry');
  });
  it('recognizes fixed and moving holidays', () => {
    expect(visitor('2026-12-25')).toBe('Santa');
    expect(visitor('2027-03-28')).toBe('Easter Bunny');
    expect(visitor('2027-03-29')).toBe('');
    expect(visitor('2028-04-16')).toBe('Easter Bunny');
  });
  it('keeps session progress when storage is blocked', () => {
    const book = profiles({
      getItem() {
        throw Error();
      },
      setItem() {
        throw Error();
      },
    } as unknown as Storage);
    book.select(iris());
    expect(book.list[0].name).toBe('Iris');
    expect(book.saved).toBe(false);
  });
});

it('only counts the next gate and stops the clock after the last gate', () => {
  const race = new Rally();
  race.step(0, 0, false, 5);
  expect(race.time).toBe(0);
  expect(race.step(-24, 94, true, 1)).toBe(false);
  for (const [x, z] of course.slice(1)) {
    expect(offCourse({ x, z, r: 1, h: 2 })).toBe(false);
    expect(race.step(x, z, true, 2)).toBe(true);
  }
  expect(race.done).toBe(true);
  race.step(0, 0, true, 5);
  expect(race.time).toBe(1 + (course.length - 1) * 2);
});

it('keeps gaps in the same forest for three more days', () => {
  let p = advance(iris(), false, 0, 0, [11, 27]);
  for (let n = 0; n < 3; n++) {
    expect(p.clearings.flat()).toEqual([11, 27]);
    p = advance(p, false, 0, 0);
  }
  expect(p.clearings.flat()).toEqual([]);
});

it('can drive the full rally with the Scout and normal steering inputs', async () => {
  const { createWorld } = await import('../src/sim/world');
  const { LEVELS } = await import('../src/tank/levels');
  const world = await createWorld();
  const race = new Rally();
  const dt = 1 / 60;
  try {
    world.loadLevel({ ...LEVELS[1], enemies: [], playerStart: [0, 0.6, 0] }, offCourse);
    const player = world.spawnOnGround(iris().tank, [0, 0.6, 0], 'player');
    for (let i = 0; i < 120 / dt && !race.done; i++) {
      const [gx, gz] = course[race.next];
      const [x, , z] = player.pose().pos;
      const angle = Math.atan2(gx - x, gz - z) - player.headingYaw();
      const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
      player.setInput({
        throttle: Math.abs(turn) > 0.5 ? 0 : 1,
        steer: Math.abs(turn) < 0.06 ? 0 : -Math.sign(turn) * 0.6,
      });
      world.step(dt);
      race.step(x, z, true, dt);
    }
    expect(race.splits).toHaveLength(course.length - 1);
  } finally {
    world.rapier.free();
  }
});
