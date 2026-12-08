import * as THREE from 'three';
import type { SheetInfo } from './assets';
import { PREMUL_BLEND, SHARED_FRAG, SHARED_PARS, type Shared } from './glsl';

const P = 0;
const V = 3;
const AGE = 6;
const LIFE = 7;
const W0 = 8;
const W1 = 9;
const ASP = 10;
const ROT = 11;
const SPIN = 12;
const F0 = 13;
const FPS = 14;
const ALPHA = 15;
const FIN = 16;
const FOUT = 17;
const DRAG = 18;
const GRAV = 19;
const T0 = 20;
const T1 = 23;
const ADD = 26;
const EMIS = 27;
const LIT = 28;
const FLIP = 29;
const GY = 30;
const SOFT = 31;
const STR = 32;
const SEASE = 33;
const L = 34;
const SEED = 37;
const LOOP = 38;
const GAMMA = 39;
const PIV = 40;
const RECOL = 41;
const SWAY = 42;
const AX = 43;
const PULL = 46;
const PULLK = 49;
const MINY = 50;
const DIST = 51;
const AEASE = 52;
const SMK = 53;
const SMK0 = 54;
const SMK1 = 55;
const SMKL = 56;
const STEAM = 57;
const STRIDE = 58;

const ATTRS = ['iPos', 'iAxis', 'iSize', 'iColor', 'iLight', 'iMisc', 'iFx'] as const;

