import { describe, expect, it } from 'vitest';
import { partView } from '../../src/tank/optics';
import { leePreset, scoutPreset } from '../../src/tank/presets';
import type { Eye } from '../../src/tank/spotting';
import type { Design, Part, PartKind, V3 } from '../../src/tank/types';
import {
  chooseView,
  crewCamera,
  crewFov,
  CREW,
  lookDir,
  lookOf,
  keepNear,
  maskKind,
  mullions,
  pan,
  panLimits,
  sightLimits,
  station,
  viewWindow,
  zoomAbout,
  zoomLimits,
  SCOPE,
  type ViewChoice,
} from '../../src/ui/views';
import { magnification, rayThrough } from '../../src/ui/zoom';

const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;
const ASPECT = 16 / 9;
const close = (a: V3, b: V3): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));
const chase: ViewChoice = { name: 'chase', sight: 0 };
const hp = (d: Design): Record<string, number> => Object.fromEntries(d.parts.map((p) => [p.id, 100]));
const of = (d: Design, kind: PartKind): Part => d.parts.find((p) => p.kind === kind)!;
const typed = (kind: PartKind, type: string, d = scoutPreset()): { d: Design; p: Part } => {
  const p = of(d, kind);
  (p as { type: string }).type = type;
  return { d, p };
};

describe('chooseView', () => {
  it('maps keys 1 to 4 to the chase, driver, commander and gunner views', () => {
    const d = scoutPreset();
    expect(['Digit1', 'Digit2', 'Digit3', 'Digit4'].map((k) => chooseView(chase, k, d).name)).toEqual([
      'chase',
      'driver',
      'commander',
      'gunner',
    ]);
  });

  it('leaves the view alone for other keys', () => {
    const view: ViewChoice = { name: 'driver', sight: 0 };
    expect(chooseView(view, 'KeyW', scoutPreset())).toBe(view);
  });

  it('cycles from the turret sight to the hull sight and back when 4 is pressed again', () => {
    const lee = leePreset();
    const first = chooseView(chase, 'Digit4', lee);
    expect(station(lee, hp(lee), false, first).part).toMatchObject({ kind: 'sight', gun: 'turret' });
    const second = chooseView(first, 'Digit4', lee);
    expect(station(lee, hp(lee), false, second).part).toMatchObject({ kind: 'sight', gun: 'casemate' });
    expect(chooseView(second, 'Digit4', lee)).toEqual(first);
    // From another view 4 starts at the turret sight again.
    expect(chooseView(chooseView(second, 'Digit2', lee), 'Digit4', lee)).toEqual(first);
  });

  it('stays on the only sight of a tank with one', () => {
    const d = scoutPreset();
    const first = chooseView(chase, 'Digit4', d);
    expect(chooseView(first, 'Digit4', d)).toEqual(first);
  });
});

describe('station', () => {
  it('finds the part a crew member looks through, with its view', () => {
    const d = scoutPreset();
    const s = station(d, hp(d), false, { name: 'driver', sight: 0 });
    expect(s.status).toBe('ok');
    expect(s.part).toBe(of(d, 'driver'));
    expect(s.view).toEqual(partView(of(d, 'driver'), false));
    expect(s.title).toContain('Opening visor');
    expect(s.message).toBe('');
  });

  it('says there is nothing to see through a closed flat hatch, and how to open it', () => {
    const { d } = typed('cupola', 'hatch');
    const s = station(d, hp(d), false, { name: 'commander', sight: 0 });
    expect(s.status).toBe('closed');
    expect(s.message).toMatch(/nothing to see.*H/i);
    expect(station(d, hp(d), true, { name: 'commander', sight: 0 }).status).toBe('ok');
  });

  it('reports a part that is not fitted', () => {
    const d = scoutPreset();
    d.parts = d.parts.filter((p) => p.kind === 'driver');
    expect(station(d, hp(d), false, { name: 'commander', sight: 0 })).toMatchObject({ status: 'missing', part: null });
    expect(station(d, hp(d), false, { name: 'commander', sight: 0 }).message).toMatch(/nothing to see.*cupola/i);
    expect(station(d, hp(d), false, { name: 'gunner', sight: 0 }).message).toMatch(/nothing to see.*sight/i);
  });

  it('reports a destroyed part', () => {
    const d = scoutPreset();
    const parts = hp(d);
    parts[of(d, 'driver').id] = 0;
    const s = station(d, parts, false, { name: 'driver', sight: 0 });
    expect(s.status).toBe('destroyed');
    expect(s.message).toMatch(/destroyed/i);
  });
});

