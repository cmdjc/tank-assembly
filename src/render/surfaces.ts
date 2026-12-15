import * as THREE from 'three';
import type { BattleScene } from '../rivalry';
import { mulberry32 } from '../tank/scenery';

// Pack periodic fractal noise, coarse grains, a fine relief map and a
// smooth weather field into one mipmapped texture. Shared by the whole scene.
let pixels: Uint8Array | undefined;
export function detailMap() {
  const size = 256;
  if (!pixels) {
    const rng = mulberry32(1321);
    const grid = Float32Array.from({ length: size * size }, rng);
    const sample = (x: number, y: number, n: number) => {
      const a = Math.floor(x),
        b = Math.floor(y);
      const get = (i: number, j: number) => grid[(i % n) + (j % n) * size];
      const u = THREE.MathUtils.smoothstep(x - a, 0, 1),
        v = THREE.MathUtils.smoothstep(y - b, 0, 1);
      return ((1 - u) * get(a, b) + u * get(a + 1, b)) * (1 - v) + ((1 - u) * get(a, b + 1) + u * get(a + 1, b + 1)) * v;
    };
    pixels = new Uint8Array(size * size * 4);
    for (let y = 0, i = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const f = (n: number) => sample((x * n) / size, (y * n) / size, n);
        const broad = f(4) * 0.49 + f(8) * 0.29 + f(16) * 0.15 + f(32) * 0.07;
        const fine = f(32) * 0.43 + f(64) * 0.28 + f(128) * 0.18 + f(256) * 0.11;
        pixels[i++] = 255 * (0.73 * broad + 0.27 * fine);
        pixels[i++] = 255 * grid[x + size * y];
        pixels[i++] = 255 * fine;
        pixels[i++] = 255 * broad;
      }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;

  map.needsUpdate = true;
  return map;
}

type Time = { value: number };
export function surface(material: THREE.MeshLambertMaterial, map: THREE.DataTexture, time: Time, profile?: BattleScene, rock = false) {
  const city = profile?.region === 'Dense urban',
    sand = profile?.region === 'Desert';
  const village = profile?.region === 'Village';
  const wet = profile?.surface === 'Mud' || profile?.weather === 'Rain';
  const ice = profile?.surface === 'Ice';
  material.customProgramCacheKey = () => [rock, city, sand, wet, ice, village].join('-');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.detail = { value: map };
    shader.uniforms.wind = time;
    shader.vertexShader =
      'varying vec3 groundPos;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ngroundPos=position;');
    shader.fragmentShader =
      'varying vec3 groundPos;uniform sampler2D detail;uniform float wind;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      vec2 p=groundPos.xz;
      vec4 patchNoise=texture2D(detail,p*.026);
      vec4 grit=texture2D(detail,p*.23+patchNoise.r*.08);
      vec4 grain=texture2D(detail,mat2(.81,.58,-.58,.81)*p*.084);
      float sunshade=smoothstep(.35,.67,texture2D(detail,p*.0019+vec2(.003,.001)*wind).a);
      float closeUp=1.-smoothstep(.055,.36,length(fwidth(p)));
      ${
        rock
          ? `
        vec2 slope=p+groundPos.y*vec2(.53,-.89);
        vec4 vein=texture2D(detail,slope*.28);
        float layers=sin(groundPos.y*27.+p.x*4.+vein.r*15.);
        diffuseColor.rgb*=.55+.66*vein.b+.32*vein.g;
        diffuseColor.rgb*=1.+closeUp*(layers*.12+.5*(vein.g-.5));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.09,.108,.037),smoothstep(.56,.78,vein.r)*.68);
      `
          : city
            ? `
        vec2 road=abs(mod(p+16.,32.)-16.);
        float edge=min(road.x,16.-road.y);
        if(edge<6.)diffuseColor.rgb*=.52;
        if(abs(edge-5.5)<.11)diffuseColor.rgb=vec3(.65);
        if((road.x<.11 && mod(p.y,6.)<3.)||(road.y>15.89&&mod(p.x,6.)<3.))diffuseColor.rgb=vec3(.85,.56,.11);
        diffuseColor.rgb*=.69+grit.g*.4+grain.r*.22;
        if(edge>6.)diffuseColor.rgb*=.74+.26*smoothstep(0.,.045,min(mod(p.x,2.),mod(p.y,2.)));
      `
            : sand
              ? `
        float wave=sin(p.x*12.+sin(p.y*1.3+p.x*.8)*1.2+patchNoise.a*16.);
        diffuseColor.rgb*=.6+.72*patchNoise.r+closeUp*(wave*.11+.29*(grit.g-.5))+.18*(grain.b-.5);
      `
              : `
        float earth=smoothstep(.49,.68,patchNoise.r*.6+grain.a*.32+grit.b*.08);
        ${ice ? '' : `diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.23,.145,.066),earth*.79);`}
        diffuseColor.rgb*=vec3(.89,.94,1.03)*(.36+.61*grain.b+.65*grit.b+.49*(grit.g-.5)+.82*(patchNoise.a-.5));
        diffuseColor.rgb+=vec3(.12,.095,.03)*smoothstep(.68,.86,grit.b);
      `
      }
      ${
        !rock && (wet || ice)
          ? `
        float water=smoothstep(.51,.59,grain.r*.4+patchNoise.a*.6+grit.r*.04);
        float grazing=1.-abs(normalize(cameraPosition-groundPos).y);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.36,.48,.55),water*(.23+.56*grazing));
        diffuseColor.rgb+=vec3(.17)*water*pow(grit.b,4.);
      `
          : ''
      }
      ${
        village && !rock
          ? `
        float lane = abs(p.x - 4.8*sin(p.y*.047) - 2.1*sin(p.y*.081));
        float road = 1.-smoothstep(2.1,3.6,lane+.85*(grit.b-.5));
        float rut = 1.-smoothstep(.18,.54,abs(lane-1.08));
        vec3 dirt = vec3(.36,.236,.121)*(.51+grit.b*.68+grain.b*.29-rut*.24);
        diffuseColor.rgb = mix(diffuseColor.rgb,dirt,road*.88);
      `
          : ''
      }
      diffuseColor.rgb*=1.-sunshade*.24;
    `,
      );
  };
}

export function sway(material: THREE.MeshLambertMaterial, time: Time, grass = false) {
  const prev = material.onBeforeCompile;
  material.customProgramCacheKey = () => (grass ? 'blades' : 'branches');
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.wind = time;
    shader.vertexShader =
      'uniform float wind;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      vec3 origin=instanceMatrix[3].xyz;
      float phase=origin.x*.44+origin.z*.23;
      float bend=sin(phase+wind*1.65)+.4*sin(phase*2.7+wind*3.4);
      transformed.x+=bend*${grass ? 'max(position.y,0.)*.19' : '.047*(.6+position.y*.36)'};
      #include <project_vertex>
    `,
      );
  };
}