const VERT = `
${SHARED_PARS}
attribute vec4 iPos;
attribute vec4 iAxis;
attribute vec4 iSize;
attribute vec4 iColor;
attribute vec4 iLight;
attribute vec4 iMisc;
attribute vec4 iFx;
varying vec2 vUv;
varying float vFrame;
varying vec4 vColor;
varying vec3 vLight;
varying float vLit;
varying vec4 vMisc;
varying vec4 vFx;
varying vec3 vWorld;
varying float vViewZ;
varying float vSmoke;
void main() {
  vSmoke = iPos.w;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camBack = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float w = iSize.x;
  float h = iSize.y;
  vec3 ax = camRight;
  vec3 ay = camUp;
  if (iAxis.w != 0.0) {
    vec3 a = iAxis.xyz - camBack * dot(iAxis.xyz, camBack);
    float l = length(a);
    float full = length(iAxis.xyz);
    if (l > 1e-5 && full > 1e-5) {
      ax = a / l;
      ay = normalize(cross(camBack, ax));
      if (iAxis.w > 0.0) w += iAxis.w * full;
      w *= max(l / full, 0.35);
    }
  } else {
    float c = cos(iSize.z);
    float s = sin(iSize.z);
    ax = camRight * c + camUp * s;
    ay = -camRight * s + camUp * c;
  }
  vec2 corner = position.xy;
  vec3 world = iPos.xyz + ax * (corner.x + iFx.y) * w + ay * corner.y * h;
  vec2 uv = corner + 0.5;
  float fl = mod(iMisc.y, 4.0);
  if (mod(fl, 2.0) >= 1.0) uv.x = 1.0 - uv.x;
  if (fl >= 2.0) uv.y = 1.0 - uv.y;
  vUv = uv;
  vFrame = iSize.w;
  vColor = iColor;
  vMisc = iMisc;
  vFx = iFx;
  vLit = iLight.w;
  vec3 n = normalize(ax * corner.x * 1.8 + ay * corner.y * 1.8 + camBack);
  vec3 lt = iLight.rgb;
  lt += uKeyCol * 0.22 * (dot(n, normalize(uKeyDir)) * 0.5 + 0.5);
  lt += vfxFlashLight(world, n);
  vLight = lt;
  vWorld = world;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
${SHARED_PARS}
${SHARED_FRAG}
uniform sampler2D uMap;
uniform vec2 uGrid;
uniform float uFrames;
uniform float uSheetAdd;
uniform vec2 uCellPx;
uniform float uGain;
varying vec2 vUv;
varying float vFrame;
varying vec4 vColor;
varying vec3 vLight;
varying float vLit;
varying vec4 vMisc;
varying vec4 vFx;
varying vec3 vWorld;
varying float vViewZ;
varying float vSmoke;
vec4 cell(float f, vec2 uv) {
  float col = mod(f, uGrid.x);
  float row = floor(f / uGrid.x + 1e-4);
  vec2 m = 0.5 / uCellPx;
  uv = clamp(uv, m, 1.0 - m);
  return texture(uMap, (vec2(col, row) + uv) / uGrid);
}
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  if (vFx.w > 0.0) {
    vec2 n = texture(uNoise, vWorld.xy * 0.35 + vec2(vWorld.z * 0.2, -uTime * 0.35)).rg - 0.5;
    uv += n * vFx.w;
  }
  float f0 = floor(vFrame);
  float t = vFrame - f0;
  float f1 = f0 + 1.0;
  f1 = vMisc.y >= 4.0 ? mod(f1, uFrames) : min(f1, uFrames - 1.0);
  vec4 s = mix(cell(f0, uv), cell(f1, uv), t);
  float a = uSheetAdd > 0.5 ? 1.0 : s.a;
  vec3 straight = s.rgb / max(a, 1e-3);
  float lum = dot(straight, LUMA);
  vec3 tint = vColor.rgb;
  vec3 col = straight * tint;
  float hot = uSheetAdd > 0.5 ? 1.0 : smoothstep(0.22, 0.7, lum) * clamp(smoothstep(0.05, 0.25, straight.r - straight.b) + smoothstep(0.6, 0.9, lum), 0.0, 1.0);
  if (vFx.z > 0.0) {
    vec3 ramp = mix(tint * vec3(0.35, 0.55, 1.0), tint, smoothstep(0.1, 0.45, lum));
    ramp = mix(ramp, vec3(1.0), smoothstep(0.5, 0.95, lum));
    float fire = clamp(smoothstep(0.03, 0.18, straight.r - straight.b) * smoothstep(0.04, 0.2, lum) + smoothstep(0.6, 0.9, lum), 0.0, 1.0);
    float k = uSheetAdd > 0.5 ? 1.0 : fire;
    col = mix(col, ramp * lum * 1.5, vFx.z * k);
    hot = max(hot, vFx.z * k * 0.8);
  }
  float om = 1.0;
  vec3 pale = vec3(0.0);
  float sk = 0.0;
  if (vSmoke > 0.5) {
    float steam = vSmoke > 2.5 ? 1.0 : 0.0;
    float m = vSmoke - (steam > 0.5 ? 3.0 : 1.0);
    float flame = clamp(smoothstep(0.03, 0.18, straight.r - straight.b) * smoothstep(0.08, 0.25, lum) + smoothstep(0.6, 0.9, lum), 0.0, 1.0);
    sk = (1.0 - max(flame, hot)) ;
    float d = smoothstep(0.0, 0.45, lum);
    vec3 grey = vec3(mix(0.34, 0.66, d)) * tint;
    pale = mix(vec3(0.44, 0.5, 0.57), vec3(0.74, 0.8, 0.87), d) * steam;
    col = mix(col, mix(grey, pale, steam), sk);
    om = mix(1.0, m, sk);
  }
  vec3 lit = col * vLight * uLitGain;
  col = mix(col, lit, vLit * (1.0 - hot));
  col = max(col, pale * 0.3 * sk);
  col += col * hot * vFx.x;
  float soft = 1.0;
  if (vMisc.w > 0.0) {
    soft = clamp((vWorld.y - vMisc.z) / vMisc.w, 0.0, 1.0);
    float sz = vfxSceneZ();
    soft *= clamp((sz - vViewZ) / max(vMisc.w, 0.2), 0.0, 1.0);
  }
  float o = vColor.a * soft * om;
  float cov = uSheetAdd > 0.5 ? 0.0 : a * (1.0 - vMisc.x);
  vec3 rgb = (uSheetAdd > 0.5 ? col : col * a) * o;
  gl_FragColor = vec4(rgb, cov * o) * uGain;
}`;

