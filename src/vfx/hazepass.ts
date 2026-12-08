import * as THREE from 'three';
import { HAZE_SCALE, type VfxHazePass } from './host';

export const HAZE_GLSL = `
uniform sampler2D tHaze;
uniform float uHazeOn;
uniform float uHazeAspect;
vec2 hazeUv(vec2 uv) {
  if (uHazeOn < 0.5) return uv;
  vec2 o = texture(tHaze, uv).rg - 0.5;
  return uv + o * ${HAZE_SCALE.toFixed(4)} * 2.0 * vec2(uHazeAspect, 1.0);
}
`;

export class HazeTarget implements VfxHazePass {
  enabled = true;
  scale = 0.5;
  readonly target: THREE.WebGLRenderTarget;
  readonly uniforms = {
    tHaze: { value: null as THREE.Texture | null },
    uHazeOn: { value: 0 },
    uHazeAspect: { value: 1 },
  };
  private readonly groups: THREE.Object3D[] = [];
  private readonly scene = new THREE.Scene();
  private readonly clear = new THREE.Color();
  private readonly half = new THREE.Color().setRGB(0.5, 0.5, 0, THREE.LinearSRGBColorSpace);

  constructor() {
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.target.texture.name = 'vfx-haze';
    this.uniforms.tHaze.value = this.target.texture;
    this.scene.matrixWorldAutoUpdate = false;
  }

  attach(group: THREE.Object3D): void {
    if (!this.groups.includes(group)) this.groups.push(group);
  }
  detach(group: THREE.Object3D): void {
    const i = this.groups.indexOf(group);
    if (i >= 0) this.groups.splice(i, 1);
  }

  private busy(): boolean {
    for (const g of this.groups) if (g.visible) return true;
    return false;
  }

  draw(g: THREE.WebGLRenderer, camera: THREE.Camera, w: number, h: number): void {
    const on = this.enabled && this.groups.length > 0 && this.busy();
    this.uniforms.uHazeOn.value = on ? 1 : 0;
    this.uniforms.uHazeAspect.value = h / Math.max(1, w);
    if (!on) return;
    const tw = Math.max(4, Math.round(w * this.scale));
    const th = Math.max(4, Math.round(h * this.scale));
    if (this.target.width !== tw || this.target.height !== th) this.target.setSize(tw, th);
    const prevTarget = g.getRenderTarget();
    g.getClearColor(this.clear);
    const prevAlpha = g.getClearAlpha();
    const prevAuto = g.autoClear;
    g.setRenderTarget(this.target);
    g.setClearColor(this.half, 1);
    g.autoClear = false;
    g.clear(true, false, false);
    const kids = this.scene.children;
    for (const grp of this.groups) {
      kids.length = 0;
      kids.push(grp);
      g.render(this.scene, camera);
    }
    kids.length = 0;
    g.setRenderTarget(prevTarget);
    g.setClearColor(this.clear, prevAlpha);
    g.autoClear = prevAuto;
  }

  dispose(): void {
    this.target.dispose();
    this.groups.length = 0;
  }
}

export function patchPostMaterial(m: THREE.ShaderMaterial, haze: HazeTarget, sceneSampler = 'tScene'): boolean {
  const read = `texture(${sceneSampler}, vUv)`;
  if (!m.fragmentShader.includes(read) || m.fragmentShader.includes('hazeUv(')) return false;
  m.fragmentShader = m.fragmentShader.replace('varying vec2 vUv;', `varying vec2 vUv;\n${HAZE_GLSL}`).replace(read, `texture(${sceneSampler}, hazeUv(vUv))`);
  Object.assign(m.uniforms, haze.uniforms);
  m.needsUpdate = true;
  return true;
}
