import * as THREE from 'three';
import { assetUrl, hasAsset } from '../core/assets';
import type { Renderer } from './renderer';

export interface TileSpec {
  scale: number;
  cols: number;
  rows: number;
  pattern: string;
}

export const TILE_SLOTS = 6;
const FADE = 0.15;
const MIN_MAGNIFY = 1.1;
const MAX_LOADING = 2;
const STRIP = 256;

export interface TileInfo {
  col: number;
  row: number;
  state: 'loading' | 'decoded' | 'ready';
  alpha: number;
  slot: number;
}

interface Tile extends TileInfo {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  abort: AbortController | null;
  bmp: ImageBitmap | null;
  gl: WebGLTexture | null;
  sent: number;
  tex: THREE.Texture | null;
}

export const TILE_GLSL = (() => {
  let decl = '';
  let body = '';
  for (let i = 0; i < TILE_SLOTS; i++) {
    decl += `uniform sampler2D uTile${i};\n`;
    body += `
  if (uTileA[${i}] > 0.0) {
    vec2 l = (uv - uTileRect[${i}].xy) / uTileRect[${i}].zw;
    if (l.x >= 0.0 && l.y >= 0.0 && l.x < 1.0 && l.y < 1.0) c = mix(c, textureGrad(uTile${i}, l, gx / uTileRect[${i}].z, gy / uTileRect[${i}].w).rgb, uTileA[${i}]);
  }`;
  }
  return `
uniform sampler2D uPaint;
uniform vec4 uCrop;
uniform vec2 uViewport;
${decl}uniform vec4 uTileRect[${TILE_SLOTS}];
uniform float uTileA[${TILE_SLOTS}];
vec3 paintBase(vec2 uv) {
  vec2 gx = vec2(uCrop.z / uViewport.x, 0.0);
  vec2 gy = vec2(0.0, uCrop.w / uViewport.y);
  vec3 c = textureGrad(uPaint, uv, gx, gy).rgb;${body}
  return c;
}
`;
})();

type TileUniforms = Record<string, THREE.IUniform>;

export class PaintTiles {
  readonly uniforms: TileUniforms;
  readonly tileW: number;
  readonly tileH: number;
  private readonly tiles = new Map<string, Tile>();
  private readonly slots: (Tile | null)[] = new Array(TILE_SLOTS).fill(null);
  private readonly rects: THREE.Vector4[];
  private readonly alphas: number[];
  private disposed = false;
  private strip: OffscreenCanvasRenderingContext2D | null = null;
  loaded = 0;
  uploadMs = 0;
  readonly recentMs: number[] = [];

  constructor(
    readonly spec: TileSpec,
    private readonly base: string,
    readonly paintW: number,
    readonly paintH: number,
    private readonly renderer: Renderer,
    private readonly empty: THREE.Texture,
    readonly enabled: boolean,
  ) {
    this.tileW = paintW / spec.cols;
    this.tileH = paintH / spec.rows;
    this.rects = Array.from({ length: TILE_SLOTS }, () => new THREE.Vector4(0, 0, 1, 1));
    this.alphas = new Array(TILE_SLOTS).fill(0);
    const u: TileUniforms = { uTileRect: { value: this.rects }, uTileA: { value: this.alphas } };
    for (let i = 0; i < TILE_SLOTS; i++) u[`uTile${i}`] = { value: empty };
    this.uniforms = u;
  }

  static none(paintW: number, paintH: number, renderer: Renderer, empty: THREE.Texture): PaintTiles {
    return new PaintTiles({ scale: 1, cols: 1, rows: 1, pattern: '' }, '', paintW, paintH, renderer, empty, false);
  }

  static available(spec: TileSpec | undefined, base: string): boolean {
    if (!spec || spec.cols < 1 || spec.rows < 1) return false;
    for (let r = 0; r < spec.rows; r++) for (let c = 0; c < spec.cols; c++) if (!hasAsset(base + PaintTiles.file(spec, c, r))) return false;
    return true;
  }

  static file(spec: TileSpec, col: number, row: number): string {
    return spec.pattern.replace('{col}', String(col)).replace('{row}', String(row));
  }

  info(): TileInfo[] {
    return [...this.tiles.values()].map((t) => ({ col: t.col, row: t.row, state: t.state, alpha: t.alpha, slot: t.slot }));
  }

