import { describe, it, expect } from 'vitest';
import { buildDesignMesh } from '../../src/render/tankMesh';
import { createWorld, SimTank, SimWorld } from '../../src/sim/world';
import { computeStats, validate } from '../../src/tank/design';
import { resnapParts } from '../../src/tank/mounting';
import { casematePreset, leePreset, scoutPreset, withParts } from '../../src/tank/presets';
import type { Design, V3 } from '../../src/tank/types';

const DT = 1 / 60;
const PRESETS: [string, () => Design][] = [
  ['scout', scoutPreset],
  ['casemate', casematePreset],
  ['lee', leePreset],
];

function run(w: SimWorld, secs: number, each?: (t: number) => void): void {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    each?.(i * DT);
    w.step(DT);
  }
}

async function settled(d: Design = scoutPreset(), pos: V3 = [0, 0.6, 0]): Promise<{ w: SimWorld; t: SimTank }> {
  const w = await createWorld();
  const t = w.spawnTank(d, pos, 'player');
  run(w, 3);
  return { w, t };
}

const upY = (t: SimTank): number => {
  const q = t.pose().quat;
  return 1 - 2 * (q[0] * q[0] + q[2] * q[2]);
};
const finite = (t: SimTank): boolean =>
  [...t.pose().pos, ...t.pose().quat, t.speed(), t.headingYaw(), t.fuel].every(Number.isFinite);

/** A plain box hull with a hull gun and the smallest internals. */
function boxDesign(halfLength: number, height: number): Design {
  const shape = [
    { z: halfLength, y: 0, w: 0.5 },
    { z: halfLength, y: height, w: 0.5 },
    { z: -halfLength, y: height, w: 0.5 },
    { z: -halfLength, y: 0, w: 0.5 },
  ];
  return withParts({
    version: 3,
    name: 'Box',
    hull: { shape, upper: null, armor: { front: 20, side: 15, rear: 15, top: 10 } },
    running: { wheelCount: 3, wheelRadius: 0.2, wheelStyle: 'large', sprocket: 'rear', trackWidth: 0.25, ends: { front: { z: 0, y: 0 }, rear: { z: 0, y: 0 } } },
    turrets: [],
    casemate: { gun: { type: 'cannon', caliber: 20, length: 20, mantlet: 20 }, y: 0.4 },
    internals: [
      { id: 'engine', kind: 'engine', pos: [0, 0.25, -halfLength + 0.25], axis: 'z', mount: 'hull', cylinders: 2, bore: 100, stroke: 80 },
      { id: 'fuel', kind: 'fuel', pos: [0, 0.65, -halfLength + 0.25], axis: 'z', mount: 'hull', length: 0.3, radius: 0.15 },
      { id: 'ammo', kind: 'ammo', pos: [0, 0.25, halfLength - 0.2], axis: 'z', mount: 'hull', rounds: 4 },
    ],
  });
}

