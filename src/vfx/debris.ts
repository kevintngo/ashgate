import * as THREE from 'three';
import { PREMUL_BLEND, SHARED_PARS, type Shared } from './glsl';

export type DebrisKind = 'plate' | 'chip' | 'case' | 'crystal' | 'shard';

const SOLID_VERT = `
${SHARED_PARS}
attribute vec3 iColor;
attribute vec4 iInfo;
#ifdef VARIANTS
attribute float aShape;
#endif
varying vec3 vN;
varying vec3 vW;
varying vec3 vCol;
varying vec4 vInfo;
void main() {
#ifdef VARIANTS
  if (abs(aShape - iInfo.w) > 0.5) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
#endif
  mat4 m = modelMatrix * instanceMatrix;
  vec4 w = m * vec4(position, 1.0);
  vN = normalize(mat3(m) * normal);
  vW = w.xyz;
  vCol = iColor;
  vInfo = iInfo;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SOLID_FRAG = `
${SHARED_PARS}
uniform vec3 uAmbient;
uniform float uSpec;
uniform float uRough;
varying vec3 vN;
varying vec3 vW;
varying vec3 vCol;
varying vec4 vInfo;
void main() {
  float d = texture(uNoise, vW.xz * 3.1 + vW.y * 1.7 + vInfo.z).a;
  if (d < vInfo.x) discard;
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  if (dot(n, v) < 0.0) n = -n;
  vec3 k = normalize(uKeyDir);
  vec3 lit = vCol * (uAmbient * 1.6 + uKeyCol * max(dot(n, k), 0.0) * 0.55);
  vec3 h = normalize(k + v);
  float spec = pow(max(dot(n, h), 0.0), mix(36.0, 10.0, uRough)) * uSpec;
  lit += uKeyCol * spec * mix(0.6, 0.12, uRough) * mix(vec3(1.0), vCol * 2.0, uRough);
  lit = mix(lit, min(lit, vCol * 1.0 + 0.01), uRough);
  float grime = texture(uNoise, vW.xz * 2.3 + vW.y * 0.9 + vInfo.z * 0.37).b;
  float scratch = smoothstep(0.7, 0.76, texture(uNoise, vec2(vW.x * 9.0 + vW.z * 3.0, vW.z * 1.3) + vInfo.z).g);
  lit *= mix(1.0, (0.45 + 0.75 * grime) * (1.0 + scratch * 0.6), uRough);
  vec3 c = lit + vCol * vfxFlashLight(vW, n) * 0.8;
  float heat = vInfo.y;
  c += vec3(1.6, 0.45, 0.08) * heat * heat * (0.4 + 0.6 * (1.0 - abs(dot(n, v))));
  gl_FragColor = vec4(c, 1.0);
}`;

const ICE_FRAG = `
${SHARED_PARS}
uniform vec3 uAmbient;
varying vec3 vN;
varying vec3 vW;
varying vec3 vCol;
varying vec4 vInfo;
void main() {
  float d = texture(uNoise, vW.xz * 2.7 + vW.y * 1.3 + vInfo.z).a;
  if (d < vInfo.x) discard;
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  float facing = dot(n, v);
  if (facing < 0.0) { n = -n; facing = -facing; }
  float fres = pow(1.0 - facing, 2.2);
  float cloud = texture(uNoise, vW.xy * 2.3 + vec2(vW.z, vInfo.z)).b;
  float crack = smoothstep(0.62, 0.66, texture(uNoise, vW.zy * 4.1 + vInfo.z * 0.3).g);
  vec3 deep = vec3(0.06, 0.17, 0.3) + vec3(0.12, 0.2, 0.26) * cloud;
  vec3 rim = vec3(0.78, 0.92, 1.0);
  vec3 c = mix(deep, rim, fres) + vec3(0.6, 0.8, 1.0) * crack * 0.35;
  vec3 k = normalize(uKeyDir);
  vec3 h = normalize(k + v);
  c += uKeyCol * pow(max(dot(n, h), 0.0), 60.0) * 1.4;
  c += vfxFlashLight(vW, n) * 0.6;
  c += uAmbient * 0.8;
  c *= vCol;
  float a = clamp(0.42 + 0.55 * fres + crack * 0.2, 0.0, 1.0);
  gl_FragColor = vec4(c * a, a * 0.92);
}`;

function crystalGeometry(): THREE.BufferGeometry {
  const pts = [new THREE.Vector2(0, -0.05), new THREE.Vector2(0.5, 0), new THREE.Vector2(0.46, 0.72), new THREE.Vector2(0, 1)];
  const g = new THREE.LatheGeometry(pts, 6).toNonIndexed();
  g.computeVertexNormals();
  return g;
}
function shardGeometry(): THREE.BufferGeometry {
  const g = new THREE.OctahedronGeometry(0.5, 0);
  g.scale(0.55, 1.6, 0.35);
  g.computeVertexNormals();
  return g;
}
const PANELS: { pts: number[][]; depth: number; bend: number; twist: number }[] = [
  { pts: [[-0.13, -0.07], [-0.05, -0.095], [0.01, -0.07], [0.06, -0.085], [0.135, -0.03], [0.105, 0.02], [0.125, 0.08], [0.03, 0.092], [-0.02, 0.07], [-0.08, 0.085], [-0.125, 0.025]], depth: 0.022, bend: 1.3, twist: -0.6 },
  { pts: [[-0.19, -0.03], [-0.1, -0.045], [0.02, -0.035], [0.12, -0.05], [0.2, -0.015], [0.17, 0.02], [0.09, 0.035], [-0.03, 0.03], [-0.14, 0.045], [-0.2, 0.015]], depth: 0.016, bend: 3.2, twist: 0.4 },
  { pts: [[-0.11, -0.08], [0.0, -0.06], [0.13, -0.09], [0.07, -0.01], [0.1, 0.05], [0.0, 0.03], [-0.04, 0.1], [-0.08, 0.02]], depth: 0.024, bend: 0.6, twist: 1.2 },
  { pts: [[-0.08, -0.08], [0.07, -0.085], [0.085, 0.0], [0.04, 0.03], [0.06, 0.08], [-0.07, 0.085], [-0.085, 0.01]], depth: 0.032, bend: 4.0, twist: 0.0 },
];

function plateGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const shp: number[] = [];
  PANELS.forEach((pn, k) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pn.pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: pn.depth, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -pn.depth / 2);
    g.rotateX(-Math.PI / 2);
    const pa = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i);
      const z = pa.getZ(i);
      pa.setY(i, pa.getY(i) + pn.bend * x * x + pn.twist * x * z);
    }
    const gg = g.index ? g.toNonIndexed() : g;
    gg.computeVertexNormals();
    const P = gg.attributes.position as THREE.BufferAttribute;
    const N = gg.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      nrm.push(N.getX(i), N.getY(i), N.getZ(i));
      shp.push(k);
    }
    g.dispose();
    if (gg !== g) gg.dispose();
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  out.setAttribute('aShape', new THREE.Float32BufferAttribute(shp, 1));
  return out;
}
function chipGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(0.5, 0);
  g.computeVertexNormals();
  return g;
}
function caseGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.5, 0.5, 3.2, 8, 1);
  g.rotateZ(Math.PI / 2);
  return g;
}

const GEO: Record<DebrisKind, () => THREE.BufferGeometry> = { plate: plateGeometry, chip: chipGeometry, case: caseGeometry, crystal: crystalGeometry, shard: shardGeometry };
const REST_HALF: Record<DebrisKind, number> = { plate: 0.02, chip: 0.4, case: 0.5, crystal: 0.43, shard: 0.18 };
const LIE: Record<DebrisKind, 0 | 1 | 2> = { plate: 1, chip: 0, case: 1, crystal: 2, shard: 2 };

export interface DebrisOpts {
  p: THREE.Vector3;
  v?: THREE.Vector3;
  spin?: number;
  spinAxis?: THREE.Vector3;
  quat?: THREE.Quaternion;
  scale: number | THREE.Vector3;
  life: number;
  color?: THREE.ColorRepresentation;
  heat?: number;
  cool?: number;
  grav?: number;
  bounce?: number;
  ground?: number;
  hold?: boolean;
  grow?: number;
  delay?: number;
  dissolve?: number;
  drag?: number;
}

const P = 0;
const V = 3;
const Q = 6;
const W = 10;
const S = 13;
const AGE = 16;
const LIFE = 17;
const GY = 18;
const REST = 19;
const GRAV = 20;
const HEAT = 21;
const COOL = 22;
const HOLD = 23;
const GROW = 24;
const DELAY = 25;
const DISS = 26;
const SEED = 27;
const RESTING = 28;
const DRAG = 29;
const STRIDE = 30;

const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpC = new THREE.Color();

export class DebrisSet {
  readonly mesh: THREE.InstancedMesh;
  readonly material: THREE.ShaderMaterial;
  private readonly st: Float32Array;
  private readonly aCol: THREE.InstancedBufferAttribute;
  private readonly aInfo: THREE.InstancedBufferAttribute;
  private readonly half: number;
  live = 0;
  dropped = 0;

  constructor(
    readonly kind: DebrisKind,
    readonly capacity: number,
    shared: Shared,
    private readonly rnd: () => number,
    order: number,
  ) {
    const geo = GEO[kind]();
    this.half = REST_HALF[kind];
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.aInfo = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aCol.setUsage(THREE.DynamicDrawUsage);
    this.aInfo.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iColor', this.aCol);
    geo.setAttribute('iInfo', this.aInfo);
    const ice = kind === 'crystal' || kind === 'shard';
    this.material = new THREE.ShaderMaterial({
      name: ice ? 'vfx-ice' : 'vfx-debris',
      defines: kind === 'plate' ? { VARIANTS: PANELS.length } : {},
      uniforms: { ...shared, uAmbient: { value: new THREE.Color(0.08, 0.09, 0.1) }, uSpec: { value: kind === 'case' ? 2.2 : 1.0 }, uRough: { value: kind === 'plate' || kind === 'chip' ? 1 : 0 } },
      vertexShader: SOLID_VERT,
      fragmentShader: ice ? ICE_FRAG : SOLID_FRAG,
      ...(ice ? { ...PREMUL_BLEND, side: THREE.DoubleSide } : { transparent: false, depthWrite: true, depthTest: true }),
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, capacity);
    this.mesh.name = `vfx:${kind}`;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = order;
    this.st = new Float32Array(capacity * STRIDE);
  }

  setAmbient(c: THREE.Color): void {
    (this.material.uniforms.uAmbient.value as THREE.Color).copy(c);
  }

  spawn(o: DebrisOpts): number {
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
    if (o.quat) tmpQ.copy(o.quat);
    else tmpQ.setFromAxisAngle(tmpV.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), r() * Math.PI * 2);
    s[b + Q] = tmpQ.x;
    s[b + Q + 1] = tmpQ.y;
    s[b + Q + 2] = tmpQ.z;
    s[b + Q + 3] = tmpQ.w;
    const spin = o.spin ?? 0;
    if (o.spinAxis) tmpV.copy(o.spinAxis).normalize();
    else tmpV.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    s[b + W] = tmpV.x * spin;
    s[b + W + 1] = tmpV.y * spin;
    s[b + W + 2] = tmpV.z * spin;
    if (typeof o.scale === 'number') {
      s[b + S] = s[b + S + 1] = s[b + S + 2] = o.scale;
      if (this.kind === 'plate') {
        s[b + S] *= 0.8 + 0.45 * r();
        s[b + S + 2] *= 0.75 + 0.55 * r();
      }
    } else {
      s[b + S] = o.scale.x;
      s[b + S + 1] = o.scale.y;
      s[b + S + 2] = o.scale.z;
    }
    s[b + AGE] = 0;
    s[b + LIFE] = o.life;
    s[b + GY] = o.ground ?? -1e4;
    s[b + REST] = o.bounce ?? 0.3;
    s[b + GRAV] = o.grav ?? 9.8;
    s[b + HEAT] = o.heat ?? 0;
    s[b + COOL] = o.cool ?? 0.8;
    s[b + HOLD] = o.hold ? 1 : 0;
    s[b + GROW] = o.grow ?? 0;
    s[b + DELAY] = o.delay ?? 0;
    s[b + DISS] = o.dissolve ?? 0.5;
    s[b + SEED] = r() * 10;
    s[b + RESTING] = 0;
    s[b + DRAG] = o.drag ?? 0.15;
    tmpC.set(o.color ?? 0xffffff);
    const c = this.aCol.array as Float32Array;
    c[i * 3] = tmpC.r;
    c[i * 3 + 1] = tmpC.g;
    c[i * 3 + 2] = tmpC.b;
    return i;
  }

  release(center: THREE.Vector3, speed: [number, number], up: [number, number], ground: number, life: [number, number]): void {
    const s = this.st;
    const r = this.rnd;
    for (let i = 0; i < this.live; i++) {
      const b = i * STRIDE;
      if (!s[b + HOLD]) continue;
      s[b + HOLD] = 0;
      const dx = s[b + P] - center.x;
      const dz = s[b + P + 2] - center.z;
      const l = Math.hypot(dx, dz) || 1;
      const sp = speed[0] + (speed[1] - speed[0]) * r();
      s[b + V] = (dx / l) * sp;
      s[b + V + 1] = up[0] + (up[1] - up[0]) * r();
      s[b + V + 2] = (dz / l) * sp;
      tmpV.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(6 + r() * 10);
      s[b + W] = tmpV.x;
      s[b + W + 1] = tmpV.y;
      s[b + W + 2] = tmpV.z;
      s[b + AGE] = 0;
      s[b + LIFE] = life[0] + (life[1] - life[0]) * r();
      s[b + GY] = ground;
      s[b + GROW] = 0;
      s[b + DELAY] = 0;
      s[b + GRAV] = 9.8;
      s[b + REST] = 0.25;
    }
  }

  get held(): number {
    let n = 0;
    for (let i = 0; i < this.live; i++) if (this.st[i * STRIDE + HOLD]) n++;
    return n;
  }

  clear(): void {
    this.live = 0;
    this.mesh.count = 0;
  }

  update(dt: number): void {
    const s = this.st;
    const M = this.mesh.instanceMatrix.array as Float32Array;
    const C = this.aCol.array as Float32Array;
    const I = this.aInfo.array as Float32Array;
    let n = 0;
    for (let i = 0; i < this.live; i++) {
      const b = i * STRIDE;
      const held = s[b + HOLD] > 0;
      const age = s[b + AGE] + dt;
      if (!held && age >= s[b + LIFE]) continue;
      if (n !== i) {
        s.copyWithin(n * STRIDE, b, b + STRIDE);
        C[n * 3] = C[i * 3];
        C[n * 3 + 1] = C[i * 3 + 1];
        C[n * 3 + 2] = C[i * 3 + 2];
      }
      const c = n * STRIDE;
      s[c + AGE] = age;
      let sx = s[c + S];
      let sy = s[c + S + 1];
      let sz = s[c + S + 2];
      if (held) {
        const g = s[c + GROW] > 0 ? Math.min(1, Math.max(0, age - s[c + DELAY]) / s[c + GROW]) : 1;
        const e = 1 - Math.pow(1 - g, 3);
        sx *= 0.35 + 0.65 * e;
        sz *= 0.35 + 0.65 * e;
        sy *= e;
      } else if (s[c + RESTING]) {
        if (s[c + W + 1] >= 0 && s[c + W + 2] < 1) {
          s[c + W + 2] = Math.min(1, s[c + W + 2] + dt / 0.14);
          const half = s[c + W] / 2;
          const cy = Math.cos(half);
          const sy = Math.sin(half);
          const code = s[c + W + 1];
          const lx = code === 1 ? 1 : code === 2 ? Math.SQRT1_2 : 0;
          const lw = code === 1 ? 0 : code === 2 ? Math.SQRT1_2 : 1;
          let tx = cy * lx;
          let ty = sy * lw;
          let tz = -sy * lx;
          let tw = cy * lw;
          const qx = s[c + Q];
          const qy = s[c + Q + 1];
          const qz = s[c + Q + 2];
          const qw = s[c + Q + 3];
          if (qx * tx + qy * ty + qz * tz + qw * tw < 0) {
            tx = -tx;
            ty = -ty;
            tz = -tz;
            tw = -tw;
          }
          const k = s[c + W + 2] >= 1 ? 1 : 1 - Math.exp(-dt * 28);
          const nx = qx + (tx - qx) * k;
          const ny = qy + (ty - qy) * k;
          const nz = qz + (tz - qz) * k;
          const nw = qw + (tw - qw) * k;
          const l = Math.hypot(nx, ny, nz, nw) || 1;
          s[c + Q] = nx / l;
          s[c + Q + 1] = ny / l;
          s[c + Q + 2] = nz / l;
          s[c + Q + 3] = nw / l;
        }
      } else {
        const k = Math.exp(-s[c + DRAG] * dt);
        s[c + V] *= k;
        s[c + V + 2] *= k;
        s[c + V + 1] = s[c + V + 1] * k - s[c + GRAV] * dt;
        s[c + P] += s[c + V] * dt;
        s[c + P + 1] += s[c + V + 1] * dt;
        s[c + P + 2] += s[c + V + 2] * dt;
        const wx = s[c + W];
        const wy = s[c + W + 1];
        const wz = s[c + W + 2];
        let qx = s[c + Q];
        let qy = s[c + Q + 1];
        let qz = s[c + Q + 2];
        let qw = s[c + Q + 3];
        const h = 0.5 * dt;
        const nx = qx + h * (wx * qw + wy * qz - wz * qy);
        const ny = qy + h * (wy * qw + wz * qx - wx * qz);
        const nz = qz + h * (wz * qw + wx * qy - wy * qx);
        const nw = qw - h * (wx * qx + wy * qy + wz * qz);
        const l = Math.hypot(nx, ny, nz, nw) || 1;
        qx = nx / l;
        qy = ny / l;
        qz = nz / l;
        qw = nw / l;
        s[c + Q] = qx;
        s[c + Q + 1] = qy;
        s[c + Q + 2] = qz;
        s[c + Q + 3] = qw;
        const floor = s[c + GY] + this.half * Math.min(sx, sy, sz);
        if (s[c + P + 1] < floor && s[c + V + 1] < 0) {
          s[c + P + 1] = floor;
          s[c + V + 1] = -s[c + V + 1] * s[c + REST];
          s[c + V] *= 0.5;
          s[c + V + 2] *= 0.5;
          s[c + W] *= 0.5;
          s[c + W + 1] *= 0.5;
          s[c + W + 2] *= 0.5;
          if (s[c + V + 1] < 0.35) {
            s[c + RESTING] = 1;
            s[c + V] = s[c + V + 1] = s[c + V + 2] = 0;
            const lie = LIE[this.kind];
            if (lie === 2) {
              s[c + W] = Math.atan2(2 * (qx * qy - qw * qz), 2 * (qy * qz + qw * qx));
              s[c + W + 1] = 2;
            } else if (lie === 1) {
              s[c + W] = Math.atan2(-2 * (qx * qz - qw * qy), 1 - 2 * (qy * qy + qz * qz));
              s[c + W + 1] = 1 - 2 * (qx * qx + qz * qz) < 0 ? 1 : 0;
            } else s[c + W + 1] = -1;
            s[c + W + 2] = 0;
          }
        }
      }
      const qx = s[c + Q];
      const qy = s[c + Q + 1];
      const qz = s[c + Q + 2];
      const qw = s[c + Q + 3];
      const x2 = qx + qx;
      const y2 = qy + qy;
      const z2 = qz + qz;
      const xx = qx * x2;
      const xy = qx * y2;
      const xz = qx * z2;
      const yy = qy * y2;
      const yz = qy * z2;
      const zz = qz * z2;
      const wx2 = qw * x2;
      const wy2 = qw * y2;
      const wz2 = qw * z2;
      const o = n * 16;
      M[o] = (1 - (yy + zz)) * sx;
      M[o + 1] = (xy + wz2) * sx;
      M[o + 2] = (xz - wy2) * sx;
      M[o + 3] = 0;
      M[o + 4] = (xy - wz2) * sy;
      M[o + 5] = (1 - (xx + zz)) * sy;
      M[o + 6] = (yz + wx2) * sy;
      M[o + 7] = 0;
      M[o + 8] = (xz + wy2) * sz;
      M[o + 9] = (yz - wx2) * sz;
      M[o + 10] = (1 - (xx + yy)) * sz;
      M[o + 11] = 0;
      M[o + 12] = s[c + P];
      M[o + 13] = s[c + P + 1];
      M[o + 14] = s[c + P + 2];
      M[o + 15] = 1;
      const life = s[c + LIFE];
      const diss = s[c + DISS];
      const j = n * 4;
      I[j] = held ? 0 : Math.max(0, 1 - (life - age) / diss);
      I[j + 1] = Math.max(0, s[c + HEAT] - s[c + COOL] * age);
      I[j + 2] = s[c + SEED];
      I[j + 3] = this.kind === 'plate' ? Math.floor(s[c + SEED] * 0.4) % PANELS.length : 0;
      n++;
    }
    this.live = n;
    this.mesh.count = n;
    if (!n) return;
    const im = this.mesh.instanceMatrix;
    im.clearUpdateRanges();
    im.addUpdateRange(0, n * 16);
    im.needsUpdate = true;
    this.aCol.clearUpdateRanges();
    this.aCol.addUpdateRange(0, n * 3);
    this.aCol.needsUpdate = true;
    this.aInfo.clearUpdateRanges();
    this.aInfo.addUpdateRange(0, n * 4);
    this.aInfo.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
