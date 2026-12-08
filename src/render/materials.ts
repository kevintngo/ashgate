import * as THREE from 'three';
import { CAUSTIC_GLSL, WORLD } from './shared';

export const MAX_FEET = 8;
export const MAX_LAMPS = 4;

const NOISE_GLSL = `
float hsH3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hsNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hsH3(i), hsH3(i + vec3(1, 0, 0)), f.x), mix(hsH3(i + vec3(0, 1, 0)), hsH3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hsH3(i + vec3(0, 0, 1)), hsH3(i + vec3(1, 0, 1)), f.x), mix(hsH3(i + vec3(0, 1, 1)), hsH3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float hsDissolveNoise(vec3 p) { return hsNoise(p * 6.0) * 0.65 + hsNoise(p * 17.0) * 0.35; }
`;

const PAINT_UV_GLSL = `
uniform vec4 uCrop;
uniform vec2 uViewport;
vec2 hsPaintUv() {
  vec2 suv = vec2(gl_FragCoord.x / uViewport.x, 1.0 - gl_FragCoord.y / uViewport.y);
  return uCrop.xy + suv * uCrop.zw;
}
`;

export function makeCatchMaterial(uniforms: CatchUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'catch',
    lights: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
      ...uniforms,
      uTime: WORLD.uTime,
      uSunDir: WORLD.uSunDir,
      uCausticTex: WORLD.uCausticTex,
      uCausticU: WORLD.uCausticU,
      uCausticV: WORLD.uCausticV,
      uCausticScale: WORLD.uCausticScale,
      uCausticSpeed: WORLD.uCausticSpeed,
      uCausticStrength: WORLD.uCausticStrength,
      uCausticColor: WORLD.uCausticColor,
      uCrop: WORLD.uCrop,
      uViewport: WORLD.uViewport,
      uKeyMask: WORLD.uKeyMask,
      uHasKeyMask: WORLD.uHasKeyMask,
      uDim: WORLD.uDim,
      uDawn: WORLD.uDawn,
      uDawnPainted: WORLD.uDawnPainted,
      uDawnKey: WORLD.uDawnKey,
    },
    vertexShader: `
#include <common>
#include <shadowmap_pars_vertex>
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vNormalW = normalize(mat3(modelMatrix) * objectNormal);
}`,
    fragmentShader: `
uniform vec3 uTint;
uniform float uOpacity;
uniform vec4 uFeet[${MAX_FEET}];
uniform int uFeetN;
uniform vec3 uSunDir;
uniform float uCausticStrength;
uniform vec3 uCausticColor;
uniform sampler2D uKeyMask;
uniform float uHasKeyMask;
uniform float uDim;
uniform float uDawn;
uniform float uDawnPainted;
uniform sampler2D uDawnKey;
#include <common>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${CAUSTIC_GLSL}
${PAINT_UV_GLSL}
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  float key = uHasKeyMask > 0.5 ? texture(uKeyMask, hsPaintUv()).r : 1.0;
  if (uDawnPainted > 0.5) key = mix(key, texture(uDawnKey, hsPaintUv()).r, uDawn);
  vec3 N = normalize(vNormalW);
  float facing = clamp(dot(N, uSunDir) * 3.0, 0.0, 1.0);
  float shade = (1.0 - getShadowMask()) * mix(0.3, 1.0, key) * mix(0.35, 1.0, facing) * (1.0 - uDim * 0.7);
  float contact = 0.0;
  for (int i = 0; i < ${MAX_FEET}; i++) {
    if (i >= uFeetN) break;
    vec4 f = uFeet[i];
    vec3 d = vWorld - f.xyz;
    float r = length(d.xz) / f.w;
    float k = (1.0 - smoothstep(0.25, 1.0, r)) * (1.0 - smoothstep(0.05, 0.45, abs(d.y)));
    contact = max(contact, k);
  }
  float a = 1.0 - (1.0 - shade * uOpacity) * (1.0 - contact * uOpacity * 0.7);
  vec3 light = vec3(0.0);
  if (uCausticStrength > 0.0) light = uCausticColor * causticAt(vWorld) * uCausticStrength * facing * mix(0.3, 1.0, key) * (1.0 - shade * 0.8) * (1.0 - uDim);
  gl_FragColor = vec4(uTint * a + light, a);
}`,
    transparent: false,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

