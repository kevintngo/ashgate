import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl, hasAsset } from '../core/assets';
import { Spring, clamp, damp, noise1, smoothstep } from '../core/math';
import { loadGltf } from './loader';
import { MAX_FEET, MAX_LAMPS, STENCIL_CLEAR, lampFalloff, makeCatchMaterial, makeCatchUniforms, makeDepthOnlyMaterial, makeOccMeshMaterial, type CatchUniforms } from './materials';
import type { Renderer } from './renderer';
import { DAWN_SKY, DAWN_SUN, WORLD, setCausticBasis } from './shared';
import { PaintTiles, TILE_GLSL, type TileInfo, type TileSpec } from './tiles';
import type { VfxHost, VfxLightSample } from '../vfx/host';
import { FLASH_FULL, Flashes, MAX_FLASHES } from './flashes';

export interface EndingView {
  tallBelow?: number;
  pan?: number;
  tall?: [number, number, number, number];
  wide?: [number, number, number, number];
}

export type V3 = [number, number, number];

export interface StageVfx {
  update(dt: number, cam?: THREE.Camera): void;
  dispose(): void;
  preload?(names?: string[]): Promise<unknown>;
  vapour?(defs: readonly VapourDef[] | undefined, warm?: number): void;
  vapourLevel?(kind: VapourDef['kind'] | 'all', level: number, seconds?: number): void;
}
type VfxCtor = new (opts: { scene: THREE.Object3D; camera: THREE.Camera; host: VfxHost; renderer: THREE.WebGLRenderer }) => StageVfx;
const VFX_MODULE = Object.values(import.meta.glob<{ Vfx?: VfxCtor }>(['../vfx/index.ts', '../vfx/vfx.ts']))[0] ?? null;
const VFX_PRELOAD_TIMEOUT = 4000;
const VAPOUR_DAWN_THIN = 0.5;
const byDistance = (a: { d: number }, c: { d: number }): number => a.d - c.d;
function withTimeout(p: Promise<unknown>, ms: number): Promise<unknown> {
  return Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
}

const PUNCH_TIME = 0.22;
const PUNCH_ZOOM = 0.035;
const REDUCED_MOTION = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ZoneDef {
  id: string;
  p: V3;
  r: number;
}
export interface StagePoint {
  p: V3;
  yaw?: number;
}
export interface Formation {
  hero?: StagePoint;
  foes?: StagePoint[];
  boss?: StagePoint;
}
export interface VapourDef {
  p: V3;
  kind: 'pool' | 'vent' | 'drift';
  size: number;
  rate: number;
  dir: V3;
}
export interface LampDef {
  p: V3;
  color: string;
  intensity: number;
  radius: number;
}
export interface StageData {
  id: string;
  kind: 'field' | 'arena';
  paint: {
    file: string;
    half?: string;
    size: [number, number];
    tiles?: TileSpec;
    dawn?: string;
    dawnHalf?: string;
  };
  geometry: string;
  camera: { position: V3; quaternion: [number, number, number, number]; fovY: number; near?: number; far?: number };
  light: {
    sunDir: V3;
    sunColor: string;
    sunIntensity: number;
    skyColor: string;
    groundColor: string;
    ambientIntensity: number;
    shadowOpacity: number;
    shadowTint: string;
    dawnSun?: V3;
  };
  dawnSun?: V3;
  lamps?: LampDef[];
  vapour?: VapourDef[];
  masks?: { water?: string; glow?: string; steam?: string; key?: string };
  overlays?: { file: string; rect: [number, number, number, number]; anchor: V3 }[];
  occlusion?: { file: string; size?: [number, number] };
  reflect?: { y: number; strength: number };
  caustics?: { strength?: number; scale?: number; speed?: number; color?: string };
  step?: string;
  points?: Record<string, StagePoint>;
  paths?: Record<string, V3[]>;
  zones?: ZoneDef[];
  views?: { landscape?: { heroFrac: number }; portrait?: { heroFrac: number }; desktop?: { heroFrac: number }; ref?: V3; ending?: EndingView };
  formations?: { landscape?: Formation; portrait?: Formation };
  frames?: { landscape?: Record<string, [number, number, number, number]>; portrait?: Record<string, [number, number, number, number]> };
}

export interface Body {
  readonly object: THREE.Object3D;
  readonly height: number;
  readonly radius: number;
  castShadow: boolean;
  setReflection?(on: boolean): void;
  setReflectSpot?(u: number, v: number, iu: number, iv: number, amount: number): void;
  readonly xrayColor?: THREE.Color | null;
  setXray?(amount: number, order: number): void;
}

export interface LightSample {
  tint: THREE.Color;
  sun: number;
  color: THREE.Color;
  ambient: THREE.Color;
}

export interface LampPick {
  p: THREE.Vector3;
  color: THREE.Color;
  radius: number;
  weight: number;
  transient?: boolean;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  onScreen: boolean;
}

const HERO_HEIGHT = 1.72;
const v3 = (a: V3): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);
const COOL = new THREE.Color(0.62, 0.8, 1.15);
const DAWN_SUN_GAIN = 1.25;
const DAWN_SUN_GAIN_PAINTED = 1.6;
const DAWN_KEY_RANGE: [number, number] = [0.4, 0.78];

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`stage: ${url} ${res.status}`);
  const blob = await res.blob();
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

function bitmapTexture(bmp: ImageBitmap, srgb: boolean, mips: boolean): THREE.Texture {
  const t = new THREE.Texture(bmp);
  t.flipY = false;
  t.premultiplyAlpha = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

interface LightMap {
  w: number;
  h: number;
  col: Float32Array;
  key: Float32Array;
  wet: Float32Array;
}

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

const FULLSCREEN = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return g;
})();

export const FOLLOW_TUNING = {
  portrait: { leadX: 0.18, leadY: 0.18, ease: 0.12, settle: 0.45, smooth: 0.1, box: 0.185 },
  landscape: { leadX: 0.18, leadY: 0.18, ease: 0.14, settle: 0.5, smooth: 0.12, box: 0.185 },
  desktop: { leadX: 0.15, leadY: 0.15, ease: 0.16, settle: 0.55, smooth: 0.14, box: 0.185 },
};
const FOLLOW_ENTER_SMOOTH = 0.38;
const FOLLOW_ENTER_TIME = 1.0;

const XRAY_FADE = 0.15;
const XRAY_HOLD = 0.12;
const XRAY_SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9];
const XRAY_MIN_HIDDEN = 8;
const UP = new THREE.Vector3(0, 1, 0);
const STENCIL_CLEARS = {
  stencilWrite: true,
  stencilRef: STENCIL_CLEAR,
  stencilFunc: THREE.AlwaysStencilFunc,
  stencilZPass: THREE.ReplaceStencilOp,
} as const;

const FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

const STEAM_AMP = 0.02;
const STEAM_PERIOD = 4.5;
const MAX_POOLS = 8;
const POOL_PLUME_H = 3.2;
const POOL_PLUME_PAD = 0.3;

const CARRY_FRAG = `
uniform sampler2D uPaint;
uniform sampler2D uSteam;
uniform vec2 uTexel;
uniform float uLod0;
varying vec2 vUv;
float lumAt(vec2 p, float lod) { return dot(textureLod(uPaint, p, lod).rgb, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y);
  float m = textureLod(uSteam, p, 0.0).r;
  float around = max(textureLod(uSteam, p, 3.0).r, 1e-3);
  float d = 0.0;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 q = p + vec2(float(i), float(j)) * uTexel * 3.0;
      d = max(d, abs(lumAt(q, uLod0) - lumAt(q, uLod0 + 2.5)));
    }
  float carry = smoothstep(0.03, 0.2, m) * smoothstep(0.45, 0.8, m / around) * (1.0 - smoothstep(0.03, 0.09, d));
  gl_FragColor = vec4(carry, 0.0, 0.0, 1.0);
}`;

