import * as THREE from 'three';
import { PREMUL_BLEND, SHARED_FRAG, SHARED_PARS, type Shared } from './glsl';

export const BOLT_POINTS = 65;
const VPL = BOLT_POINTS * 2;
const VPS = VPL * 2;
const IPS = (BOLT_POINTS - 1) * 6 * 2;

const VERT = `
#define N_STRANDS __N__
uniform vec4 uA[N_STRANDS];
uniform vec4 uB[N_STRANDS];
uniform float uPx;
uniform vec2 uViewport;
attribute vec3 aPrev;
attribute vec3 aNext;
attribute vec3 aInfo;
attribute vec3 aSide;
varying float vAcross;
varying float vExt;
varying float vHw;
varying float vCore;
varying vec2 vI;
varying float vAlong;
varying float vHead;
varying float vBoost;
varying float vLayer;
#ifdef MIRROR
varying vec3 vW;
varying float vAbove;
#endif
vec3 place(vec3 p, float plane) {
#ifdef MIRROR
  p.y = 2.0 * plane - p.y;
#endif
  return p;
}
void main() {
  int s = int(aSide.y + 0.5);
  vec4 A = uA[s];
  vec4 B = uB[s];
  float on = A.x + A.y;
#ifdef MIRROR
  on *= B.w;
#endif
  if (on <= 0.0 || aInfo.y <= 0.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  float head = fract(B.x);
  float boost = floor(B.x) * 0.25;
  vec3 p = place(position, B.z);
  vec4 vp = viewMatrix * vec4(p, 1.0);
  vec4 c = projectionMatrix * vp;
  vec4 cp = projectionMatrix * viewMatrix * vec4(place(aPrev, B.z), 1.0);
  vec4 cn = projectionMatrix * viewMatrix * vec4(place(aNext, B.z), 1.0);
  vec2 hv = uViewport * 0.5;
  vec2 sc = c.xy / c.w * hv;
  vec2 d1 = sc - cp.xy / cp.w * hv;
  vec2 d2 = cn.xy / cn.w * hv - sc;
  float l1 = length(d1);
  float l2 = length(d2);
  d1 = l1 > 1e-3 ? d1 / l1 : (l2 > 1e-3 ? d2 / l2 : vec2(0.0, 1.0));
  d2 = l2 > 1e-3 ? d2 / l2 : d1;
  vec2 t = d1 + d2;
  float lt = length(t);
  t = lt > 1e-3 ? t / lt : d1;
  vec2 n = vec2(-t.y, t.x);
  float miter = min(1.0 / max(dot(n, vec2(-d1.y, d1.x)), 0.5), 2.0);
  float k = projectionMatrix[1][1] * hv.y / c.w;
  float hw = A.z * aInfo.y * k;
  float core = A.w * aInfo.y * k;
#ifdef MIRROR
  hw *= 1.5;
  core *= 1.6;
#endif
  float coreDrawn = max(core, 0.75 * uPx);
  float ext = aSide.z > 0.5 ? max(hw, 2.0) : coreDrawn * 4.0 + 1.0;
  if (B.y > 0.0) {
    float dist = length(vp.xyz);
    vec4 cb = projectionMatrix * vec4(vp.xyz * max(0.05, 1.0 - B.y / max(dist, 1e-3)), 1.0);
    c.z = cb.z / cb.w * c.w;
  }
  c.xy += n * (aSide.x * ext * miter) / hv * c.w;
  gl_Position = c;
  vAcross = aSide.x * ext;
  vExt = ext;
  vHw = max(hw, 1.0);
  vCore = coreDrawn;
  vI = vec2(A.x * aInfo.z * clamp(core / coreDrawn, 0.25, 1.0), A.y * aInfo.z);
  vAlong = aInfo.x;
  vHead = head < 1e-4 ? 1.0 : head;
  vBoost = head < 1e-4 ? 0.0 : boost;
  vLayer = aSide.z;
#ifdef MIRROR
  vW = p;
  vAbove = max(0.0, position.y - B.z);
  vI *= B.w;
#endif
}`;

