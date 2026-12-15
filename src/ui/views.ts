// The crew views of the fight screen: which part each key looks through, its camera and the window
// its screen mask leaves open. Pure maths, no Three. Looks are as in zoom.ts: yaw is positive toward
// +x (left of a tank facing +z), pitch positive up.
import { firstTurretId, turretSlot, turretsOf } from '../tank/turrets';
import { obstruction } from '../tank/obstruction';
import { partSpec, partView, type View } from '../tank/optics';
import { partLabel } from '../tank/partHit';
import type { Eye } from '../tank/spotting';
import type { Cover, Design, Part, V3 } from '../tank/types';
import { lookKeeping, magnification, rayThrough, ZOOM, type Look } from './zoom';

export type ViewName = 'chase' | 'driver' | 'commander' | 'gunner';

export interface ViewChoice {
  name: ViewName;
  /** Which gun sight the gunner looks through: an index into the sights, the turret's first. */
  sight: number;
}

export const CREW = {
  /** Vertical field of view (degrees) of an unmagnified viewport or cupola. */
  FOV: 50,
  /** How far the crew can lean in with the zoom controls. */
  ZOOM: 2,
  /** Radius of a gun sight's picture, in half screen heights. */
  SIGHT_FILL: 0.88,
  /** A window never takes up more of the screen than this, so that its frame shows. */
  MAX_WIDTH: 0.9,
  MAX_HEIGHT: 0.86,
  /** The view pans while the cursor is beyond this part of the way to the window's edge. */
  EDGE: 0.75,
  /** Panning speed at the edge, in half-windows per second. */
  PAN_RATE: 2,
  /** A gun stays within this part of its sight's half window of the middle of the view. */
  GUN_LEASH: 0.8,
} as const;

const KEYS: Record<string, ViewName> = { Digit1: 'chase', Digit2: 'driver', Digit3: 'commander', Digit4: 'gunner' };

/** The gun sights, the turret's first. */
const sightsOf = (d: Design): Part[] =>
  [turretSlot(firstTurretId(d)), 'casemate'].flatMap((gun) => d.parts.filter((p) => p.kind === 'sight' && p.gun === gun));

/** The view after a key press; `current` itself for keys that do not choose one. */
export function chooseView(current: ViewChoice, code: string, d: Design): ViewChoice {
  const name = KEYS[code];
  if (!name) return current;
  if (name !== 'gunner') return { name, sight: 0 };
  // Pressing 4 again moves on to the next sight.
  const sight = current.name === 'gunner' ? (current.sight + 1) % Math.max(1, sightsOf(d).length) : 0;
  return { name, sight };
}

export type StationStatus = 'ok' | 'closed' | 'destroyed' | 'missing';

export interface Station {
  status: StationStatus;
  part: Part | null;
  view: View | null;
  /** e.g. "Driver: Opening visor". */
  title: string;
  /** Why there is nothing to see; empty when there is. */
  message: string;
  /** Share of the view that foliage and nets cover (obstruction.ts), 0 when clear. */
  loss: number;
}

/** The part a crew position looks through now; `cover` is the foliage and nets still on the tank. */
export function station(d: Design, parts: Readonly<Record<string, number>>, open: boolean, choice: ViewChoice, cover?: Cover): Station {
  const [position, fitting, part] =
    choice.name === 'driver'
      ? ['Driver', 'driver viewport', d.parts.find((p) => p.kind === 'driver')]
      : choice.name === 'commander'
        ? ['Commander', 'cupola', d.parts.find((p) => p.kind === 'cupola')]
        : ['Gunner', 'gun sight', sightsOf(d)[choice.sight]];
  if (!part) return { status: 'missing', part: null, view: null, title: position, message: `Nothing to see: no ${fitting} is fitted.`, loss: 0 };
  const name = partSpec(part).name;
  const gun = part.kind === 'sight' && turretsOf(d)[0] && d.casemate ? `, ${partLabel(d, part).toLowerCase()}` : '';
  const view = partView(part, open);
  const loss = cover ? obstruction(part, cover) : 0;
  const obstructed = loss > 0 ? ` (${Math.round(loss * 100)}% obstructed)` : '';
  const base = { part, view, loss, title: `${position}: ${name}${gun}${obstructed}` };
  if (!(parts[part.id] > 0)) return { ...base, status: 'destroyed', message: `${name} destroyed.` };
  if (!(view.range > 0)) return { ...base, status: 'closed', message: 'Nothing to see: the hatch is shut. Press H to open it.' };
  return { ...base, status: 'ok', message: '' };
}