describe('maskKind', () => {
  const mask = (kind: PartKind, type: string, open = false): string => maskKind(typed(kind, type).p, open);
  it('gives every part its own screen mask', () => {
    expect(mask('driver', 'slit')).toBe('slit');
    expect(mask('driver', 'visor')).toBe('slit');
    expect(mask('driver', 'visor', true)).toBe('visor-open');
    expect(mask('driver', 'periscope')).toBe('periscope');
    expect(mask('driver', 'block')).toBe('block');
    expect(mask('cupola', 'slit')).toBe('cupola-slits');
    expect(mask('cupola', 'armored')).toBe('cupola-slits');
    expect(mask('cupola', 'periscope')).toBe('cupola-periscopes');
    expect(mask('cupola', 'slit', true)).toBe('head-out');
    expect(mask('cupola', 'ring')).toBe('head-out');
    expect(mask('sight', 'telescopic')).toBe('telescopic');
    expect(mask('sight', 'iron')).toBe('iron');
    expect(mask('sight', 'periscope')).toBe('sight-periscope');
    expect(mask('sight', 'rangefinder')).toBe('rangefinder');
    expect(mask('sight', 'armored')).toBe('sight-armored');
    expect(mask('sight', 'armored', true)).toBe('sight-armored-open');
  });
});

describe('crewFov and viewWindow', () => {
  const shown = (kind: PartKind, type: string, open = false, zoom = 1) => {
    const { p } = typed(kind, type);
    const view = partView(p, open);
    const fov = crewFov(p, view, zoom);
    return { p, view, fov, window: viewWindow(p, open, view, fov, ASPECT) };
  };

  it('magnifies a sight so that its arc fills a round window', () => {
    for (const type of ['telescopic', 'rangefinder']) {
      const { view, fov, window } = shown('sight', type);
      expect(window.shape).toBe('circle');
      // The window's radius spans half the sight's arc.
      expect(Math.tan(fov / 2) * window.halfH).toBeCloseTo(Math.tan(view.azimuth / 2), 6);
    }
    expect(shown('sight', 'rangefinder').fov).toBeLessThan(shown('sight', 'telescopic').fov);
    expect(shown('sight', 'telescopic').fov).toBeLessThan(shown('sight', 'iron').fov);
  });

  it('cuts a driver window to the arc of the part', () => {
    const slit = shown('driver', 'slit');
    const half = Math.tan(slit.fov / 2);
    expect(slit.window.shape).toBe('rect');
    expect(slit.window.halfW * half * ASPECT).toBeCloseTo(Math.tan(slit.view.azimuth / 2), 6);
    expect(slit.window.halfH * half).toBeCloseTo(Math.tan(slit.view.elevation / 2), 6);
  });

  it('shows more through an opened visor than a closed one', () => {
    const shut = shown('driver', 'visor').window;
    const open = shown('driver', 'visor', true).window;
    expect(open.halfW).toBeGreaterThan(shut.halfW * 1.5);
    expect(open.halfH).toBeGreaterThan(shut.halfH * 1.5);
    expect(open.halfW).toBeLessThan(1); // a frame still shows
  });

  it('leans in no further than the crew zoom limit', () => {
    const one = shown('driver', 'block');
    const two = shown('driver', 'block', false, CREW.ZOOM);
    const much = shown('driver', 'block', false, 8);
    expect(Math.tan(two.fov / 2)).toBeCloseTo(Math.tan(one.fov / 2) / CREW.ZOOM, 9);
    expect(much.fov).toBe(two.fov);
  });
});