const PAINT_GLSL = `#define STEAM_AMP ${STEAM_AMP.toFixed(4)}
#define STEAM_PERIOD ${STEAM_PERIOD.toFixed(2)}
#define MAX_POOLS ${MAX_POOLS}
#define MAX_FLASHES ${MAX_FLASHES}
${TILE_GLSL}
uniform sampler2D uWater;
uniform sampler2D uGlow;
uniform sampler2D uSteam;
uniform sampler2D uCarry;
uniform vec3 uHas;
uniform vec2 uPaintSize;
uniform float uTime;
uniform float uDim;
uniform float uDawn;
uniform sampler2D uDawnPaint;
uniform float uHasDawn;
uniform float uWarp;
uniform vec4 uPools[MAX_POOLS];
uniform float uPoolW[MAX_POOLS];
uniform int uPoolN;
uniform int uFlashN;
uniform vec4 uFlashP[MAX_FLASHES];
uniform vec4 uFlashM[MAX_FLASHES];
uniform vec3 uFlashC[MAX_FLASHES];
float lum3(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float poolAt(vec2 px) {
  float w = 0.0;
  for (int i = 0; i < MAX_POOLS; i++) {
    if (i >= uPoolN) break;
    vec4 P = uPools[i];
    float t = (P.y - px.y) / max(1.0, P.y - P.w);
    float cx = mix(P.x, P.z, clamp(t, 0.0, 1.0));
    float hw = uPoolW[i];
    float fx = 1.0 - smoothstep(hw * 0.75, hw * 1.25, abs(px.x - cx));
    float fy = smoothstep(-0.4, -0.15, t) * (1.0 - smoothstep(0.9, 1.15, t));
    w = max(w, fx * fy);
  }
  return w;
}
vec3 paintLook(vec2 puv, float dp) {
  vec3 c = dp < 1.0 ? paintBase(puv) : vec3(0.0);
  if (dp > 0.0) c = mix(c, textureGrad(uDawnPaint, puv, vec2(uCrop.z / uViewport.x, 0.0), vec2(0.0, uCrop.w / uViewport.y)).rgb, dp);
  return c;
}
vec3 paintAt(vec2 uv) {
  vec2 px = uv * uPaintSize;
  float wm = uHas.x > 0.5 ? texture(uWater, uv).r : 0.0;
  float gm = uHas.y > 0.5 ? texture(uGlow, uv).r : 0.0;
  float sm = uHas.z > 0.5 ? textureLod(uSteam, uv, 0.0).r : 0.0;
  vec2 off = vec2(0.0);
  if (wm > 0.004) off += wm * (vec2(vn(px * 0.028 + vec2(uTime * 0.55, 0.0)), vn(px * 0.028 + vec2(3.7, uTime * 0.45))) - 0.5) * 2.4;
  vec2 puv = uv + off / uPaintSize;
  float dp = uHasDawn * uDawn;
  vec2 q = px / uPaintSize.y;
  vec3 c;
  float gone = (uDawn > 0.0 && uPoolN > 0 && sm > 0.004) ? uDawn * poolAt(px) : 0.0;
  float wa = smoothstep(0.03, 0.25, sm) * uWarp * (1.0 - 0.6 * uDawn) * (1.0 - gone);
  if (wa > 0.004) {
    float curl = (vn(q * 2.6 + vec2(0.0, uTime * 0.045)) - 0.5) * 1.5 + (vn(q * 6.5 - vec2(uTime * 0.06, uTime * 0.02)) - 0.5) * 0.9;
    vec2 flow = vec2(curl * uPaintSize.y / uPaintSize.x, -1.0) * (STEAM_AMP * wa);
    float ph = uTime / STEAM_PERIOD + vn(q * 4.0 + 17.0) * 0.8;
    float p0 = fract(ph);
    float p1 = fract(ph + 0.5);
    float wB = abs(2.0 * p0 - 1.0);
    vec2 s0 = puv - flow * (p0 - 0.5);
    vec2 s1 = puv - flow * (p1 - 0.5);
    float here = textureLod(uCarry, uv, 0.0).r;
    float k0 = (1.0 - wB) * min(here, textureLod(uCarry, s0, 0.0).r);
    float k1 = wB * min(here, textureLod(uCarry, s1, 0.0).r);
    c = k0 + k1 < 0.999 ? paintLook(puv, dp) * (1.0 - k0 - k1) : vec3(0.0);
    if (k0 > 0.001) c += paintLook(s0, dp) * k0;
    if (k1 > 0.001) c += paintLook(s1, dp) * k1;
  } else c = paintLook(puv, dp);
  if (wm > 0.004) {
    float g = vn(px * vec2(0.016, 0.085) + vec2(uTime * 0.21, -uTime * 0.17)) * vn(px * vec2(0.027, 0.13) - vec2(uTime * 0.13, uTime * 0.23));
    c += wm * smoothstep(0.36, 0.56, g) * 0.03 * (0.15 + c * 2.0);
  }
  float gl = gm * (1.0 - dp);
  if (gl > 0.004) {
    float pulse = 0.5 + 0.5 * sin(uTime * 1.25 - (px.x + px.y * 0.6) * 0.006);
    vec3 lit = c * (1.0 + gl * (0.05 + 0.18 * pulse)) + gl * pulse * vec3(0.012, 0.016, 0.022);
    vec3 dull = mix(c, vec3(min(lum3(c), 1.0)) * vec3(0.15, 0.16, 0.18), gm);
    c = mix(lit, dull, uDawn * (1.0 - uHasDawn));
  }
  if (sm > 0.004) {
    float n = vn(px * 0.006 + vec2(uTime * 0.03, uTime * 0.09)) * 0.6 + vn(px * 0.014 + vec2(-uTime * 0.05, uTime * 0.16)) * 0.4;
    float swell = uWarp > 0.0 ? 0.55 + 0.9 * vn(q * 3.2 + vec2(uTime * 0.035, uTime * 0.12)) * vn(q * 1.4 - vec2(uTime * 0.02, -uTime * 0.05)) * 1.6 : 1.0;
    vec3 around = textureLod(uPaint, uv, 5.0).rgb;
    if (dp > 0.0) around = mix(around, textureLod(uDawnPaint, uv, 5.0).rgb, dp);
    vec3 haze = mix(around, vec3(lum3(around)), 0.6) * 1.5 + vec3(0.016, 0.018, 0.021);
    c = mix(c, max(c, haze), min(1.0, sm * smoothstep(0.3, 0.85, n) * 0.55 * swell) * (1.0 - 0.7 * uDawn) * (1.0 - gone));
  }
  if (uDim > 0.0) {
    vec3 dimmed = c * (1.0 - 0.84 * uDim) * mix(vec3(1.0), vec3(0.72, 0.86, 1.12), uDim);
    float keep = gm * (1.0 - smoothstep(0.62, 1.0, uDim)) * (1.0 - uDawn);
    c = mix(dimmed, c, keep);
  }
  if (uDawn > 0.0 && uHasDawn < 0.5) {
    vec3 day = c * 2.1 + vec3(0.03, 0.034, 0.042) * (1.3 - 0.6 * uv.y);
    float dl = lum3(day);
    day *= mix(vec3(0.94, 0.985, 1.07), vec3(1.15, 1.0, 0.76), smoothstep(0.012, 0.22, dl));
    day = max(mix(vec3(lum3(day)), day, 1.12), 0.0);
    c = mix(c, day, uDawn);
  }
  for (int i = 0; i < MAX_FLASHES; i++) {
    if (i >= uFlashN) break;
    vec3 fc = uFlashC[i];
    if (fc.r + fc.g + fc.b < 1e-4) continue;
    vec4 P = uFlashP[i];
    vec2 d = (px - P.xy) / P.z;
    float f = max(0.0, 1.0 - dot(d, d));
    c += fc * (f * f) * (c * 1.3 + 0.012);
    if (wm > 0.004) {
      vec4 M = uFlashM[i];
      vec2 e = (px - M.xy) / M.zw;
      float st = max(0.0, 1.0 - dot(e, e));
      c += fc * wm * (st * st) * 0.3;
    }
  }
  return c;
}
`;

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly fullCam: THREE.PerspectiveCamera;
  readonly paintW: number;
  readonly paintH: number;
  readonly actors = new THREE.Group();
  readonly fx = new THREE.Group();
  readonly debug = new THREE.Group();
  readonly light: THREE.DirectionalLight;
  readonly bodies = new Set<Body>();
  readonly walkTriangles: Float32Array;
  readonly occGeometry: THREE.BufferGeometry | null;
  readonly catchGeometry: THREE.BufferGeometry | null;
  readonly catchUniforms: CatchUniforms;
  readonly lamps: { p: THREE.Vector3; color: THREE.Color; intensity: number; radius: number; warm: boolean }[];
  readonly heroPxRef: number;
  readonly crop: Rect = { x: 0, y: 0, w: 1, h: 1 };
  readonly reflections: boolean;
  readonly hasOcclusionMap: boolean;
  mode: 'follow' | 'fixed' = 'follow';

  readonly tiles: PaintTiles;
  private readonly textures: THREE.Texture[] = [];
  private readonly paintMat: THREE.ShaderMaterial;
  private readonly occMat: THREE.ShaderMaterial | null = null;
  readonly occFxDepth: THREE.Mesh | null = null;
  private readonly overlayMats: { mat: THREE.ShaderMaterial; anchor: THREE.Vector3 }[] = [];
  private lightMap: LightMap | null = null;
  private dawnLight: LightMap | null = null;
  private dawnLoad: Promise<boolean> | null = null;
  private dawnKeyTex: THREE.Texture | null = null;
  private readonly dawnUniforms: { tex: { value: THREE.Texture }; has: { value: number } };
  private disposed = false;
  private occMap: { w: number; h: number; z: Float32Array } | null = null;
  private readonly xrayAmt = new Map<Body, number>();
  private readonly xrayHold = new Map<Body, number>();
  private readonly keyTex: THREE.Texture | null;
  private readonly waterTex: THREE.Texture | null;
  private dimTarget = 0;
  private dimHalfLife = 0.6;
  private dimNow = 0;
  private dawnNow = 0;
  private readonly sx = new Spring(0, 0.38);
  private readonly sy = new Spring(0, 0.38);
  private readonly sw = new Spring(1, 0.5);
  private tcx = 0;
  private tcy = 0;
  private tw = 1;
  private followAt: THREE.Vector2 | null = null;
  private followPrev: THREE.Vector2 | null = null;
  private look = new THREE.Vector2();
  private readonly followVel = new THREE.Vector2();
  private followSpeed = 0;
  private readonly followWorld = new THREE.Vector3();
  private readonly followWorldPrev = new THREE.Vector3();
  private followHasPrev = false;
  private followT = 0;
  private trauma = 0;
  private shakeT = 0;
  private needSnap = true;
  private readonly tmp = new THREE.Vector3();
  private readonly ray = new THREE.Raycaster();
  private carryRT: THREE.WebGLRenderTarget | null = null;
  readonly flashes = new Flashes();
  private readonly flashU = {
    uFlashN: { value: 0 },
    uFlashP: { value: Array.from({ length: MAX_FLASHES }, () => new THREE.Vector4(0, 0, 1, 0)) },
    uFlashM: { value: Array.from({ length: MAX_FLASHES }, () => new THREE.Vector4(0, 0, 1, 1)) },
    uFlashC: { value: Array.from({ length: MAX_FLASHES }, () => new THREE.Vector3()) },
  };

  static async load(id: string, renderer: Renderer, opts: { half?: boolean; tiles?: boolean; warp?: boolean } = {}): Promise<Stage> {
    const base = `stages/${id}/`;
    const res = await fetch(assetUrl(base + 'stage.json'));
    if (!res.ok) throw new Error(`stage ${id}: no stage.json`);
    const data = (await res.json()) as StageData;
    const half = (opts.half || renderer.lowMemory) && !!data.paint.half && hasAsset(base + data.paint.half);
    const paintFile = half ? data.paint.half! : data.paint.file;
    const opt = (f: string | undefined): Promise<ImageBitmap | null> => (f && hasAsset(base + f) ? loadBitmap(assetUrl(base + f)) : Promise.resolve(null));
    const maskNames = ['water', 'glow', 'steam', 'key'] as const;
    const legacyKey = (data.masks as Record<string, string> | undefined)?.sun;
    const maskJobs = maskNames.map((k) => opt(data.masks?.[k] ?? (k === 'key' ? legacyKey : undefined)));
    const ovJobs = (data.overlays ?? []).map((o) => opt(o.file));
    const [gltf, paint, occ, ...rest] = await Promise.all([loadGltf(assetUrl(base + data.geometry)), loadBitmap(assetUrl(base + paintFile)), opt(data.occlusion?.file), ...maskJobs, ...ovJobs]);
    const masks = Object.fromEntries(maskNames.map((k, i) => [k, rest[i] as ImageBitmap | null])) as Record<(typeof maskNames)[number], ImageBitmap | null>;
    const overlays = rest.slice(maskNames.length) as (ImageBitmap | null)[];
    const tiles = opts.tiles !== false && !half && !renderer.lowMemory && PaintTiles.available(data.paint.tiles, base);
    const stage = new Stage(id, data, gltf.scene, paint as ImageBitmap, occ as ImageBitmap | null, masks, overlays, renderer, tiles, half, opts.warp ?? true);
    await stage.startVfx();
    if (import.meta.env.DEV) (globalThis as { __stage?: Stage }).__stage = stage;
    return stage;
  }

  private constructor(
    readonly id: string,
    readonly data: StageData,
    geo: THREE.Object3D,
    paint: ImageBitmap,
    occBitmap: ImageBitmap | null,
    masks: { water: ImageBitmap | null; glow: ImageBitmap | null; steam: ImageBitmap | null; key: ImageBitmap | null },
    overlayBitmaps: (ImageBitmap | null)[],
    private readonly renderer: Renderer,
    useTiles: boolean,
    private readonly half: boolean,
    warp = true,
  ) {
    [this.paintW, this.paintH] = data.paint.size;
    const c = data.camera;
    const mk = (): THREE.PerspectiveCamera => {
      const cam = new THREE.PerspectiveCamera(c.fovY, this.paintW / this.paintH, c.near ?? 0.5, c.far ?? 400);
      cam.position.fromArray(c.position);
      cam.quaternion.fromArray(c.quaternion);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();
      return cam;
    };
    this.camera = mk();
    this.fullCam = mk();

    const L = data.light;
    this.light = new THREE.DirectionalLight(0xffffff, 0);
    this.light.castShadow = true;
    const size = renderer.lowMemory ? 1024 : 2048;
    this.light.shadow.mapSize.set(size, size);
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.02;
    this.light.shadow.radius = 2.5;
    this.scene.add(this.light, this.light.target);
    this.lamps = (data.lamps ?? []).map((l) => {
      const col = new THREE.Color(l.color);
      return { p: v3(l.p), color: col, intensity: l.intensity, radius: Math.max(0.1, l.radius), warm: col.r > col.b * 1.4 };
    });

    geo.updateMatrixWorld(true);
    const parts: Record<'walk' | 'occ' | 'catch', THREE.BufferGeometry[]> = { walk: [], occ: [], catch: [] };
    geo.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let kind: 'walk' | 'occ' | 'catch' | null = null;
      for (let p: THREE.Object3D | null = o; p && !kind; p = p.parent) {
        const n = p.name.toLowerCase();
        kind = n.startsWith('walk') ? 'walk' : n.startsWith('occ') ? 'occ' : n.startsWith('catch') ? 'catch' : null;
      }
      if (!kind) return;
      let g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
      if (g.index) g = g.toNonIndexed();
      if (!g.attributes.normal) g.computeVertexNormals();
      parts[kind].push(g);
    });
    const merge = (list: THREE.BufferGeometry[]): THREE.BufferGeometry | null => (list.length ? mergeGeometries(list, false) : null);
    const walkG = merge(parts.walk);
    this.walkTriangles = walkG ? new Float32Array(walkG.attributes.position.array as ArrayLike<number>) : new Float32Array(0);
    walkG?.dispose();
    this.occGeometry = merge(parts.occ);
    this.catchGeometry = merge(parts.catch);
    for (const g of [...parts.walk, ...parts.occ, ...parts.catch]) g.dispose();

    const paintTex = bitmapTexture(paint, true, true);
    paintTex.anisotropy = Math.min(8, renderer.gl.capabilities.getMaxAnisotropy());
    this.textures.push(paintTex);
    const maskTex = (b: ImageBitmap | null, mips = false): THREE.Texture | null => {
      if (!b) return null;
      const t = bitmapTexture(b, false, mips);
      this.textures.push(t);
      return t;
    };
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    black.needsUpdate = true;
    this.textures.push(black);
    const water = maskTex(masks.water);
    const glow = maskTex(masks.glow);
    const steam = maskTex(masks.steam, true);
    this.keyTex = maskTex(masks.key);
    this.waterTex = water;
    let occTex: THREE.Texture | null = null;
    if (occBitmap) {
      occTex = bitmapTexture(occBitmap, false, false);
      this.textures.push(occTex);
    }
    this.hasOcclusionMap = !!occTex;
    this.tiles = useTiles && data.paint.tiles ? new PaintTiles(data.paint.tiles, `stages/${id}/`, this.paintW, this.paintH, renderer, black, true) : PaintTiles.none(this.paintW, this.paintH, renderer, black);
    const paintUniforms = {
      ...this.tiles.uniforms,
      uPaint: { value: paintTex },
      uWater: { value: water ?? black },
      uGlow: { value: glow ?? black },
      uSteam: { value: steam ?? black },
      uCarry: { value: steam && masks.steam ? this.buildCarry(paintTex, steam, masks.steam.width, masks.steam.height, paint.width) : black },
      uHas: { value: new THREE.Vector3(water ? 1 : 0, glow ? 1 : 0, steam ? 1 : 0) },
      uCrop: WORLD.uCrop,
      uViewport: WORLD.uViewport,
      uPaintSize: { value: new THREE.Vector2(this.paintW, this.paintH) },
      uTime: WORLD.uTime,
      uDim: WORLD.uDim,
      uDawn: WORLD.uDawn,
      uDawnPaint: { value: black as THREE.Texture },
      uHasDawn: { value: 0 },
      uWarp: { value: warp ? 1 : 0 },
      ...this.poolUniforms(data.vapour),
      ...this.flashU,
    };
    this.dawnUniforms = { tex: paintUniforms.uDawnPaint, has: paintUniforms.uHasDawn };

    this.paintMat = new THREE.ShaderMaterial({
      name: 'paint',
      uniforms: paintUniforms,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: `${PAINT_GLSL}
varying vec2 vUv;
void main() { gl_FragColor = vec4(paintAt(uCrop.xy + vUv * uCrop.zw), 1.0); }`,
      depthTest: false,
      depthWrite: false,
    });
    this.addPass(new THREE.Mesh(FULLSCREEN, this.paintMat), -1000);
    const depthOnly = makeDepthOnlyMaterial();
    if (this.catchGeometry) this.addPass(new THREE.Mesh(this.catchGeometry, depthOnly), -900);
    if (this.occGeometry) this.addPass(new THREE.Mesh(this.occGeometry, depthOnly), -900);
    this.catchUniforms = makeCatchUniforms();
    this.catchUniforms.uTint.value.set(L.shadowTint);
    this.catchUniforms.uOpacity.value = L.shadowOpacity;
    if (this.catchGeometry) {
      const m = new THREE.Mesh(this.catchGeometry, makeCatchMaterial(this.catchUniforms));
      m.receiveShadow = true;
      this.addPass(m, -800);
    }
    const reset = new THREE.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      colorWrite: false,
    });
    this.addPass(new THREE.Mesh(FULLSCREEN, reset), -700);
    if (this.occGeometry) this.addPass(new THREE.Mesh(this.occGeometry, occTex ? makeOccMeshMaterial(occTex) : depthOnly), -600);
    this.scene.add(this.actors);
    if (occTex) {
      const near = c.near ?? 0.5;
      const far = c.far ?? 400;
      this.occMat = new THREE.ShaderMaterial({
        name: 'occlusion-map',
        uniforms: {
          ...paintUniforms,
          uOcc: { value: occTex },
          uOccSize: { value: new THREE.Vector2(occBitmap!.width, occBitmap!.height) },
          uNearFar: { value: new THREE.Vector2(near, far) },
          uProjZ: { value: new THREE.Vector2() },
        },
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: `${PAINT_GLSL}
uniform sampler2D uOcc;
uniform vec2 uOccSize;
uniform vec2 uNearFar;
uniform vec2 uProjZ;
varying vec2 vUv;
void main() {
  vec2 puv = uCrop.xy + vUv * uCrop.zw;
  float a = texture(uOcc, puv).a;
  if (a <= 0.0) discard;
  vec4 t = texelFetch(uOcc, ivec2(clamp(floor(puv * uOccSize), vec2(0.0), uOccSize - 1.0)), 0);
  float d16 = (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0;
  float z = uNearFar.x + d16 * (uNearFar.y - uNearFar.x);
  float ndc = (uProjZ.x * -z + uProjZ.y) / z;
  gl_FragDepth = ndc * 0.5 + 0.5;
  gl_FragColor = vec4(paintAt(puv), a);
}`,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        depthFunc: THREE.LessDepth,
      });
      const m = new THREE.Mesh(FULLSCREEN, this.occMat);
      this.addPass(m, 400);
      const clearMat = new THREE.ShaderMaterial({
        name: 'occlusion-map-stencil',
        uniforms: this.occMat.uniforms,
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: `
uniform vec4 uCrop;
uniform sampler2D uOcc;
uniform vec2 uOccSize;
uniform vec2 uNearFar;
uniform vec2 uProjZ;
varying vec2 vUv;
void main() {
  vec2 puv = uCrop.xy + vUv * uCrop.zw;
  if (texture(uOcc, puv).a < 0.5) discard;
  vec4 t = texelFetch(uOcc, ivec2(clamp(floor(puv * uOccSize), vec2(0.0), uOccSize - 1.0)), 0);
  float d16 = (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0;
  float z = uNearFar.x + d16 * (uNearFar.y - uNearFar.x);
  gl_FragDepth = ((uProjZ.x * -z + uProjZ.y) / z) * 0.5 + 0.5;
  gl_FragColor = vec4(0.0);
}`,
        transparent: true,
        colorWrite: false,
        depthTest: true,
        depthWrite: false,
        depthFunc: THREE.LessDepth,
        ...STENCIL_CLEARS,
      });
      this.addPass(new THREE.Mesh(FULLSCREEN, clearMat), 401);
      const fxDepth = new THREE.ShaderMaterial({
        name: 'occlusion-map-depth',
        uniforms: this.occMat.uniforms,
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: `
uniform vec4 uCrop;
uniform sampler2D uOcc;
uniform vec2 uOccSize;
uniform vec2 uNearFar;
uniform vec2 uProjZ;
varying vec2 vUv;
void main() {
  vec2 puv = uCrop.xy + vUv * uCrop.zw;
  float a = texture(uOcc, puv).a;
  if (a < 0.02) discard;
  vec4 t = texelFetch(uOcc, ivec2(clamp(floor(puv * uOccSize), vec2(0.0), uOccSize - 1.0)), 0);
  float d16 = (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0;
  float z = uNearFar.x + d16 * (uNearFar.y - uNearFar.x);
  gl_FragDepth = ((uProjZ.x * -z + uProjZ.y) / z) * 0.5 + 0.5;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}`,
        transparent: true,
        colorWrite: false,
        depthTest: true,
        depthWrite: true,
        depthFunc: THREE.LessDepth,
        alphaToCoverage: true,
      });
      (this as { occFxDepth: THREE.Mesh | null }).occFxDepth = new THREE.Mesh(FULLSCREEN, fxDepth);
      this.addPass(this.occFxDepth!, 590);
    }
    const ovGroup = new THREE.Group();
    const ovSources: { tex: THREE.Texture; rect: number[]; anchor: THREE.Vector3 }[] = [];
    (data.overlays ?? []).forEach((o, i) => {
      const bmp = overlayBitmaps[i];
      if (!bmp) return;
      const tex = bitmapTexture(bmp, true, false);
      this.textures.push(tex);
      const mat = new THREE.ShaderMaterial({
        name: 'overlay',
        uniforms: {
          ...paintUniforms,
          uTex: { value: tex },
          uRect: { value: new THREE.Vector4(o.rect[0] / this.paintW, o.rect[1] / this.paintH, o.rect[2] / this.paintW, o.rect[3] / this.paintH) },
          uDepth: { value: 0 },
        },
        vertexShader: `
uniform vec4 uRect;
uniform vec4 uCrop;
uniform float uDepth;
varying vec2 vUv;
varying vec2 vPuv;
void main() {
  vec2 corner = position.xy;
  vec2 puv = uRect.xy + corner * uRect.zw;
  vec2 s = (puv - uCrop.xy) / uCrop.zw;
  vUv = corner;
  vPuv = puv;
  gl_Position = vec4(s.x * 2.0 - 1.0, 1.0 - s.y * 2.0, uDepth, 1.0);
}`,
        fragmentShader: `${PAINT_GLSL}
uniform sampler2D uTex;
varying vec2 vUv;
varying vec2 vPuv;
void main() {
  float a = texture(uTex, vUv).a;
  if (a < 0.01) discard;
  gl_FragColor = vec4(paintAt(vPuv), a);
}`,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const quad = new THREE.BufferGeometry();
      quad.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0], 3));
      const mesh = new THREE.Mesh(quad, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 450;
      ovGroup.add(mesh);
      const clear = new THREE.ShaderMaterial({
        name: 'overlay-stencil',
        uniforms: mat.uniforms,
        vertexShader: mat.vertexShader,
        fragmentShader: `
uniform sampler2D uTex;
varying vec2 vUv;
varying vec2 vPuv;
void main() {
  if (texture(uTex, vUv).a < 0.5) discard;
  gl_FragColor = vec4(0.0);
}`,
        transparent: true,
        colorWrite: false,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        ...STENCIL_CLEARS,
      });
      const cm = new THREE.Mesh(quad, clear);
      cm.frustumCulled = false;
      cm.renderOrder = 451;
      ovGroup.add(cm);
      this.overlayMats.push({ mat, anchor: v3(o.anchor) });
      ovSources.push({ tex, rect: o.rect, anchor: v3(o.anchor) });
    });
    this.scene.add(ovGroup);
    this.fx.renderOrder = 600;
    this.debug.renderOrder = 1000;
    this.scene.add(this.fx, this.debug);

    this.reflections = !!data.reflect && !!water && data.reflect.strength > 0 && !renderer.lowMemory;

    this.buildOccluderMap(occTex, occBitmap ? [occBitmap.width, occBitmap.height] : [1, 1], ovSources);

    this.lightMap = this.readLightMap(paint, masks.key, masks.water);
    this.applyLight();

    const ref = data.views?.ref ? v3(data.views.ref) : this.walkCentroid();
    const a = this.projectPaint(ref);
    const b = this.projectPaint(ref.clone().add(new THREE.Vector3(0, HERO_HEIGHT, 0)));
    this.heroPxRef = Math.max(8, Math.abs(a.y - b.y));
    const w = this.followWidth();
    this.sw.snap(w);
    this.tw = w;
    this.tcx = this.paintW / 2;
    this.tcy = this.paintH / 2;

    this.vfxHost = {
      flash: (p, col, s, r, t) => this.flash(p, col, s, r, t),
      kick: (s, at) => this.kick(s, at),
      groundAt: (x, z, y) => this.groundAt(x, z, y),
      light: (p, out) => this.lightFor(p, out),
      haze: renderer.haze,
      sceneDepth: () => renderer.sceneDepth(),
      viewport: () => renderer.viewport(),
    };
  }

  private buildCarry(paint: THREE.Texture, steam: THREE.Texture, w: number, h: number, paintTexW: number): THREE.Texture {
    const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.UnsignedByteType });
    const mat = new THREE.ShaderMaterial({
      name: 'steam-carry',
      uniforms: { uPaint: { value: paint }, uSteam: { value: steam }, uTexel: { value: new THREE.Vector2(1 / w, 1 / h) }, uLod0: { value: Math.max(0, Math.log2(paintTexW / w)) } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CARRY_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(FULLSCREEN, mat);
    mesh.frustumCulled = false;
    const gl = this.renderer.gl;
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(rt);
    gl.render(mesh, new THREE.Camera());
    gl.setRenderTarget(prev);
    mat.dispose();
    this.carryRT = rt;
    return rt.texture;
  }

  private poolUniforms(vapour: VapourDef[] | undefined): { uPools: { value: THREE.Vector4[] }; uPoolW: { value: number[] }; uPoolN: { value: number } } {
    const pools = (vapour ?? []).filter((v) => v.kind === 'pool').slice(0, MAX_POOLS);
    const P = Array.from({ length: MAX_POOLS }, () => new THREE.Vector4());
    const W = new Array<number>(MAX_POOLS).fill(0);
    const b = new THREE.Vector2();
    const t = new THREE.Vector2();
    const s = new THREE.Vector2();
    pools.forEach((v, i) => {
      const p = v3(v.p);
      this.projectPaint(p, b);
      this.projectPaint(p.clone().add(new THREE.Vector3(0, POOL_PLUME_H, 0)), t);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.fullCam.quaternion).multiplyScalar(v.size + POOL_PLUME_PAD);
      this.projectPaint(p.clone().add(right), s);
      P[i].set(b.x, b.y, t.x, t.y);
      W[i] = Math.max(8, s.distanceTo(b));
    });
    return { uPools: { value: P }, uPoolW: { value: W }, uPoolN: { value: pools.length } };
  }

  private addPass(mesh: THREE.Mesh, order: number): void {
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
  }

  applyLight(): void {
    const L = this.data.light;
    const d = v3(L.sunDir).normalize();
    WORLD.uSky.value.set(L.skyColor);
    WORLD.uGround.value.set(L.groundColor);
    WORLD.uAmbient.value = L.ambientIntensity;
    WORLD.uKeyMask.value = this.keyTex;
    WORLD.uHasKeyMask.value = this.keyTex ? 1 : 0;
    WORLD.uWaterMask.value = this.waterTex;
    WORLD.uHasWater.value = this.waterTex ? 1 : 0;
    WORLD.uReflectY.value = this.data.reflect?.y ?? 0;
    WORLD.uReflectStrength.value = this.reflections ? this.data.reflect!.strength : 0;
    const cs = this.data.caustics;
    WORLD.uCausticStrength.value = cs?.strength ?? 0;
    WORLD.uCausticScale.value = cs?.scale ?? 0.42;
    WORLD.uCausticSpeed.value = cs?.speed ?? 0.35;
    WORLD.uCausticColor.value.set(cs?.color ?? '#d6e8ff');
    setCausticBasis(d);
    this.applyLooks();
    for (const b of this.bodies) b.setReflection?.(this.reflections);
  }

  private applyLooks(): void {
    const L = this.data.light;
    const dim = this.dimNow;
    const dawn = this.dawnNow;
    WORLD.uDim.value = dim;
    WORLD.uDawn.value = dawn;
    WORLD.uDawnPainted.value = this.dawnPainted ? 1 : 0;
    WORLD.uDawnKey.value = this.dawnKeyTex;
    const k = WORLD.uSunColor.value.set(L.sunColor).multiplyScalar(L.sunIntensity * (1 - 0.85 * dim));
    k.lerp(this.tmpColor.copy(k).multiply(COOL), dim);
    if (dawn > 0) k.lerp(this.tmpColor.copy(DAWN_SUN).multiplyScalar(L.sunIntensity * (this.dawnPainted ? DAWN_SUN_GAIN_PAINTED : DAWN_SUN_GAIN)), dawn);
    const dir = WORLD.uSunDir.value.fromArray(L.sunDir).normalize();
    const to = L.dawnSun ?? this.data.dawnSun;
    if (dawn > 0 && to) dir.lerp(this.tmpV3.fromArray(to).normalize(), dawn).normalize();
  }
  private readonly tmpV3 = new THREE.Vector3();

  get dawnPainted(): boolean {
    return this.dawnUniforms.has.value > 0;
  }

  loadDawn(): Promise<boolean> {
    if (this.dawnLoad) return this.dawnLoad;
    const P = this.data.paint;
    const base = `stages/${this.id}/`;
    const file = this.half ? (P.dawnHalf ?? P.dawn) : (P.dawn ?? P.dawnHalf);
    if (!file || !hasAsset(base + file)) return (this.dawnLoad = Promise.resolve(false));
    this.dawnLoad = loadBitmap(assetUrl(base + file)).then((bmp) => {
      if (this.disposed) {
        bmp.close();
        return false;
      }
      const tex = bitmapTexture(bmp, true, true);
      tex.anisotropy = Math.min(8, this.renderer.gl.capabilities.getMaxAnisotropy());
      this.textures.push(tex);
      this.renderer.gl.initTexture(tex);
      const lm = this.readLightMap(bmp, null, null, DAWN_KEY_RANGE);
      if (lm && this.lightMap) lm.wet = this.lightMap.wet;
      this.dawnLight = lm;
      if (lm) {
        const k8 = new Uint8Array(lm.w * lm.h);
        for (let i = 0; i < k8.length; i++) k8[i] = Math.round(clamp(lm.key[i], 0, 1) * 255);
        const kt = new THREE.DataTexture(k8, lm.w, lm.h, THREE.RedFormat, THREE.UnsignedByteType);
        kt.magFilter = kt.minFilter = THREE.LinearFilter;
        kt.needsUpdate = true;
        this.textures.push(kt);
        this.dawnKeyTex = kt;
      }
      this.dawnUniforms.tex.value = tex;
      this.dawnUniforms.has.value = 1;
      this.applyLooks();
      return true;
    }).catch((e: unknown) => {
      console.warn(`stage ${this.id}: no dawn painting (${String(e)})`);
      return false;
    });
    return this.dawnLoad;
  }
  private readonly tmpColor = new THREE.Color();

  setDim(v: number, halfLife = 0.6): void {
    this.dimTarget = clamp(v, 0, 1);
    this.dimHalfLife = halfLife;
  }
  setDawn(v: number): void {
    this.dawnNow = clamp(v, 0, 1);
    this.applyLooks();
    const d = this.dawnNow;
    if (this.vfx?.vapourLevel && d !== this.vapourDawn) {
      this.vapourDawn = d;
      this.vfx.vapourLevel('pool', 1 - d, 0);
      this.vfx.vapourLevel('vent', 1 - VAPOUR_DAWN_THIN * d, 0);
      this.vfx.vapourLevel('drift', 1 - VAPOUR_DAWN_THIN * d, 0);
    }
  }
  private vapourDawn = 0;
  get dim(): number {
    return this.dimNow;
  }
  get dawn(): number {
    return this.dawnNow;
  }

  private walkCentroid(): THREE.Vector3 {
    const t = this.walkTriangles;
    const c = new THREE.Vector3();
    let area = 0;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const d = new THREE.Vector3();
    for (let i = 0; i < t.length; i += 9) {
      a.set(t[i], t[i + 1], t[i + 2]);
      b.set(t[i + 3], t[i + 4], t[i + 5]);
      d.set(t[i + 6], t[i + 7], t[i + 8]);
      const ar = b.clone().sub(a).cross(d.clone().sub(a)).length() / 2;
      c.addScaledVector(a.add(b).add(d), ar / 3);
      area += ar;
    }
    return area > 0 ? c.divideScalar(area) : new THREE.Vector3();
  }

  private buildOccluderMap(occTex: THREE.Texture | null, occSize: [number, number], overlays: { tex: THREE.Texture; rect: number[]; anchor: THREE.Vector3 }[]): void {
    if (!this.occGeometry && !occTex && !overlays.length) return;
    const g = this.renderer.gl;
    const w = 512;
    const h = Math.max(1, Math.round((w * this.paintH) / this.paintW));
    const cam = this.fullCam;
    const near = this.data.camera.near ?? 0.5;
    const far = this.data.camera.far ?? 400;
    const nf = new THREE.Vector2(near, far);
    const PACK = `
uniform vec2 uNF;
vec4 hsPack(float z) {
  float v = floor(clamp((z - uNF.x) / (uNF.y - uNF.x), 0.0, 1.0) * 65534.0 + 0.5);
  return vec4(floor(v / 256.0) / 255.0, mod(v, 256.0) / 255.0, 0.0, 1.0);
}`;
    const scene = new THREE.Scene();
    const mats: THREE.Material[] = [];
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    black.needsUpdate = true;
    if (this.occGeometry) {
      const m = new THREE.ShaderMaterial({
        uniforms: { uNF: { value: nf }, uOcc: { value: occTex ?? black }, uSize: { value: new THREE.Vector2(w, h) } },
        vertexShader: 'varying float vZ; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vZ = -mv.z; gl_Position = projectionMatrix * mv; }',
        fragmentShader: `${PACK}
uniform sampler2D uOcc;
uniform vec2 uSize;
varying float vZ;
void main() {
  if (texture(uOcc, vec2(gl_FragCoord.x / uSize.x, 1.0 - gl_FragCoord.y / uSize.y)).a > 0.0) discard;
  gl_FragColor = hsPack(vZ);
}`,
        side: THREE.DoubleSide,
      });
      mats.push(m);
      const mesh = new THREE.Mesh(this.occGeometry, m);
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    if (occTex) {
      const e = cam.projectionMatrix.elements;
      const m = new THREE.ShaderMaterial({
        uniforms: { uNF: { value: nf }, uOcc: { value: occTex }, uOccSize: { value: new THREE.Vector2(occSize[0], occSize[1]) }, uProjZ: { value: new THREE.Vector2(e[10], e[14]) } },
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: `${PACK}
uniform sampler2D uOcc;
uniform vec2 uOccSize;
uniform vec2 uProjZ;
varying vec2 vUv;
void main() {
  vec4 t = texelFetch(uOcc, ivec2(clamp(floor(vUv * uOccSize), vec2(0.0), uOccSize - 1.0)), 0);
  if (t.a < 0.5) discard;
  float d16 = (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0;
  float z = uNF.x + d16 * (uNF.y - uNF.x);
  gl_FragDepth = ((uProjZ.x * -z + uProjZ.y) / z) * 0.5 + 0.5;
  gl_FragColor = hsPack(z);
}`,
      });
      mats.push(m);
      const mesh = new THREE.Mesh(FULLSCREEN, m);
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    for (const o of overlays) {
      const z = -this.tmp.copy(o.anchor).applyMatrix4(cam.matrixWorldInverse).z;
      const ndc = this.tmp.copy(o.anchor).project(cam).z;
      const m = new THREE.ShaderMaterial({
        uniforms: { uNF: { value: nf }, uTex: { value: o.tex }, uRect: { value: new THREE.Vector4(o.rect[0] / this.paintW, o.rect[1] / this.paintH, o.rect[2] / this.paintW, o.rect[3] / this.paintH) }, uDepth: { value: ndc }, uZ: { value: z } },
        vertexShader: `
uniform vec4 uRect;
uniform float uDepth;
varying vec2 vUv;
void main() {
  vec2 puv = uRect.xy + position.xy * uRect.zw;
  vUv = position.xy;
  gl_Position = vec4(puv.x * 2.0 - 1.0, 1.0 - puv.y * 2.0, uDepth, 1.0);
}`,
        fragmentShader: `${PACK}
uniform sampler2D uTex;
uniform float uZ;
varying vec2 vUv;
void main() {
  if (texture(uTex, vUv).a < 0.5) discard;
  gl_FragColor = hsPack(uZ);
}`,
        side: THREE.DoubleSide,
      });
      mats.push(m);
      const quad = new THREE.BufferGeometry();
      quad.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0], 3));
      const mesh = new THREE.Mesh(quad, m);
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true, type: THREE.UnsignedByteType });
    const prevTarget = g.getRenderTarget();
    const prevColor = g.getClearColor(new THREE.Color());
    const prevAlpha = g.getClearAlpha();
    const buf = new Uint8Array(w * h * 4);
    try {
      g.setClearColor(0xffffff, 1);
      g.setRenderTarget(rt);
      g.clear(true, true, true);
      g.render(scene, cam);
      g.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    } finally {
      g.setRenderTarget(prevTarget);
      g.setClearColor(prevColor, prevAlpha);
      rt.dispose();
      black.dispose();
      for (const m of mats) m.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry !== this.occGeometry && mesh.geometry !== FULLSCREEN) mesh.geometry.dispose();
      });
    }
    const z = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4;
      for (let x = 0; x < w; x++) {
        const r = buf[src + x * 4];
        const gg = buf[src + x * 4 + 1];
        const v = r * 256 + gg;
        z[y * w + x] = v >= 65534 ? Infinity : near + (v / 65534) * (far - near);
      }
    }
    this.occMap = { w, h, z };
  }

  silhouette(b: Body): number {
    return this.xrayAmt.get(b) ?? 0;
  }

  bodyHidden(b: Pick<Body, 'object' | 'height' | 'radius'>): boolean {
    if (!this.occMap) return false;
    const p = b.object.position;
    const h = b.height;
    const side = this.tmp4.subVectors(p, this.fullCam.position).cross(UP).setY(0);
    if (side.lengthSq() > 1e-6) side.normalize().multiplyScalar(b.radius * 0.75);
    let n = 0;
    let left = XRAY_SAMPLES.length * 3;
    for (const s of [0, -1, 1]) {
      for (const k of XRAY_SAMPLES) {
        if (this.hiddenAt(this.tmp3.set(p.x + side.x * s, p.y + h * k, p.z + side.z * s))) n++;
        left--;
        if (n >= XRAY_MIN_HIDDEN) return true;
        if (n + left < XRAY_MIN_HIDDEN) return false;
      }
    }
    return false;
  }
  private readonly tmp3 = new THREE.Vector3();
  private readonly tmp4 = new THREE.Vector3();
  private readonly v2a = new THREE.Vector2();
  private readonly v2l = new THREE.Vector2();
  private readonly v2b = new THREE.Vector2();

  hiddenAt(p: THREE.Vector3, margin = 0.2): boolean {
    const m = this.occMap;
    if (!m) return false;
    const v = this.tmp2.copy(p).applyMatrix4(this.fullCam.matrixWorldInverse);
    const dist = -v.z;
    v.copy(p).project(this.fullCam);
    const x = Math.floor(((v.x + 1) / 2) * m.w);
    const y = Math.floor(((1 - v.y) / 2) * m.h);
    if (x < 0 || y < 0 || x >= m.w || y >= m.h) return false;
    return m.z[y * m.w + x] < dist - margin;
  }
  private readonly tmp2 = new THREE.Vector3();

  private readLightMap(paint: ImageBitmap, key: ImageBitmap | null, water: ImageBitmap | null, keyRange: [number, number] = [0.3, 0.85]): LightMap | null {
    const w = 192;
    const h = Math.max(1, Math.round((w * this.paintH) / this.paintW));
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(paint, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const col = new Float32Array(w * h * 3);
    for (let i = 0, j = 0; i < px.length; i += 4, j += 3) {
      col[j] = srgbToLinear(px[i] / 255);
      col[j + 1] = srgbToLinear(px[i + 1] / 255);
      col[j + 2] = srgbToLinear(px[i + 2] / 255);
    }
    blur(col, w, h, 3, 2);
    const readMask = (bmp: ImageBitmap | null, r: number): Float32Array | null => {
      if (!bmp) return null;
      g.clearRect(0, 0, w, h);
      g.drawImage(bmp, 0, 0, w, h);
      const sp = g.getImageData(0, 0, w, h).data;
      const out = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) out[i] = sp[i * 4] / 255;
      if (r) blur(out, w, h, 1, r);
      return out;
    };
    let keyA = readMask(key, 1);
    if (!keyA) {
      keyA = new Float32Array(w * h);
      const lum = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) lum[i] = col[i * 3] * 0.2126 + col[i * 3 + 1] * 0.7152 + col[i * 3 + 2] * 0.0722;
      const sorted = Float32Array.from(lum).sort();
      const lo = sorted[Math.floor(sorted.length * keyRange[0])];
      const hi = sorted[Math.floor(sorted.length * keyRange[1])];
      for (let i = 0; i < w * h; i++) keyA[i] = clamp((lum[i] - lo) / Math.max(1e-3, hi - lo), 0, 1);
    }
    const wet = readMask(water, 0) ?? new Float32Array(w * h);
    return { w, h, col, key: keyA, wet };
  }

  private bilinear(m: LightMap, arr: Float32Array, stride: number, o: number, x: number, y: number): number {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const i00 = y0 * m.w + x0;
    const i10 = i00 + 1;
    const i01 = i00 + m.w;
    const i11 = i01 + 1;
    return (arr[i00 * stride + o] * (1 - fx) + arr[i10 * stride + o] * fx) * (1 - fy) + (arr[i01 * stride + o] * (1 - fx) + arr[i11 * stride + o] * fx) * fy;
  }

  sampleLight(p: THREE.Vector3, out: LightSample = { tint: new THREE.Color(), sun: 1, color: new THREE.Color(), ambient: new THREE.Color() }): LightSample {
    const m = this.lightMap;
    const ai = this.data.light.ambientIntensity;
    if (!m) {
      out.tint.setRGB(1, 1, 1);
      out.sun = 1;
      out.ambient.setRGB(0.1, 0.11, 0.13).multiplyScalar(ai);
      return out;
    }
    const pp = this.projectPaint(p, this.v2l);
    const x = clamp((pp.x / this.paintW) * m.w - 0.5, 0, m.w - 1.001);
    const y = clamp((pp.y / this.paintH) * m.h - 0.5, 0, m.h - 1.001);
    out.color.setRGB(this.bilinear(m, m.col, 3, 0, x, y), this.bilinear(m, m.col, 3, 1, x, y), this.bilinear(m, m.col, 3, 2, x, y));
    const dim = this.dimNow;
    let key = this.bilinear(m, m.key, 1, 0, x, y);
    const dm = this.dawnLight;
    const dp = dm ? this.dawnNow : 0;
    if (dm && dp > 0) {
      out.color.lerp(this.tmpColor.setRGB(this.bilinear(dm, dm.col, 3, 0, x, y), this.bilinear(dm, dm.col, 3, 1, x, y), this.bilinear(dm, dm.col, 3, 2, x, y)), dp);
      key += (this.bilinear(dm, dm.key, 1, 0, x, y) - key) * dp;
    }
    out.sun = key * (1 - 0.85 * dim);
    const lum = Math.max(0.004, out.color.r * 0.2126 + out.color.g * 0.7152 + out.color.b * 0.0722);
    out.tint.setRGB(
      clamp(1 + (out.color.r / lum - 1) * 0.5, 0.6, 1.4),
      clamp(1 + (out.color.g / lum - 1) * 0.5, 0.6, 1.4),
      clamp(1 + (out.color.b / lum - 1) * 0.5, 0.6, 1.4),
    );
    const bright = clamp(lum * 2.4 * ai, 0.045 * ai, 0.9);
    out.ambient.copy(out.tint).multiplyScalar(bright * (1 - 0.8 * dim));
    if (dim > 0) out.ambient.lerp(this.tmpColor.copy(out.ambient).multiply(COOL), dim);
    const lift = this.dawnNow * (1 - dp);
    if (lift > 0) out.ambient.multiplyScalar(1 + 0.5 * lift).add(this.tmpColor.copy(DAWN_SKY).multiplyScalar(0.28 * ai * lift));
    return out;
  }

  wetAt(p: THREE.Vector3): number {
    const m = this.lightMap;
    if (!m) return 0;
    const pp = this.projectPaint(p, this.v2l);
    const x = clamp((pp.x / this.paintW) * m.w - 0.5, 0, m.w - 1.001);
    const y = clamp((pp.y / this.paintH) * m.h - 0.5, 0, m.h - 1.001);
    return this.bilinear(m, m.wet, 1, 0, x, y);
  }

  stepAt(p: THREE.Vector3): string {
    return this.wetAt(p) > 0.5 ? 'step_wet' : (this.data.step ?? 'step_metal');
  }

  lampsNear(p: THREE.Vector3, out: LampPick[] = [], max = MAX_LAMPS): LampPick[] {
    out.length = 0;
    const dim = this.dimNow;
    const dawn = this.dawnNow;
    const need = this.lamps.length + MAX_FLASHES;
    const pool = this.lampPicks;
    while (pool.length < need) pool.push({ p: new THREE.Vector3(), color: new THREE.Color(), radius: 1, weight: 0, transient: false });
    let n = 0;
    for (const l of this.lamps) {
      const d = l.p.distanceTo(p);
      const f = lampFalloff(d, l.radius);
      if (f <= 0) continue;
      const s = l.warm ? (1 - 0.9 * smoothstep(0.55, 1, dim)) * (1 - (this.dawnPainted ? 1 : 0.55) * dawn) : (1 - 0.9 * dim) * (1 - dawn);
      if (s <= 0.001) continue;
      const pick = pool[n++];
      pick.p = l.p;
      const color = pick.color.copy(l.color).multiplyScalar(l.intensity * s);
      if (!l.warm && dim > 0) color.lerp(this.tmpColor.copy(color).multiply(COOL), dim);
      pick.radius = l.radius;
      pick.weight = (color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722) * f;
      pick.transient = false;
      insertByWeight(out, pick);
    }
    if (this.flashes.live) {
      for (const fl of this.flashes.slots) {
        if (!fl.live || fl.level <= 0) continue;
        const f = lampFalloff(fl.p.distanceTo(p), fl.radius);
        if (f <= 0) continue;
        const pick = pool[n++];
        pick.p = fl.p;
        pick.color.copy(fl.now);
        pick.radius = fl.radius;
        pick.weight = (fl.now.r * 0.2126 + fl.now.g * 0.7152 + fl.now.b * 0.0722) * f;
        pick.transient = true;
        insertByWeight(out, pick);
      }
    }
    if (out.length > max) out.length = max;
    return out;
  }
  private readonly lampPicks: LampPick[] = [];

  flash(position: THREE.Vector3, color: THREE.ColorRepresentation, strength: number, radius: number, seconds: number): void {
    const i = this.flashes.add(position, color, strength, radius, seconds);
    if (i < 0) return;
    const P = this.flashU.uFlashP.value[i];
    const M = this.flashU.uFlashM.value[i];
    const a = this.projectPaint(position, this.v2a);
    const across = this.tmp2.set(1, 0, 0).applyQuaternion(this.fullCam.quaternion);
    const b = this.projectPaint(this.tmp3.copy(position).addScaledVector(across, radius), this.v2b);
    const rpx = Math.max(4, a.distanceTo(b));
    P.set(a.x, a.y, rpx, 0);
    const floorY = this.data.reflect?.y ?? this.groundAt(position.x, position.z, position.y) ?? position.y - 1;
    const h = Math.max(0.2, position.y - floorY);
    const f = this.projectPaint(this.tmp3.set(position.x, floorY, position.z), this.v2b);
    const fx = f.x;
    const fy = f.y;
    const m = this.projectPaint(this.tmp3.set(position.x, floorY - h, position.z), this.v2b);
    M.set((fx + m.x) / 2, (fy + m.y) / 2, Math.max(3, rpx * 0.16), Math.max(6, Math.hypot(m.x - fx, m.y - fy) * 0.5 + rpx * 0.25));
    this.flashU.uFlashN.value = MAX_FLASHES;
  }

  kick(strength: number, at?: THREE.Vector3): void {
    const s = clamp(strength, 0, 1);
    this.shake(s * 0.85);
    if (at && s > 0.05) {
      const pp = this.projectPaint(at, this.v2a);
      this.punchAt.set(pp.x, pp.y);
      this.punch = Math.max(this.punch, s * (REDUCED_MOTION.matches ? 0.25 : 1));
      this.punchT = 0;
    }
  }

  groundAt(x: number, z: number, yHint: number): number | null {
    const ray = this.groundRay;
    ray.origin.set(x, yHint + 1.5, z);
    const hit = raycastTriangles(this.walkTriangles, ray, this.tmpHit) ?? (this.catchGeometry ? raycastTriangles(this.catchGeometry.attributes.position.array as Float32Array, ray, this.tmpHit) : null);
    return hit ? hit.y : null;
  }

  lightFor(p: THREE.Vector3, out: VfxLightSample): VfxLightSample {
    out.ambient.copy(this.sampleLight(p, this.hostSample).ambient);
    const picks = this.lampsNear(p, this.hostPicks, 4);
    const lamps = out.lamps;
    for (let i = 0; i < picks.length; i++) {
      const l = lamps[i] ?? (lamps[i] = { p: new THREE.Vector3(), color: new THREE.Color(), radius: 1 });
      l.p.copy(picks[i].p);
      l.color.copy(picks[i].color);
      l.radius = picks[i].radius;
    }
    lamps.length = picks.length;
    return out;
  }

  readonly vfxHost: VfxHost;
  private readonly groundRay = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  private readonly tmpHit = new THREE.Vector3();
  private readonly hostSample: LightSample = { tint: new THREE.Color(), sun: 1, color: new THREE.Color(), ambient: new THREE.Color() };
  private readonly hostPicks: LampPick[] = [];
  private readonly punchAt = new THREE.Vector2();
  private punch = 0;
  private punchT = 1;

  vfxClock: 'stage' | 'external' = 'stage';

  vfx: StageVfx | null = null;

  private async startVfx(): Promise<void> {
    const load = VFX_MODULE;
    if (!load) return;
    try {
      const mod = await load();
      const Vfx = mod.Vfx;
      if (!Vfx || this.disposed) return;
      const vfx = new Vfx({ scene: this.fx, camera: this.camera, host: this.vfxHost, renderer: this.renderer.gl });
      this.vfx = vfx;
      if (vfx.preload) {
        const sheets = vfx.preload(['vapour']).catch((e: Error) => console.warn(`stage ${this.id}: vapour sheet did not load (${e.message})`));
        await withTimeout(sheets, VFX_PRELOAD_TIMEOUT);
      }
      if (this.disposed) return;
      vfx.vapour?.(this.data.vapour);
    } catch (e) {
      console.warn(`stage ${this.id}: effects did not start (${(e as Error).message})`);
      this.vfx?.dispose();
      this.vfx = null;
    }
  }

  async preloadVfx(names: string[], timeoutMs = VFX_PRELOAD_TIMEOUT): Promise<void> {
    if (!this.vfx?.preload) return;
    try {
      await withTimeout(this.vfx.preload(names), timeoutMs);
    } catch (e) {
      console.warn(`stage ${this.id}: effects preload failed (${(e as Error).message})`);
    }
  }

  vfxTick(dt: number): void {
    this.vfx?.update(dt, this.camera);
    const F = this.flashes;
    if (F.live) {
      F.update(dt);
      const C = this.flashU.uFlashC.value;
      for (let i = 0; i < MAX_FLASHES; i++) {
        const n = F.slots[i].now;
        C[i].set(n.r / FLASH_FULL, n.g / FLASH_FULL, n.b / FLASH_FULL);
      }
      if (!F.live) this.flashU.uFlashN.value = 0;
    }
  }

  add(b: Body): void {
    this.bodies.add(b);
    if (b.object.parent !== this.actors) this.actors.add(b.object);
    b.setReflection?.(this.reflections);
  }

  remove(b: Body): void {
    this.bodies.delete(b);
    this.xrayAmt.delete(b);
    this.xrayHold.delete(b);
    b.setXray?.(0, 0);
    if (b.object.parent === this.actors) this.actors.remove(b.object);
  }

  projectPaint(p: THREE.Vector3, out = new THREE.Vector2()): THREE.Vector2 {
    const v = this.tmp.copy(p).project(this.fullCam);
    return out.set(((v.x + 1) / 2) * this.paintW, ((1 - v.y) / 2) * this.paintH);
  }

  project(p: THREE.Vector3 | V3): ProjectedPoint {
    const v = Array.isArray(p) ? this.tmp.set(p[0], p[1], p[2]) : this.tmp.copy(p);
    v.project(this.fullCam);
    const px = ((v.x + 1) / 2) * this.paintW;
    const py = ((1 - v.y) / 2) * this.paintH;
    const W = this.renderer.width;
    const H = this.renderer.height;
    const x = ((px - this.crop.x) / this.crop.w) * W;
    const y = ((py - this.crop.y) / this.crop.h) * H;
    return { x, y, depth: v.z, onScreen: v.z < 1 && x >= 0 && y >= 0 && x <= W && y <= H };
  }

  screenToPaint(sx: number, sy: number): THREE.Vector2 {
    return new THREE.Vector2(this.crop.x + (sx / this.renderer.width) * this.crop.w, this.crop.y + (sy / this.renderer.height) * this.crop.h);
  }

  rayAt(sx: number, sy: number): THREE.Ray {
    const p = this.screenToPaint(sx, sy);
    this.ray.setFromCamera(new THREE.Vector2((p.x / this.paintW) * 2 - 1, 1 - (p.y / this.paintH) * 2), this.fullCam);
    return this.ray.ray.clone();
  }

  pickGround(sx: number, sy: number): THREE.Vector3 | null {
    return raycastTriangles(this.walkTriangles, this.rayAt(sx, sy));
  }

  pickSurface(sx: number, sy: number): THREE.Vector3 | null {
    const g = this.catchGeometry;
    if (!g) return null;
    return raycastTriangles(g.attributes.position.array as Float32Array, this.rayAt(sx, sy));
  }

  aspect(): number {
    return this.renderer.width / this.renderer.height;
  }

  maxWidth(): number {
    return Math.min(this.paintW, this.paintH * this.aspect());
  }

  followTuning(): (typeof FOLLOW_TUNING)['portrait'] {
    if (this.renderer.portrait) return FOLLOW_TUNING.portrait;
    return this.renderer.width > 1100 ? FOLLOW_TUNING.desktop : FOLLOW_TUNING.landscape;
  }

  followWidth(): number {
    const v = this.data.views;
    const desk = !this.renderer.portrait && this.renderer.width > 1100 ? v?.desktop?.heroFrac : undefined;
    const frac = desk ?? (this.renderer.portrait ? v?.portrait?.heroFrac : v?.landscape?.heroFrac) ?? (this.renderer.portrait ? 0.15 : 0.24);
    return Math.min(this.maxWidth(), (this.heroPxRef / frac) * this.aspect());
  }

  follow(p: THREE.Vector3): void {
    if (this.mode !== 'follow') {
      this.followT = 0;
      this.followHasPrev = false;
    }
    this.mode = 'follow';
    this.followWorld.copy(p);
    const pp = this.projectPaint(this.tmp2.set(p.x, p.y + 0.9, p.z), this.followAt ?? new THREE.Vector2());
    this.followAt = pp;
    this.tw = this.followWidth();
  }

  setCrop(r: Rect, opts: { smooth?: boolean } = {}): void {
    this.mode = 'fixed';
    this.followAt = this.followPrev = null;
    this.tw = Math.min(this.maxWidth(), Math.max(r.w, r.h * this.aspect()));
    this.tcx = r.x + r.w / 2;
    this.tcy = r.y + r.h / 2;
    if (opts.smooth === false) this.needSnap = true;
  }

  frame(boxes: THREE.Box3[], opts: { pad?: number; minSize?: number; smooth?: boolean } = {}): void {
    const pad = opts.pad ?? 0.18;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const c = new THREE.Vector3();
    const pp = new THREE.Vector2();
    for (const b of boxes) {
      for (let i = 0; i < 8; i++) {
        c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
        this.projectPaint(c, pp);
        x0 = Math.min(x0, pp.x);
        y0 = Math.min(y0, pp.y);
        x1 = Math.max(x1, pp.x);
        y1 = Math.max(y1, pp.y);
      }
    }
    if (!Number.isFinite(x0)) return;
    const w = (x1 - x0) * (1 + 2 * pad);
    const h = Math.max((y1 - y0) * (1 + 2 * pad), opts.minSize ?? this.heroPxRef * 2.5);
    this.setCrop({ x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h }, { smooth: opts.smooth });
  }

  shake(amount: number): void {
    if (REDUCED_MOTION.matches) amount *= 0.25;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  snap(): void {
    this.needSnap = true;
  }

  update(dt: number): void {
    this.dimNow = Math.abs(this.dimNow - this.dimTarget) < 1e-4 ? this.dimTarget : damp(this.dimNow, this.dimTarget, this.dimHalfLife, dt);
    this.applyLooks();
    if (this.vfxClock === 'stage') this.vfxTick(dt);

    const A = this.aspect();
    const maxW = this.maxWidth();
    const following = this.mode === 'follow' && !!this.followAt;
    const T = this.followTuning();
    let smooth = FOLLOW_ENTER_SMOOTH;
    if (following && this.followAt) {
      if (this.needSnap) this.followT = FOLLOW_ENTER_TIME;
      else this.followT += dt;
      smooth = FOLLOW_ENTER_SMOOTH + (T.smooth - FOLLOW_ENTER_SMOOTH) * smoothstep(0, FOLLOW_ENTER_TIME, this.followT);
      if (this.followPrev && this.followHasPrev && dt > 0 && !this.needSnap) {
        this.followVel.x = damp(this.followVel.x, (this.followAt.x - this.followPrev.x) / dt, 0.05, dt);
        this.followVel.y = damp(this.followVel.y, (this.followAt.y - this.followPrev.y) / dt, 0.05, dt);
        const ground = Math.hypot(this.followWorld.x - this.followWorldPrev.x, this.followWorld.z - this.followWorldPrev.z) / dt;
        this.followSpeed = damp(this.followSpeed, ground, 0.06, dt);
        const run = smoothstep(0.6, 2.4, this.followSpeed);
        const len = Math.hypot(this.followVel.x, this.followVel.y);
        const w = this.sw.value;
        const tx = len > 1 ? (this.followVel.x / len) * T.leadX * w * run : 0;
        const ty = len > 1 ? (this.followVel.y / len) * T.leadY * (w / A) * run : 0;
        const hl = run > 0.05 ? T.ease : T.settle;
        this.look.x = damp(this.look.x, tx, hl, dt);
        this.look.y = damp(this.look.y, ty, hl, dt);
      } else if (this.needSnap) {
        this.look.set(0, 0);
        this.followVel.set(0, 0);
        this.followSpeed = 0;
      }
      this.followPrev = (this.followPrev ?? new THREE.Vector2()).copy(this.followAt);
      this.followWorldPrev.copy(this.followWorld);
      this.followHasPrev = true;
      this.tcx = this.followAt.x + this.look.x + this.followVel.x * smooth;
      this.tcy = this.followAt.y + this.look.y + this.followVel.y * smooth;
    }
    this.sx.smoothTime = this.sy.smoothTime = smooth;
    const tw = clamp(this.tw, 16, maxW);
    if (this.needSnap) {
      this.sw.snap(tw);
    } else this.sw.update(tw, dt);
    const w = clamp(this.sw.value, 16, maxW);
    const h = w / A;
    const tcx = clamp(this.tcx, w / 2, this.paintW - w / 2);
    const tcy = clamp(this.tcy, h / 2, this.paintH - h / 2);
    if (this.needSnap) {
      this.sx.snap(tcx);
      this.sy.snap(tcy);
      this.needSnap = false;
    } else {
      this.sx.update(tcx, dt);
      this.sy.update(tcy, dt);
    }
    if (following && this.followAt) {
      const k = smoothstep(FOLLOW_ENTER_TIME * 0.4, FOLLOW_ENTER_TIME * 1.2, this.followT);
      const bx = (T.box + (1 - k) * 0.5) * w;
      const by = (T.box + (1 - k) * 0.5) * h;
      const nx = clamp(this.sx.value, this.followAt.x - bx, this.followAt.x + bx);
      const ny = clamp(this.sy.value, this.followAt.y - by, this.followAt.y + by);
      if (nx !== this.sx.value) {
        this.sx.value = nx;
        this.sx.vel = this.followVel.x;
      }
      if (ny !== this.sy.value) {
        this.sy.value = ny;
        this.sy.vel = this.followVel.y;
      }
    }
    let cx = clamp(this.sx.value, w / 2, this.paintW - w / 2);
    let cy = clamp(this.sy.value, h / 2, this.paintH - h / 2);
    if (this.trauma > 0) {
      this.shakeT += dt;
      const s = this.trauma * this.trauma * h * 0.022;
      cx += noise1(this.shakeT * 23) * s;
      cy += noise1(this.shakeT * 23 + 71.3) * s;
      this.trauma = Math.max(0, this.trauma - dt * 1.4);
      cx = clamp(cx, w / 2, this.paintW - w / 2);
      cy = clamp(cy, h / 2, this.paintH - h / 2);
    }
    let cw = w;
    let ch = h;
    if (this.punch > 0) {
      this.punchT += dt;
      const k = this.punchT >= PUNCH_TIME ? 0 : Math.sin((Math.PI * this.punchT) / PUNCH_TIME);
      const amt = this.punch * PUNCH_ZOOM * k;
      cw = w * (1 - amt);
      ch = h * (1 - amt);
      cx = clamp(cx + (this.punchAt.x - cx) * amt * 1.5, cw / 2, this.paintW - cw / 2);
      cy = clamp(cy + (this.punchAt.y - cy) * amt * 1.5, ch / 2, this.paintH - ch / 2);
      if (this.punchT >= PUNCH_TIME) this.punch = 0;
    }
    this.crop.x = cx - cw / 2;
    this.crop.y = cy - ch / 2;
    this.crop.w = cw;
    this.crop.h = ch;
    this.camera.setViewOffset(this.paintW, this.paintH, this.crop.x, this.crop.y, this.crop.w, this.crop.h);
    WORLD.uCrop.value.set(this.crop.x / this.paintW, this.crop.y / this.paintH, this.crop.w / this.paintW, this.crop.h / this.paintH);
    if (this.occMat) {
      const e = this.camera.projectionMatrix.elements;
      this.occMat.uniforms.uProjZ.value.set(e[10], e[14]);
    }
    for (const o of this.overlayMats) o.mat.uniforms.uDepth.value = this.tmp.copy(o.anchor).project(this.camera).z;
    if (!(this.dawnPainted && this.dawnNow >= 1)) this.tiles.update(this.crop, dt);
    this.updateBodies(dt);
  }

  tileInfo(): TileInfo[] {
    return this.tiles.info();
  }

  private readonly bodyBox = new THREE.Box3();
  private readonly bodySphere = new THREE.Sphere();
  private readonly shown: { b: Body | null; d: number }[] = [];
  private readonly shownPool: { b: Body | null; d: number }[] = [];
  private updateBodies(dt: number): void {
    const box = this.bodyBox.makeEmpty();
    let n = 0;
    const feet = this.catchUniforms.uFeet.value;
    const shown = this.shown;
    shown.length = 0;
    const camPos = this.fullCam.position;
    const ry = this.data.reflect?.y ?? 0;
    for (const b of this.bodies) {
      const o = b.object;
      if (b.setXray && b.xrayColor) {
        const was = this.xrayAmt.get(b) ?? 0;
        const hiddenNow = o.visible && this.bodyHidden(b);
        const hold = hiddenNow ? XRAY_HOLD : Math.max(0, (this.xrayHold.get(b) ?? 0) - dt);
        this.xrayHold.set(b, hold);
        const want = o.visible && (hiddenNow || hold > 0) ? 1 : 0;
        const now = want > was ? Math.min(want, was + dt / XRAY_FADE) : Math.max(want, was - dt / XRAY_FADE);
        this.xrayAmt.set(b, now);
        if (now > 0.001) {
          const i = shown.length;
          const e = this.shownPool[i] ?? (this.shownPool[i] = { b: null, d: 0 });
          e.b = b;
          e.d = o.position.distanceToSquared(camPos);
          shown.push(e);
        }
        else b.setXray(0, 0);
      }
      if (!o.visible) continue;
      const p = o.position;
      if (this.reflections && b.setReflectSpot) {
        const f = this.projectPaint(p, this.v2a);
        const hd = this.projectPaint(this.tmp2.set(p.x, p.y + b.height, p.z), this.v2b);
        const len = Math.max(8, f.distanceTo(hd));
        b.setReflectSpot(f.x / this.paintW, f.y / this.paintH, this.paintW / len, this.paintH / len, 1 - smoothstep(0.25, 0.8, Math.abs(p.y - ry)));
      }
      if (b.castShadow) {
        box.expandByPoint(this.tmp.set(p.x - b.radius, p.y, p.z - b.radius));
        box.expandByPoint(this.tmp.set(p.x + b.radius, p.y + b.height, p.z + b.radius));
      }
      if (n < MAX_FEET && b.castShadow) feet[n++].set(p.x, p.y, p.z, Math.max(0.25, b.radius * 1.35));
    }
    shown.sort(byDistance);
    for (let i = 0; i < shown.length; i++) {
      const b = shown[i].b!;
      b.setXray!(this.xrayAmt.get(b) ?? 0, 500 + i);
      shown[i].b = null;
    }
    this.catchUniforms.uFeetN.value = n;
    this.light.castShadow = !box.isEmpty();
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(this.bodySphere);
    const r = sphere.radius + 0.6;
    const d = WORLD.uSunDir.value;
    this.light.target.position.copy(sphere.center);
    this.light.position.copy(sphere.center).addScaledVector(d, r + 30);
    this.light.target.updateMatrixWorld();
    this.light.updateMatrixWorld();
    const cam = this.light.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 1;
    cam.far = r * 2 + 60;
    cam.updateProjectionMatrix();
  }

  dispose(): void {
    this.disposed = true;
    this.vfx?.dispose();
    this.vfx = null;
    this.tiles.dispose();
    for (const t of this.textures) t.dispose();
    this.carryRT?.dispose();
    this.occGeometry?.dispose();
    this.catchGeometry?.dispose();
    this.light.shadow.map?.dispose();
    this.scene.traverse((o) => {
      if ((o as THREE.Object3D).parent === this.actors) return;
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m?.dispose();
    });
  }
}