let QUAD: THREE.BufferGeometry | null = null;
function quad(): THREE.BufferGeometry {
  if (!QUAD) {
    QUAD = new THREE.BufferGeometry();
    QUAD.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    QUAD.setIndex([0, 1, 2, 0, 2, 3]);
  }
  return QUAD;
}

export interface SpriteOpts {
  p: THREE.Vector3;
  v?: THREE.Vector3;
  life: number;
  size: number | [number, number];
  aspect?: number;
  sizeEase?: number;
  rot?: number;
  spin?: number;
  frame?: number;
  fps?: number;
  overLife?: number;
  alpha?: number;
  alphaEase?: number;
  fadeIn?: number;
  fadeOut?: number;
  drag?: number;
  grav?: number;
  tint?: THREE.ColorRepresentation;
  tintEnd?: THREE.ColorRepresentation;
  add?: number;
  emissive?: number;
  lit?: number;
  light?: THREE.Color;
  flip?: 'u' | 'uv' | 'none';
  ground?: number;
  soft?: number;
  stretch?: number;
  axis?: THREE.Vector3;
  pivot?: number;
  recolor?: number;
  sway?: number;
  pull?: THREE.Vector3;
  pullK?: number;
  minY?: number;
  shimmer?: number;
  smoke?: number;
  smokeFade?: [number, number];
  smokeLinger?: number;
  steam?: boolean;
}

const tmpC = new THREE.Color();

export class SpriteSystem {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly st: Float32Array;
  private readonly attrs: Record<(typeof ATTRS)[number], THREE.InstancedBufferAttribute>;
  private readonly keys: Float32Array;
  private readonly order: Uint16Array;
  live = 0;
  dropped = 0;
  private info: SheetInfo;

  constructor(
    readonly id: string,
    info: SheetInfo,
    map: THREE.Texture,
    readonly capacity: number,
    shared: Shared,
    private readonly rnd: () => number,
    order: number,
  ) {
    this.info = info;
    this.st = new Float32Array(capacity * STRIDE);
    this.keys = new Float32Array(capacity);
    this.order = new Uint16Array(capacity);
    this.geo = new THREE.InstancedBufferGeometry();
    const q = quad();
    this.geo.setAttribute('position', q.getAttribute('position'));
    this.geo.setIndex(q.getIndex());
    const attrs = {} as Record<(typeof ATTRS)[number], THREE.InstancedBufferAttribute>;
    for (const n of ATTRS) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(n, a);
      attrs[n] = a;
    }
    this.attrs = attrs;
    this.geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      name: `vfx-sprite`,
      uniforms: {
        ...shared,
        uMap: { value: map },
        uGrid: { value: new THREE.Vector2(info.grid[0], info.grid[1]) },
        uFrames: { value: info.frames },
        uSheetAdd: { value: info.blend === 'add' ? 1 : 0 },
        uCellPx: { value: new THREE.Vector2(info.size[0] / info.grid[0], info.size[1] / info.grid[1]) },
        uGain: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      ...PREMUL_BLEND,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.name = `vfx:${id}`;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }

  setInfo(info: SheetInfo): void {
    this.info = info;
    const u = this.material.uniforms;
    u.uGrid.value.set(info.grid[0], info.grid[1]);
    u.uFrames.value = info.frames;
    u.uSheetAdd.value = info.blend === 'add' ? 1 : 0;
    u.uCellPx.value.set(info.size[0] / info.grid[0], info.size[1] / info.grid[1]);
  }

  set gain(v: number) {
    this.material.uniforms.uGain.value = v;
  }
  get gain(): number {
    return this.material.uniforms.uGain.value as number;
  }

