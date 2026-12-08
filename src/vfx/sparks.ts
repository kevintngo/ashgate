import * as THREE from 'three';
import { PREMUL_BLEND, SHARED_PARS, type Shared } from './glsl';

const P = 0;
const V = 3;
const AGE = 6;
const LIFE = 7;
const HEAT = 8;
const COOL = 9;
const WIDTH = 10;
const DRAG = 11;
const GRAV = 12;
const REST = 13;
const GY = 14;
const TAIL = 15;
const TINT = 16;
const FLICK = 19;
const SEED = 20;
const TRAV = 21;
const ALPHA = 22;
const MAXT = 23;
const STOP = 24;
const SWAY = 25;
const FADEIN = 26;
const COLD = 27;
const STRIDE = 28;

const VERT = `
${SHARED_PARS}
attribute vec4 iHead;
attribute vec4 iTail;
attribute vec4 iTint;
uniform float uPxRatio;
varying vec2 vQ;
varying float vLen;
varying float vW;
varying float vHeat;
varying vec4 vTint;
void main() {
  vec4 h = projectionMatrix * viewMatrix * vec4(iHead.xyz, 1.0);
  vec4 t = projectionMatrix * viewMatrix * vec4(iTail.xyz, 1.0);
  if (t.w < 0.05) t = h;
  vec2 half_ = 0.5 * uViewport;
  vec2 hs = h.xy / h.w * half_;
  vec2 ts = t.xy / t.w * half_;
  vec2 d = hs - ts;
  float len = length(d);
  vec2 dir = len > 1e-3 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float w = iTail.w * uPxRatio;
  float along = position.x;
  vec2 p = mix(ts, hs, along) + dir * (along * 2.0 - 1.0) * w + nrm * position.y * w;
  vec4 clip = mix(t, h, along);
  gl_Position = vec4(p / half_ * clip.w, clip.z, clip.w);
  vQ = vec2(mix(-w, len + w, along), position.y * w);
  vLen = len;
  vW = w;
  vHeat = iHead.w;
  vTint = iTint;
}`;

const FRAG = `
${SHARED_PARS}
varying vec2 vQ;
varying float vLen;
varying float vW;
varying float vHeat;
varying vec4 vTint;
vec3 blackbody(float h) {
  vec3 c = mix(vec3(0.0), vec3(0.28, 0.03, 0.005), smoothstep(0.0, 0.22, h));
  c = mix(c, vec3(0.95, 0.2, 0.03), smoothstep(0.18, 0.5, h));
  c = mix(c, vec3(1.6, 0.62, 0.16), smoothstep(0.45, 0.78, h));
  c = mix(c, vec3(2.2, 1.6, 0.85), smoothstep(0.75, 1.05, h));
  c = mix(c, vec3(2.6, 2.4, 2.1), smoothstep(1.0, 1.3, h));
  return c;
}
vec3 coldbody(float h) {
  vec3 c = mix(vec3(0.0), vec3(0.09, 0.1, 0.11), smoothstep(0.0, 0.2, h));
  c = mix(c, vec3(0.3, 0.4, 0.56), smoothstep(0.18, 0.5, h));
  c = mix(c, vec3(0.85, 1.2, 1.85), smoothstep(0.45, 0.85, h));
  c = mix(c, vec3(2.3, 2.5, 2.75), smoothstep(0.85, 1.3, h));
  return c;
}
void main() {
  float dx = max(max(-vQ.x, vQ.x - vLen), 0.0);
  float dist = length(vec2(dx, vQ.y));
  float a = 1.0 - smoothstep(vW * 0.25, vW, dist);
  float k = vLen > 0.5 ? clamp(vQ.x / vLen, 0.0, 1.0) : 1.0;
  a *= mix(0.12, 1.0, pow(k, 0.8));
  vec3 c = (vHeat > 5.0 ? coldbody(vHeat - 10.0) : blackbody(vHeat)) * vTint.rgb * a * vTint.a;
  gl_FragColor = vec4(c, 0.0);
}`;

export interface SparkOpts {
  p: THREE.Vector3;
  v: THREE.Vector3;
  life: number;
  heat?: number;
  cool?: number;
  width?: number;
  drag?: number;
  grav?: number;
  bounce?: number;
  ground?: number;
  tail?: number;
  maxTail?: number;
  tint?: THREE.ColorRepresentation;
  alpha?: number;
  flicker?: number;
  stopAt?: number;
  sway?: number;
  fadeIn?: number;
  cold?: boolean;
}

const tmpC = new THREE.Color();

export class SparkSystem {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly st: Float32Array;
  private readonly aHead: THREE.InstancedBufferAttribute;
  private readonly aTail: THREE.InstancedBufferAttribute;
  private readonly aTint: THREE.InstancedBufferAttribute;
  private readonly attrList: THREE.InstancedBufferAttribute[];
  live = 0;
  dropped = 0;

