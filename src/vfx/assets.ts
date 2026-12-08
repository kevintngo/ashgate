import * as THREE from 'three';
import { assetUrl, hasAsset } from '../core/assets';

export interface SheetInfo {
  file: string;
  size: [number, number];
  grid: [number, number];
  frames: number;
  fps: number;
  blend: 'add' | 'premul';
  loop: boolean;
  source: string;
  bytes: number;
  cells?: Record<string, number>;
}

export interface VfxManifest {
  version: number;
  sheets: Record<string, SheetInfo>;
  noise?: { file: string; size: [number, number]; bytes: number };
  totalBytes?: number;
}

export type SheetId = 'explosion_big' | 'explosion_fire' | 'explosion_smoky' | 'smoke_burst' | 'fire_loop' | 'flame' | 'wisp' | 'cloud' | 'misc';
export const SHEET_IDS: readonly SheetId[] = ['explosion_big', 'explosion_fire', 'explosion_smoky', 'smoke_burst', 'fire_loop', 'flame', 'wisp', 'cloud', 'misc'];

export const MISC = {
  glow: 0,
  core: 1,
  muzzle_side0: 2,
  muzzle_side1: 3,
  muzzle_side2: 4,
  muzzle_front: 5,
  dust_ring: 6,
  scorch: 7,
  embers: 8,
  frost: 9,
  crack: 10,
} as const;

const FALLBACK: Record<SheetId, SheetInfo> = Object.fromEntries(
  SHEET_IDS.map((id) => [id, { file: '', size: [64, 64], grid: [1, 1], frames: 1, fps: 1, blend: id === 'fire_loop' ? 'add' : 'premul', loop: true, source: 'fallback', bytes: 0 }]),
) as Record<SheetId, SheetInfo>;

let manifestP: Promise<VfxManifest> | null = null;

export function loadManifest(): Promise<VfxManifest> {
  if (!manifestP) {
    manifestP = hasAsset('vfx/manifest.json')
      ? fetch(assetUrl('vfx/manifest.json'))
          .then((r) => (r.ok ? (r.json() as Promise<VfxManifest>) : { version: 0, sheets: {} }))
          .catch(() => ({ version: 0, sheets: {} }))
      : Promise.resolve({ version: 0, sheets: {} });
  }
  return manifestP;
}

async function loadImage(url: string): Promise<ImageBitmap | HTMLImageElement> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`vfx: ${url} ${res.status}`);
  const blob = await res.blob();
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch {
    }
  }
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`vfx: ${url}`));
    img.src = URL.createObjectURL(blob);
  });
}

function canvasTexture(n: number, px: (x: number, y: number) => [number, number, number, number]): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(n, n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const v = px(x, y);
      const o = (y * n + x) * 4;
      for (let c = 0; c < 4; c++) img.data[o + c] = v[c];
    }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(cv);
}

function fallbackTexture(): THREE.Texture {
  const n = 32;
  const t = canvasTexture(n, (x, y) => {
    const dx = (x + 0.5) / n - 0.5;
    const dy = (y + 0.5) / n - 0.5;
    const a = Math.round(Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2) ** 1.5 * 255);
    return [a, a, a, a];
  });
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
}

export class SheetLibrary {
  readonly textures = new Map<SheetId, THREE.Texture>();
  readonly infos = new Map<SheetId, SheetInfo>();
  private readonly pending = new Map<SheetId, Promise<THREE.Texture>>();
  readonly noise: THREE.Texture;
  private noiseP: Promise<void> | null = null;
  private manifest: VfxManifest | null = null;

  constructor() {
    let seed = 7;
    const t = canvasTexture(16, () => {
      const v: [number, number, number, number] = [0, 0, 0, 0];
      for (let c = 0; c < 4; c++) {
        seed = (seed * 16807) % 2147483647;
        v[c] = seed & 255;
      }
      return v;
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    this.noise = t;
    for (const id of SHEET_IDS) this.infos.set(id, FALLBACK[id]);
  }

  info(id: SheetId): SheetInfo {
    return this.infos.get(id) ?? FALLBACK[id];
  }

  texture(id: SheetId): THREE.Texture {
    let t = this.textures.get(id);
    if (!t) {
      t = fallbackTexture();
      t.name = `vfx:${id}`;
      this.textures.set(id, t);
    }
    return t;
  }

  async load(id: SheetId): Promise<THREE.Texture> {
    const tex = this.texture(id);
    let p = this.pending.get(id);
    if (!p) {
      p = (async () => {
        this.manifest ??= await loadManifest();
        const info = this.manifest.sheets[id];
        if (!info || !hasAsset('vfx/' + info.file)) return tex;
        const img = await loadImage(assetUrl('vfx/' + info.file));
        tex.dispose();
        tex.image = img;
        tex.flipY = false;
        tex.premultiplyAlpha = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        this.infos.set(id, info);
        return tex;
      })().catch((e: unknown) => {
        console.warn(String(e));
        return tex;
      });
      this.pending.set(id, p);
    }
    return p;
  }

  loadNoise(): Promise<void> {
    if (!this.noiseP) {
      this.noiseP = (async () => {
        this.manifest ??= await loadManifest();
        const f = this.manifest.noise?.file;
        if (!f || !hasAsset('vfx/' + f)) return;
        const img = await loadImage(assetUrl('vfx/' + f));
        const t = this.noise;
        t.dispose();
        t.image = img;
        t.flipY = false;
        t.colorSpace = THREE.NoColorSpace;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.needsUpdate = true;
      })().catch((e: unknown) => console.warn(String(e)));
    }
    return this.noiseP;
  }

  isLoaded(id: SheetId): boolean {
    return this.infos.get(id)?.source !== 'fallback';
  }

  get bytesLoaded(): number {
    let n = 0;
    for (const [id, i] of this.infos) if (this.isLoaded(id)) n += i.bytes;
    return n;
  }

  dispose(): void {
    for (const t of this.textures.values()) t.dispose();
    this.noise.dispose();
    this.textures.clear();
  }
}
