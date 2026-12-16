import { describe, expect, it } from 'vitest';
import { BuilderModel, headingDegrees, headingFromDegrees, planToRingOffset } from '../../src/ui/builderModel';
import { leePreset } from '../../src/tank/presets';
import { LIMITS } from '../../src/tank/types';
import { turretById, turretHeadingOf, turretOriginOf } from '../../src/tank/turrets';

/** Lee with its hull and superstructure widened so a ring has room to move sideways. */
function wide(): BuilderModel {
  const m = new BuilderModel(leePreset());
  m.update((d) => {
    d.hull.shape = d.hull.shape.map((p) => ({ ...p, w: 1.9 }));
    if (d.hull.upper) d.hull.upper = d.hull.upper.map((p) => ({ ...p, w: 1.7 }));
  });
  return m;
}

describe('placeTurret', () => {
  it('moves the ring sideways within the limits', () => {
    const m = wide();
    expect(m.placeTurret({ x: 0.3 })).toBeNull();
    expect(turretById(m.design, 't1')!.ringX).toBeCloseTo(0.3);
    expect(turretOriginOf(m.design, 't1')[0]).toBeCloseTo(0.3);
  });

  it('clamps to the limits before checking the fit', () => {
    const m = wide();
    m.placeTurret({ x: 99 });
    const x = turretById(m.design, 't1')!.ringX;
    expect(x).toBeLessThanOrEqual(LIMITS.turretX[1]);
    m.placeTurret({ yaw: 9 });
    expect(turretById(m.design, 't1')!.mountYaw).toBeCloseTo(LIMITS.mountYaw[1]);
  });

  it('refuses a ring that hangs off the hull and keeps the last good value', () => {
    const m = new BuilderModel(leePreset());
    const before = JSON.stringify(m.design);
    const message = m.placeTurret({ x: 1.4 });
    expect(message).toMatch(/ring/i);
    expect(JSON.stringify(m.design)).toBe(before);
  });

  it('refuses an overlap with a sibling ring', () => {
    const m = wide();
    const second = m.addTurret(null)!;
    const other = turretById(m.design, second)!;
    const first = turretById(m.design, 't1')!;
    m.selectTurret('t1');
    const message = m.placeTurret({ x: other.ringX, z: other.ringZ + 0.1 }, 't1');
    expect(message).toMatch(/overlap|ring/i);
    expect(turretById(m.design, 't1')!.ringZ).toBe(first.ringZ);
  });

  it('turns the heading without touching the position and keeps the design valid', () => {
    const m = new BuilderModel(leePreset());
    const at = turretOriginOf(m.design, 't1');
    expect(m.placeTurret({ yaw: Math.PI })).toBeNull();
    expect(turretHeadingOf(m.design, 't1')).toBeCloseTo(Math.PI);
    expect(turretOriginOf(m.design, 't1')).toEqual(at);
    expect(m.errors()).toEqual([]);
  });

  it('keeps parts on the armor after a move', () => {
    const m = wide();
    m.placeTurret({ x: 0.4, z: 0.2 });
    expect(m.errors()).toEqual([]);
  });

  it('carries a stacked turret along', () => {
    const m = wide();
    const child = m.addTurret('t1')!;
    const before = turretOriginOf(m.design, child);
    expect(m.placeTurret({ x: 0.2 }, 't1')).toBeNull();
    expect(turretOriginOf(m.design, child)[0]).toBeCloseTo(before[0] + 0.2);
  });

  it('is one undo step, and an unknown turret does nothing', () => {
    const m = wide();
    expect(m.placeTurret({ x: 0.2 }, 'nope')).not.toBeNull();
    m.placeTurret({ x: 0.2 });
    m.undo();
    expect(turretById(m.design, 't1')!.ringX).toBe(0);
  });
});

describe('heading units', () => {
  it('converts degrees and radians, rounding for display', () => {
    expect(headingFromDegrees(180)).toBeCloseTo(Math.PI);
    expect(headingFromDegrees(-90)).toBeCloseTo(-Math.PI / 2);
    expect(headingDegrees(Math.PI / 2)).toBe(90);
    expect(headingDegrees(headingFromDegrees(35))).toBe(35);
  });
});

describe('planToRingOffset', () => {
  it('is the pointer position itself for a hull turret', () => {
    const m = wide();
    expect(planToRingOffset(m.design, 't1', 0.3, 0.7)).toEqual({ x: 0.3, z: 0.7 });
  });

  it('is relative to the parent ring and heading for a stacked turret', () => {
    const m = wide();
    const child = m.addTurret('t1')!;
    m.update((d) => void (turretById(d, child)!.ringRadius = 0.3));
    m.placeTurret({ x: 0.2, z: 0.1, yaw: Math.PI / 2 }, 't1');
    const o = turretOriginOf(m.design, 't1');
    // The parent faces hull +x, so a point 0.1 m along hull +x is 0.1 m ahead of it.
    const off = planToRingOffset(m.design, child, o[0] + 0.1, o[2]);
    expect(off.z).toBeCloseTo(0.1);
    expect(off.x).toBeCloseTo(0);
    expect(m.placeTurret({ x: off.x, z: off.z }, child)).toBeNull();
    expect(turretOriginOf(m.design, child)[0]).toBeCloseTo(o[0] + 0.1);
    expect(turretOriginOf(m.design, child)[2]).toBeCloseTo(o[2]);
  });
});
