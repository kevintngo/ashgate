import * as THREE from 'three';
import { MISC, SHEET_IDS, SheetLibrary, type SheetId } from './assets';
import { VapourField, type VapourDef, type VapourKind } from './ambient';
import { DebrisSet, type DebrisKind, type DebrisOpts } from './debris';
import { DecalSystem, type DecalOpts } from './decals';
import { BoltSystem, SkyFlash } from './bolts';
import { BAND, MAX_FLASH, makeShared, type Shared } from './glsl';
import { HazeSystem, type HazeOpts } from './haze';
import { NULL_HOST, type VfxHost, type VfxLightSample } from './host';
import { Rand } from './rand';
import { RibbonSystem, type RibbonOpts } from './ribbons';
import { SparkSystem, type SparkOpts } from './sparks';
import { SpriteSystem, type SpriteOpts } from './sprites';

export interface VfxOptions {
  scene: THREE.Object3D;
  camera: THREE.Camera;
  host?: VfxHost;
  renderer?: THREE.WebGLRenderer;
  quality?: 'auto' | 'high' | 'low';
  seed?: number;
}

export type SpriteKey = 'big' | 'fire' | 'smoky' | 'smoke' | 'fireLoop' | 'flame' | 'wisp' | 'cloud' | 'dust' | 'glow' | 'glowFront';

const SPRITES: Record<SpriteKey, { sheet: SheetId; cap: number; order: number }> = {
  smoke: { sheet: 'smoke_burst', cap: 56, order: BAND.smoke },
  smoky: { sheet: 'explosion_smoky', cap: 20, order: BAND.smoke + 1 },
  big: { sheet: 'explosion_big', cap: 14, order: BAND.smoke + 2 },
  fire: { sheet: 'explosion_fire', cap: 36, order: BAND.smoke + 3 },
  cloud: { sheet: 'cloud', cap: 120, order: BAND.smoke - 1 },
  wisp: { sheet: 'wisp', cap: 140, order: BAND.smoke - 1 },
  dust: { sheet: 'misc', cap: 40, order: BAND.smoke - 2 },
  flame: { sheet: 'flame', cap: 48, order: BAND.fire - 1 },
  fireLoop: { sheet: 'fire_loop', cap: 260, order: BAND.fire },
  glow: { sheet: 'misc', cap: 160, order: BAND.flash },
  glowFront: { sheet: 'misc', cap: 24, order: BAND.flash + 1 },
};

const DEBRIS: Record<DebrisKind, { cap: number; order: number }> = {
  plate: { cap: 48, order: BAND.debris },
  chip: { cap: 96, order: BAND.debris },
  case: { cap: 48, order: BAND.debris },
  crystal: { cap: 48, order: BAND.ice },
  shard: { cap: 96, order: BAND.ice },
};

function flashCurve(age: number, life: number): number {
  if (age < 0.03) return age / 0.03;
  const t = Math.min(1, (age - 0.03) / Math.max(0.01, life - 0.03));
  return (1 - t) * (1 - t);
}

const byStrength = (a: { now: number }, b: { now: number }): number => b.now - a.now;

const SPARK_WIDTH = 0.8;

const FLASH_GAIN = 0.12;

interface Flash {
  p: THREE.Vector3;
  c: THREE.Color;
  s: number;
  r: number;
  life: number;
  age: number;
  now: number;
}
interface Timer {
  at: number;
  fn: () => void;
}
interface Task {
  start: number;
  dur: number;
  fn: (k: number, dt: number, age: number) => void;
}