export interface CatchUniforms {
  [k: string]: THREE.IUniform;
  uTint: { value: THREE.Color };
  uOpacity: { value: number };
  uFeet: { value: THREE.Vector4[] };
  uFeetN: { value: number };
}

export function makeCatchUniforms(): CatchUniforms {
  return {
    uTint: { value: new THREE.Color(0x060d16) },
    uOpacity: { value: 0.45 },
    uFeet: { value: Array.from({ length: MAX_FEET }, () => new THREE.Vector4()) },
    uFeetN: { value: 0 },
  };
}

export function makeDepthOnlyMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, depthTest: true, side: THREE.FrontSide });
}

export function makeOccMeshMaterial(occ: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'occ-mesh',
    uniforms: { uOcc: { value: occ }, uCrop: WORLD.uCrop, uViewport: WORLD.uViewport },
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
uniform sampler2D uOcc;
${PAINT_UV_GLSL}
void main() {
  if (texture(uOcc, hsPaintUv()).a > 0.0) discard;
  gl_FragColor = vec4(0.0);
}`,
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
  });
}

export interface ActorUniforms {
  [k: string]: THREE.IUniform;
  uKeyAmt: { value: number };
  uAmbient: { value: THREE.Color };
  uLampPos: { value: THREE.Vector3[] };
  uLampColor: { value: THREE.Vector3[] };
  uLampRadius: { value: number[] };
  uLampN: { value: number };
  uFlash: { value: number };
  uTint: { value: THREE.Vector4 };
  uDissolve: { value: number };
  uOutlineWidth: { value: number };
  uOutlineColor: { value: THREE.Color };
  uXray: { value: THREE.Vector4 };
  uReflectSpot: { value: THREE.Vector4 };
  uReflectAmt: { value: number };
  uRim: { value: THREE.Vector4 };
  uAxis: { value: THREE.Vector3 };
}

export const RIM_COLOR = new THREE.Color(0.62, 0.78, 1.0);
export const RIM_AMOUNT = 0.42;

export function makeActorUniforms(): ActorUniforms {
  return {
    uKeyAmt: { value: 1 },
    uAmbient: { value: new THREE.Color(0.08, 0.09, 0.11) },
    uLampPos: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3()) },
    uLampColor: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3()) },
    uLampRadius: { value: Array.from({ length: MAX_LAMPS }, () => 1) },
    uLampN: { value: 0 },
    uFlash: { value: 0 },
    uTint: { value: new THREE.Vector4(1, 1, 1, 0) },
    uDissolve: { value: 0 },
    uOutlineWidth: { value: 0 },
    uOutlineColor: { value: new THREE.Color(0x0b1018) },
    uXray: { value: new THREE.Vector4(0.6, 0.78, 1.0, 0) },
    uReflectSpot: { value: new THREE.Vector4(0, 0, 1, 1) },
    uReflectAmt: { value: 0 },
    uRim: { value: new THREE.Vector4(RIM_COLOR.r, RIM_COLOR.g, RIM_COLOR.b, RIM_AMOUNT) },
    uAxis: { value: new THREE.Vector3() },
  };
}

export function lampFalloff(d: number, radius: number): number {
  const x = d / radius;
  if (x >= 1) return 0;
  const w = 1 - x * x * x * x;
  return (w * w) / (1 + 4 * x * x);
}

const ACTOR_FRAG_PARS = `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSky;
uniform vec3 uGround;
uniform float uKeyAmt;
uniform vec3 uAmbient;
uniform vec3 uLampPos[${MAX_LAMPS}];
uniform vec3 uLampColor[${MAX_LAMPS}];
uniform float uLampRadius[${MAX_LAMPS}];
uniform int uLampN;
uniform float uFlash;
uniform vec4 uTint;
uniform float uDissolve;
uniform float uCausticStrength;
uniform vec3 uCausticColor;
uniform vec4 uRim;
uniform vec3 uAxis;
varying vec3 vHsWorld;
${CAUSTIC_GLSL}
${NOISE_GLSL}
float hsLampFalloff(float d, float r) {
  float x = d / r;
  float w = clamp(1.0 - x * x * x * x, 0.0, 1.0);
  return w * w / (1.0 + 4.0 * x * x);
}
`;

const ACTOR_LIGHTS = `
#ifdef STANDARD
#if !( NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 )
  material.multiScatteringCompensation = vec3( 1.0 );
#endif
#endif
{
  vec3 hsRim = vec3(0.0);
  vec3 hsSmoothN = normalize(nonPerturbedNormal);
  float hsFres = pow(1.0 - saturate(dot(hsSmoothN, geometryViewDir)), 3.0);
  directLight.direction = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  directLight.color = uSunColor * uKeyAmt * PI;
  directLight.visible = true;
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  hsRim += uSunColor * uKeyAmt * saturate(dot(directLight.direction, -geometryViewDir) + 0.35);
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (i >= uLampN) break;
    vec3 lv = (viewMatrix * vec4(uLampPos[i], 1.0)).xyz - geometryPosition;
    float d = max(length(lv), 1e-3);
    vec3 c = uLampColor[i] * hsLampFalloff(d, uLampRadius[i]);
    directLight.direction = lv / d;
    directLight.color = c * PI;
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    hsRim += c * saturate(dot(directLight.direction, -geometryViewDir) + 0.35);
  }
  vec3 hsNW = inverseTransformDirection(geometryNormal, viewMatrix);
  vec3 hsAmb = uAmbient * mix(0.72, 1.12, hsNW.y * 0.5 + 0.5) + mix(uGround, uSky, hsNW.y * 0.5 + 0.5) * 0.06;
  #if defined( RE_IndirectDiffuse )
    irradiance += hsAmb * PI;
  #endif
  #if defined( RE_IndirectSpecular )
    radiance += hsAmb * 0.6;
  #endif
  totalEmissiveRadiance += hsRim * hsFres * 0.22;
  {
    vec3 hsKey = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
    vec2 hsSide = length(hsKey.xy) > 0.05 ? -normalize(hsKey.xy) : vec2(0.0, 1.0);
    vec3 hsOut = vHsWorld - uAxis;
    hsOut.y = 0.0;
    vec3 hsEye = cameraPosition - vHsWorld;
    hsEye.y = 0.0;
    bool hsHas = dot(hsOut, hsOut) > 1e-6 && dot(hsEye, hsEye) > 1e-6;
    float hsColumn = hsHas ? pow(1.0 - abs(dot(normalize(hsOut), normalize(hsEye))), 3.0) : 0.0;
    vec3 hsCyl = hsHas ? normalize((viewMatrix * vec4(hsOut, 0.0)).xyz) : hsSmoothN;
    float hsTurned = smoothstep(0.2, 0.65, 1.0 - saturate(dot(hsSmoothN, geometryViewDir)));
    vec2 hsN2 = hsCyl.xy / max(length(hsCyl.xy), 1e-4);
    float hsAway = 0.3 + 0.7 * saturate(dot(hsN2, hsSide));
    totalEmissiveRadiance += uRim.rgb * (uRim.a * hsColumn * hsTurned * hsAway);
  }
}
`;

const ACTOR_FINISH = `
  if (uCausticStrength > 0.0) {
    vec3 hsN = inverseTransformDirection(normal, viewMatrix);
    outgoingLight += diffuseColor.rgb * uCausticColor * causticAt(vHsWorld) * uCausticStrength * saturate(dot(hsN, uSunDir) * 2.0) * uKeyAmt;
  }
  outgoingLight = mix(outgoingLight, uTint.rgb * (dot(outgoingLight, vec3(0.299, 0.587, 0.114)) * 1.2 + 0.06), uTint.a);
  outgoingLight = mix(outgoingLight, vec3(1.0), uFlash);
  outgoingLight += hsEdge * vec3(1.0, 0.86, 0.6) * 1.6;
