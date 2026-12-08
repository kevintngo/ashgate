import * as THREE from 'three';
import { WORLD } from './shared';

export class Post {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly material: THREE.ShaderMaterial;
  readonly uniforms = {
    tScene: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uExposure: { value: 1.0 },
    uToe: { value: 0.0065 },
    uContrast: { value: 0.12 },
    uSaturation: { value: 1.04 },
    uWarm: { value: new THREE.Color(1.04, 1.0, 0.93) },
    uCool: { value: new THREE.Color(0.94, 1.0, 1.07) },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.03 },
    uBloom: { value: 0.55 },
    uBloomThreshold: { value: 0.5 },
    uDim: WORLD.uDim,
    uDawn: WORLD.uDawn,
    uDawnPainted: WORLD.uDawnPainted,
    uFade: { value: 0 },
    uFadeColor: { value: new THREE.Color(0x06080d) },
  };

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.material = new THREE.ShaderMaterial({
      name: 'post',
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`,
      fragmentShader: `
uniform sampler2D tScene;
uniform float uTime;
uniform vec2 uRes;
uniform float uExposure;
uniform float uToe;
uniform float uContrast;
uniform float uSaturation;
uniform vec3 uWarm;
uniform vec3 uCool;
uniform float uVignette;
uniform float uGrain;
uniform float uBloom;
uniform float uBloomThreshold;
uniform float uDim;
uniform float uDawn;
uniform float uDawnPainted;
uniform float uFade;
uniform vec3 uFadeColor;
varying vec2 vUv;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec3 c = texture(tScene, vUv).rgb * uExposure;
  vec3 b = textureLod(tScene, vUv, 2.5).rgb * 0.4 + textureLod(tScene, vUv, 4.0).rgb * 0.35 + textureLod(tScene, vUv, 5.5).rgb * 0.25;
  b = max(b - uBloomThreshold, 0.0) / (1.0 - uBloomThreshold);
  c += b * uBloom * (1.0 - uDawn * mix(0.6, 0.85, uDawnPainted)) * (1.0 - uDim * 0.5);
  c += uToe * (1.0 - uDawn * uDawnPainted) * exp(-max(c, 0.0) * 45.0);
  c = c / (1.0 + max(c - 0.75, 0.0) * 0.65);
  float l = luma(c);
  vec3 cool = mix(mix(uCool, vec3(0.86, 0.97, 1.16), uDim), mix(vec3(0.97, 0.99, 1.04), vec3(1.0), uDawnPainted), uDawn);
  vec3 warm = mix(uWarm, mix(vec3(1.08, 1.0, 0.86), vec3(1.0), uDawnPainted), uDawn);
  c *= mix(cool, warm, smoothstep(0.02, 0.4, l));
  vec3 p = sqrt(max(c, 0.0));
  p = mix(p, smoothstep(0.0, 1.0, p), uContrast);
  c = p * p;
  l = luma(c);
  c = max(mix(vec3(l), c, uSaturation * (1.0 - uDim * 0.35) * (1.0 + uDawn * 0.1 * (1.0 - uDawnPainted))), 0.0);
  vec2 q = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  float aspect = max(uRes.x / uRes.y, 1.0);
  float v = smoothstep(0.35 * aspect, 1.05 * aspect, length(q) * 1.15);
  c *= 1.0 - uVignette * (1.0 + uDim * 0.6 - uDawn * mix(0.4, 0.6, uDawnPainted)) * v;
  c = mix(c, uFadeColor, uFade);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  float n = hash(vUv * uRes + fract(uTime * 7.31) * 113.0) - 0.5;
  gl_FragColor.rgb += n * uGrain * (1.0 - luma(gl_FragColor.rgb) * 0.6);
}`,
    });
    const mesh = new THREE.Mesh(g, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  render(r: THREE.WebGLRenderer, src: THREE.Texture, w: number, h: number, time: number): void {
    this.uniforms.tScene.value = src;
    this.uniforms.uRes.value.set(w, h);
    this.uniforms.uTime.value = time;
    r.setRenderTarget(null);
    r.render(this.scene, this.camera);
  }
}
