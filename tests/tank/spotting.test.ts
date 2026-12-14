import { describe, expect, it } from 'vitest';
import { partView } from '../../src/tank/optics';
import { scoutPreset } from '../../src/tank/presets';
import { canSee, eyesOf, flashSeen, inView, samplePoints, SPOTTING, type Eye, type Looker } from '../../src/tank/spotting';
import type { Design, Part, V3 } from '../../src/tank/types';

const rad = (deg: number): number => (deg * Math.PI) / 180;
const eye = (az: number, el: number, range: number, forward: V3 = [0, 0, 1]): Eye => ({
  partId: 'e',
  pos: [0, 2, 0],
  forward,
  up: [0, 1, 0],
  view: { azimuth: rad(az), elevation: rad(el), range, magnification: 1 },
});
/** A point `d` metres away at a bearing (deg, from +z toward +x) and elevation (deg). */
const at = (bearing: number, d: number, elevation = 0): V3 => [
  d * Math.cos(rad(elevation)) * Math.sin(rad(bearing)),
  2 + d * Math.sin(rad(elevation)),
  d * Math.cos(rad(elevation)) * Math.cos(rad(bearing)),
];

const looker = (design: Design, over: Partial<Looker> = {}): Looker => ({
  design,
  parts: Object.fromEntries(design.parts.map((p) => [p.id, 100])),
  open: false,
  turretYaw: 0,
  turretOrigin: [0, 1, 0],
  guns: [{ slot: 'turret', yaw: 0, pitch: 0 }],
  toWorld: (p) => p,
  ...over,
});
const part = (d: Design, kind: Part['kind']): Part => d.parts.find((p) => p.kind === kind)!;

describe('inView', () => {
  it('limits the horizontal arc to half the azimuth either side of the facing', () => {
    expect(inView(eye(40, 20, 100), at(19, 50))).toBe(true);
    expect(inView(eye(40, 20, 100), at(-19, 50))).toBe(true);
    expect(inView(eye(40, 20, 100), at(21, 50))).toBe(false);
    expect(inView(eye(360, 20, 100), at(180, 50))).toBe(true);
    expect(inView(eye(40, 20, 100, [1, 0, 0]), at(90, 50))).toBe(true);
  });

  it('limits elevation about the facing', () => {
    expect(inView(eye(360, 20, 100), at(0, 50, 9))).toBe(true);
    expect(inView(eye(360, 20, 100), at(0, 50, -11))).toBe(false);
    const raised: V3 = [0, Math.sin(rad(15)), Math.cos(rad(15))];
    expect(inView(eye(40, 10, 100, raised), at(0, 50, 15))).toBe(true);
    expect(inView(eye(40, 10, 100, raised), at(0, 50, 0))).toBe(false);
  });

  it('measures the arc against the tilted frame of the carrier', () => {
    // Nose 20 degrees up: the eye's "level" is 20 degrees above the world's.
    const tilted: Eye = { ...eye(40, 10, 100), forward: [0, Math.sin(rad(20)), Math.cos(rad(20))], up: [0, Math.cos(rad(20)), -Math.sin(rad(20))] };
    expect(inView(tilted, at(0, 50, 20))).toBe(true);
    expect(inView(tilted, at(0, 50, 0))).toBe(false);
  });

  it('stops at the range', () => {
    expect(inView(eye(40, 20, 100), at(0, 99))).toBe(true);
    expect(inView(eye(40, 20, 100), at(0, 101))).toBe(false);
  });
});