describe('SimWorld', () => {
  it.each(PRESETS)('%s settles upright without drifting', async (_name, make) => {
    const { w, t } = await settled(make());
    const p0 = t.pose().pos;
    run(w, 3);
    const p = t.pose().pos;
    expect(finite(t)).toBe(true);
    expect(upY(t)).toBeGreaterThan(0.99);
    expect(Math.hypot(p[0], p[2])).toBeLessThan(0.2);
    expect(Math.hypot(p[0] - p0[0], p[2] - p0[2])).toBeLessThan(0.05);
    expect(Math.abs(t.speed())).toBeLessThan(0.05);
  });

  it.each(PRESETS)('%s reaches 80%% of top speed and never exceeds 105%%', async (name, make) => {
    const { w, t } = await settled(make(), [0, 0.6, -85]);
    const top = computeStats(t.design).topSpeed;
    let max = 0;
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 10, () => (max = Math.max(max, t.speed())));
    console.log(`${name}: topSpeed ${top.toFixed(2)} m/s, reached ${t.speed().toFixed(2)}, max ${max.toFixed(2)}`);
    expect(t.speed()).toBeGreaterThanOrEqual(top * 0.8);
    expect(max).toBeLessThanOrEqual(top * 1.05);
    expect(Math.abs(t.pose().pos[0])).toBeLessThan(1.5);
  });

  const interleaved = (): Design => {
    const d = leePreset();
    d.running.wheelStyle = 'interleaved';
    d.running.wheelCount = 8;
    return d;
  };
  const raised = (): Design => {
    const d = scoutPreset();
    for (const q of d.hull.shape) q.y += 0.5;
    for (const i of d.internals) i.pos[1] += 0.5;
    return resnapParts(d);
  };

  it.each([...PRESETS, ['interleaved', interleaved], ['raised hull', raised], ['box', () => boxDesign(2, 1)]] as const)(
    '%s rests with the drawn track bottom on the ground',
    async (_name, make) => {
      const d = make();
      expect(validate(d)).toEqual([]);
      // Spawned with the design origin where the tracks just touch.
      const bottom = Math.min(...d.hull.shape.map((q) => q.y)) - d.running.wheelRadius - 0.05;
      const { t } = await settled(d, [0, -bottom, 0]);
      const drawn = buildDesignMesh(d).wheels.filter((m) => m.name === 'roadWheel');
      const points = t.trackPoints();
      expect(points).toHaveLength(drawn.length);
      points.forEach((q, i) => {
        // Interleaved wheels are drawn in two layers about the track centre.
        if (d.running.wheelStyle !== 'interleaved') expect(q[0]).toBeCloseTo(drawn[i].position.x, 6);
        expect(q[1]).toBeCloseTo(drawn[i].position.y - d.running.wheelRadius - 0.05, 6);
        expect(q[2]).toBeCloseTo(drawn[i].position.z, 6);
        expect(Math.abs(t.toWorld(q)[1])).toBeLessThan(0.1);
      });
    },
  );

  it('reverses', async () => {
    const { w, t } = await settled();
    t.setInput({ throttle: -1, steer: 0 });
    run(w, 3);
    expect(t.pose().pos[2]).toBeLessThan(-2);
    expect(t.speed()).toBeLessThan(0);
  });

  it('a bigger engine is faster', async () => {
    const weak = scoutPreset();
    const e = weak.internals.find((i) => i.kind === 'engine')!;
    if (e.kind === 'engine') e.bore = 80;
    expect(validate(weak)).toEqual([]);
    const a = await settled(weak);
    const b = await settled();
    for (const { w, t } of [a, b]) {
      t.setInput({ throttle: 1, steer: 0 });
      run(w, 4);
    }
    expect(b.t.speed()).toBeGreaterThan(a.t.speed() + 0.5);
  });

  it.each(PRESETS)('%s turns on the spot, positive steer decreasing heading', async (_name, make) => {
    const { w, t } = await settled(make());
    t.setInput({ throttle: 0, steer: 1 });
    run(w, 1);
    expect(t.headingYaw()).toBeLessThan(-0.3);
    const before = t.headingYaw();
    run(w, 0.5);
    const rate = (before - t.headingYaw()) / 0.5;
    console.log(`${_name}: pivot ${rate.toFixed(2)} rad/s`);
    expect(rate).toBeGreaterThan(0.5);
    expect(rate).toBeLessThan(2.5);
    expect(finite(t)).toBe(true);
  });

  it('a broken track pulls the tank to that side (left is +x)', async () => {
    for (const [side, sign] of [['leftTrack', 1], ['rightTrack', -1]] as const) {
      const { w, t } = await settled();
      expect(t.mobility).toEqual({ engine: true, leftTrack: true, rightTrack: true });
      t.mobility[side] = false;
      t.setInput({ throttle: 1, steer: 0 });
      run(w, 1.5);
      expect(t.headingYaw() * sign).toBeGreaterThan(0.3);
      expect(finite(t)).toBe(true);
    }
  });

  it('a dead engine does not drive or burn fuel', async () => {
    const { w, t } = await settled();
    const fuel = t.fuel;
    t.mobility.engine = false;
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 2);
    expect(Math.abs(t.speed())).toBeLessThan(0.1);
    expect(t.fuel).toBe(fuel);
  });

  it('burns fuel with input only', async () => {
    const { w, t } = await settled();
    const full = computeStats(t.design).fuel;
    expect(t.fuel).toBeCloseTo(full, 6);
    t.setInput({ throttle: 0.5, steer: 0 });
    run(w, 2);
    const half = full - t.fuel;
    expect(half).toBeGreaterThan(0);
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 2);
    expect(full - t.fuel - half).toBeCloseTo(2 * half, 6);
  });

  it('stops when out of fuel', async () => {
    const { w, t } = await settled();
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 3);
    expect(t.speed()).toBeGreaterThan(3);
    t.fuel = 0.01;
    run(w, 30);
    expect(t.fuel).toBe(0);
    expect(Math.abs(t.speed())).toBeLessThan(0.1);
  });

  it('has the design mass and a centre of mass between ground and deck', async () => {
    const { w, t } = await settled(leePreset());
    w.step(DT);
    const mass = computeStats(t.design).mass;
    expect(t.mass()).toBeCloseTo(mass, 6);
    expect(w.rapier.bodies.getAll().find((b) => b.isDynamic())!.mass() / mass).toBeCloseTo(1, 4);
    const com = t.toLocal(t.centerOfMass());
    expect(Math.abs(com[0])).toBeLessThan(0.05);
    expect(com[1]).toBeGreaterThan(0);
    expect(com[1]).toBeLessThan(1.4);
  });

  it('thicker turret armor raises the centre of mass', async () => {
    const heavy = scoutPreset();
    heavy.turrets[0].armor = { front: 150, side: 150, rear: 150, top: 100 };
    const a = await settled();
    const b = await settled(heavy);
    expect(b.t.toLocal(b.t.centerOfMass())[1]).toBeGreaterThan(a.t.toLocal(a.t.centerOfMass())[1] + 0.1);
  });

  it('toWorld and toLocal are inverses', async () => {
    const { t } = await settled();
    t.setPose([3, 2, -4], [0, Math.sin(0.5), 0, Math.cos(0.5)]);
    expect(t.headingYaw()).toBeCloseTo(1, 5);
    const back = t.toLocal(t.toWorld([1, 2, 3]));
    back.forEach((v, i) => expect(v).toBeCloseTo(i + 1, 5));
  });

  it('rights an upside-down tank', async () => {
    const w = await createWorld();
    const t = w.spawnTank(scoutPreset(), [0, 3, 0], 'player');
    t.setPose([0, 3, 0], [1, 0, 0, 0]);
    run(w, 6);
    expect(upY(t)).toBeGreaterThan(0.9);
    expect(finite(t)).toBe(true);
  });

  it('drives up a ramp, and lists the obstacle', async () => {
    const w = await createWorld();
    w.addStaticBox([0, 0, 10], [3, 0.2, 4], 0, 0.2);
    expect(w.obstacles).toEqual([{ center: [0, 0, 10], half: [3, 0.2, 4], yaw: 0, pitch: 0.2 }]);
    const t = w.spawnTank(scoutPreset(), [0, 0.6, 0], 'player');
    run(w, 1);
    let highest = 0;
    t.setInput({ throttle: 1, steer: 0 });
    run(w, 3, () => (highest = Math.max(highest, t.pose().pos[1])));
    expect(highest).toBeGreaterThan(1);
  });

  it('spawns and removes several tanks', async () => {
    const w = await createWorld();
    const a = w.spawnTank(scoutPreset(), [-5, 0.6, 0], 'player');
    const b = w.spawnTank(leePreset(), [5, 0.6, 0], 'enemy');
    expect(a.uid).not.toBe(b.uid);
    expect(b.team).toBe('enemy');
    w.removeTank(b);
    w.removeTank(b);
    expect(w.tanks).toEqual([a]);
  });

  it('refuses a hull that is not a solid', async () => {
    const w = await createWorld();
    const d = scoutPreset();
    d.hull.shape = d.hull.shape.slice(0, 3);
    expect(() => w.spawnTank(d, [0, 1, 0], 'player')).toThrow(/hull/i);
    expect(w.tanks).toEqual([]);
  });

  it.each(PRESETS)('%s stays finite through 20 s of random input', async (_name, make) => {
    const { w, t } = await settled(make());
    let seed = 7;
    const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
    let ok = true;
    run(w, 20, (s) => {
      if (Math.round(s / DT) % 30 === 0) t.setInput({ throttle: rng(), steer: rng() });
      ok &&= finite(t);
    });
    t.setInput({ throttle: NaN, steer: Infinity });
    run(w, 1);
    expect(ok && finite(t)).toBe(true);
  });

  it.each([
    ['long narrow', 4, 0.9],
    ['short tall', 0.7, 2],
  ] as const)('a %s hull stays finite and upright', async (_name, halfLength, height) => {
    const d = boxDesign(halfLength, height);
    expect(validate(d)).toEqual([]);
    const { w, t } = await settled(d);
    expect(upY(t)).toBeGreaterThan(0.95);
    let ok = true;
    run(w, 10, (s) => {
      t.setInput({ throttle: 1, steer: Math.sin(s * 2) });
      ok &&= finite(t);
    });
    expect(ok).toBe(true);
  });
});