describe('looking around', () => {
  const limitsFor = (kind: PartKind, type: string, open = false, zoom = 1) => {
    const { p } = typed(kind, type);
    const view = partView(p, open);
    const fov = crewFov(p, view, zoom);
    const window = viewWindow(p, open, view, fov, ASPECT);
    return { view, fov, window, limits: panLimits(view, window, fov, ASPECT) };
  };

  it('lets a cupola look all round', () => {
    expect(limitsFor('cupola', 'slit').limits.yaw).toBe(Infinity);
  });

  it('keeps the window of a narrow part inside its arc', () => {
    expect(limitsFor('driver', 'slit').limits.yaw).toBeCloseTo(0, 6);
    const lean = limitsFor('driver', 'periscope', false, 2);
    const seen = Math.atan(lean.window.halfW * Math.tan(lean.fov / 2) * ASPECT);
    expect(lean.limits.yaw).toBeGreaterThan(0);
    expect(lean.limits.yaw + seen).toBeCloseTo(lean.view.azimuth / 2, 6);
  });

  it('pans toward the side the cursor is pushed to, and only near the edge of the window', () => {
    const { window, fov } = limitsFor('cupola', 'slit');
    const still = pan({ yaw: 0, pitch: 0 }, 0.3, 0, window, ASPECT, fov, 0.1);
    expect(still).toEqual({ yaw: 0, pitch: 0 });
    const right = pan({ yaw: 0, pitch: 0 }, 1, 0, window, ASPECT, fov, 0.1);
    expect(right.yaw).toBeLessThan(0); // heading +z has -x, a negative yaw, on the right
    expect(right.pitch).toBeCloseTo(0);
    expect(pan({ yaw: 0, pitch: 0 }, -1, 0, window, ASPECT, fov, 0.1).yaw).toBeGreaterThan(0);
  });

  it('pans up and down in a round sight window', () => {
    const { window, fov } = limitsFor('sight', 'telescopic');
    const up = pan({ yaw: 0, pitch: 0 }, 0, 1, window, ASPECT, fov, 0.1);
    expect(up.pitch).toBeGreaterThan(0);
    expect(up.yaw).toBeCloseTo(0);
    expect(pan({ yaw: 0, pitch: 0 }, 0, 0.5, window, ASPECT, fov, 0.1)).toEqual({ yaw: 0, pitch: 0 });
  });

  it('holds a look within limits of a centre, across the turn-over at 180 degrees', () => {
    const kept = keepNear({ yaw: rad(-170), pitch: 0.5 }, { yaw: rad(175), pitch: 0 }, { yaw: rad(5), pitch: 0.1 });
    expect(Math.cos(kept.yaw - rad(180))).toBeCloseTo(1, 6);
    expect(kept.pitch).toBeCloseTo(0.1);
    const free = keepNear({ yaw: 2, pitch: 0 }, { yaw: 0, pitch: 0 }, { yaw: Infinity, pitch: 0 });
    expect(free.yaw).toBeCloseTo(2);
  });

  it('turns a direction into a look and back', () => {
    const d = lookDir({ yaw: 0.7, pitch: -0.3 });
    close(d, rayThrough({ yaw: 0.7, pitch: -0.3 }, 1, ASPECT, 0, 0));
    expect(lookOf(d).yaw).toBeCloseTo(0.7);
    expect(lookOf(d).pitch).toBeCloseTo(-0.3);
  });
});

describe('crewCamera', () => {
  const eye = (forward: V3, up: V3 = [0, 1, 0]): Eye => ({
    partId: 'e',
    pos: [3, 2, 1],
    forward,
    up,
    view: { azimuth: 1, elevation: 1, range: 1, magnification: 1 },
  });

  it('sits at the part and looks along its facing', () => {
    const c = crewCamera(eye([1, 0, 0]), { yaw: 0, pitch: 0 });
    expect(c.pos).toEqual([3, 2, 1]);
    close(c.forward, [1, 0, 0]);
    close(c.up, [0, 1, 0]);
  });

  it('turns left for a positive yaw and up for a positive pitch', () => {
    close(crewCamera(eye([0, 0, 1]), { yaw: rad(90), pitch: 0 }).forward, [1, 0, 0]);
    const up = crewCamera(eye([0, 0, 1]), { yaw: 0, pitch: rad(30) });
    close(up.forward, [0, Math.sin(rad(30)), Math.cos(rad(30))]);
    expect(up.up[1]).toBeGreaterThan(0.8);
  });

  it('turns about the up of a tank on a slope', () => {
    const tilted: V3 = [Math.sin(rad(20)), Math.cos(rad(20)), 0];
    const c = crewCamera(eye([0, 0, 1], tilted), { yaw: rad(90), pitch: 0 });
    expect(c.forward.reduce((s, v, i) => s + v * tilted[i], 0)).toBeCloseTo(0, 6);
    expect(deg(Math.asin(c.forward[1]))).toBeCloseTo(-20, 4);
    close(c.up, tilted);
  });
});