export type MaskKind =
  | 'slit'
  | 'visor-open'
  | 'block'
  | 'periscope'
  | 'cupola-slits'
  | 'cupola-periscopes'
  | 'head-out'
  | 'telescopic'
  | 'iron'
  | 'sight-periscope'
  | 'rangefinder'
  | 'sight-armored'
  | 'sight-armored-open';

/** What frames the view through a part. */
export function maskKind(p: Part, open: boolean): MaskKind {
  if (p.kind === 'driver') {
    if (p.type === 'visor') return open ? 'visor-open' : 'slit';
    return p.type;
  }
  if (p.kind === 'cupola') {
    if (p.type === 'ring' || open) return 'head-out';
    return p.type === 'periscope' ? 'cupola-periscopes' : 'cupola-slits';
  }
  if (p.type === 'periscope') return 'sight-periscope';
  if (p.type === 'armored') return open ? 'sight-armored-open' : 'sight-armored';
  return p.type;
}

/** The telescopic sight zooms far past its own magnification. Both are in all, over the chase view. */
export const SCOPE = {
  MAX: 24,
  /** Where the zoom key jumps to: short of the most, to keep some of the surroundings in sight. */
  HELD: 16,
} as const;

const isTelescope = (p: Part): boolean => p.kind === 'sight' && p.type === 'telescopic';

/** Tangent of half the vertical field of view at a part, not leaning in. */
function halfTan(p: Part, view: View): number {
  // A sight magnifies so that its arc fills its picture.
  return p.kind === 'sight' ? Math.tan(view.azimuth / 2) / CREW.SIGHT_FILL : Math.tan((CREW.FOV * Math.PI) / 360);
}

/** How far the zoom controls go at a part, as a multiple of its unzoomed view, and where the zoom key jumps. */
export function zoomLimits(p: Part, view: View): { max: number; held: number } {
  if (!isTelescope(p)) return { max: CREW.ZOOM, held: ZOOM.HELD };
  const own = magnification(2 * Math.atan(halfTan(p, view)));
  return { max: Math.max(1, SCOPE.MAX / own), held: Math.max(1, SCOPE.HELD / own) };
}

/** Vertical field of view (radians) of the camera at a part, leaning in by `zoom`. */
export function crewFov(p: Part, view: View, zoom: number): number {
  return 2 * Math.atan(halfTan(p, view) / Math.min(Math.max(zoom, 1), zoomLimits(p, view).max));
}

/**
 * A sight's look after its field of view changes from `from` to `to`, keeping what is under the cursor at
 * (x, y) there, so that zooming does not move the aim. A cursor outside the lens counts as at its edge.
 */
export function zoomAbout(look: Look, from: number, to: number, aspect: number, x: number, y: number): Look {
  const r = Math.hypot(x * aspect, y);
  const k = r > 0 ? Math.min(1, (CREW.SIGHT_FILL * CREW.GUN_LEASH) / r) : 1;
  return lookKeeping(rayThrough(look, from, aspect, x * k, y * k), to, aspect, x * k, y * k);
}

/** What the mask leaves open, centred, as half extents in screen coordinates (1: to the screen edge). */
export interface ViewWindow {
  /** A circle's radius is halfH. */
  shape: 'rect' | 'circle' | 'full';
  halfW: number;
  halfH: number;
}

export function viewWindow(p: Part, open: boolean, view: View, fov: number, aspect: number): ViewWindow {
  const mask = maskKind(p, open);
  if (mask === 'head-out' || mask === 'iron') return { shape: 'full', halfW: 1, halfH: 1 };
  // A telescope's picture stays the size it is while the view in it is magnified; elsewhere the crew leans in.
  const t = isTelescope(p) ? halfTan(p, view) : Math.tan(fov / 2);
  const span = (angle: number): number => (angle < Math.PI - 1e-6 ? Math.tan(angle / 2) / t : Infinity);
  if (p.kind === 'sight') {
    if (mask !== 'sight-periscope') return { shape: 'circle', halfW: span(view.azimuth) / aspect, halfH: span(view.azimuth) };
    return { shape: 'rect', halfW: span(view.azimuth) / aspect, halfH: span(view.elevation) };
  }
  return {
    shape: 'rect',
    halfW: Math.min(CREW.MAX_WIDTH, span(view.azimuth) / aspect),
    halfH: Math.min(CREW.MAX_HEIGHT, span(view.elevation)),
  };
}

/** The window with `loss` of it closed in by what hangs in front of the part; a view without a frame stays. */
export function narrowed(w: ViewWindow, loss: number): ViewWindow {
  if (!(loss > 0) || w.shape === 'full') return w;
  return { shape: w.shape, halfW: w.halfW * (1 - loss), halfH: w.halfH * (1 - loss) };
}

