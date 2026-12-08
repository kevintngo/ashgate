import * as THREE from 'three';
import type { SheetInfo } from './assets';
import { PREMUL_BLEND, SHARED_FRAG, SHARED_PARS, type Shared } from './glsl';

export type DecalMode = 'mark' | 'glow' | 'light' | 'reflect';
const MODE: Record<DecalMode, number> = { mark: 0, glow: 1, light: 2, reflect: 3 };

const VERT = `
${SHARED_PARS}
attribute vec4 iPos;
attribute vec4 iSize;
attribute vec4 iColor;
varying vec2 vUv;
varying vec4 vColor;
varying float vCell;
varying float vMode;
void main() {
  float c = cos(iPos.w);
  float s = sin(iPos.w);
  vec2 q = position.xy * iSize.xy;
  vec3 world = vec3(iPos.x + q.x * c - q.y * s, iPos.y + 0.015, iPos.z + q.x * s + q.y * c);
  vUv = position.xy + 0.5;
  vColor = iColor;
  vCell = iSize.z;
  vMode = iSize.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const FRAG = `
${SHARED_PARS}
${SHARED_FRAG}
uniform sampler2D uMap;
uniform vec2 uGrid;
uniform vec2 uCellPx;
varying vec2 vUv;
varying vec4 vColor;
varying float vCell;
varying float vMode;
void main() {
  if (vMode < 1.5) {
    float col = mod(vCell, uGrid.x);
    float row = floor(vCell / uGrid.x + 1e-4);
    vec2 m = 0.5 / uCellPx;
    vec2 uv = clamp(vec2(vUv.x, 1.0 - vUv.y), m, 1.0 - m);
    vec4 t = texture(uMap, (vec2(col, row) + uv) / uGrid);
    vec3 rgb = t.rgb * vColor.rgb * vColor.a;
    gl_FragColor = vec4(rgb, vMode < 0.5 ? t.a * vColor.a : 0.0);
    return;
  }
  vec2 p = vUv * 2.0 - 1.0;
  float wet = uHasWater > 0.5 ? texture(uWater, vfxPaintUv()).r : 0.4;
  float a;
  if (vMode < 2.5) {
    float r = length(p);
    a = exp(-r * r * 3.2) * (1.0 - smoothstep(0.8, 1.0, r));
    a *= 0.45 + 0.9 * wet;
  } else {
    float across = exp(-p.x * p.x * 9.0);
    float along = smoothstep(-1.0, -0.6, p.y) * (1.0 - smoothstep(0.1, 1.0, p.y));
    float n = texture(uNoise, vec2(vUv.x * 0.5, vUv.y * 3.0 - uTime * 0.05)).b;
    a = across * along * (0.6 + 0.8 * n) * wet * wet;
  }
  gl_FragColor = vec4(vColor.rgb * a * vColor.a, 0.0);
}`;

export interface DecalOpts {
  p: THREE.Vector3;
  mode: DecalMode;
  cell?: number;
  size: number | [number, number];
  size0?: number | [number, number];
  grow?: number;
  growEase?: number;
  rot?: number;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  alpha?: number;
  fadeIn?: number;
  hold?: number;
  fade?: number;
  fadeEase?: number;
}

const ST = 20;
const tmpC = new THREE.Color();

export class DecalSystem {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly st: Float32Array;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aSize: THREE.InstancedBufferAttribute;
  private readonly aCol: THREE.InstancedBufferAttribute;
  private readonly attrList: THREE.InstancedBufferAttribute[];
  live = 0;
  dropped = 0;

  constructor(
    readonly capacity: number,
    shared: Shared,
    map: THREE.Texture,
    info: SheetInfo,
    order: number,
  ) {
    this.st = new Float32Array(capacity * ST);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geo.setIndex([0, 2, 1, 0, 3, 2]);
    const mk = (): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = mk();
    this.aSize = mk();
    this.aCol = mk();
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iSize', this.aSize);
    this.geo.setAttribute('iColor', this.aCol);
    this.attrList = [this.aPos, this.aSize, this.aCol];
    this.geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      name: 'vfx-decal',
      uniforms: {
        ...shared,
        uMap: { value: map },
        uGrid: { value: new THREE.Vector2(info.grid[0], info.grid[1]) },
        uCellPx: { value: new THREE.Vector2(info.size[0] / info.grid[0], info.size[1] / info.grid[1]) },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      ...PREMUL_BLEND,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.name = 'vfx:decals';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }

  setInfo(info: SheetInfo): void {
    this.material.uniforms.uGrid.value.set(info.grid[0], info.grid[1]);
    this.material.uniforms.uCellPx.value.set(info.size[0] / info.grid[0], info.size[1] / info.grid[1]);
  }

  spawn(o: DecalOpts): number {
    if (this.live >= this.capacity) {
      this.st.copyWithin(0, ST, this.live * ST);
      this.live--;
      this.dropped++;
    }
    const i = this.live++;
    const s = this.st;
    const b = i * ST;
    const sz = o.size;
    const s0 = o.size0 ?? sz;
    s[b] = o.p.x;
    s[b + 1] = o.p.y;
    s[b + 2] = o.p.z;
    s[b + 3] = o.rot ?? 0;
    s[b + 4] = typeof s0 === 'number' ? s0 : s0[0];
    s[b + 5] = typeof s0 === 'number' ? s0 : s0[1];
    s[b + 6] = typeof sz === 'number' ? sz : sz[0];
    s[b + 7] = typeof sz === 'number' ? sz : sz[1];
    s[b + 8] = o.cell ?? 0;
    s[b + 9] = MODE[o.mode];
    tmpC.set(o.color ?? 0xffffff);
    const k = o.intensity ?? 1;
    s[b + 10] = tmpC.r * k;
    s[b + 11] = tmpC.g * k;
    s[b + 12] = tmpC.b * k;
    s[b + 13] = o.alpha ?? 1;
    s[b + 14] = 0;
    s[b + 15] = o.fadeIn ?? 0.05;
    s[b + 16] = o.hold ?? 0;
    s[b + 17] = o.fade ?? 1;
    s[b + 18] = Math.max(1e-3, o.grow ?? 0);
    s[b + 19] = (o.growEase ?? 2) * 16 + (o.fadeEase ?? 1);
    return i;
  }

  clear(): void {
    this.live = 0;
    this.geo.instanceCount = 0;
  }

  update(dt: number): void {
    const s = this.st;
    const P = this.aPos.array as Float32Array;
    const S = this.aSize.array as Float32Array;
    const C = this.aCol.array as Float32Array;
    let n = 0;
    for (let i = 0; i < this.live; i++) {
      const b = i * ST;
      const age = s[b + 14] + dt;
      const fin = s[b + 15];
      const hold = s[b + 16];
      const fade = s[b + 17];
      if (age >= fin + hold + fade) continue;
      if (n !== i) s.copyWithin(n * ST, b, b + ST);
      const c = n * ST;
      s[c + 14] = age;
      const eases = s[c + 19];
      const gEase = Math.floor(eases / 16);
      const fEase = eases - gEase * 16;
      const g = Math.min(1, age / s[c + 18]);
      const ge = 1 - Math.pow(1 - g, gEase);
      let a = s[c + 13];
      if (age < fin) a *= age / fin;
      else if (age > fin + hold) a *= Math.pow(1 - (age - fin - hold) / fade, fEase);
      const o = n * 4;
      P[o] = s[c];
      P[o + 1] = s[c + 1];
      P[o + 2] = s[c + 2];
      P[o + 3] = s[c + 3];
      S[o] = s[c + 4] + (s[c + 6] - s[c + 4]) * ge;
      S[o + 1] = s[c + 5] + (s[c + 7] - s[c + 5]) * ge;
      S[o + 2] = s[c + 8];
      S[o + 3] = s[c + 9];
      C[o] = s[c + 10];
      C[o + 1] = s[c + 11];
      C[o + 2] = s[c + 12];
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
