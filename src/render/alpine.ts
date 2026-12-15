import * as THREE from 'three';
import type { BattleScene } from '../rivalry';
import type { StaticBoxInfo } from '../sim/world';
import { noise } from '../tank/groundColor';

export function skyMaterial(storm: boolean, map: THREE.DataTexture, time: { value: number }, phase: number) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { storm: { value: storm ? 1 : 0 }, clouds: { value: map }, wind: time, phase: { value: phase } },
    vertexShader: `
      varying vec3 ray;
      void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader: `
      varying vec3 ray;
      uniform float storm,wind,phase;
      uniform sampler2D clouds;
      void main(){
        vec3 d=normalize(ray);
        float noon=.5+.5*sin(phase+wind*.009);
        vec3 sun=normalize(vec3(-.46+.22*sin(wind*.006+phase),.21+noon*.12,1.));
        float r=distance(d,sun);
        vec3 horizon=mix(vec3(1.,.49,.19),vec3(.96,.77,.53),noon);
        vec3 top=mix(vec3(.09,.19,.38),vec3(.028,.29,.56),noon);
        vec3 sky=mix(horizon,top,smoothstep(.015,.53,d.y));
        sky+=vec3(1.,.59,.18)*exp(-5.*r);
        sky=mix(sky,vec3(1.,.97,.74),1.-smoothstep(.047,.049,r));
        vec2 uv=d.xz/(max(0.,d.y)+.04)*.106+vec2(.003,.001)*wind+phase;
        vec4 base=texture2D(clouds,uv);
        float wisps=texture2D(clouds,uv*3.2-vec2(.009,.002)*wind).r;
        float mass=base.r*.74+wisps*.26;
        float coverage=smoothstep(.47-.19*storm,.585-.16*storm,mass);
        vec3 lit=mix(vec3(1.,.68,.42),vec3(1.,.96,.86),noon);
        vec3 cloud=mix(lit,vec3(.285,.33,.43),smoothstep(.47,.74,mass)*.82);
        cloud+=vec3(1.,.62,.2)*exp(-r*5.);
        sky=mix(sky,cloud,coverage*.94);
        sky=mix(sky,mix(vec3(.65,.74,.78),vec3(.038,.074,.13),smoothstep(.21,.84,mass+d.y*.19)),storm);
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`,
  });
}

// Sample concentric slopes from toe to summit. Noise on a circle keeps the
// panorama continuous across north. Stagger spurs before shading each face.
export function mountains(storm: boolean, desert: boolean, map: THREE.DataTexture) {
  const n = 640,
    rows = 12;
  const positions: number[] = [],
    tints: number[] = [],
    indices: number[] = [];
  for (let layer = 0; layer < 3; layer++) {
    const first = positions.length / 3;
    const radius = 1750 - layer * 370;
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        s = Math.sin(a),
        c = Math.cos(a);
      const field = (k: number, u = 0) => noise(s * k + layer * 45 + u, c * k + 77 + u * 0.4);
      const ridge = 0.31 + field(5) * 0.41 + field(16) * 0.22 + field(45) * 0.11 + field(124) * 0.06;
      const height =
        radius *
        (ridge - 0.215) *
        (0.34 - layer * 0.107) *
        (desert ? 0.66 : 1) *
        (0.74 + 0.24 * Math.sin(4 * a + 0.65 * layer + 0.12) + 0.08 * Math.cos(11 * a));
      for (let j = 0; j <= rows; j++) {
        const t = j / rows;
        const fan = Math.sin(Math.PI * t);
        const spur = field(38, t * 3.5) - 0.5;
        const r = radius * (0.8 + 0.2 * t + 0.035 * field(9) + fan * spur * 0.11);
        const y = height * (t + fan * (spur * 0.16 + (field(95, t * 5) - 0.5) * 0.07)) - 28 * (1 - t);
        positions.push(s * r, y, c * r);
        tints.push(t, layer / 2, height / radius);
        if (j === 0) continue;
        const at = first + i * (rows + 1) + j,
          next = first + ((i + 1) % n) * (rows + 1) + j;
        indices.push(at - 1, at, next, next, next - 1, at - 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('slope', new THREE.Float32BufferAttribute(tints, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { detail: { value: map } },
      vertexShader: `
      attribute vec3 slope;
      varying vec3 ridge,p,n;
      void main(){
        ridge=slope;p=position;n=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `
      uniform sampler2D detail;
      varying vec3 ridge,p,n;
      void main(){
        vec3 normal=normalize(n);
        if(normal.y<0.)normal=-normal;
        vec2 uv=vec2(p.x+p.z*.71,p.y)*.006;
        vec4 stone=texture2D(detail,uv);
        float textureLight=texture2D(detail,uv*4.+stone.r*.16).r;
        float light=smoothstep(-.22,.82,dot(normal,normalize(vec3(-.83,.46,.19)))+stone.b*.32-.16);
        float frost=smoothstep(.136,.166,p.y/length(p.xz)+normal.y*.087+stone.r*.095+textureLight*.054-.092);
        vec3 base=mix(vec3(.048,.084,.137),vec3(.47,.30,.206),light);
        base=mix(base,vec3(.029,.079,.073),smoothstep(.26,.95,ridge.y)*(1.-smoothstep(.45,1.,ridge.x)));
        base=mix(base,mix(vec3(.44,.54,.68),vec3(1.,.89,.74),light),frost);
        ${desert ? 'base=mix(vec3(.22,.046,.019),vec3(.77,.325,.093),light)*(.9+.1*sin(p.y*.36+stone.r*5.));' : ''}
        base*=.59+.52*stone.b+.33*textureLight;
        vec3 mist=vec3(.87,.57,.39);
        ${storm ? 'base=mix(base,vec3(.12,.21,.32),.4);mist=vec3(.46,.59,.71);' : ''}
        float haze=.065+.32*(1.-ridge.y)+.28*pow(1.-ridge.x,3.);
        gl_FragColor=vec4(mix(base,mist,haze),1.);
        #include <colorspace_fragment>
      }`,
    }),
  );
}