describe('tank-on-tank collisions', () => {
  const faceEachOther = async (a: () => Design, b: () => Design): Promise<{ w: SimWorld; p: SimTank; q: SimTank }> => {
    const w = await createWorld();
    const p = w.spawnTank(a(), [0, 0.6, -6], 'player');
    const q = w.spawnTank(b(), [0, 0.6, 6], 'enemy');
    q.setPose([0, 0.6, 6], [0, 1, 0, 0]); // yaw pi: faces -z
    run(w, 2);
    return { w, p, q };
  };

  it.each([
    ['scout vs scout', scoutPreset, scoutPreset],
    ['lee vs scout', leePreset, scoutPreset],
    ['casemate vs lee', casematePreset, leePreset],
  ] as [string, () => Design, () => Design][])('%s: driving head-on does not launch or flip either tank', async (_n, a, b) => {
    const { w, p, q } = await faceEachOther(a, b);
    const base = [p.pose().pos[1], q.pose().pos[1]];
    let lift = 0;
    let minUp = 1;
    p.setInput({ throttle: 1, steer: 0 });
    q.setInput({ throttle: 1, steer: 0 });
    run(w, 14, () => {
      lift = Math.max(lift, p.pose().pos[1] - base[0], q.pose().pos[1] - base[1]);
      minUp = Math.min(minUp, upY(p), upY(q));
    });
    expect(finite(p) && finite(q)).toBe(true);
    expect(lift).toBeLessThan(0.5);
    expect(minUp).toBeGreaterThan(0.8);
    // They really met: neither drove through the other.
    expect(q.pose().pos[2] - p.pose().pos[2]).toBeGreaterThan(3);
  });
});
