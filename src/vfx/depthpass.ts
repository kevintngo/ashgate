import * as THREE from 'three';
import type { VfxSceneDepth } from './host';

export class DepthPrepass {
  scale = 0.5;
  enabled = true;
  readonly target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly out: VfxSceneDepth;
  private drawn = false;

  constructor() {
    const depth = new THREE.DepthTexture(4, 4);
    depth.type = THREE.UnsignedIntType;
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.target = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true, stencilBuffer: false, depthTexture: depth, generateMipmaps: false });
    this.target.texture.name = 'vfx-depth-colour';
    depth.name = 'vfx-depth';
    this.scene.overrideMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking });
    this.scene.overrideMaterial.colorWrite = false;
    this.scene.matrixWorldAutoUpdate = false;
    this.out = { texture: depth, near: 0.1, far: 100, width: 4, height: 4 };
  }

  get result(): VfxSceneDepth | null {
    return this.enabled && this.drawn ? this.out : null;
  }

  draw(g: THREE.WebGLRenderer, root: THREE.Object3D, camera: THREE.PerspectiveCamera, w: number, h: number): void {
    this.drawn = false;
    if (!this.enabled) return;
    const tw = Math.max(4, Math.round(w * this.scale));
    const th = Math.max(4, Math.round(h * this.scale));
    if (this.target.width !== tw || this.target.height !== th) this.target.setSize(tw, th);
    root.updateMatrixWorld();
    const prev = g.getRenderTarget();
    const prevAuto = g.autoClear;
    g.setRenderTarget(this.target);
    g.autoClear = false;
    g.clear(false, true, false);
    const kids = this.scene.children;
    kids.length = 0;
    kids.push(root);
    g.render(this.scene, camera);
    kids.length = 0;
    g.setRenderTarget(prev);
    g.autoClear = prevAuto;
    this.out.near = camera.near;
    this.out.far = camera.far;
    this.out.width = tw;
    this.out.height = th;
    this.drawn = true;
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.scene.overrideMaterial?.dispose();
  }
}