export function settlement(blocks: readonly StaticBoxInfo[], urban: boolean) {
  const spans = new Map<StaticBoxInfo, [number, number]>();
  const parts: { matrix: THREE.Matrix4; color: number }[] = [];
  const dummy = new THREE.Object3D();
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, tilt = 0, pitch = 0) {
    dummy.rotation.set(pitch, 0, tilt);
    dummy.position.set(x, y, z);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    parts.push({ matrix: dummy.matrix.clone(), color });
  }
  blocks.forEach(({ center: [x, y, z], half: [w, h, d] }, i) => {
    const start = parts.length;
    const paint = (urban ? [0x537184, 0x8b7467, 0x9e9a93] : [0xe9be82, 0xd6905d, 0xffdeb3])[i % 3];
    box(x, y, z, w * 2, h * 2, d * 2, paint);
    if (urban) box(x, 2 * h - 0.24, z, w * 2 + 0.25, 0.5, d * 2 + 0.25, 0x2b3842);
    else {
      const roof = [0x95402a, 0x65463d, 0x405663, 0xaa5131][i % 4];
      const { rise, across } = blocks[i].roof ?? { rise: 1.5, across: false };
      const span = across ? d : w;
      for (let row = 0; row < 7; row++)
        box(
          x,
          2 * h + (rise * (row + 0.5)) / 7,
          z,
          2 * w * (across ? 1 : 1 - row / 7),
          rise / 7,
          2 * d * (across ? 1 - row / 7 : 1),
          paint,
        );
      for (const side of [-1, 1])
        if (across)
          box(
            x,
            2 * h + rise / 2,
            z + (side * d) / 2,
            2 * w + 0.9,
            0.32,
            Math.hypot(span, rise) + 0.9,
            roof,
            0,
            side * Math.atan2(rise, span),
          );
        else
          box(
            x + (side * w) / 2,
            2 * h + rise / 2,
            z,
            Math.hypot(span, rise) + 0.9,
            0.32,
            2 * d + 0.9,
            roof,
            -side * Math.atan2(rise, span),
          );
      for (const side of [-1, 1]) {
        box(x, 0.32, z + side * d, 2 * w + 0.1, 0.64, 0.16, 0x625347);
        for (let k = -w + 2; k < w - 1; k += 3.8) {
          box(x + k, 0.92, z + side * d, 1.95, 0.16, 0.4, 0xffe4ae);
          for (const dir of [-1, 1]) box(x + k + dir * 0.97, 1.8, z + side * d, 0.32, 1.64, 0.2, 0x405046);
        }
      }
      box(x + w * 0.45, 2 * h + rise, z + d * 0.48, 0.75, 2.4, 0.75, 0x673a28);
      box(x + w * 0.45, 2 * h + rise + 1.2, z + d * 0.48, 0.95, 0.25, 0.95, 0x352b27);
    }
    for (let floor = 1.8; floor < 2 * h - 1; floor += 3.4) {
      for (const side of [-1, 1]) {
        for (let k = -w + 2; k < w - 1; k += 3.8) box(x + k, floor, z + side * d, 1.55, 1.65, 0.14, 0x1e3440);
        for (let k = -d + 2; k < d - 1; k += 3.8)
          box(x + side * w, floor, z + k, 0.14, 1.65, 1.55, (i + Math.floor(k)) % 7 ? 0x203744 : 0xffbf66);
      }
    }
    box(x - Math.sign(x) * w, 1.35, z, 0.18, 2.7, 2.1, 0x473731);
    spans.set(blocks[i], [start, parts.length]);
  });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), parts.length);
  parts.forEach(({ matrix, color }, i) => {
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, new THREE.Color(color));
  });
  mesh.name = 'buildings';
  const falling = new Map<StaticBoxInfo, number>();
  function collapse(block: StaticBoxInfo, progress: number) {
    const [start, end] = spans.get(block)!;
    for (let i = start; i < end; i++) {
      const m = dummy.matrix.copy(parts[i].matrix);
      m.elements[13] -= progress * (block.half[1] * 2 + 5);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  return {
    mesh,
    damage(block: StaticBoxInfo, fraction: number, restored: boolean) {
      const [start, end] = spans.get(block)!;
      for (let i = start; i < end; i++) {
        const tint = new THREE.Color(parts[i].color).multiplyScalar(1 - fraction * (0.55 + 0.25 * Math.sin(i)));
        mesh.setColorAt(i, tint);
      }
      mesh.instanceColor!.needsUpdate = true;
      if (fraction < 1) return;
      if (restored) collapse(block, 1);
      else falling.set(block, 0);
    },
    update(dt: number) {
      for (const [block, time] of falling) {
        const p = Math.min(1, time + dt / 0.75);
        collapse(block, p * p);
        if (p === 1) falling.delete(block);
        else falling.set(block, p);
      }
    },
  };
}

export function climateGround(profile: BattleScene | undefined, color: THREE.Color) {
  if (profile?.region === 'Wilderness') color.multiply(new THREE.Color(0x97cca5));
  if (profile?.region === 'Desert') color.setRGB(0.6 + color.g, 0.29 + color.r, 0.11);
  if (profile?.region === 'Dense urban') color.setRGB(0.1 + color.r * 0.2, 0.12 + color.g * 0.15, 0.14);
  if (profile?.surface === 'Mud') color.lerp(new THREE.Color(0x664330), 0.72);
  if (profile?.surface === 'Ice') color.lerp(new THREE.Color(0xafd6e0), 0.83);
}
