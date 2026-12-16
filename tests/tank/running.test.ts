import { describe, expect, it } from 'vitest';
import { runningLayout, TRACK_GAP, TRACK_THICKNESS, wrapLoop } from '../../src/tank/running';
import type { Running, Shape, V3 } from '../../src/tank/types';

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

const rhomboid: Shape = [
  { z: 2.4, y: 1.6, w: 0.6 },
  { z: 1.2, y: 2.6, w: 0.8 },
  { z: -1.2, y: 2.6, w: 0.8 },
  { z: -2.4, y: 1.6, w: 0.6 },
  { z: -1.2, y: 0.4, w: 0.8 },
  { z: 1.2, y: 0.4, w: 0.8 },
];
const finite = (loop: { z: number; y: number }[]) => loop.every((p) => Number.isFinite(p.z) && Number.isFinite(p.y));
const area = (loop: { z: number; y: number }[]) =>
  loop.reduce((s, p, i) => {
    const q = loop[(i + 1) % loop.length];
    return s + (p.z * q.y - q.z * p.y) / 2;
  }, 0);

describe('wrapLoop', () => {
  it('wrapLoop returns a closed finite loop for a rhomboid', () => {
    const loop = wrapLoop(rhomboid, 0.1);
    expect(loop.length).toBeGreaterThanOrEqual(6);
    expect(finite(loop)).toBe(true);
    expect(area(loop)).toBeGreaterThan(0); // counter-clockwise
    const zs = loop.map((p) => p.z);
    const ys = loop.map((p) => p.y);
    expect(Math.min(...zs)).toBeLessThan(-2.4);
    expect(Math.max(...zs)).toBeGreaterThan(2.4);
    expect(Math.min(...ys)).toBeLessThan(0.4);
    expect(Math.max(...ys)).toBeGreaterThan(2.6);
    // not a duplicate-closed polyline: first and last differ
    expect(loop[0]).not.toEqual(loop[loop.length - 1]);
  });

  it('wrapLoop stays finite for a concave or repeated-point shape', () => {
    const concave: Shape = [
      { z: 2, y: 0, w: 0.5 },
      { z: 0, y: 0.6, w: 0.5 },
      { z: 2, y: 1.5, w: 0.5 },
      { z: -2, y: 1.5, w: 0.5 },
      { z: -2, y: 0, w: 0.5 },
    ];
    const repeated: Shape = [rhomboid[0], rhomboid[0], rhomboid[1], rhomboid[1], rhomboid[2], rhomboid[4]];
    const zeroWidth: Shape = rhomboid.map((p) => ({ ...p, w: 0 }));
    for (const s of [concave, repeated, zeroWidth]) {
      for (const t of [0.05, 0.3]) {
        const loop = wrapLoop(s, t);
        expect(loop.length).toBeGreaterThanOrEqual(3);
        expect(finite(loop)).toBe(true);
        expect(area(loop)).toBeGreaterThan(0);
      }
    }
  });

  it('wrapLoop is finite for NaN, infinite, empty and single-point input', () => {
    const nan: Shape = [{ z: NaN, y: 0, w: 1 }, { z: Infinity, y: 1, w: 1 }, { z: 0, y: -Infinity, w: NaN }];
    for (const s of [nan, [], [rhomboid[0]], [rhomboid[0], rhomboid[1]]]) {
      for (const t of [0.1, 0, NaN, -1]) expect(finite(wrapLoop(s, t))).toBe(true);
    }
  });
});

describe('wrap runningLayout', () => {
  it('wrap runningLayout puts contacts only on the belly', () => {
    const l = runningLayout({ ...running, style: 'wrap' }, min, max);
    expect(l.roadZ).toEqual([]);
    expect(l.contacts.length).toBeGreaterThanOrEqual(6);
    const half = l.contacts.length / 2;
    expect(l.contacts.length % 2).toBe(0);
    for (const c of l.contacts) {
      expect(c[1]).toBeCloseTo(0.1 - TRACK_THICKNESS);
      expect(c[2]).toBeGreaterThanOrEqual(-2);
      expect(c[2]).toBeLessThanOrEqual(2);
    }
    expect(l.contacts[0][0]).toBeCloseTo(l.x);
    expect(l.contacts[half][0]).toBeCloseTo(-l.x);
    const zs = l.contacts.slice(0, half).map((c) => c[2]);
    for (let i = 1; i < zs.length; i++) expect(zs[i] - zs[i - 1]).toBeLessThanOrEqual(0.81);
  });

  it('absent style behaves as wheels', () => {
    expect(runningLayout({ ...running, style: 'wheels' }, min, max)).toEqual(runningLayout(running, min, max));
  });
});

describe('wrap runningLayout with a shape', () => {
  const stepped: Shape = [
    { z: 2.5, y: 0.8, w: 1 },
    { z: 1.5, y: 0.1, w: 1 },
    { z: -1, y: 0.1, w: 1 },
    { z: -2.5, y: 0.8, w: 1 },
    { z: -2.5, y: 1.6, w: 1 },
    { z: 2.5, y: 1.6, w: 1 },
  ];
  it('wrap contacts span only the flat belly of the profile', () => {
    const l = runningLayout({ ...running, style: 'wrap' }, [-1, 0.1, -2.5], [1, 1.6, 2.5], stepped);
    const zs = l.contacts.slice(0, l.contacts.length / 2).map((c) => c[2]);
    expect(Math.min(...zs)).toBeCloseTo(-1);
    expect(Math.max(...zs)).toBeCloseTo(1.5);
    for (let i = 1; i < zs.length; i++) expect(zs[i] - zs[i - 1]).toBeLessThanOrEqual(0.81);
  });
});
