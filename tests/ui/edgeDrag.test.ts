import { describe, expect, it } from 'vitest';
import { scoutPreset } from '../../src/tank/presets';
import type { Shape } from '../../src/tank/types';
import { cheekHandle, cheekInfo, dragCheek, edgeSegment, edgesOf, plateInfo } from '../../src/ui/edgeDrag';

const box: Shape = [
  { z: 2, y: 0, w: 1 },
  { z: 2, y: 1, w: 1 },
  { z: -2, y: 1, w: 1 },
  { z: -2, y: 0, w: 1 },
];

describe('edgesOf', () => {
  it('lists 4 cross and 4 side edges for a box', () => {
    const e = edgesOf(box);
    expect(e.filter((x) => x.kind === 'cross')).toHaveLength(4);
    expect(e.filter((x) => x.kind === 'side')).toHaveLength(4);
    expect(e.every((x) => x.points.length === (x.kind === 'cross' ? 1 : 2))).toBe(true);
  });
  it('is empty for an unbuildable shape', () => {
    expect(edgesOf(box.slice(0, 3))).toEqual([]);
  });
  it('has a cross edge at the top front of the scout', () => {
    const s = scoutPreset().hull.shape;
    expect(edgesOf(s).some((x) => x.kind === 'cross' && x.points[0] === 2)).toBe(true);
  });
});

describe('edgeSegment and plateInfo', () => {
  it('spans -w..+w for a cross edge', () => {
    const [a, b] = edgeSegment(box, { kind: 'cross', points: [1] });
    expect(a).toEqual([1, 1, 2]);
    expect(b).toEqual([-1, 1, 2]);
  });
  it('reports the slope and effective thickness of the plate behind the edge', () => {
    const s = scoutPreset().hull.shape;
    const info = plateInfo(s, { kind: 'cross', points: [2] }, { front: 35, side: 25, rear: 20, top: 12 });
    const front = info.find((i) => i.cls === 'front')!;
    expect(front.angle).toBeGreaterThan(20);
    expect(front.effective).toBeGreaterThan(35);
    const upright = plateInfo(box, { kind: 'cross', points: [1] }, { front: 40, side: 25, rear: 20, top: 12 });
    expect(upright[0].angle).toBeCloseTo(0);
    expect(upright[0].effective).toBeCloseTo(40);
  });
});

describe('cheek handles in the 3D view', () => {
  it('floats just off the front corner while there is no cheek', () => {
    for (const side of [1, -1] as const) {
      const [x, y, z] = cheekHandle(box, { depth: 0, width: 0 }, side)!;
      expect(x * side).toBeGreaterThan(1);
      expect(y).toBeCloseTo(0.5);
      expect(z).toBeGreaterThan(2);
    }
  });

  it('floats in front of the middle of the cheek plate', () => {
    const [x, y, z] = cheekHandle(box, { depth: 1, width: 0.5 }, -1)!;
    // The plate's middle is at (-0.75, 0.5, 1.5) and its normal is (-2, 0, 1) / sqrt 5.
    expect(x).toBeCloseTo(-0.75 - 0.15 * (2 / Math.sqrt(5)));
    expect(y).toBeCloseTo(0.5);
    expect(z).toBeCloseTo(1.5 + 0.15 * (1 / Math.sqrt(5)));
  });

  it('is absent for an unbuildable shape', () => {
    expect(cheekHandle(box.slice(0, 3), { depth: 1, width: 0.5 }, 1)).toBeNull();
  });

  it('keeps under the pointer: inward widens and back deepens, both ways', () => {
    const start = { depth: 1, width: 0.5 };
    // The middle of the plate moves half as far as each end of it.
    expect(dragCheek(start, -0.1, -0.2)).toEqual({ width: expect.closeTo(0.7), depth: expect.closeTo(1.4) });
    expect(dragCheek(start, 0.1, 0.2)).toEqual({ width: expect.closeTo(0.3), depth: expect.closeTo(0.6) });
    expect(dragCheek(start, 5, 5)).toEqual({ width: 0, depth: 0 });
  });

  it('cuts a 45 degree cheek when a plain corner is dragged only one way', () => {
    const none = { depth: 0, width: 0 };
    expect(dragCheek(none, -0.2, 0)).toEqual({ width: 0.4, depth: 0.4 });
    expect(dragCheek(none, 0.1, -0.3)).toEqual({ width: 0.6, depth: 0.6 });
    expect(dragCheek(none, 0.2, 0.2)).toEqual({ width: 0, depth: 0 });
  });

  it('reports the plate angle and what a shell from ahead has to get through', () => {
    const info = cheekInfo(box, { depth: 1, width: 0.5 }, { front: 60, side: 30, rear: 20, top: 10, cheek: 40 })!;
    expect(info.angle).toBeCloseTo(63.4, 1);
    expect(info.thickness).toBe(40);
    expect(info.effective).toBeCloseTo(40 * Math.sqrt(5), 3);
    expect(cheekInfo(box, { depth: 0, width: 0.5 }, { front: 60, side: 30, rear: 20, top: 10 })).toBeNull();
  });
});
