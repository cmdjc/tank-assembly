import { describe, expect, it } from 'vitest';
import { scoutPreset } from '../../src/tank/presets';
import type { Shape } from '../../src/tank/types';
import { edgeSegment, edgesOf, plateInfo } from '../../src/ui2/edgeDrag';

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
