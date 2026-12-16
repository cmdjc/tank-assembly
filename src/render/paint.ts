// Tank paint. The pattern is worked out per pixel from the point's place on the tank, so it runs
// across plates without seams or stretching, costs no triangles or textures, and is the same every
// time for the same paint. The faces' own shade comes from vertex colours or the material colour,
// which a wreck darkens like any other.
import * as THREE from 'three';
import { defaultPaint } from '../tank/camo';
import type { Paint, PaintPattern } from '../tank/types';

const PATTERNS: Record<PaintPattern, number> = { solid: 0, stripes: 1, blotches: 2, splinter: 3, adaptive: 2 };

/** The colour an unpainted side plate has; every other shade on the model is relative to it. */
const TANK_GREEN = defaultPaint().colors[0];

/** An unpainted tank: it is drawn with its own colours, exactly as before there was paint. */
export const isPlain = (p: Paint): boolean => p.pattern === 'solid' && p.colors[0] === TANK_GREEN;

const light = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** How much lighter or darker than a side plate a surface of this (unpainted) colour is. */
export const shadeOf = (color: number): number => light(new THREE.Color(color)) / light(new THREE.Color(TANK_GREEN));
/** The base paint in the shade an unpainted surface of this colour has, for parts without a pattern. */
export const tintOf = (p: Paint, color: number): number => new THREE.Color(p.colors[0]).multiplyScalar(shadeOf(color)).getHex();

const FRAGMENT = /* glsl */ `
uniform vec3 paintColors[3];
uniform int paintCount;
uniform int paintPattern;
uniform float paintScale;
varying vec3 vPaintPos;

float paintHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float paintNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(paintHash(i), paintHash(i + vec3(1, 0, 0)), f.x), mix(paintHash(i + vec3(0, 1, 0)), paintHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(paintHash(i + vec3(0, 0, 1)), paintHash(i + vec3(1, 0, 1)), f.x), mix(paintHash(i + vec3(0, 1, 1)), paintHash(i + vec3(1)), f.x), f.y),
    f.z);
}
/** A step with its edge smoothed; 'w' is how much v changes over one pixel. */
float paintStep(float edge, float v, float w) {
  return smoothstep(edge - w, edge + w, v);
}

vec3 tankPaint(vec3 at) {
  vec3 base = paintColors[0];
  if (paintPattern == 0 || paintCount < 2) return base;
  vec3 q = at / paintScale;
  vec3 second = paintColors[1];
  vec3 third = paintCount > 2 ? paintColors[2] : base;
  if (paintPattern == 1) {
    // Wavy bands running diagonally on every side of the tank.
    float t = dot(q, normalize(vec3(0.6, 0.55, 1.0))) * 1.25
      + 0.6 * (paintNoise(q * 1.4) - 0.5) + 0.25 * (paintNoise(q * 3.7) - 0.5);
    float f = fract(t);
    // Measured on t: fract jumps back to 0 once a band, which would draw a seam there.
    float w = fwidth(t) * 0.7 + 1e-5;
    if (paintCount < 3) return mix(base, second, paintStep(0.58, f, w) * (1.0 - paintStep(0.96, f, w)));
    vec3 c = mix(base, second, paintStep(0.34, f, w) * (1.0 - paintStep(0.6, f, w)));
    return mix(c, third, paintStep(0.76, f, w) * (1.0 - paintStep(0.96, f, w)));
  }
  if (paintPattern == 2) {
    float a = 0.72 * paintNoise(q * 1.9) + 0.28 * paintNoise(q * 4.3);
    vec3 c = mix(base, second, paintStep(0.56, a, fwidth(a) * 0.7 + 1e-5));
    if (paintCount < 3) return c;
    float b = 0.72 * paintNoise(q * 2.1 + 17.3) + 0.28 * paintNoise(q * 4.7 + 5.1);
    return mix(c, third, paintStep(0.6, b, fwidth(b) * 0.7 + 1e-5));
  }
  // Splinters: the pieces cut out by four sets of slanting planes, each given one colour.
  vec3 cell = floor(vec3(
    dot(q, vec3(0.83, 0.39, 0.4)) * 1.6,
    dot(q, vec3(-0.42, 0.75, 0.51)) * 2.1 + 0.37,
    dot(q, vec3(0.18, -0.55, 0.81)) * 1.3 + 0.71));
  float cut = floor(dot(q, vec3(0.62, 0.62, -0.48)) * 1.5 + 0.19);
  float r = paintHash(cell + cut * 7.0 + 40.0);
  if (paintCount < 3) return r < 0.6 ? base : second;
  return r < 0.44 ? base : r < 0.73 ? second : third;
}
`;

/**
 * A standard material whose surface colour is the tank's paint. `offset` is where the mesh sits on
 * the tank (turret facing forward): the pattern is read at the vertex's place plus that.
 */
export class PaintMaterial extends THREE.MeshStandardMaterial {
  paint: Paint = defaultPaint();
  offset = new THREE.Vector3();

  constructor(paint?: Paint, offset?: THREE.Vector3) {
    super({ flatShading: true });
    if (paint) this.paint = structuredClone(paint);
    if (offset) this.offset.copy(offset);
  }

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
    const { colors, pattern, scale } = this.paint;
    Object.assign(shader.uniforms, {
      paintColors: { value: [0, 1, 2].map((i) => new THREE.Color(colors[i] ?? colors[0])) },
      paintCount: { value: colors.length },
      paintPattern: { value: PATTERNS[pattern] },
      paintScale: { value: scale },
      paintOffset: { value: this.offset.clone() },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 paintOffset;\nvarying vec3 vPaintPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaintPos = position + paintOffset;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= tankPaint(vPaintPos);');
  }

  /** All paints share one program; only their uniforms differ. */
  override customProgramCacheKey(): string {
    return 'tank-paint';
  }

  override copy(source: PaintMaterial): this {
    super.copy(source);
    this.paint = structuredClone(source.paint);
    this.offset.copy(source.offset);
    return this;
  }
}