describe('mullions', () => {
  it('marks the pillars between the cupola slits, sliding across as the commander turns', () => {
    const fov = rad(50);
    const ahead = mullions(0, fov, ASPECT, 6);
    expect(ahead).toHaveLength(2); // 30 degrees either side
    expect(ahead[0]).toBeCloseTo(-ahead[1], 9);
    expect(Math.max(...ahead)).toBeCloseTo(Math.tan(rad(30)) / (Math.tan(fov / 2) * ASPECT), 9);
    // Turned left onto a pillar, it stands in the middle.
    expect(mullions(rad(30), fov, ASPECT, 6).some((x) => Math.abs(x) < 1e-9)).toBe(true);
  });
});

describe('telescopic sight zoom', () => {
  const scope = (power = 4) => {
    const { p } = typed('sight', 'telescopic');
    (p as Extract<Part, { kind: 'sight' }>).magnification = power;
    return { p, view: partView(p, false) };
  };

  it('starts at the sight\'s own magnification over the chase view', () => {
    const { p, view } = scope(4);
    // A 15 degree arc filling 0.88 of the screen height, against the chase view's 60 degrees.
    expect(magnification(crewFov(p, view, 1))).toBeCloseTo((Math.tan(rad(30)) * CREW.SIGHT_FILL) / Math.tan(rad(7.5)), 9);
  });

  it('zooms up to 24x in all, whatever the sight\'s own magnification', () => {
    for (const power of [2, 4, 8]) {
      const { p, view } = scope(power);
      const { max, held } = zoomLimits(p, view);
      expect(magnification(crewFov(p, view, max))).toBeCloseTo(SCOPE.MAX, 9);
      expect(magnification(crewFov(p, view, 1000))).toBeCloseTo(24, 9);
      expect(magnification(crewFov(p, view, held))).toBeCloseTo(16, 9);
    }
  });

  it('leaves every other view and sight at the crew zoom limit', () => {
    for (const [kind, type] of [
      ['driver', 'block'],
      ['cupola', 'slit'],
      ['sight', 'iron'],
      ['sight', 'periscope'],
      ['sight', 'rangefinder'],
      ['sight', 'armored'],
    ] as [PartKind, string][]) {
      const { p } = typed(kind, type);
      const view = partView(p, false);
      expect(zoomLimits(p, view).max).toBe(CREW.ZOOM);
      expect(crewFov(p, view, 1000)).toBeCloseTo(crewFov(p, view, CREW.ZOOM), 9);
    }
  });

  it('keeps the same round picture while the view in it is magnified', () => {
    const { p, view } = scope();
    const fov = crewFov(p, view, zoomLimits(p, view).max);
    const w = viewWindow(p, false, view, fov, ASPECT);
    expect(w.shape).toBe('circle');
    expect(w.halfH).toBeCloseTo(CREW.SIGHT_FILL, 9);
    expect(w.halfW).toBeCloseTo(CREW.SIGHT_FILL / ASPECT, 9);
  });

  it('pans and holds the gun in proportion to the magnification', () => {
    const { p, view } = scope();
    const at = (zoom: number) => {
      const fov = crewFov(p, view, zoom);
      const w = viewWindow(p, false, view, fov, ASPECT);
      return { turn: pan({ yaw: 0, pitch: 0 }, 0.6, 0, w, ASPECT, fov, 0.1).yaw, leash: sightLimits(w, fov, ASPECT).yaw };
    };
    const base = at(1);
    const max = at(zoomLimits(p, view).max);
    const ratio = magnification(crewFov(p, view, 1)) / 24;
    expect(base.turn).toBeLessThan(0);
    expect(max.turn / base.turn).toBeCloseTo(ratio, 2);
    expect(max.leash / base.leash).toBeCloseTo(ratio, 2);
  });

  it('keeps what is under the cursor there while it zooms', () => {
    const look = { yaw: 0.4, pitch: -0.05 };
    const next = zoomAbout(look, 0.3, 0.05, ASPECT, 0.2, -0.3);
    close(rayThrough(next, 0.05, ASPECT, 0.2, -0.3), rayThrough(look, 0.3, ASPECT, 0.2, -0.3));
  });

  it('zooms about the lens edge when the cursor is out on the black', () => {
    const look = { yaw: 0, pitch: 0 };
    const k = (CREW.SIGHT_FILL * CREW.GUN_LEASH) / (1 * ASPECT);
    expect(zoomAbout(look, 0.3, 0.05, ASPECT, 1, 0).yaw).toBeCloseTo(zoomAbout(look, 0.3, 0.05, ASPECT, k, 0).yaw, 9);
  });
});