export class VfxCore {
  readonly root = new THREE.Group();
  readonly library = new SheetLibrary();
  readonly shared: Shared;
  readonly rand: Rand;
  host: VfxHost;
  camera: THREE.Camera;
  readonly sp: Record<SpriteKey, SpriteSystem>;
  readonly sparkSys: SparkSystem;
  readonly marks: DecalSystem;
  readonly floor: DecalSystem;
  readonly ribbons: RibbonSystem;
  readonly bolts: BoltSystem;
  readonly sky: SkyFlash;
  readonly debris: Record<DebrisKind, DebrisSet>;
  readonly haze: HazeSystem;
  readonly vapourField: VapourField;
  time = 0;
  quality = 1;
  private qualityMode: 'auto' | 'high' | 'low';
  private qDyn = 1;
  private frameEma = 16.7;
  private slowFor = 0;
  private fastFor = 0;
  private lastNow = 0;
  private readonly renderer: THREE.WebGLRenderer | null;
  private readonly flashes: Flash[] = [];
  private timers: Timer[] = [];
  private tasks: Task[] = [];
  private readonly sample: VfxLightSample = { ambient: new THREE.Color(), lamps: [] };
  private readonly loaded = new Set<SheetId>();
  private readonly hazeAttached: boolean;
  private disposed = false;
  protected readonly t0 = new THREE.Vector3();
  protected readonly t1 = new THREE.Vector3();
  protected readonly t2 = new THREE.Vector3();
  protected readonly t3 = new THREE.Vector3();
  protected readonly t4 = new THREE.Vector3();
  protected readonly t5 = new THREE.Vector3();
  protected readonly c0 = new THREE.Color();

  constructor(opts: VfxOptions) {
    this.host = opts.host ?? NULL_HOST;
    this.camera = opts.camera;
    this.renderer = opts.renderer ?? null;
    this.qualityMode = opts.quality ?? 'auto';
    this.rand = new Rand(opts.seed ?? 1);
    const rnd = (): number => this.rand.next();
    this.shared = makeShared(this.library.noise);
    this.root.name = 'vfx';
    const lib = this.library;
    this.sp = {} as Record<SpriteKey, SpriteSystem>;
    for (const k of Object.keys(SPRITES) as SpriteKey[]) {
      const d = SPRITES[k];
      const s = new SpriteSystem(k, lib.info(d.sheet), lib.texture(d.sheet), d.cap, this.shared, rnd, d.order);
      this.sp[k] = s;
      this.root.add(s.mesh);
    }
    this.sparkSys = new SparkSystem(700, this.shared, rnd, BAND.spark);
    this.root.add(this.sparkSys.mesh);
    this.marks = new DecalSystem(40, this.shared, lib.texture('misc'), lib.info('misc'), BAND.decal);
    this.floor = new DecalSystem(24, this.shared, lib.texture('misc'), lib.info('misc'), BAND.floorLight);
    this.root.add(this.marks.mesh, this.floor.mesh);
    this.ribbons = new RibbonSystem(12, this.shared, BAND.ribbon);
    this.root.add(this.ribbons.group);
    this.bolts = new BoltSystem(32, this.shared, BAND.flash - 2, BAND.floorLight + 1);
    this.sky = new SkyFlash(BAND.flash + 20);
    this.root.add(this.bolts.group, this.sky.group);
    this.debris = {} as Record<DebrisKind, DebrisSet>;
    for (const k of Object.keys(DEBRIS) as DebrisKind[]) {
      const set = new DebrisSet(k, DEBRIS[k].cap, this.shared, rnd, DEBRIS[k].order);
      this.debris[k] = set;
      this.root.add(set.mesh);
    }
    this.haze = new HazeSystem(28, this.shared, rnd);
    this.vapourField = new VapourField(lib.info('wisp'), lib.texture('wisp'), this.shared, this.rand, this.host, this.shared.uAmbientFloor.value);
    this.root.add(this.vapourField.group);
    opts.scene.add(this.root);
    if (this.host.haze) {
      this.host.haze.attach(this.haze.group);
      this.hazeAttached = true;
    } else this.hazeAttached = false;
    this.setQualityBase();
  }

  protected async loadSheets(ids: Iterable<SheetId>): Promise<void> {
    const want = new Set<SheetId>(ids);
    await Promise.all([
      this.library.loadNoise(),
      ...[...want].map(async (id) => {
        await this.library.load(id);
        if (this.disposed) return;
        this.loaded.add(id);
        const info = this.library.info(id);
        for (const k of Object.keys(SPRITES) as SpriteKey[]) if (SPRITES[k].sheet === id) this.sp[k].setInfo(info);
        if (id === 'misc') {
          this.marks.setInfo(info);
          this.floor.setInfo(info);
        }
        if (id === 'wisp') this.vapourField.setInfo(info);
      }),
    ]);
  }