const FRAG = `
${SHARED_PARS}
${SHARED_FRAG}
uniform vec3 uCoreCol;
uniform vec3 uGlowCol;
varying float vAcross;
varying float vExt;
varying float vHw;
varying float vCore;
varying vec2 vI;
varying float vAlong;
varying float vHead;
varying float vBoost;
varying float vLayer;
#ifdef MIRROR
varying vec3 vW;
varying float vAbove;
#endif
void main() {
  float behind = vHead - vAlong;
  float m = clamp(behind * 160.0 + 0.5, 0.0, 1.0);
  if (m <= 0.0) discard;
  m *= 1.0 + vBoost * exp(-max(behind, 0.0) * 22.0);
  float d = abs(vAcross);
  float edge = 1.0 - smoothstep(0.7, 1.0, d / vExt);
  vec3 c;
  if (vLayer > 0.5) {
    float x = d / vHw;
    c = uGlowCol * (exp(-x * 5.0) * 0.55 + exp(-x * x * 2.6) * 0.45) * vI.y;
  } else {
    float core = exp(-(d * d) / (vCore * vCore) * 1.3);
    float fringe = exp(-d / (vCore * 1.1));
    c = uCoreCol * core * vI.x + uGlowCol * fringe * (0.45 * vI.x + 0.2 * vI.y);
  }
  c *= edge;
#ifdef MIRROR
  float wet = uHasWater > 0.5 ? texture(uWater, vfxPaintUv()).r : 0.4;
  float rip = texture(uNoise, vec2(vW.x * 0.35 + vW.z * 0.21, vW.y * 1.6 + vW.z * 0.4)).r;
  c *= wet * wet * smoothstep(0.15, 0.75, rip) * 1.6 * exp(-vAbove * 0.45);
#endif
  gl_FragColor = vec4(c * m, 0.0);
}`;