`;

export interface ActorMaterialOptions {
  mirror?: boolean;
}

export function patchActorMaterial(m: THREE.MeshStandardMaterial, au: ActorUniforms, opts: ActorMaterialOptions = {}): THREE.MeshStandardMaterial {
  const mirror = !!opts.mirror;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, au, {
      uTime: WORLD.uTime,
      uSunDir: WORLD.uSunDir,
      uSunColor: WORLD.uSunColor,
      uSky: WORLD.uSky,
      uGround: WORLD.uGround,
      uCausticTex: WORLD.uCausticTex,
      uCausticU: WORLD.uCausticU,
      uCausticV: WORLD.uCausticV,
      uCausticScale: WORLD.uCausticScale,
      uCausticSpeed: WORLD.uCausticSpeed,
      uCausticStrength: WORLD.uCausticStrength,
      uCausticColor: WORLD.uCausticColor,
    });
    let vs = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHsWorld;' + (mirror ? '\nuniform float uReflectY;\nuniform float uTime;' : ''));
    if (mirror) {
      Object.assign(sh.uniforms, { uReflectY: WORLD.uReflectY, uReflectStrength: WORLD.uReflectStrength, uWaterMask: WORLD.uWaterMask, uCrop: WORLD.uCrop, uViewport: WORLD.uViewport });
      vs = vs.replace(
        '#include <normal_vertex>',
        `#ifdef FLIP_SIDED
  transformedNormal = -transformedNormal;