  get frames(): number {
    return this.info.frames;
  }
  get cellAspect(): number {
    return this.info.size[1] / this.info.grid[1] / (this.info.size[0] / this.info.grid[0]);
  }

  spawn(o: SpriteOpts): number {
    if (this.live >= this.capacity) {
      this.dropped++;
      return -1;
    }
    const i = this.live++;
    const s = this.st;
    const b = i * STRIDE;
    const r = this.rnd;
    s[b + P] = o.p.x;
    s[b + P + 1] = o.p.y;
    s[b + P + 2] = o.p.z;
    s[b + V] = o.v ? o.v.x : 0;
    s[b + V + 1] = o.v ? o.v.y : 0;
    s[b + V + 2] = o.v ? o.v.z : 0;
    s[b + AGE] = 0;
    s[b + LIFE] = Math.max(0.01, o.life);
    const sz = o.size;
    s[b + W0] = typeof sz === 'number' ? sz : sz[0];
    s[b + W1] = typeof sz === 'number' ? sz : sz[1];
    s[b + ASP] = o.aspect ?? this.cellAspect;
    s[b + ROT] = o.rot ?? r() * Math.PI * 2;
    s[b + SPIN] = o.spin ?? 0;
    const loop = this.info.loop;
    s[b + F0] = o.frame ?? (loop && o.overLife === undefined ? Math.floor(r() * this.info.frames) : 0);
    s[b + FPS] = o.fps ?? this.info.fps;
    s[b + GAMMA] = o.overLife ?? 0;
    s[b + LOOP] = loop && o.overLife === undefined ? 1 : 0;
    s[b + ALPHA] = o.alpha ?? 1;
    s[b + AEASE] = o.alphaEase ?? 0;
    s[b + FIN] = o.fadeIn ?? 0;
    s[b + FOUT] = o.fadeOut ?? 0.3;
    s[b + DRAG] = o.drag ?? 0;
    s[b + GRAV] = o.grav ?? 0;
    tmpC.set(o.tint ?? 0xffffff);
    s[b + T0] = tmpC.r;
    s[b + T0 + 1] = tmpC.g;
    s[b + T0 + 2] = tmpC.b;
    if (o.tintEnd !== undefined) tmpC.set(o.tintEnd);
    s[b + T1] = tmpC.r;
    s[b + T1 + 1] = tmpC.g;
    s[b + T1 + 2] = tmpC.b;
    s[b + ADD] = o.add ?? (this.info.blend === 'add' ? 1 : 0);
    s[b + EMIS] = o.emissive ?? 0;
    s[b + LIT] = o.lit ?? 0;
    const flip = o.flip ?? 'u';
    s[b + FLIP] = (flip !== 'none' && r() < 0.5 ? 1 : 0) + (flip === 'uv' && r() < 0.5 ? 2 : 0);
    s[b + GY] = o.ground ?? -1e4;
    s[b + SOFT] = o.soft ?? 0;
    s[b + STR] = o.axis ? -1 : (o.stretch ?? 0);
    s[b + SEASE] = o.sizeEase ?? 1;
    const lc = o.light;
    s[b + L] = lc ? lc.r : 0.05;
    s[b + L + 1] = lc ? lc.g : 0.055;
    s[b + L + 2] = lc ? lc.b : 0.065;
    s[b + SEED] = r() * 100;
    s[b + PIV] = o.pivot ?? 0;
    s[b + RECOL] = o.recolor ?? 0;
    s[b + SWAY] = o.sway ?? 0;
    s[b + AX] = o.axis ? o.axis.x : 0;
    s[b + AX + 1] = o.axis ? o.axis.y : 0;
    s[b + AX + 2] = o.axis ? o.axis.z : 0;
    s[b + PULL] = o.pull ? o.pull.x : 0;
    s[b + PULL + 1] = o.pull ? o.pull.y : 0;
    s[b + PULL + 2] = o.pull ? o.pull.z : 0;
    s[b + PULLK] = o.pull ? (o.pullK ?? 6) : 0;
    s[b + MINY] = o.minY ?? 0;
    s[b + DIST] = o.shimmer ?? 0;
    s[b + SMK] = o.smoke ?? (o.steam ? 0.6 : 0);
    s[b + SMK0] = o.smokeFade ? o.smokeFade[0] : 1e4;
    s[b + SMK1] = o.smokeFade ? Math.max(o.smokeFade[0] + 0.01, o.smokeFade[1]) : 1e4 + 1;
    s[b + SMKL] = o.smokeLinger ?? 0.15;
    s[b + STEAM] = o.steam ? 1 : 0;
    return i;
  }

