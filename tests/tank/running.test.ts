import { describe, expect, it } from 'vitest';
import { runningLayout, TRACK_GAP, TRACK_THICKNESS } from '../../src/tank/running';
import type { Running, V3 } from '../../src/tank/types';

const running: Running = { wheelCount: 4, wheelRadius: 0.4, wheelStyle: 'large', sprocket: 'front', trackWidth: 0.4, ends: { front: { z: 0, y: 0 }, rear: { z: 0, y: 0 } } };
const min: V3 = [-1, 0.1, -2];
const max: V3 = [1, 1, 2];

describe('runningLayout', () => {
  it('spaces road wheels evenly about the hull middle, beside the hull', () => {
    const l = runningLayout(running, min, max);
    expect(l.roadZ).toHaveLength(4);
    expect(l.roadZ[0]).toBeCloseTo(-l.roadZ[3]);
    expect(l.roadZ[1] - l.roadZ[0]).toBeCloseTo(l.pitch);
    expect(l.x).toBeCloseTo(1 + TRACK_GAP + 0.2);
    expect(l.axleY).toBeCloseTo(0.1);
  });

  it('puts the sprocket at the chosen end', () => {
    expect(runningLayout(running, min, max).sprocket.z).toBeGreaterThan(0);
    const rear = runningLayout({ ...running, sprocket: 'rear' }, min, max);
    expect(rear.sprocket.z).toBeLessThan(0);
    expect(rear.idler.z).toBeGreaterThan(0);
  });

  it('gives a ground contact under each road wheel, +x side first', () => {
    const { contacts, roadZ, x } = runningLayout(running, min, max);
    expect(contacts).toHaveLength(8);
    expect(contacts[0]).toEqual([x, 0.1 - 0.4 - TRACK_THICKNESS, roadZ[0]]);
    expect(contacts[4][0]).toBeCloseTo(-x);
  });

  it('stays finite for nonsense values', () => {
    const l = runningLayout({ ...running, wheelCount: NaN, wheelRadius: NaN, trackWidth: -1 }, min, max);
    expect([...l.roadZ, l.x, l.sprocket.z, l.radius].every(Number.isFinite)).toBe(true);
  });
});
