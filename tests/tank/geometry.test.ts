import { describe, expect, it } from 'vitest';
import { bounds, buildSolid, classify, contains, raySolid, topAt, type Solid } from '../../src/tank/geometry';
import { LIMITS, type Shape, type V3 } from '../../src/tank/types';

const BOX: Shape = [
  { z: 2, y: 0, w: 1 },
  { z: 2, y: 1, w: 1 },
  { z: -2, y: 1, w: 1 },
  { z: -2, y: 0, w: 1 },
];
const NOSE: Shape = [...BOX, { z: 3, y: 0.4, w: 0.8 }];

function solid(shape: Shape): Solid {
  const s = buildSolid(shape);
  if (!s) throw new Error('shape did not build');
  return s;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('buildSolid', () => {
  it('builds a box with six classed faces', () => {
    const s = solid(BOX);
    expect(s.faces).toHaveLength(6);
    expect(s.volume).toBeCloseTo(8); // 4 long x 1 high x 2 wide
    expect(s.faces.map((f) => f.cls).sort()).toEqual(['bottom', 'front', 'rear', 'side', 'side', 'top']);
    expect(s.faces.find((f) => f.cls === 'top')!.area).toBeCloseTo(8);
    expect(s.faces.find((f) => f.cls === 'front')!.area).toBeCloseTo(2);
  });

  it('orders face vertices counter-clockwise seen from outside, with outward unit normals', () => {
    for (const f of solid(NOSE).faces) {
      expect(Math.hypot(...f.normal)).toBeCloseTo(1);
      for (let i = 0; i < f.verts.length; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % f.verts.length];
        const c = f.verts[(i + 2) % f.verts.length];
        expect(dot(cross(sub(b, a), sub(c, b)), f.normal)).toBeGreaterThan(0);
      }
      expect(dot(f.normal, sub(f.verts[0], [0, 0.5, 0]))).toBeGreaterThan(0);
    }
  });

  it('builds a sloped nose whose upper face is front', () => {
    const upper = solid(NOSE).faces.find((f) => f.normal[2] > 0 && f.normal[1] > 0.5)!;
    expect(upper.cls).toBe('front');
  });

  it.each<[string, Shape]>([
    ['a point inside', [...BOX, { z: 0, y: 0.5, w: 0.5 }]],
    ['a point inside a face', [...BOX, { z: 0, y: 1, w: 0.5 }]],
    ['a point on an edge', [...BOX, { z: 0, y: 1, w: 1 }]],
    ['a duplicate point', [...BOX, { z: 2, y: 1, w: 1 }]],
    ['NaN', [{ z: NaN, y: 0, w: 1 }, ...BOX.slice(1)]],
    ['Infinity', [{ z: 2, y: 0, w: Infinity }, ...BOX.slice(1)]],
    ['three points', BOX.slice(0, 3)],
    ['nine points', Array.from({ length: 9 }, (_, i) => ({
      z: 2 * Math.cos((i / 9) * 2 * Math.PI),
      y: 1 + Math.sin((i / 9) * 2 * Math.PI),
      w: 1,
    }))],
    ['zero half width', BOX.map((p) => ({ ...p, w: 0 }))],
    ['negative half width', BOX.map((p) => ({ ...p, w: -1 }))],
    ['a flat shape', BOX.map((p) => ({ ...p, y: 0 }))],
    ['volume under 0.05', BOX.map((p) => ({ ...p, y: p.y * 0.003 }))],
  ])('rejects %s', (_name, shape) => {
    expect(buildSolid(shape)).toBeNull();
  });
});

describe('classify', () => {
  it.each<[V3, string]>([
    [[0, 0.95, 0.31], 'top'],
    [[0, -0.95, 0.31], 'bottom'],
    [[0, 0.5, 0.87], 'front'],
    [[0, 0.5, -0.87], 'rear'],
    [[0.707, 0, 0.707], 'front'],
    [[0.8, 0, 0.6], 'side'],
    [[-1, 0, 0], 'side'],
  ])('classes %j as %s', (n, cls) => {
    expect(classify(n)).toBe(cls);
  });
});

describe('queries', () => {
  const box = () => solid(BOX);

  it('contains points inside only', () => {
    expect(contains(box(), [0, 0.5, 0])).toBe(true);
    expect(contains(box(), [1, 1, 2])).toBe(true);
    expect(contains(box(), [0, 1.5, 0])).toBe(false);
    expect(contains(box(), [1.1, 0.5, 0])).toBe(false);
    expect(contains(box(), [1.05, 0.5, 0], 0.1)).toBe(true);
    expect(contains(box(), [NaN, 0.5, 0])).toBe(false);
  });

  it('finds where a segment enters', () => {
    const hit = raySolid(box(), [0, 0.5, 10], [0, 0.5, -10])!;
    expect(hit.face.cls).toBe('front');
    expect(hit.t).toBeCloseTo(0.4);
    expect(hit.point[2]).toBeCloseTo(2);
  });

  it('returns null when a segment misses, stops short, or starts inside', () => {
    expect(raySolid(box(), [0, 5, 10], [0, 5, -10])).toBeNull();
    expect(raySolid(box(), [0, 0.5, 10], [0, 0.5, 3])).toBeNull();
    expect(raySolid(box(), [0, 0.5, -10], [0, 0.5, -20])).toBeNull();
    expect(raySolid(box(), [0, 0.5, 0], [0, 0.5, 10])).toBeNull();
    expect(raySolid(box(), [NaN, 0.5, 10], [0, 0.5, -10])).toBeNull();
  });

  it('reports the deck height and half width', () => {
    expect(topAt(box(), 0)!.y).toBeCloseTo(1);
    expect(topAt(box(), 0)!.halfWidth).toBeCloseTo(1);
    expect(topAt(box(), 2)!.y).toBeCloseTo(1);
    expect(topAt(box(), 2.5)).toBeNull();
    expect(topAt(box(), -2.5)).toBeNull();
  });

  it('follows a sloped deck', () => {
    const top = topAt(solid(NOSE), 2.5)!;
    expect(top.y).toBeCloseTo(0.7);
    expect(top.halfWidth).toBeCloseTo(0.9);
    expect(topAt(solid(NOSE), 3.1)).toBeNull();
  });

  it('measures only the flat deck when wider points sit lower', () => {
    const stepped = solid([
      { z: 2, y: 0, w: 1.5 },
      { z: -2, y: 0, w: 1.5 },
      { z: 2, y: 1, w: 0.8 },
      { z: -2, y: 1, w: 0.8 },
    ]);
    expect(topAt(stepped, 0)!.halfWidth).toBeCloseTo(0.8);
  });

  it('gives axis-aligned bounds', () => {
    expect(bounds(solid(NOSE))).toEqual({ min: [-1, 0, -2], max: [1, 1, 3] });
  });
});

describe('LIMITS', () => {
  it('has ordered ranges for design values', () => {
    expect(LIMITS.wheelCount).toEqual([3, 8]);
    expect(LIMITS.armor).toEqual([10, 200]);
    expect(LIMITS.mantlet).toEqual([10, 200]);
    for (const [min, max] of Object.values(LIMITS)) expect(min).toBeLessThan(max);
  });
});