  setPos(i: number, p: THREE.Vector3): void {
    if (i < 0 || i >= this.live) return;
    const b = i * STRIDE;
    this.st[b + P] = p.x;
    this.st[b + P + 1] = p.y;
    this.st[b + P + 2] = p.z;
  }

  clear(): void {
    this.live = 0;
    this.geo.instanceCount = 0;
  }

  update(dt: number, cam: THREE.Camera, time: number): void {
    const s = this.st;
    const frames = this.info.frames;
    let n = 0;
    for (let i = 0; i < this.live; i++) {
      const b = i * STRIDE;
      const age = s[b + AGE] + dt;
      if (age >= s[b + LIFE]) continue;
      if (n !== i) s.copyWithin(n * STRIDE, b, b + STRIDE);
      const c = n * STRIDE;
      s[c + AGE] = age;
      const drag = s[c + DRAG];
      const k = drag > 0 ? Math.exp(-drag * dt) : 1;
      let vx = s[c + V] * k;
      let vy = s[c + V + 1] * k - s[c + GRAV] * dt;
      let vz = s[c + V + 2] * k;
      const pk = s[c + PULLK];
      if (pk > 0) {
        vx += (s[c + PULL] - s[c + P]) * pk * dt;
        vy += (s[c + PULL + 1] - s[c + P + 1]) * pk * dt;
        vz += (s[c + PULL + 2] - s[c + P + 2]) * pk * dt;
        const dd = Math.exp(-3 * dt);
        vx *= dd;
        vy *= dd;
        vz *= dd;
      }
      s[c + V] = vx;
      s[c + V + 1] = vy;
      s[c + V + 2] = vz;
      const sway = s[c + SWAY];
      const sd = s[c + SEED];
      s[c + P] += (vx + (sway ? Math.sin(time * 0.9 + sd) * sway : 0)) * dt;
      s[c + P + 1] += vy * dt;
      s[c + P + 2] += (vz + (sway ? Math.cos(time * 0.7 + sd * 1.3) * sway : 0)) * dt;
      const my = s[c + MINY];
      if (my > 0 && s[c + P + 1] < s[c + GY] + my) {
        s[c + P + 1] = s[c + GY] + my;
        if (s[c + V + 1] < 0) s[c + V + 1] = 0;
      }
      s[c + ROT] += s[c + SPIN] * dt;
      n++;
    }
    this.live = n;
    this.geo.instanceCount = n;
    if (!n) return;
    const e = cam.matrixWorldInverse.elements;
    for (let i = 0; i < n; i++) {
      const b = i * STRIDE;
      this.keys[i] = e[2] * s[b + P] + e[6] * s[b + P + 1] + e[10] * s[b + P + 2];
      this.order[i] = i;
    }
    const ord = this.order;
    const key = this.keys;
    for (let i = 1; i < n; i++) {
      const o = ord[i];
      const kv = key[o];
      let j = i - 1;
      while (j >= 0 && key[ord[j]] > kv) {
        ord[j + 1] = ord[j];
        j--;
      }
      ord[j + 1] = o;
    }
    const A = this.attrs;
    const aPos = A.iPos.array as Float32Array;
    const aAx = A.iAxis.array as Float32Array;
    const aSz = A.iSize.array as Float32Array;
    const aCol = A.iColor.array as Float32Array;
    const aLt = A.iLight.array as Float32Array;
    const aMisc = A.iMisc.array as Float32Array;
    const aFx = A.iFx.array as Float32Array;
    for (let j = 0; j < n; j++) {
      const b = ord[j] * STRIDE;
      const o = j * 4;
      const life = s[b + LIFE];
      const age = s[b + AGE];
      const k = age / life;
      aPos[o] = s[b + P];
      aPos[o + 1] = s[b + P + 1];
      aPos[o + 2] = s[b + P + 2];
      const smk = s[b + SMK];
      if (smk > 0) {
        const t0 = s[b + SMK0];
        const x = Math.min(1, Math.max(0, (age - t0) / (s[b + SMK1] - t0)));
        const e = x * x * (3 - 2 * x);
        const m = smk * (1 - (1 - s[b + SMKL]) * e);
        aPos[o + 3] = (s[b + STEAM] > 0 ? 3 : 1) + Math.min(0.999, m);
      } else aPos[o + 3] = 0;
      const str = s[b + STR];
      if (str < 0) {
        aAx[o] = s[b + AX];
        aAx[o + 1] = s[b + AX + 1];
        aAx[o + 2] = s[b + AX + 2];
        aAx[o + 3] = -1;
      } else {
        aAx[o] = s[b + V];
        aAx[o + 1] = s[b + V + 1];
        aAx[o + 2] = s[b + V + 2];
        aAx[o + 3] = str;
      }
      const ease = s[b + SEASE];
      const ke = ease === 1 ? k : 1 - Math.pow(1 - k, ease);
      const w = s[b + W0] + (s[b + W1] - s[b + W0]) * ke;
      aSz[o] = w;
      aSz[o + 1] = w * s[b + ASP];
      aSz[o + 2] = s[b + ROT];
      const g = s[b + GAMMA];
      let f: number;
      if (g > 0) f = s[b + F0] + (frames - 1 - s[b + F0]) * Math.pow(k, g);
      else {
        f = s[b + F0] + age * s[b + FPS];
        f = s[b + LOOP] > 0 ? f % frames : Math.min(f, frames - 1);
      }
      aSz[o + 3] = Math.max(0, Math.min(f, frames - 1 + (s[b + LOOP] > 0 ? 0.999 : 0)));
      const fin = s[b + FIN];
      const fout = s[b + FOUT];
      let a = s[b + ALPHA];
      if (fin > 0 && age < fin) a *= age / fin;
      if (fout > 0 && k > 1 - fout) a *= (1 - k) / fout;
      const ae = s[b + AEASE];
      if (ae > 0) a *= Math.pow(1 - k, ae);
      aCol[o] = s[b + T0] + (s[b + T1] - s[b + T0]) * k;
      aCol[o + 1] = s[b + T0 + 1] + (s[b + T1 + 1] - s[b + T0 + 1]) * k;
      aCol[o + 2] = s[b + T0 + 2] + (s[b + T1 + 2] - s[b + T0 + 2]) * k;
      aCol[o + 3] = a;
      aLt[o] = s[b + L];
      aLt[o + 1] = s[b + L + 1];
      aLt[o + 2] = s[b + L + 2];
      aLt[o + 3] = s[b + LIT];
      aMisc[o] = s[b + ADD];
      aMisc[o + 1] = s[b + FLIP] + (s[b + LOOP] > 0 ? 4 : 0);
      aMisc[o + 2] = s[b + GY];
      aMisc[o + 3] = s[b + SOFT];
      aFx[o] = s[b + EMIS];
      aFx[o + 1] = s[b + PIV];
      aFx[o + 2] = s[b + RECOL];
      aFx[o + 3] = s[b + DIST];
    }
    for (const nm of ATTRS) {
      const at = A[nm];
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
