import { describe, expect, it } from 'vitest';
import type { V3 } from '../../src/tank/types';
import { lookKeeping, magnification, particleBoost, rayThrough, Zoom, ZOOM } from '../../src/ui/zoom';

const close = (a: V3, b: V3): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
const ASPECT = 16 / 9;

describe('rayThrough and lookKeeping', () => {
  it('looks straight along the view through the middle of the screen, with +x on the right', () => {
    close(rayThrough({ yaw: 0, pitch: 0 }, 1, ASPECT, 0, 0), [0, 0, 1]);
    expect(rayThrough({ yaw: 0, pitch: 0 }, 1, ASPECT, 0.5, 0)[0]).toBeLessThan(0); // heading +z, so right is -x
    expect(rayThrough({ yaw: 0, pitch: 0 }, 1, ASPECT, 0, 0.5)[1]).toBeGreaterThan(0);
  });

  it('turns the camera so that a direction stays under the same screen point at another fov', () => {
    const dir = rayThrough({ yaw: 0.7, pitch: -0.2 }, 1.05, ASPECT, 0.6, 0.3);
    const look = lookKeeping(dir, 0.2, ASPECT, 0.6, 0.3);
    close(rayThrough(look, 0.2, ASPECT, 0.6, 0.3), dir);
  });
});

describe('Zoom', () => {
  const chase = { yaw: 0.3, pitch: -0.15 };
  const mouse = { x: 0.4, y: 0.2 };
  const settle = (z: Zoom, held: boolean, secs = 2): void => {
    for (let t = 0; t < secs; t += 0.05) z.update(0.05, held, mouse.x, mouse.y, chase, ASPECT);
  };

  it('starts off: the chase view with its own field of view', () => {
    const z = new Zoom();
    settle(z, false);
    expect(z.level).toBe(1);
    expect(z.fov).toBeCloseTo((ZOOM.FOV * Math.PI) / 180);
    expect(z.look(chase)).toEqual(chase);
  });

  it('holding the key narrows the view about the cursor, and letting go restores it', () => {
    const z = new Zoom();
    const under = rayThrough(chase, z.fov, ASPECT, mouse.x, mouse.y);
    settle(z, true);
    expect(z.level).toBeCloseTo(ZOOM.HELD);
    expect(Math.tan(z.fov / 2)).toBeCloseTo(Math.tan((ZOOM.FOV * Math.PI) / 360) / ZOOM.HELD);
    close(rayThrough(z.look(chase), z.fov, ASPECT, mouse.x, mouse.y), under);
    settle(z, false);
    expect(z.level).toBe(1);
    expect(z.look(chase)).toEqual(chase);
  });

  it('steps with the wheel, within 1 and MAX', () => {
    const z = new Zoom();
    z.wheel(-1);
    settle(z, false);
    expect(z.level).toBeGreaterThan(1.2);
    for (let i = 0; i < 40; i++) z.wheel(-1);
    settle(z, false);
    expect(z.level).toBeCloseTo(ZOOM.MAX);
    for (let i = 0; i < 40; i++) z.wheel(1);
    settle(z, false);
    expect(z.level).toBe(1);
  });

  it('pans while the cursor is at the edge of a zoomed view', () => {
    const z = new Zoom();
    for (let t = 0; t < 2; t += 0.05) z.update(0.05, true, 0, 0, chase, ASPECT);
    const before = z.look(chase).yaw;
    z.update(0.1, true, 0.98, 0, chase, ASPECT);
    expect(z.look(chase).yaw).toBeLessThan(before); // to the right
    const middle = z.look(chase).yaw;
    z.update(0.1, true, 0.5, 0, chase, ASPECT);
    expect(z.look(chase).yaw).toBeCloseTo(middle);
  });
});

describe('Zoom.reset', () => {
  it('drops back to the unzoomed chase view at once', () => {
    const zoom = new Zoom();
    zoom.wheel(-100);
    for (let i = 0; i < 100; i++) zoom.update(1 / 60, false, 0.5, 0.5, { yaw: 0, pitch: 0 }, ASPECT);
    expect(zoom.level).toBeGreaterThan(1);
    zoom.reset();
    expect(zoom.level).toBe(1);
    expect(zoom.look({ yaw: 0.2, pitch: 0.1 })).toEqual({ yaw: 0.2, pitch: 0.1 });
    zoom.update(1 / 60, false, 0, 0, { yaw: 0, pitch: 0 }, ASPECT);
    expect(zoom.level).toBe(1);
  });
});

describe('Zoom.max', () => {
  it('limits both the zoom key and the wheel', () => {
    const zoom = new Zoom();
    zoom.max = 2;
    const run = (held: boolean): void => {
      for (let i = 0; i < 100; i++) zoom.update(1 / 60, held, 0, 0, { yaw: 0, pitch: 0 }, ASPECT);
    };
    run(true);
    expect(zoom.level).toBe(2);
    for (let i = 0; i < 10; i++) zoom.wheel(-100);
    run(false);
    expect(zoom.level).toBe(2);
    // The dial stopped at the limit, so one notch back already shows.
    zoom.wheel(100);
    run(false);
    expect(zoom.level).toBeCloseTo(2 / ZOOM.WHEEL_STEP, 6);
  });
});

describe('Zoom.held', () => {
  it('is where the zoom key jumps to', () => {
    const zoom = new Zoom();
    zoom.max = 6;
    zoom.held = 4;
    for (let i = 0; i < 100; i++) zoom.update(1 / 60, true, 0, 0, { yaw: 0, pitch: 0 }, ASPECT);
    expect(zoom.level).toBe(4);
  });
});

describe('particleBoost', () => {
  const chase = (ZOOM.FOV * Math.PI) / 180;
  const at = (power: number): number => 2 * Math.atan(Math.tan(chase / 2) / power);

  it('knows the magnification of a field of view', () => {
    expect(magnification(at(24))).toBeCloseTo(24, 9);
  });

  it('draws hits far off bigger than life only as far as they need it to be seen', () => {
    expect(particleBoost(50, chase)).toBe(1);
    expect(particleBoost(400, chase)).toBe(3.5);
    expect(particleBoost(400, at(2))).toBeCloseTo(400 / 180, 9);
    expect(particleBoost(400, at(16))).toBe(1);
  });
});
