import * as THREE from 'three';
import { DepthPrepass } from '../vfx/depthpass';
import type { VfxSceneDepth } from '../vfx/host';
import { HazeTarget, patchPostMaterial } from '../vfx/hazepass';
import { Post } from './post';
import { WORLD, makeCausticTexture } from './shared';

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly post = new Post();
  width = 1;
  height = 1;
  portrait = true;
  readonly touch: boolean;
  readonly lowMemory: boolean;
  pixelRatio = 1;
  maxPixelRatio = 2;
  private rt: THREE.WebGLRenderTarget;
  private readonly resizeFns = new Set<(w: number, h: number, portrait: boolean) => void>();
  private ema = 16.7;
  private slowFor = 0;
  private fastFor = 0;
  private settle = 1.5;
  fps = 60;
  readonly haze = new HazeTarget();
  hazeAllowed = true;
  private readonly depth = new DepthPrepass();
  private depthAsked = -Infinity;
  private readonly view = { width: 1, height: 1, pixelRatio: 1 };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.autoClear = false;
    this.gl.setClearColor(0x06080d, 1);
    this.touch = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    this.lowMemory = (mem !== undefined && mem <= 3) || this.gl.capabilities.maxTextureSize < 4096;
    this.maxPixelRatio = Math.min(2, window.devicePixelRatio || 1);
    this.pixelRatio = this.maxPixelRatio;
    this.rt = this.makeTarget(1, 1);
    patchPostMaterial(this.post.material, this.haze);
    this.hazeAllowed = !this.lowMemory;
    WORLD.uCausticTex.value = makeCausticTexture();
    const onResize = (): void => this.resize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 120));
    window.visualViewport?.addEventListener('resize', onResize);
    this.resize();
  }

  private makeTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(w, h, {
      samples: this.lowMemory ? 2 : 4,
      type: THREE.UnsignedByteType,
      colorSpace: THREE.SRGBColorSpace,
      depthBuffer: true,
      stencilBuffer: true,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    t.texture.name = 'scene';
    return t;
  }

  onResize(fn: (w: number, h: number, portrait: boolean) => void): () => void {
    this.resizeFns.add(fn);
    fn(this.width, this.height, this.portrait);
    return () => this.resizeFns.delete(fn);
  }

  resize(): void {
    const w = Math.max(1, Math.round(window.innerWidth));
    const h = Math.max(1, Math.round(window.innerHeight));
    const changed = w !== this.width || h !== this.height;
    this.width = w;
    this.height = h;
    this.portrait = h >= w;
    const root = document.documentElement.classList;
    root.toggle('is-portrait', this.portrait);
    root.toggle('is-landscape', !this.portrait);
    root.toggle('is-touch', this.touch);
    this.maxPixelRatio = Math.min(2, window.devicePixelRatio || 1);
    this.pixelRatio = Math.min(this.pixelRatio, this.maxPixelRatio);
    this.applySize();
    if (changed) {
      this.settle = 1.0;
      for (const fn of this.resizeFns) fn(w, h, this.portrait);
    }
  }

  private applySize(): void {
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(this.width, this.height, true);
    const bw = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const bh = Math.max(1, Math.floor(this.height * this.pixelRatio));
    if (this.rt.width !== bw || this.rt.height !== bh) this.rt.setSize(bw, bh);
    WORLD.uViewport.value.set(bw, bh);
  }

  get bufferWidth(): number {
    return this.rt.width;
  }
  get bufferHeight(): number {
    return this.rt.height;
  }

  pinPixelRatio(pr: number | null): void {
    this.pinned = pr !== null;
    if (pr !== null) {
      this.pixelRatio = Math.max(0.5, Math.min(this.maxPixelRatio, pr));
      this.applySize();
    }
  }
  private pinned = false;

  frameTiming(rawDt: number): void {
    const ms = rawDt * 1000;
    this.ema += (ms - this.ema) * 0.05;
    this.fps += (1000 / Math.max(ms, 1) - this.fps) * 0.05;
    if (this.pinned) return;
    if (this.settle > 0) {
      this.settle -= rawDt;
      this.slowFor = this.fastFor = 0;
      return;
    }
    if (this.ema > 21) {
      this.slowFor += rawDt;
      this.fastFor = 0;
    } else if (this.ema < 12.5) {
      this.fastFor += rawDt;
      this.slowFor = 0;
    } else this.slowFor = this.fastFor = 0;
    if (this.slowFor > 1.0 && this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.25);
      this.applySize();
      this.slowFor = 0;
      this.settle = 1.0;
    } else if (this.fastFor > 6 && this.pixelRatio < this.maxPixelRatio) {
      this.pixelRatio = Math.min(this.maxPixelRatio, this.pixelRatio + 0.25);
      this.applySize();
      this.fastFor = 0;
      this.settle = 1.0;
    }
  }

  private last: { scene: THREE.Scene; camera: THREE.PerspectiveCamera; time: number; actors: THREE.Object3D | null } | null = null;
  private readonly lastFrame: { scene: THREE.Scene; camera: THREE.PerspectiveCamera; time: number; actors: THREE.Object3D | null } = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), time: 0, actors: null };

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number, actors: THREE.Object3D | null = null): void {
    const L = this.lastFrame;
    L.scene = scene;
    L.camera = camera;
    L.time = time;
    L.actors = actors;
    this.last = L;
    WORLD.uTime.value = time;
    const g = this.gl;
    const now = performance.now();
    if (actors && now - this.depthAsked < 1000) this.depth.draw(g, actors, camera, this.rt.width, this.rt.height);
    g.setRenderTarget(this.rt);
    g.clear(true, true, true);
    g.render(scene, camera);
    this.haze.enabled = this.hazeAllowed && this.pixelRatio >= Math.min(1.5, this.maxPixelRatio);
    this.haze.draw(g, camera, this.rt.width, this.rt.height);
    this.post.render(g, this.rt.texture, this.rt.width, this.rt.height, time);
  }

  sceneDepth(): VfxSceneDepth | null {
    this.depthAsked = performance.now();
    return this.depth.result;
  }

  viewport(): { width: number; height: number; pixelRatio: number } {
    const v = this.view;
    v.width = this.rt.width;
    v.height = this.rt.height;
    v.pixelRatio = this.pixelRatio;
    return v;
  }

  capture(): HTMLCanvasElement | null {
    const L = this.last;
    if (!L) return null;
    this.render(L.scene, L.camera, L.time, L.actors);
    return this.canvas;
  }

  clearScreen(): void {
    this.last = null;
    this.gl.setRenderTarget(null);
    this.gl.clear(true, false, false);
  }
}
