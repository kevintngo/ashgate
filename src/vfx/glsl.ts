import * as THREE from 'three';
import { WORLD } from '../render/shared';

export const MAX_FLASH = 4;

export function makeShared(noise: THREE.Texture) {
  const dummyDepth = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  dummyDepth.needsUpdate = true;
  return {
    uTime: { value: 0 },
    uNoise: { value: noise },
    uFlashPos: { value: Array.from({ length: MAX_FLASH }, () => new THREE.Vector3()) },
    uFlashCol: { value: Array.from({ length: MAX_FLASH }, () => new THREE.Vector3()) },
    uFlashRad: { value: Array.from({ length: MAX_FLASH }, () => 1) },
    uFlashN: { value: 0 },
    uDepth: { value: dummyDepth as THREE.Texture },
    uHasDepth: { value: 0 },
    uDepthNF: { value: new THREE.Vector2(0.5, 400) },
    uKeyDir: WORLD.uSunDir,
    uKeyCol: WORLD.uSunColor,
    uViewport: WORLD.uViewport,
    uCrop: WORLD.uCrop,
    uWater: WORLD.uWaterMask,
    uHasWater: WORLD.uHasWater,
    uLitGain: { value: 2.2 },
    uAmbientFloor: { value: new THREE.Color(0.05, 0.055, 0.065) },
  };
}
export type Shared = ReturnType<typeof makeShared>;

export const SHARED_PARS = `
#define MAX_FLASH ${MAX_FLASH}
uniform float uTime;
uniform sampler2D uNoise;
uniform vec3 uFlashPos[MAX_FLASH];
uniform vec3 uFlashCol[MAX_FLASH];
uniform float uFlashRad[MAX_FLASH];
uniform int uFlashN;
uniform sampler2D uDepth;
uniform float uHasDepth;
uniform vec2 uDepthNF;
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
uniform vec2 uViewport;
uniform vec4 uCrop;
uniform sampler2D uWater;
uniform float uHasWater;
uniform float uLitGain;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float vfxFalloff(float d, float r) {
  float x = d / r;
  if (x >= 1.0) return 0.0;
  float w = 1.0 - x * x * x * x;
  return (w * w) / (1.0 + 4.0 * x * x);
}
vec3 vfxFlashLight(vec3 p, vec3 n) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < MAX_FLASH; i++) {
    if (i >= uFlashN) break;
    vec3 d = uFlashPos[i] - p;
    float dist = length(d);
    float f = vfxFalloff(dist, uFlashRad[i]);
    float ndl = dot(n, d / max(dist, 1e-3)) * 0.65 + 0.35;
    acc += uFlashCol[i] * f * max(ndl, 0.0);
  }
  return acc;
}
`;

export const SHARED_FRAG = `
float vfxSceneZ() {
  if (uHasDepth < 0.5) return 1e6;
  float d = texture(uDepth, gl_FragCoord.xy / uViewport).r;
  float n = uDepthNF.x;
  float f = uDepthNF.y;
  return (n * f) / ((f - n) * d - f) * -1.0;
}
vec2 vfxPaintUv() {
  vec2 s = gl_FragCoord.xy / uViewport;
  return vec2(uCrop.x + s.x * uCrop.z, uCrop.y + (1.0 - s.y) * uCrop.w);
}
`;

export const PREMUL_BLEND = {
  transparent: true,
  depthWrite: false,
  depthTest: true,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;

export const BAND = {
  decal: 601,
  floorLight: 602,
  debris: 605,
  ice: 606,
  vapour: 608,
  smoke: 610,
  fire: 620,
  ribbon: 625,
  spark: 630,
  flash: 640,
} as const;