#endif
  { vec3 nw = inverseTransformDirection(transformedNormal, viewMatrix); nw.y = -nw.y; transformedNormal = normalize((viewMatrix * vec4(nw, 0.0)).xyz); }
#include <normal_vertex>`,
      );
      vs = vs.replace(
        '#include <project_vertex>',
        `vec4 hsW = modelMatrix * vec4(transformed, 1.0);
  vHsWorld = hsW.xyz;
  float hsDepth = max(hsW.y - uReflectY, 0.0);
  hsW.y = 2.0 * uReflectY - hsW.y;
  hsW.x += sin(hsW.z * 7.0 + uTime * 2.3) * 0.025 * hsDepth;
  hsW.z += sin(hsW.x * 6.0 - uTime * 1.9) * 0.02 * hsDepth;
  vec4 mvPosition = viewMatrix * hsW;
  gl_Position = projectionMatrix * mvPosition;`,
      );
    } else {
      vs = vs.replace('#include <project_vertex>', '#include <project_vertex>\n  vHsWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    }
    sh.vertexShader = vs;
    let fs = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + ACTOR_FRAG_PARS + (mirror ? 'uniform float uReflectY;\nuniform float uReflectStrength;\nuniform sampler2D uWaterMask;\nuniform vec4 uReflectSpot;\nuniform float uReflectAmt;\n' + PAINT_UV_GLSL : ''));
    fs = fs.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
  float hsEdge = 0.0;
  if (uDissolve > 0.0) {
    float hsN = hsDissolveNoise(vHsWorld);
    if (hsN < uDissolve) discard;
    hsEdge = 1.0 - smoothstep(0.0, 0.07, hsN - uDissolve);
  }`,
    );
    fs = fs.replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n' + ACTOR_LIGHTS);
    fs = fs.replace('#include <opaque_fragment>', ACTOR_FINISH + '#include <opaque_fragment>');
    if (mirror) {
      fs = fs.replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
  {
    vec2 hsP = hsPaintUv();
    float wet = texture(uWaterMask, hsP).r;
    float fade = exp(-max(vHsWorld.y - uReflectY, 0.0) * 0.6);
    vec2 hsD = (hsP - uReflectSpot.xy) * uReflectSpot.zw;
    float near = 1.0 - smoothstep(0.75, 1.1, length(hsD));
    float down = smoothstep(-0.06, 0.02, hsD.y) * (1.0 - smoothstep(0.1, 1.05, hsD.y));
    gl_FragColor.rgb *= 0.85;
    gl_FragColor.a = uReflectStrength * uReflectAmt * wet * fade * near * down;
  }`,
      );
    }
    sh.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => (mirror ? 'hs-actor-mirror' : 'hs-actor');
  if (mirror) {
    m.transparent = true;
    m.depthWrite = false;
    m.side = THREE.BackSide;
  } else {
    m.stencilWrite = true;
    m.stencilRef = STENCIL_SEEN;
    m.stencilFunc = THREE.AlwaysStencilFunc;
    m.stencilZPass = THREE.ReplaceStencilOp;
  }
  m.needsUpdate = true;
  return m;
}