  update(crop: { x: number; y: number; w: number; h: number }, dt: number): void {
    if (!this.enabled || this.disposed) return;
    const { cols, rows } = this.spec;
    const cx = crop.x + crop.w / 2;
    const cy = crop.y + crop.h / 2;
    const dist = (t: { col: number; row: number }): number => Math.hypot((t.col + 0.5) * this.tileW - cx, (t.row + 0.5) * this.tileH - cy);
    const hits = (col: number, row: number, m: number): boolean => {
      const x0 = crop.x - crop.w * m;
      const y0 = crop.y - crop.h * m;
      const x1 = crop.x + crop.w * (1 + m);
      const y1 = crop.y + crop.h * (1 + m);
      return col * this.tileW < x1 && (col + 1) * this.tileW > x0 && row * this.tileH < y1 && (row + 1) * this.tileH > y0;
    };
    const magnify = this.renderer.bufferHeight / Math.max(1, crop.h);
    const wanted: { col: number; row: number; key: string }[] = [];
    if (magnify >= MIN_MAGNIFY) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (hits(c, r, 0.3)) wanted.push({ col: c, row: r, key: `${c}_${r}` });
      wanted.sort((a, b) => dist(a) - dist(b));
      wanted.length = Math.min(wanted.length, TILE_SLOTS);
    }
    const wantKeys = new Set(wanted.map((w) => w.key));
    for (const t of [...this.tiles.values()]) if (!wantKeys.has(t.key) && !hits(t.col, t.row, 0.9)) this.release(t);
    let loading = 0;
    for (const t of this.tiles.values()) if (t.state === 'loading') loading++;
    for (const w of wanted) {
      if (this.tiles.has(w.key)) continue;
      if (loading >= MAX_LOADING) break;
      if (this.tiles.size >= TILE_SLOTS) {
        const spare = [...this.tiles.values()].filter((t) => !wantKeys.has(t.key)).sort((a, b) => dist(b) - dist(a))[0];
        if (!spare) break;
        this.release(spare);
      }
      this.load(w.col, w.row);
      loading++;
    }
    const next = [...this.tiles.values()].filter((t) => t.state === 'decoded' && t.bmp).sort((a, b) => dist(a) - dist(b))[0];
    if (next) this.upload(next);
    for (const t of this.tiles.values()) {
      if (t.state !== 'ready' || t.slot < 0) continue;
      t.alpha = Math.min(1, t.alpha + dt / FADE);
      this.alphas[t.slot] = t.alpha;
    }
  }

  private load(col: number, row: number): void {
    const key = `${col}_${row}`;
    const abort = new AbortController();
    const t: Tile = {
      col,
      row,
      key,
      state: 'loading',
      alpha: 0,
      slot: -1,
      x: col * this.tileW,
      y: row * this.tileH,
      w: this.tileW,
      h: this.tileH,
      abort,
      bmp: null,
      gl: null,
      sent: 0,
      tex: null,
    };
    this.tiles.set(key, t);
    const url = assetUrl(this.base + PaintTiles.file(this.spec, col, row));
    fetch(url, { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`tile ${url}: ${r.status}`);
        return r.blob();
      })
      .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then((bmp) => {
        if (this.disposed || this.tiles.get(key) !== t) {
          bmp.close();
          return;
        }
        t.bmp = bmp;
        t.abort = null;
        t.state = 'decoded';
      })
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        console.warn(String(e));
        if (this.tiles.get(key) === t) this.tiles.delete(key);
      });
  }

  private upload(t: Tile): void {
    if (t.sent === 0 && !this.slots.includes(null)) return;
    const t0 = performance.now();
    const r = this.renderer.gl;
    const gl = r.getContext() as WebGL2RenderingContext;
    const state = r.state;
    const bmp = t.bmp!;
    const W = bmp.width;
    const H = bmp.height;
    if (!t.gl) {
      const glTex = gl.createTexture();
      state.bindTexture(gl.TEXTURE_2D, glTex);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(W, H))) + 1, gl.SRGB8_ALPHA8, W, H);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, r.capabilities.getMaxAnisotropy()));
      t.gl = glTex;
      t.sent = 0;
    } else state.bindTexture(gl.TEXTURE_2D, t.gl);
    const rows = Math.min(STRIP, H - t.sent);
    if (!this.strip || this.strip.canvas.width !== W) this.strip = new OffscreenCanvas(W, STRIP).getContext('2d', { willReadFrequently: true });
    const g = this.strip!;
    g.drawImage(bmp, 0, t.sent, W, rows, 0, 0, W, rows);
    const px = g.getImageData(0, 0, W, rows).data;
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, t.sent, W, rows, gl.RGBA, gl.UNSIGNED_BYTE, px);
    t.sent += rows;
    if (t.sent >= H) {
      gl.generateMipmap(gl.TEXTURE_2D);
      bmp.close();
      t.bmp = null;
      const slot = this.slots.indexOf(null);
      const tex = new THREE.ExternalTexture(t.gl);
      t.tex = tex;
      t.state = 'ready';
      t.slot = slot;
      t.alpha = 0;
      this.slots[slot] = t;
      (this.uniforms[`uTile${slot}`] as THREE.IUniform<THREE.Texture>).value = tex;
      this.rects[slot].set(t.x / this.paintW, t.y / this.paintH, t.w / this.paintW, t.h / this.paintH);
      this.alphas[slot] = 0;
      this.loaded++;
    }
    const ms = performance.now() - t0;
    this.uploadMs = Math.max(this.uploadMs, ms);
    this.recentMs.push(ms);
    if (this.recentMs.length > 64) this.recentMs.shift();
  }

  private release(t: Tile): void {
    t.abort?.abort();
    t.bmp?.close();
    t.bmp = null;
    if (t.slot >= 0) {
      this.alphas[t.slot] = 0;
      (this.uniforms[`uTile${t.slot}`] as THREE.IUniform<THREE.Texture>).value = this.empty;
      this.slots[t.slot] = null;
    }
    t.tex?.dispose();
    t.tex = null;
    if (t.gl) (this.renderer.gl.getContext() as WebGL2RenderingContext).deleteTexture(t.gl);
    t.gl = null;
    this.tiles.delete(t.key);
  }

  dispose(): void {
    for (const t of [...this.tiles.values()]) this.release(t);
    this.disposed = true;
  }
}