describe('eyesOf', () => {
  it('gives one eye per working part with its partView, standing out of the armor', () => {
    const d = scoutPreset();
    const eyes = eyesOf(looker(d));
    expect(eyes.map((e) => e.partId).sort()).toEqual(d.parts.map((p) => p.id).sort());
    for (const p of d.parts) {
      const e = eyes.find((x) => x.partId === p.id)!;
      expect(e.view).toEqual(partView(p, false));
    }
    const cupola = part(d, 'cupola');
    const e = eyes.find((x) => x.partId === cupola.id)!;
    expect(e.pos[1]).toBeGreaterThan(cupola.mount.pos[1] + 1);
  });

  it('leaves out destroyed parts and parts with no view', () => {
    const d = scoutPreset();
    const driver = part(d, 'driver');
    const l = looker(d);
    l.parts = { ...l.parts, [driver.id]: 0 };
    expect(eyesOf(l).map((e) => e.partId)).not.toContain(driver.id);
    d.parts = [{ ...(part(d, 'cupola') as Part & { kind: 'cupola' }), type: 'hatch' }];
    expect(eyesOf(looker(d))).toEqual([]);
    expect(eyesOf(looker(d, { open: true }))).toHaveLength(1);
  });

  it('points a sight along its gun, moving with the turret', () => {
    const d = scoutPreset();
    const sight = part(d, 'sight');
    const l = looker(d, { turretYaw: Math.PI / 2, guns: [{ slot: 'turret', yaw: Math.PI / 2, pitch: rad(10) }] });
    const e = eyesOf(l).find((x) => x.partId === sight.id)!;
    expect(e.forward[0]).toBeCloseTo(Math.cos(rad(10)), 6);
    expect(e.forward[1]).toBeCloseTo(Math.sin(rad(10)), 6);
    expect(e.forward[2]).toBeCloseTo(0, 6);
    // Mounted ahead of the turret centre, so with the turret turned it sits toward +x.
    expect(e.pos[0]).toBeGreaterThan(0.5);
  });

  it('faces the driver forward', () => {
    const d = scoutPreset();
    const e = eyesOf(looker(d)).find((x) => x.partId === part(d, 'driver').id)!;
    expect(e.forward[2]).toBeCloseTo(1, 6);
  });
});

describe('canSee and flashSeen', () => {
  const clear = (): boolean => false;

  it('needs a point in view with a clear line to it', () => {
    const points: V3[] = [at(0, 50), at(5, 50)];
    expect(canSee([eye(40, 20, 100)], points, clear)).toBe(true);
    expect(canSee([eye(40, 20, 100)], points, () => true)).toBe(false);
    expect(canSee([eye(40, 20, 100)], points, (_a, b) => b === points[0])).toBe(true);
    expect(canSee([], points, clear)).toBe(false);
  });

  it('shows a muzzle flash to any eye, whatever its arc and range, up to FLASH_RANGE', () => {
    expect(flashSeen([eye(40, 20, 100)], [at(180, 800)], clear)).toBe(true);
    expect(flashSeen([eye(40, 20, 100)], [at(180, SPOTTING.FLASH_RANGE + 1)], clear)).toBe(false);
    expect(flashSeen([eye(40, 20, 100)], [at(0, 50)], () => true)).toBe(false);
    expect(flashSeen([], [at(0, 50)], clear)).toBe(false);
  });
});

describe('samplePoints', () => {
  it('spreads over the hull and reaches the turret roof', () => {
    const points = samplePoints(scoutPreset(), [0, 1, 0]);
    const ys = points.map((p) => p[1]);
    const zs = points.map((p) => p[2]);
    expect(Math.max(...ys)).toBeCloseTo(1.55, 2);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(3);
    expect(points.some((p) => p[0] > 0.6) && points.some((p) => p[0] < -0.6)).toBe(true);
    expect(points.length).toBeLessThanOrEqual(6);
  });
});

describe('concealment', () => {
  it('shortens an eye’s range by the factor, but not a muzzle flash’s', () => {
    const eyes = [eye(40, 20, 100)];
    expect(canSee(eyes, [at(0, 60)], () => false, 0.5)).toBe(false);
    expect(canSee(eyes, [at(0, 49)], () => false, 0.5)).toBe(true);
    expect(canSee(eyes, [at(0, 99)], () => false)).toBe(true);
    expect(flashSeen(eyes, [at(0, 800)], () => false)).toBe(true);
  });
});
