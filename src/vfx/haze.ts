import * as THREE from 'three';
import { SHARED_PARS, type Shared } from './glsl';

export type HazeKind = 'ring' | 'column' | 'puff';
const KIND: Record<HazeKind, number> = { ring: 0, column: 1, puff: 2 };

const VERT = `
${SHARED_PARS}
attribute vec4 iPos;
attribute vec4 iSize;
attribute vec4 iMisc;
varying vec2 vP;
varying vec4 vSize;
varying vec4 vMisc;
varying float vKind;
varying vec2 vS;
void main() {
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 c = position.xy;
  vec3 world;
  if (iMisc.z > 0.5) world = iPos.xyz + vec3(c.x * iSize.x, 0.0, c.y * iSize.y);
  else {
    float lift = iPos.w > 0.5 && iPos.w < 1.5 ? 0.5 : 0.0;
    world = iPos.xyz + camRight * c.x * iSize.x + camUp * (c.y + lift) * iSize.y;
  }
  vP = c * 2.0;
  vSize = iSize;
  vMisc = iMisc;
  vKind = iPos.w;
  vec4 cc = projectionMatrix * viewMatrix * vec4(iPos.xyz, 1.0);
  vec4 cv = projectionMatrix * viewMatrix * vec4(world, 1.0);
  vS = (cv.xy / max(cv.w, 1e-4) - cc.xy / max(cc.w, 1e-4)) * vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
  gl_Position = cv;
}`;

const FRAG = `
${SHARED_PARS}
varying vec2 vP;
varying vec4 vSize;
varying vec4 vMisc;
varying float vKind;
varying vec2 vS;
void main() {
  vec2 dir;
  float a;
  float r = length(vP);
  if (vKind < 0.5) {
    float k = vSize.z;
    float w = max(vMisc.y, 0.02);
    float x = (r - k) / w;
    a = exp(-x * x * 2.0) * smoothstep(1.0, 0.92, r);
    float l = length(vS);
    dir = l > 1e-6 ? vS / l : vec2(0.0);
    dir *= x < 0.0 ? 1.0 : -0.45;
  } else {
    vec2 uv = vP * 0.5 + 0.5;
    float flow = uTime * vMisc.w;
    vec2 n1 = texture(uNoise, uv * vec2(1.3, 0.9) + vec2(vMisc.x, -flow)).rg - 0.5;
    vec2 n2 = texture(uNoise, uv * vec2(2.7, 1.9) + vec2(vMisc.x * 1.7, -flow * 1.6)).ba - 0.5;
    dir = (n1 * 0.65 + n2 * 0.35) * 2.2;
    if (vKind < 1.5) {
      a = exp(-vP.x * vP.x * 2.2) * smoothstep(-1.0, -0.7, vP.y) * (1.0 - smoothstep(-0.2, 1.0, vP.y));
    } else {
      a = exp(-r * r * 2.6);
    }
    dir = clamp(dir, -1.0, 1.0);
  }
  a *= vSize.w;
  if (a < 0.003) discard;
  gl_FragColor = vec4(0.5 + dir * 0.5, 0.0, clamp(a, 0.0, 1.0));
}`;

export interface HazeOpts {
  p: THREE.Vector3;
  kind: HazeKind;
  size: number | [number, number];
  life: number;
  strength?: number;
  fadeIn?: number;
  r0?: number;
  r1?: number;
  ringWidth?: number;
  flat?: boolean;
  flow?: number;
  v?: THREE.Vector3;
  grow?: [number, number];
}

const ST = 21;

export class HazeSystem {
  readonly group = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly st: Float32Array;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aSize: THREE.InstancedBufferAttribute;
  private readonly aMisc: THREE.InstancedBufferAttribute;
  private readonly attrList: THREE.InstancedBufferAttribute[];
  live = 0;
  dropped = 0;