/** Half angles (across, up) of the part of the window that is on the screen. */
function windowAngles(w: ViewWindow, fov: number, aspect: number): [number, number] {
  const t = Math.tan(fov / 2);
  return [Math.atan(Math.min(1, w.halfW) * t * aspect), Math.atan(Math.min(1, w.halfH) * t)];
}

/** How far the look may turn from a viewport's or cupola's facing with the window still inside its arc. */
export function panLimits(view: View, w: ViewWindow, fov: number, aspect: number): Look {
  const [across, up] = windowAngles(w, fov, aspect);
  return {
    yaw: view.azimuth >= 2 * Math.PI - 1e-6 ? Infinity : Math.max(0, view.azimuth / 2 - across),
    pitch: Math.max(0, view.elevation / 2 - up),
  };
}

/** How far a sight's view may be from its gun. */
export function sightLimits(w: ViewWindow, fov: number, aspect: number): Look {
  const [across, up] = windowAngles(w, fov, aspect);
  return { yaw: across * CREW.GUN_LEASH, pitch: up * CREW.GUN_LEASH };
}

/** 0 inside the middle of a window, rising to 1 at its edge; `v` is the distance from the middle in half windows. */
const push = (v: number): number => Math.max(0, Math.min(1, (v - CREW.EDGE) / (1 - CREW.EDGE)));

/** The look after dt with the cursor at (x, y), both -1..1: it turns while the cursor is near the window's edge. */
export function pan(look: Look, x: number, y: number, w: ViewWindow, aspect: number, fov: number, dt: number): Look {
  const [across, up] = windowAngles(w, fov, aspect);
  let dx: number;
  let dy: number;
  if (w.shape === 'circle') {
    const r = Math.hypot(x * aspect, y);
    const k = r > 0 ? push(r / Math.min(1, w.halfH)) / r : 0;
    dx = x * aspect * k;
    dy = y * k;
  } else {
    dx = Math.sign(x) * push(Math.abs(x) / Math.min(1, w.halfW));
    dy = Math.sign(y) * push(Math.abs(y) / Math.min(1, w.halfH));
  }
  if (!dx && !dy) return look;
  return { yaw: look.yaw - dx * across * CREW.PAN_RATE * dt, pitch: look.pitch + dy * up * CREW.PAN_RATE * dt };
}

const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/** `look` brought within the limits of `centre`. */
export function keepNear(look: Look, centre: Look, limits: Look): Look {
  const off = Math.atan2(Math.sin(look.yaw - centre.yaw), Math.cos(look.yaw - centre.yaw));
  return { yaw: centre.yaw + clamp(off, limits.yaw), pitch: centre.pitch + clamp(look.pitch - centre.pitch, limits.pitch) };
}

export function lookDir(l: Look): V3 {
  return [Math.sin(l.yaw) * Math.cos(l.pitch), Math.sin(l.pitch), Math.cos(l.yaw) * Math.cos(l.pitch)];
}

export function lookOf(dir: V3): Look {
  return { yaw: Math.atan2(dir[0], dir[2]), pitch: Math.asin(clamp(dir[1] / (Math.hypot(...dir) || 1), 1)) };
}

const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mix = (a: V3, i: number, b: V3, j: number): V3 => [a[0] * i + b[0] * j, a[1] * i + b[1] * j, a[2] * i + b[2] * j];

/** The camera at a part: at the eye, looking along its facing turned by `offset` in the tank's frame. */
export function crewCamera(eye: Eye, offset: Look): { pos: V3; forward: V3; up: V3 } {
  const f = unit(eye.forward);
  const u = unit(eye.up);
  const right = unit([f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]]);
  const level = mix(f, Math.cos(offset.yaw), right, -Math.sin(offset.yaw));
  const [c, s] = [Math.cos(offset.pitch), Math.sin(offset.pitch)];
  return { pos: eye.pos, forward: mix(level, c, u, s), up: mix(u, c, level, -s) };
}

/**
 * Screen x (-1..1) of the pillars between `count` slits round a cupola, the first slit looking ahead,
 * with the commander turned by `yaw`.
 */
export function mullions(yaw: number, fov: number, aspect: number, count: number): number[] {
  const t = Math.tan(fov / 2) * aspect;
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const angle = ((k + 0.5) / count) * 2 * Math.PI - yaw;
    if (Math.cos(angle) <= 0.1) continue;
    const x = -Math.tan(angle) / t;
    if (Math.abs(x) <= 1.2) out.push(x);
  }
  return out.sort((a, b) => a - b);
}