let seedA = 1;
let seedB = 1;
function rngA(): number {
  let t = (seedA += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function rngB(): number {
  let t = (seedB += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export interface BoltPathOpts {
  rough: number;
  grow?: number;
  side: THREE.Vector3;
  sideW?: number;
  depthW?: number;
  coarse?: number;
  seedA: number;
  seedB: number;
  yMin?: number;
  yMax?: number;
}

const _t = new THREE.Vector3();
const _u = new THREE.Vector3();
const _w = new THREE.Vector3();

export function boltPath(out: Float32Array, a: THREE.Vector3, b: THREE.Vector3, levels: number, o: BoltPathOpts, offset = 0): number {
  const L = Math.max(1, Math.min(6, levels | 0));
  const n = (1 << L) + 1;
  const base = offset * 3;
  seedA = o.seedA >>> 0 || 1;
  seedB = o.seedB >>> 0 || 1;
  out[base] = a.x;
  out[base + 1] = a.y;
  out[base + 2] = a.z;
  const e = base + (n - 1) * 3;
  out[e] = b.x;
  out[e + 1] = b.y;
  out[e + 2] = b.z;
  const grow = o.grow ?? 1.1;
  const sideW = o.sideW ?? 1;
  const depthW = o.depthW ?? 0.45;
  const coarse = o.coarse ?? 2;
  const yMin = o.yMin ?? -Infinity;
  const yMax = o.yMax ?? Infinity;
  let rel = o.rough;
  for (let lv = 0; lv < L; lv++) {
    const step = (n - 1) >> (lv + 1);
    const rnd = lv < coarse ? rngA : rngB;
    for (let i = step; i < n - 1; i += step * 2) {
      const ia = base + (i - step) * 3;
      const ib = base + (i + step) * 3;
      const ax = out[ia];
      const ay = out[ia + 1];
      const az = out[ia + 2];
      _t.set(out[ib] - ax, out[ib + 1] - ay, out[ib + 2] - az);
      const len = _t.length() || 1e-4;
      _t.multiplyScalar(1 / len);
      _u.copy(o.side).addScaledVector(_t, -o.side.dot(_t));
      if (_u.lengthSq() < 1e-6) _u.set(_t.y, -_t.x, 0);
      if (_u.lengthSq() < 1e-6) _u.set(0, _t.z, -_t.y);
      _u.normalize();
      _w.crossVectors(_t, _u);
      let x = rnd() * 2 - 1;
      if (rnd() < 0.14) x *= 1.75;
      const y = rnd() * 2 - 1;
      const f = (0.5 + (rnd() - 0.5) * 0.4) * len;
      const amp = rel * len;
      const p = base + i * 3;
      out[p] = ax + _t.x * f + _u.x * x * amp * sideW + _w.x * y * amp * depthW;
      out[p + 1] = Math.min(yMax, Math.max(yMin, ay + _t.y * f + _u.y * x * amp * sideW + _w.y * y * amp * depthW));
      out[p + 2] = az + _t.z * f + _u.z * x * amp * sideW + _w.z * y * amp * depthW;
    }
    rel *= grow;
  }
  return n;
}

export function pathLength(pts: Float32Array, n: number, offset = 0): number {
  let l = 0;
  for (let i = offset + 1; i < offset + n; i++) {
    const a = (i - 1) * 3;
    const b = i * 3;
    l += Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1], pts[b + 2] - pts[a + 2]);
  }
  return l;
}

export function pathPoint(pts: Float32Array, i: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
}

export interface StrandTaper {
  w0?: number;
  w1?: number;
  i0?: number;
  i1?: number;
  ends?: number;
}

export class BoltSystem {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly mirror: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly pos: THREE.BufferAttribute;
  private readonly prev: THREE.BufferAttribute;
  private readonly next: THREE.BufferAttribute;
  private readonly info: THREE.BufferAttribute;
  private readonly attrs: THREE.BufferAttribute[];
  private readonly A: THREE.Vector4[];
  private readonly B: THREE.Vector4[];
  private readonly gen: Int32Array;
  private readonly busy: Uint8Array;
  private readonly born: Float64Array;
  private readonly uPx = { value: 1 };
  private readonly smA = new Float32Array(BOLT_POINTS * 3);
  private readonly smB = new Float32Array(BOLT_POINTS * 3);
  private stamp = 0;
  live = 0;
  dropped = 0;

  constructor(
    readonly capacity: number,
    shared: Shared,
    order: number,
    mirrorOrder: number,
  ) {
    const cap = Math.min(64, capacity);
    this.capacity = cap;
    const nv = cap * VPS;
    const mk = (size: number): THREE.BufferAttribute => new THREE.BufferAttribute(new Float32Array(nv * size), size).setUsage(THREE.DynamicDrawUsage);
    this.pos = mk(3);
    this.prev = mk(3);
    this.next = mk(3);
    this.info = mk(3);
    this.attrs = [this.pos, this.prev, this.next, this.info];
    const side = new Float32Array(nv * 3);
    for (let s = 0; s < cap; s++) {
      for (let j = 0; j < VPS; j++) {
        const v = s * VPS + j;
        side[v * 3] = j & 1 ? 1 : -1;
        side[v * 3 + 1] = s;
        side[v * 3 + 2] = j < VPL ? 0 : 1;
      }
    }
    const idx = new Uint16Array(cap * IPS);
    let k = 0;
    for (let s = 0; s < cap; s++) {
      for (let layer = 0; layer < 2; layer++) {
        for (let j = 0; j < BOLT_POINTS - 1; j++) {
          const v0 = s * VPS + layer * VPL + j * 2;
          idx[k++] = v0;
          idx[k++] = v0 + 2;
          idx[k++] = v0 + 1;
          idx[k++] = v0 + 1;
          idx[k++] = v0 + 2;
          idx[k++] = v0 + 3;
        }
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', this.pos);
    this.geo.setAttribute('aPrev', this.prev);
    this.geo.setAttribute('aNext', this.next);
    this.geo.setAttribute('aInfo', this.info);
    this.geo.setAttribute('aSide', new THREE.BufferAttribute(side, 3));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.geo.setDrawRange(0, 0);
    this.A = Array.from({ length: cap }, () => new THREE.Vector4());
    this.B = Array.from({ length: cap }, () => new THREE.Vector4());
    this.gen = new Int32Array(cap);
    this.busy = new Uint8Array(cap);
    this.born = new Float64Array(cap);
    const uniforms = {
      ...shared,
      uA: { value: this.A },
      uB: { value: this.B },
      uPx: this.uPx,
      uCoreCol: { value: new THREE.Vector3(2.7, 2.5, 3.0) },
      uGlowCol: { value: new THREE.Vector3(0.5, 0.36, 0.85) },
    };
    const vert = VERT.replace('__N__', String(cap));
    const mat = (mirror: boolean): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({
        name: mirror ? 'vfx-bolts-mirror' : 'vfx-bolts',
        uniforms,
        vertexShader: vert,
        fragmentShader: FRAG,
        defines: mirror ? { MIRROR: 1 } : {},
        ...PREMUL_BLEND,
      });
    this.mesh = new THREE.Mesh(this.geo, mat(false));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.name = 'vfx-bolts';
    this.mirror = new THREE.Mesh(this.geo, mat(true));
    this.mirror.frustumCulled = false;
    this.mirror.renderOrder = mirrorOrder;
    this.mirror.name = 'vfx-bolts-mirror';
    this.group.add(this.mirror, this.mesh);
  }

  take(): number {
    let at = -1;
    for (let i = 0; i < this.capacity; i++) {
      if (!this.busy[i]) {
        at = i;
        break;
      }
    }
    if (at < 0) {
      let old = Infinity;
      for (let i = 0; i < this.capacity; i++) {
        if (this.born[i] < old) {
          old = this.born[i];
          at = i;
        }
      }
      this.dropped++;
    } else this.live++;
    this.busy[at] = 1;
    this.born[at] = ++this.stamp;
    this.gen[at] = (this.gen[at] + 1) & 0xffff;
    this.A[at].set(0, 0, 0.1, 0.01);
    this.B[at].set(0, 0, 0, 0);
    this.updateRange();
    return this.gen[at] * 64 + at;
  }

  private slot(h: number): number {
    const i = h & 63;
    return i < this.capacity && this.busy[i] && this.gen[i] === h >> 6 ? i : -1;
  }

  alive(h: number): boolean {
    return this.slot(h) >= 0;
  }

  shape(h: number, pts: Float32Array, n: number, taper: StrandTaper = {}, offset = 0): void {
    const s = this.slot(h);
    if (s < 0) return;
    n = Math.max(2, Math.min(BOLT_POINTS, n));
    this.write(s, 0, pts, offset, n, taper);
    const A = this.smA;
    const B = this.smB;
    for (let i = 0, o = offset * 3; i < n * 3; i++) A[i] = pts[o + i];
    const rr = n >= 33 ? 3 : n >= 17 ? 2 : 1;
    for (let pass = 0; pass < 2; pass++) {
      const src = pass === 0 ? A : B;
      const dst = pass === 0 ? B : A;
      for (let j = 0; j < n; j++) {
        const w = Math.min(rr, j, n - 1 - j);
        let x = 0;
        let y = 0;
        let z = 0;
        for (let q = j - w; q <= j + w; q++) {
          x += src[q * 3];
          y += src[q * 3 + 1];
          z += src[q * 3 + 2];
        }
        const f = 1 / (2 * w + 1);
        dst[j * 3] = x * f;
        dst[j * 3 + 1] = y * f;
        dst[j * 3 + 2] = z * f;
      }
    }
    this.write(s, 1, A, 0, n, taper);
    const start = s * VPS * 3;
    for (const a of this.attrs) {
      a.addUpdateRange(start, VPS * 3);
      a.needsUpdate = true;
    }
  }

  private write(s: number, layer: number, pts: Float32Array, offset: number, n: number, taper: StrandTaper): void {
    const P = this.pos.array as Float32Array;
    const Pv = this.prev.array as Float32Array;
    const Nx = this.next.array as Float32Array;
    const I = this.info.array as Float32Array;
    const w0 = taper.w0 ?? 1;
    const w1 = taper.w1 ?? 1;
    const i0 = taper.i0 ?? 1;
    const i1 = taper.i1 ?? 1;
    const ends = taper.ends ?? 0;
    const o = offset * 3;
    for (let j = 0; j < BOLT_POINTS; j++) {
      const jj = Math.min(j, n - 1);
      const u = jj / (n - 1);
      const px = pts[o + jj * 3];
      const py = pts[o + jj * 3 + 1];
      const pz = pts[o + jj * 3 + 2];
      let ax: number, ay: number, az: number, bx: number, by: number, bz: number;
      if (jj > 0) {
        ax = pts[o + (jj - 1) * 3];
        ay = pts[o + (jj - 1) * 3 + 1];
        az = pts[o + (jj - 1) * 3 + 2];
      } else {
        ax = 2 * px - pts[o + 3];
        ay = 2 * py - pts[o + 4];
        az = 2 * pz - pts[o + 5];
      }
      if (jj < n - 1) {
        bx = pts[o + (jj + 1) * 3];
        by = pts[o + (jj + 1) * 3 + 1];
        bz = pts[o + (jj + 1) * 3 + 2];
      } else {
        bx = 2 * px - ax;
        by = 2 * py - ay;
        bz = 2 * pz - az;
      }
      let w = j < n ? w0 + (w1 - w0) * u : 0;
      let it = i0 + (i1 - i0) * u;
      if (ends > 0) {
        const e = Math.min(1, u / ends, (1 - u) / ends);
        it *= e * e * (3 - 2 * e);
        w *= 0.5 + 0.5 * e;
      }
      for (let side = 0; side < 2; side++) {
        const v = (s * VPS + layer * VPL + j * 2 + side) * 3;
        P[v] = px;
        P[v + 1] = py;
        P[v + 2] = pz;
        Pv[v] = ax;
        Pv[v + 1] = ay;
        Pv[v + 2] = az;
        Nx[v] = bx;
        Nx[v + 1] = by;
        Nx[v + 2] = bz;
        I[v] = u;
        I[v + 1] = w;
        I[v + 2] = it;
      }
    }
  }

  setup(h: number, width: number, core: number, floorY: number, reflect: number, nearer = 0): void {
    const s = this.slot(h);
    if (s < 0) return;
    this.A[s].z = width;
    this.A[s].w = core;
    this.B[s].y = nearer;
    this.B[s].z = floorY;
    this.B[s].w = reflect;
  }

  set(h: number, core: number, glow: number, head = 1, boost = 0): void {
    const s = this.slot(h);
    if (s < 0) return;
    this.A[s].x = Math.max(0, core);
    this.A[s].y = Math.max(0, glow);
    const hd = head >= 0.9999 ? 0 : Math.max(1e-3, head);
    this.B[s].x = Math.round(Math.max(0, Math.min(3, boost)) * 4) + hd;
  }

  release(h: number): void {
    const s = this.slot(h);
    if (s < 0) return;
    this.busy[s] = 0;
    this.A[s].x = this.A[s].y = 0;
    this.live--;
    this.updateRange();
  }

  private updateRange(): void {
    let top = 0;
    for (let i = this.capacity - 1; i >= 0; i--) {
      if (this.busy[i]) {
        top = i + 1;
        break;
      }
    }
    this.geo.setDrawRange(0, top * IPS);
  }

  update(pixelRatio: number): void {
    this.uPx.value = pixelRatio;
  }

  clear(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.busy[i] = 0;
      this.A[i].x = this.A[i].y = 0;
    }
    this.live = 0;
    this.geo.setDrawRange(0, 0);
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
    (this.mirror.material as THREE.Material).dispose();
  }
}

const SKY_VERT = `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const SKY_FRAG = `
uniform vec3 uCol;
uniform float uLevel;
uniform float uAir;
uniform vec4 uLine;
uniform float uAspect;
varying vec2 vUv;
float column() {
  vec2 a = uLine.xy;
  vec2 ab = uLine.zw - a;
  float h = clamp(dot(vUv - a, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
  vec2 q = vUv - (a + ab * h);
  q.x *= uAspect;
  return exp(-dot(q, q) * 70.0);
}
void main() {
  float col = column();
#ifdef AIR
  float sky = smoothstep(0.05, 1.0, vUv.y);
  gl_FragColor = vec4(uCol * uLevel * uAir * (sky * 0.35 + col * 0.6), 0.0);
#else
  gl_FragColor = vec4(uCol * uLevel * (0.75 + 0.25 * vUv.y), 1.0);
#endif
}`;

export class SkyFlash {
  readonly group = new THREE.Group();
  private readonly geo: THREE.BufferGeometry;
  private readonly u = {
    uCol: { value: new THREE.Vector3(1, 1, 1) },
    uLevel: { value: 0 },
    uAir: { value: 0.12 },
    uLine: { value: new THREE.Vector4(0.5, 0.5, 0.5, 1.2) },
    uAspect: { value: 1 },
  };
  private level = 0;
  private tau = 0.05;
  private readonly lift: THREE.Mesh;
  private readonly air: THREE.Mesh;

  constructor(order: number) {
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.geo.setDrawRange(0, 0);
    this.lift = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        name: 'vfx-sky-lift',
        uniforms: this.u,
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.DstColorFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
      }),
    );
    this.air = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        name: 'vfx-sky-air',
        uniforms: this.u,
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        defines: { AIR: 1 },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneMinusDstColorFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
      }),
    );
    for (const m of [this.lift, this.air]) {
      m.frustumCulled = false;
      m.renderOrder = order;
      this.group.add(m);
    }
    this.air.renderOrder = order + 1;
  }

  flash(gain: number, tau: number, color: THREE.Color, foot: THREE.Vector2, top: THREE.Vector2, aspect: number): void {
    if (gain < this.level) return;
    this.level = gain;
    this.tau = Math.max(0.01, tau);
    this.u.uCol.value.set(color.r, color.g, color.b);
    this.u.uLine.value.set(foot.x, foot.y, top.x, top.y);
    this.u.uAspect.value = aspect;
    this.u.uLevel.value = gain;
    this.geo.setDrawRange(0, 3);
  }

  get live(): number {
    return this.level > 0 ? 1 : 0;
  }

  update(dt: number): void {
    if (this.level <= 0) return;
    this.level *= Math.exp(-dt / this.tau);
    if (this.level < 0.01) this.clear();
    else this.u.uLevel.value = this.level;
  }

  clear(): void {
    this.level = 0;
    this.u.uLevel.value = 0;
    this.geo.setDrawRange(0, 0);
  }

  dispose(): void {
    this.geo.dispose();
    (this.lift.material as THREE.Material).dispose();
    (this.air.material as THREE.Material).dispose();
  }
}