function blur(a: Float32Array, w: number, h: number, ch: number, r: number, passes = 2): void {
  const tmp = new Float32Array(a.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < ch; c++) {
          let s = 0;
          let k = 0;
          for (let d = -r; d <= r; d++) {
            const xx = x + d;
            if (xx < 0 || xx >= w) continue;
            s += a[(y * w + xx) * ch + c];
            k++;
          }
          tmp[(y * w + x) * ch + c] = s / k;
        }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < ch; c++) {
          let s = 0;
          let k = 0;
          for (let d = -r; d <= r; d++) {
            const yy = y + d;
            if (yy < 0 || yy >= h) continue;
            s += tmp[(yy * w + x) * ch + c];
            k++;
          }
          a[(y * w + x) * ch + c] = s / k;
        }
  }
}

export function raycastTriangles(t: ArrayLike<number>, ray: THREE.Ray, out?: THREE.Vector3): THREE.Vector3 | null {
  const o = ray.origin;
  const d = ray.direction;
  let best = Infinity;
  for (let i = 0; i + 8 < t.length; i += 9) {
    const e1x = t[i + 3] - t[i];
    const e1y = t[i + 4] - t[i + 1];
    const e1z = t[i + 5] - t[i + 2];
    const e2x = t[i + 6] - t[i];
    const e2y = t[i + 7] - t[i + 1];
    const e2z = t[i + 8] - t[i + 2];
    const px = d.y * e2z - d.z * e2y;
    const py = d.z * e2x - d.x * e2z;
    const pz = d.x * e2y - d.y * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-9) continue;
    const inv = 1 / det;
    const sx = o.x - t[i];
    const sy = o.y - t[i + 1];
    const sz = o.z - t[i + 2];
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (d.x * qx + d.y * qy + d.z * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (dist > 1e-4 && dist < best) best = dist;
  }
  return Number.isFinite(best) ? ray.at(best, out ?? new THREE.Vector3()) : null;
}

function insertByWeight(list: LampPick[], pick: LampPick): void {
  let i = list.length;
  list.push(pick);
  while (i > 0 && list[i - 1].weight < pick.weight) {
    list[i] = list[i - 1];
    i--;
  }
  list[i] = pick;
}