  constructor(
    readonly capacity: number,
    shared: Shared,
    private readonly rnd: () => number,
  ) {
    this.group.name = 'vfx:haze';
    this.st = new Float32Array(capacity * ST);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = mk();
    this.aSize = mk();
    this.aMisc = mk();
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iSize', this.aSize);
    this.geo.setAttribute('iMisc', this.aMisc);
    this.attrList = [this.aPos, this.aSize, this.aMisc];
    this.geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      name: 'vfx-haze',
      uniforms: { ...shared },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.geo, this.material);
    mesh.frustumCulled = false;
    mesh.name = 'vfx:haze-shapes';
    this.group.add(mesh);
    this.group.visible = false;
  }

  spawn(o: HazeOpts): void {
    if (this.live >= this.capacity) {
      this.dropped++;
      return;
    }
    const s = this.st;
    const b = this.live++ * ST;
    const sz = o.size;
    s[b] = o.p.x;
    s[b + 1] = o.p.y;
    s[b + 2] = o.p.z;
    s[b + 3] = KIND[o.kind];
    s[b + 4] = typeof sz === 'number' ? sz : sz[0];
    s[b + 5] = typeof sz === 'number' ? sz : sz[1];
    s[b + 6] = o.r0 ?? 0.05;
    s[b + 7] = o.r1 ?? 0.98;
    s[b + 8] = o.strength ?? 0.8;
    s[b + 9] = 0;
    s[b + 10] = Math.max(0.01, o.life);
    s[b + 11] = o.fadeIn ?? (o.kind === 'ring' ? 0.0 : 0.15);
    s[b + 12] = this.rnd() * 7;
    s[b + 13] = o.ringWidth ?? 0.09;
    s[b + 14] = o.flat ? 1 : 0;
    s[b + 15] = o.flow ?? 0.6;
    s[b + 16] = o.v ? o.v.x : 0;
    s[b + 17] = o.v ? o.v.y : 0;
    s[b + 18] = o.v ? o.v.z : 0;
    s[b + 19] = o.grow ? o.grow[0] : 1;
    s[b + 20] = o.grow ? o.grow[1] : 1;
  }

  clear(): void {
    this.live = 0;
    this.geo.instanceCount = 0;
  }

  update(dt: number): void {
    const s = this.st;
    const P = this.aPos.array as Float32Array;
    const S = this.aSize.array as Float32Array;
    const M = this.aMisc.array as Float32Array;
    let n = 0;
    for (let i = 0; i < this.live; i++) {
      const b = i * ST;
      const age = s[b + 9] + dt;
      const life = s[b + 10];
      if (age >= life) continue;
      if (n !== i) s.copyWithin(n * ST, b, b + ST);
      const c = n * ST;
      s[c + 9] = age;
      s[c] += s[c + 16] * dt;
      s[c + 1] += s[c + 17] * dt;
      s[c + 2] += s[c + 18] * dt;
      const k = age / life;
      const kind = s[c + 3];
      const gm = s[c + 19] + (s[c + 20] - s[c + 19]) * k;
      const o = n * 4;
      P[o] = s[c];
      P[o + 1] = s[c + 1];
      P[o + 2] = s[c + 2];
      P[o + 3] = kind;
      S[o] = s[c + 4] * gm;
      S[o + 1] = s[c + 5] * gm;
      let a = s[c + 8];
      const fin = s[c + 11];
      if (fin > 0 && age < fin) a *= age / fin;
      if (kind < 0.5) {
        const e = 1 - Math.pow(1 - k, 2.4);
        S[o + 2] = s[c + 6] + (s[c + 7] - s[c + 6]) * e;
        a *= Math.pow(1 - k, 1.3);
      } else {
        S[o + 2] = 0;
        a *= k > 0.6 ? (1 - k) / 0.4 : 1;
      }
      S[o + 3] = a;
      M[o] = s[c + 12];
      M[o + 1] = s[c + 13];
      M[o + 2] = s[c + 14];
      M[o + 3] = s[c + 15];
      n++;
    }
    this.live = n;
    this.geo.instanceCount = n;
    this.group.visible = n > 0;
    if (!n) return;
    for (const at of this.attrList) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, n * 4);
      at.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geo.dispose();
    this.material.dispose();
    this.group.removeFromParent();
  }
}