export function makeActorStandIn(au: ActorUniforms, color: THREE.ColorRepresentation, opts: ActorMaterialOptions & { roughness?: number; metalness?: number } = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: opts.roughness ?? 0.62, metalness: opts.metalness ?? 0.0 });
  return patchActorMaterial(m, au, opts);
}

export function makeMirrorMaterial(src: THREE.MeshStandardMaterial, au: ActorUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: src.color,
    map: src.map,
    roughness: src.roughness,
    roughnessMap: src.roughnessMap,
    metalness: src.metalness,
    metalnessMap: src.metalnessMap,
    emissive: src.emissive,
    emissiveMap: src.emissiveMap,
    emissiveIntensity: src.emissiveIntensity,
  });
  return patchActorMaterial(m, au, { mirror: true });
}

export const STENCIL_CLEAR = 0;
export const STENCIL_SEEN = 1;

export function makeXrayMaterial(au: ActorUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'xray',
    uniforms: { uXray: au.uXray, uDissolve: au.uDissolve },
    vertexShader: `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vN;
varying vec3 vV;
varying vec3 vWorld;
void main() {
  #include <beginnormal_vertex>
  #include <morphinstance_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vN = normalize(transformedNormal);
  vV = -mvPosition.xyz;
  vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
}`,
    fragmentShader: `
uniform vec4 uXray;
uniform float uDissolve;
varying vec3 vN;
varying vec3 vV;
varying vec3 vWorld;
${NOISE_GLSL}
void main() {
  if (uDissolve > 0.0 && hsDissolveNoise(vWorld) < uDissolve) discard;
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float soft = smoothstep(0.0, 0.9, f);
  float rim = smoothstep(0.88, 0.995, f);
  float a = (0.17 + 0.07 * soft + 0.3 * rim) * uXray.a;
  gl_FragColor = vec4(uXray.rgb * (0.6 + 0.6 * rim), a);
}`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: STENCIL_CLEAR,
    stencilFunc: THREE.EqualStencilFunc,
    stencilZPass: THREE.IncrementStencilOp,
  });
}

export function makeOutlineMaterial(au: ActorUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'outline',
    side: THREE.BackSide,
    uniforms: { ...au, uViewport: WORLD.uViewport },
    vertexShader: `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform float uOutlineWidth;
uniform vec2 uViewport;
varying vec3 vWorld;
void main() {
  #include <beginnormal_vertex>
  #include <morphinstance_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorld = wp.xyz;
  vec4 clip = projectionMatrix * viewMatrix * wp;
  vec3 nw = normalize(mat3(modelMatrix) * objectNormal);
  vec4 cn = projectionMatrix * viewMatrix * vec4(nw, 0.0);
  vec2 dir = length(cn.xy) > 1e-5 ? normalize(cn.xy) : vec2(0.0);
  clip.xy += dir * uOutlineWidth * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}`,
    fragmentShader: `
uniform vec3 uOutlineColor;
uniform float uDissolve;
uniform float uFlash;
${NOISE_GLSL}
varying vec3 vWorld;
void main() {
  if (uDissolve > 0.0 && hsDissolveNoise(vWorld) < uDissolve + 0.04) discard;
  gl_FragColor = vec4(mix(uOutlineColor, vec3(1.0), uFlash * 0.6), 1.0);
}`,
  });
}

export function makeActorDepthMaterial(au: ActorUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uDissolve = au.uDissolve;
    sh.vertexShader = 'varying vec3 vDWorld;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n\tvDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader =
      'uniform float uDissolve;\nvarying vec3 vDWorld;\n' +
      NOISE_GLSL +
      sh.fragmentShader.replace('void main() {', 'void main() {\n\tif (uDissolve > 0.0 && hsDissolveNoise(vDWorld) < uDissolve) discard;');
  };
  m.customProgramCacheKey = () => 'hs-actor-depth';
  return m;
}