  protected warm(): void {
    const g = this.renderer;
    if (!g || this.disposed) return;
    for (const id of this.loaded) g.initTexture(this.library.texture(id));
    g.initTexture(this.library.noise);
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: true });
    const prev = g.getRenderTarget();
    g.setRenderTarget(rt);
    const scene = new THREE.Scene();
    scene.matrixWorldAutoUpdate = false;
    scene.children.push(this.root, this.haze.group);
    const vis = this.root.visible;
    const hv = this.haze.group.visible;
    this.root.visible = this.haze.group.visible = true;
    try {
      g.compile(scene, this.camera);
    } finally {
      scene.children.length = 0;
      this.root.visible = vis;
      this.haze.group.visible = hv;
      g.setRenderTarget(prev);
      rt.dispose();
    }
  }

  isLoaded(id: SheetId): boolean {
    return this.loaded.has(id);
  }
  get bytesLoaded(): number {
    return this.library.bytesLoaded;
  }

  groundAt(x: number, z: number, yHint: number): number {
    if (!this.host.groundAt) return 0;
    const g = this.host.groundAt(x, z, yHint);
    return g ?? -1e4;
  }
  groundUnder(p: THREE.Vector3): number {
    return this.groundAt(p.x, p.z, p.y);
  }

  lightAt(p: THREE.Vector3, out = new THREE.Color()): THREE.Color {
    if (!this.host.light) return out.copy(this.shared.uAmbientFloor.value);
    const s = this.sample;
    s.lamps.length = 0;
    this.host.light(p, s);
    out.copy(s.ambient);
    for (const l of s.lamps) {
      const x = l.p.distanceTo(p) / l.radius;
      if (x >= 1) continue;
      const w = 1 - x * x * x * x;
      const f = ((w * w) / (1 + 4 * x * x)) * 0.22;
      out.r += l.color.r * f;
      out.g += l.color.g * f;
      out.b += l.color.b * f;
    }
    return out;
  }

  pixelRatio(): number {
    const v = this.host.viewport?.();
    if (v) return v.pixelRatio;
    return Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  }

  flash(p: THREE.Vector3, color: THREE.ColorRepresentation, strength: number, radius: number, seconds: number, floor = true): void {
    this.host.flash?.(p, color, strength, radius, seconds);
    let f: Flash | undefined;
    if (this.flashes.length < MAX_FLASH * 2) {
      f = { p: new THREE.Vector3(), c: new THREE.Color(), s: 0, r: 1, life: 1, age: 0, now: 0 };
      this.flashes.push(f);
    } else {
      f = this.flashes.reduce((a, b) => (a.now < b.now ? a : b));
    }
    f.p.copy(p);
    f.c.set(color);
    f.s = strength;
    f.r = radius;
    f.life = Math.max(0.05, seconds);
    f.age = 0;
    f.now = strength;
    if (floor && !this.host.flash) {
      const gy = this.groundUnder(p);
      const h = p.y - gy;
      if (gy > -1e3 && h < radius * 0.8) {
        const k = Math.max(0, 1 - h / (radius * 0.8));
        this.c0.set(color);
        const at = this.t5.set(p.x, gy, p.z);
        this.floor.spawn({ p: at, mode: 'light', size: radius * 1.3 * (0.6 + 0.4 * k), color: this.c0, intensity: strength * 0.07 * k, fadeIn: 0.03, fade: seconds, fadeEase: 2 });
        const cp = this.camera.getWorldPosition(this.t4);
        const r = Math.atan2(-(cp.x - p.x), cp.z - p.z);
        this.floor.spawn({ p: at, mode: 'reflect', size: [radius * 0.22, radius * 1.1], rot: r, color: this.c0, intensity: strength * 0.09 * k, fadeIn: 0.03, fade: seconds * 0.8, fadeEase: 2 });
      }
    }
  }

  kick(strength: number, at?: THREE.Vector3): void {
    this.host.kick?.(Math.max(0, Math.min(1, strength)), at);
  }

  after(s: number, fn: () => void): void {
    if (s <= 0) fn();
    else this.timers.push({ at: this.time + s, fn });
  }

  run(dur: number, fn: (k: number, dt: number, age: number) => void, delay = 0): void {
    this.tasks.push({ start: this.time + delay, dur: Math.max(1e-3, dur), fn });
  }

  n(count: number, min = 1): number {
    return Math.max(min, Math.round(count * this.quality));
  }

  sprite(key: SpriteKey, o: SpriteOpts): number {
    return this.sp[key].spawn(o);
  }
  spark(o: SparkOpts): number {
    return this.sparkSys.spawn(o);
  }
  decal(o: DecalOpts): number {
    return o.mode === 'mark' ? this.marks.spawn(o) : this.floor.spawn(o);
  }
  ribbon(o: RibbonOpts): void {
    this.ribbons.spawn(o);
  }
  bit(kind: DebrisKind, o: DebrisOpts): number {
    if (kind !== 'crystal' && kind !== 'shard') this.debris[kind].setAmbient(this.lightAt(o.p, this.bitLight));
    return this.debris[kind].spawn(o);
  }
  private readonly bitLight = new THREE.Color();
  hazeShape(o: HazeOpts): void {
    if (this.hazeAttached && this.host.haze?.enabled) this.haze.spawn(o);
  }
  get hazeOn(): boolean {
    return this.hazeAttached && !!this.host.haze?.enabled;
  }

  glowAt(p: THREE.Vector3, color: THREE.ColorRepresentation, size: number | [number, number], life: number, alpha = 1, o: Partial<SpriteOpts> & { cell?: 'glow' | 'core'; front?: boolean } = {}): void {
    this.sp[o.front ? 'glowFront' : 'glow'].spawn({
      p,
      life,
      size,
      frame: MISC[o.cell ?? 'glow'],
      fps: 0,
      tint: color,
      add: 1,
      alpha,
      fadeIn: o.fadeIn ?? 0,
      fadeOut: o.fadeOut ?? 0.7,
      sizeEase: o.sizeEase ?? 2,
      flip: 'uv',
      ...o,
    });
  }

  vapour(defs: readonly VapourDef[] | undefined, warm = 6): void {
    this.vapourField.set(defs, warm);
  }
  vapourLevel(kind: VapourKind | 'all', level: number, seconds = 2): void {
    this.vapourField.setLevel(kind, level, seconds);
  }

  setQuality(mode: 'auto' | 'high' | 'low'): void {
    this.qualityMode = mode;
    this.qDyn = 1;
    this.setQualityBase();
    this.vapourField.setDensity(this.quality);
  }

  private setQualityBase(): void {
    if (this.qualityMode === 'high') {
      this.quality = 1;
      return;
    }
    if (this.qualityMode === 'low') {
      this.quality = 0.5;
      return;
    }
    const v = this.host.viewport?.();
    const w = v ? v.width / v.pixelRatio : typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = v ? v.height / v.pixelRatio : typeof window !== 'undefined' ? window.innerHeight : 720;
    const small = w * h < 480_000 ? 0.8 : 1;
    this.quality = Math.max(0.4, Math.min(1, small * this.qDyn));
  }

  private govern(): void {
    if (this.qualityMode !== 'auto' || typeof performance === 'undefined') return;
    const now = performance.now();
    if (this.lastNow > 0) {
      const ms = Math.min(100, now - this.lastNow);
      this.frameEma += (ms - this.frameEma) * 0.08;
      const s = ms / 1000;
      if (this.frameEma > 22) {
        this.slowFor += s;
        this.fastFor = 0;
      } else if (this.frameEma < 15) {
        this.fastFor += s;
        this.slowFor = 0;
      } else this.slowFor = this.fastFor = 0;
      if (this.slowFor > 0.5 && this.qDyn > 0.5) {
        this.qDyn = Math.max(0.5, this.qDyn - 0.1);
        this.slowFor = 0;
      } else if (this.fastFor > 3 && this.qDyn < 1) {
        this.qDyn = Math.min(1, this.qDyn + 0.1);
        this.fastFor = 0;
      }
    }
    this.lastNow = now;
    this.setQualityBase();
    this.vapourField.setDensity(this.quality);
  }

  update(dt: number, cam?: THREE.Camera): void {
    if (this.disposed) return;
    if (cam) this.camera = cam;
    this.govern();
    dt = Math.max(0, Math.min(dt, 0.1));
    this.time += dt;
    const camNow = this.camera;
    camNow.updateMatrixWorld();
    for (let i = 0; i < this.timers.length; ) {
      const t = this.timers[i];
      if (t.at <= this.time) {
        this.timers[i] = this.timers[this.timers.length - 1];
        this.timers.pop();
        t.fn();
      } else i++;
    }
    for (let i = 0; i < this.tasks.length; ) {
      const t = this.tasks[i];
      if (this.time < t.start) {
        i++;
        continue;
      }
      const age = this.time - t.start;
      const k = Math.min(1, age / t.dur);
      t.fn(k, dt, age);
      if (k >= 1) {
        this.tasks[i] = this.tasks[this.tasks.length - 1];
        this.tasks.pop();
      } else i++;
    }
    const u = this.shared;
    for (const f of this.flashes) {
      f.age += dt;
      f.now = f.age >= f.life ? 0 : f.s * flashCurve(f.age, f.life);
    }
    this.flashes.sort(byStrength);
    let n = 0;
    for (const f of this.flashes) {
      if (n >= MAX_FLASH || f.now <= 0.001) break;
      u.uFlashPos.value[n].copy(f.p);
      const k = f.now * FLASH_GAIN;
      u.uFlashCol.value[n].set(f.c.r * k, f.c.g * k, f.c.b * k);
      u.uFlashRad.value[n] = f.r;
      n++;
    }
    u.uFlashN.value = n;
    u.uTime.value = this.time;
    for (const k in this.sp) this.sp[k as SpriteKey].update(dt, camNow, this.time);
    this.sparkSys.update(dt, this.time, this.pixelRatio() * SPARK_WIDTH);
    this.marks.update(dt);
    this.floor.update(dt);
    this.ribbons.update(dt, camNow);
    this.bolts.update(this.pixelRatio());
    this.sky.update(dt);
    for (const k in this.debris) this.debris[k as DebrisKind].update(dt);
    this.haze.update(dt);
    this.vapourField.update(dt, camNow);
    const d = this.host.sceneDepth?.() ?? null;
    if (d) {
      u.uDepth.value = d.texture;
      u.uHasDepth.value = 1;
      u.uDepthNF.value.set(d.near, d.far);
    } else u.uHasDepth.value = 0;
  }

  get live(): number {
    let n = this.sparkSys.live + this.marks.live + this.floor.live + this.ribbons.live + this.bolts.live + this.sky.live + this.haze.live + this.vapourField.live;
    for (const k in this.sp) n += this.sp[k as SpriteKey].live;
    for (const k in this.debris) n += this.debris[k as DebrisKind].live;
    return n + this.timers.length + this.tasks.length;
  }

  get busy(): boolean {
    return this.live - this.vapourField.live > 0;
  }

  stats(): Record<string, number> {
    const o: Record<string, number> = {};
    for (const k in this.sp) o[k] = this.sp[k as SpriteKey].live;
    o.sparks = this.sparkSys.live;
    o.marks = this.marks.live;
    o.floor = this.floor.live;
    o.ribbons = this.ribbons.live;
    o.bolts = this.bolts.live;
    for (const k in this.debris) o[k] = this.debris[k as DebrisKind].live;
    o.haze = this.haze.live;
    o.vapour = this.vapourField.live;
    o.flashes = this.shared.uFlashN.value;
    o.timers = this.timers.length + this.tasks.length;
    o.quality = this.quality;
    let dropped = this.sparkSys.dropped + this.haze.dropped + this.bolts.dropped;
    for (const k in this.sp) dropped += this.sp[k as SpriteKey].dropped;
    for (const k in this.debris) dropped += this.debris[k as DebrisKind].dropped;
    o.dropped = dropped;
    return o;
  }

  clear(): void {
    this.timers = [];
    this.tasks = [];
    for (const k in this.sp) this.sp[k as SpriteKey].clear();
    this.sparkSys.clear();
    this.marks.clear();
    this.floor.clear();
    this.ribbons.clear();
    this.bolts.clear();
    this.sky.clear();
    for (const k in this.debris) this.debris[k as DebrisKind].clear();
    this.haze.clear();
    this.flashes.length = 0;
    this.shared.uFlashN.value = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;
    if (this.hazeAttached) this.host.haze?.detach(this.haze.group);
    for (const k in this.sp) this.sp[k as SpriteKey].dispose();
    this.sparkSys.dispose();
    this.marks.dispose();
    this.floor.dispose();
    this.ribbons.dispose();
    this.bolts.dispose();
    this.sky.dispose();
    for (const k in this.debris) this.debris[k as DebrisKind].dispose();
    this.haze.dispose();
    this.vapourField.dispose();
    this.library.dispose();
    this.root.removeFromParent();
  }
}

export { SHEET_IDS };