  constructor(
    readonly capacity: number,
    shared: Shared,
    private readonly rnd: () => number,
    order: number,
  ) {
    this.st = new Float32Array(capacity * STRIDE);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aHead = mk();
    this.aTail = mk();
    this.aTint = mk();
    this.geo.setAttribute('iHead', this.aHead);
    this.geo.setAttribute('iTail', this.aTail);
    this.geo.setAttribute('iTint', this.aTint);
    this.attrList = [this.aHead, this.aTail, this.aTint];
    this.geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      name: 'vfx-spark',
      uniforms: { ...shared, uPxRatio: { value: 2 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      ...PREMUL_BLEND,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.name = 'vfx:sparks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }

  spawn(o: SparkOpts): number {
    if (this.live >= this.capacity) {
      this.dropped++;
      return -1;
    }
    const i = this.live++;
    const s = this.st;
    const b = i * STRIDE;
    s[b + P] = o.p.x;
    s[b + P + 1] = o.p.y;
    s[b + P + 2] = o.p.z;
    s[b + V] = o.v.x;
    s[b + V + 1] = o.v.y;
    s[b + V + 2] = o.v.z;
    s[b + AGE] = 0;
    s[b + LIFE] = Math.max(0.01, o.life);
    s[b + HEAT] = o.heat ?? 1.1;
    s[b + COOL] = o.cool ?? 1.2;
    s[b + WIDTH] = o.width ?? 1.6;
    s[b + DRAG] = o.drag ?? 0.8;
    s[b + GRAV] = o.grav ?? 9.8;
    s[b + REST] = o.bounce ?? 0.35;
    s[b + GY] = o.ground ?? -1e4;
    s[b + TAIL] = o.tail ?? 0.035;
    s[b + MAXT] = o.maxTail ?? 0.6;
    tmpC.set(o.tint ?? 0xffffff);
    s[b + TINT] = tmpC.r;
    s[b + TINT + 1] = tmpC.g;
    s[b + TINT + 2] = tmpC.b;
    s[b + FLICK] = o.flicker ?? 0;
    s[b + SEED] = this.rnd() * 100;
    s[b + TRAV] = 0;
    s[b + ALPHA] = o.alpha ?? 1;
    s[b + STOP] = o.stopAt ?? 1e9;
    s[b + SWAY] = o.sway ?? 0;
    s[b + FADEIN] = o.fadeIn ?? 0;
    s[b + COLD] = o.cold ? 1 : 0;
    return i;
  }

  clear(): void {
    this.live = 0;
    this.geo.instanceCount = 0;
  }

  update(dt: number, time: number, pxRatio: number): void {
    this.material.uniforms.uPxRatio.value = pxRatio;
    const s = this.st;
    const H = this.aHead.array as Float32Array;
    const T = this.aTail.array as Float32Array;
    const C = this.aTint.array as Float32Array;
    let n = 0;
    for (let i = 0; i < this.live; i++) {
      const b = i * STRIDE;
      const age = s[b + AGE] + dt;
      if (age >= s[b + LIFE] || s[b + TRAV] >= s[b + STOP]) continue;
      if (n !== i) s.copyWithin(n * STRIDE, b, b + STRIDE);
      const c = n * STRIDE;
      s[c + AGE] = age;
      const k = Math.exp(-s[c + DRAG] * dt);
      let vx = s[c + V] * k;
      let vy = s[c + V + 1] * k - s[c + GRAV] * dt;
      let vz = s[c + V + 2] * k;
      const sw = s[c + SWAY];
      if (sw) {
        const sd = s[c + SEED];
        vx += Math.sin(time * 2.3 + sd) * sw * dt;
        vz += Math.cos(time * 1.9 + sd * 1.7) * sw * dt;
      }
      let px = s[c + P] + vx * dt;
      let py = s[c + P + 1] + vy * dt;
      let pz = s[c + P + 2] + vz * dt;
      const gy = s[c + GY];
      if (py < gy && vy < 0) {
        py = gy;
        const r = s[c + REST];
        vy = -vy * r;
        vx *= 0.55;
        vz *= 0.55;
        s[c + HEAT] -= 0.12;
        if (vy < 0.4) {
          vy = 0;
          vx *= 0.3;
          vz *= 0.3;
          s[c + GRAV] = 0;
          s[c + TAIL] = 0;
        }
      }
      const step = Math.hypot(vx, vy, vz) * dt;
      s[c + TRAV] += step;
      s[c + V] = vx;
      s[c + V + 1] = vy;
      s[c + V + 2] = vz;
      s[c + P] = px;
      s[c + P + 1] = py;
      s[c + P + 2] = pz;
      const heat = Math.max(0, s[c + HEAT] - s[c + COOL] * age);
      const o = n * 4;
      H[o] = px;
      H[o + 1] = py;
      H[o + 2] = pz;
      H[o + 3] = heat + (s[c + COLD] > 0 ? 10 : 0);
      const sp = Math.hypot(vx, vy, vz);
      let tl = sp * s[c + TAIL];
      tl = Math.min(tl, s[c + MAXT], s[c + TRAV]);
      const inv = sp > 1e-4 ? tl / sp : 0;
      T[o] = px - vx * inv;
      T[o + 1] = py - vy * inv;
      T[o + 2] = pz - vz * inv;
      T[o + 3] = s[c + WIDTH];
      const life = s[c + LIFE];
      let a = s[c + ALPHA] * Math.min(1, (life - age) / Math.min(0.12, life * 0.3));
      const fi = s[c + FADEIN];
      if (fi > 0 && age < fi) a *= age / fi;
      const fl = s[c + FLICK];
      if (fl) a *= 1 - fl * (0.5 + 0.5 * Math.sin(time * 23 + s[c + SEED] * 7.1));
      C[o] = s[c + TINT];
      C[o + 1] = s[c + TINT + 1];
      C[o + 2] = s[c + TINT + 2];
      C[o + 3] = a;
      n++;
    }
    this.live = n;
    this.geo.instanceCount = n;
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
  }
}
