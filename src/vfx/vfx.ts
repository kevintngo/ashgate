import * as THREE from 'three';
import { MISC, SHEET_IDS, type SheetId } from './assets';
import { BOLT_POINTS, boltPath, pathLength, pathPoint, type BoltPathOpts, type StrandTaper } from './bolts';
import { VfxCore, type VfxOptions } from './core';
import type { SparkOpts } from './sparks';

type V3 = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0): V3 => new THREE.Vector3(x, y, z);
const UP = Object.freeze(new THREE.Vector3(0, 1, 0)) as V3;

export interface FxTiming {
  hit: number;
  end: number;
}
export interface GaleTiming extends FxTiming {
  hits: number[];
}
export interface ShatterTiming extends FxTiming {
  time: number;
  crack(): FxTiming;
}
export interface GunTiming extends FxTiming {
  hits: number[];
}
export interface ArcTiming extends FxTiming {
  forks: number[];
}
export type Surface = 'steel' | 'deck' | 'neri';

const NEEDS: Record<string, SheetId[]> = {
  blaze: ['explosion_big', 'explosion_fire', 'smoke_burst', 'fire_loop', 'flame', 'cloud'],
  gale: ['cloud', 'wisp'],
  shatter: ['cloud', 'wisp'],
  shatterFreeze: ['cloud', 'wisp'],
  restore: ['wisp'],
  guard: ['wisp'],
  warmth: ['wisp'],
  stormCut: [],
  impact: ['cloud'],
  breakBurst: ['cloud'],
  ram: ['cloud'],
  vent: ['wisp', 'cloud'],
  burner: ['fire_loop', 'smoke_burst', 'wisp'],
  grasp: [],
  chargeIn: ['wisp', 'cloud'],
  blast: ['explosion_big', 'explosion_fire', 'smoke_burst', 'fire_loop', 'cloud', 'flame'],
  wake: ['wisp', 'cloud'],
  shutters: ['wisp', 'cloud'],
  machineDeath: ['explosion_big', 'explosion_fire', 'explosion_smoky', 'smoke_burst', 'flame', 'cloud', 'fire_loop', 'wisp'],
  slump: ['cloud'],
  burnTick: ['flame', 'fire_loop'],
  gunfire: ['wisp', 'cloud'],
  muzzleFlash: ['wisp', 'cloud'],
  tracers: [],
  bulletImpact: ['cloud'],
  ricochet: [],
  cases: [],
  vapour: ['wisp'],
  arc: ['wisp'],
};

const ARC_WIND = 0.4;
const ARC_LEAD = 0.045;
const ARC_STROKES: readonly (readonly [number, number])[] = [
  [0, 1],
  [0.07, 0.72],
  [0.15, 0.88],
  [0.235, 0.55],
];
const FORK_SPEED = 42;
const ARC_GLOW = '#b9a2ff';
const ARC_SPARK = '#dccbff';
const ARC_SKY = '#e6dcff';
const ARC_HAZE = '#8f7ad8';
const TAPER_FORK: StrandTaper = { w0: 1, w1: 0.75, i0: 1, i1: 0.9 };
const TAPER_GROUND: StrandTaper = { w0: 1, w1: 0.4, i0: 1, i1: 0.05 };
const TAPER_REACH: StrandTaper = { w0: 1, w1: 0.4, i0: 1, i1: 0.1 };
const TAPER_CRAWL: StrandTaper = { ends: 0.15 };
const REDUCED_MOTION = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
const ARC_SKY_GAIN = 0.6;

const STEEL = ['#3b4048', '#555b63', '#2a2e34', '#474038'];
const PANEL = ['#454a52', '#50565e', '#3a3e45', '#4a433b', '#343940'];

export class Vfx extends VfxCore {
  private readonly jets = [v3(), v3(), v3(), v3()];
  private lastCharge = -1e9;
  private readonly boltA = new Float32Array(BOLT_POINTS * 3);
  private readonly boltB = new Float32Array(BOLT_POINTS * 3);
  private readonly forkBufs = [0, 1, 2, 3].map(() => new Float32Array(BOLT_POINTS * 3));
  private readonly forkCums = [0, 1, 2, 3].map(() => new Float32Array(BOLT_POINTS));
  private readonly skyFoot = new THREE.Vector2(0.5, 0.5);
  private readonly skyTop = new THREE.Vector2(0.5, 1);
  private skyAspect = 1;

  constructor(opts: VfxOptions) {
    super(opts);
  }

  static readonly recipes = Object.keys(NEEDS);

  async preload(names: readonly string[] | 'all' = 'all'): Promise<void> {
    const ids = new Set<SheetId>(['misc']);
    if (names === 'all') for (const id of SHEET_IDS) ids.add(id);
    else for (const n of names) for (const id of NEEDS[n] ?? []) ids.add(id);
    await this.loadSheets(ids);
    this.warm();
  }

  protected cssPerMetre(p: V3): number {
    const cam = this.camera;
    const z = Math.max(0.1, -this.t5.copy(p).applyMatrix4(cam.matrixWorldInverse).z);
    return (cam.projectionMatrix.elements[5] * this.viewport().h * 0.5) / z / this.pixelRatio();
  }

  protected viewport(): { w: number; h: number } {
    const v = this.host.viewport?.();
    if (v) return { w: v.width, h: v.height };
    return typeof window !== 'undefined' ? { w: window.innerWidth, h: window.innerHeight } : { w: 1, h: 1 };
  }

  protected toCam(p: V3, d: number, out: V3): V3 {
    const c = this.camera.getWorldPosition(out);
    c.sub(p);
    const l = c.length() || 1;
    return c.multiplyScalar(Math.min(d, l * 0.5) / l).add(p);
  }

  protected over(dur: number, count: number, fn: (i: number, k: number) => void, delay = 0): void {
    if (count <= 0) return;
    let done = 0;
    this.run(
      dur,
      (k) => {
        const want = k >= 1 ? count : Math.min(count, Math.ceil(k * count));
        while (done < want) fn(done++, k);
      },
      delay,
    );
  }

  protected shower(
    at: V3,
    n: number,
    o: {
      dir?: V3;
      spread?: number;
      speed: [number, number];
      life: [number, number];
      heat?: [number, number];
      cool?: number;
      width?: [number, number];
      tail?: number;
      drag?: number;
      grav?: number;
      bounce?: number;
      ground?: number;
      tint?: THREE.ColorRepresentation | readonly THREE.ColorRepresentation[];
      flicker?: number;
      jitter?: number;
      chunks?: number;
      cold?: boolean;
      even?: boolean;
    },
  ): void {
    const r = this.rand;
    const dir = o.dir ?? UP;
    const spread = o.spread ?? 1;
    const even = !!o.even;
    const count = even ? n : Math.max(1, Math.round(n * 0.6));
    const nj = even ? 0 : 2 + Math.floor(r.next() * 3);
    for (let j = 0; j < nj; j++) r.cone(dir, spread * 0.8, this.jets[j]);
    const pickTint = (): THREE.ColorRepresentation => (o.tint === undefined ? 0xffffff : Array.isArray(o.tint) ? r.pick(o.tint as readonly THREE.ColorRepresentation[]) : (o.tint as THREE.ColorRepresentation));
    const [s0, s1] = o.speed;
    for (let i = 0; i < count; i++) {
      const p = this.t0.copy(at);
      if (o.jitter) {
        r.dir(this.t1);
        p.addScaledVector(this.t1, o.jitter * r.next());
      }
      const v = nj && r.next() < 0.75 ? r.cone(this.jets[Math.floor(r.next() * nj)], spread * 0.28, this.t1) : r.cone(dir, spread, this.t1);
      v.multiplyScalar(even ? r.range(s0, s1) : s0 + (s1 - s0) * Math.pow(r.next(), 1.6));
      this.spark({
        p,
        v,
        life: r.range(o.life[0], o.life[1]),
        heat: o.heat ? r.range(o.heat[0], o.heat[1]) : 1.15,
        cool: o.cool ?? 1.0,
        width: o.width ? r.range(o.width[0], o.width[1]) : 1.2,
        tail: (o.tail ?? 0.035) * (even ? 1 : r.range(0.35, 1.6)),
        drag: o.drag ?? 0.8,
        grav: o.grav ?? 9.8,
        bounce: o.bounce ?? 0.4,
        ground: o.ground,
        tint: pickTint(),
        flicker: o.flicker ?? 0,
        cold: o.cold,
      });
    }
    for (let i = 0, k = o.chunks ?? 0; i < k; i++) {
      const v = r.cone(nj ? this.jets[Math.floor(r.next() * nj)] : dir, spread * 0.5, this.t1).multiplyScalar(r.range(s0 * 0.5, s0 + (s1 - s0) * 0.5));
      this.spark({
        p: at,
        v,
        life: r.range(o.life[1], o.life[1] * 1.6),
        heat: o.heat ? o.heat[1] : 1.2,
        cool: (o.cool ?? 1.0) * 0.55,
        width: r.range(3.0, 4.4),
        tail: 0.007,
        maxTail: 0.07,
        drag: 0.35,
        grav: 9.8,
        bounce: 0.35,
        ground: o.ground,
        tint: pickTint(),
        cold: o.cold,
      });
    }
  }

  protected embers(at: V3, n: number, spread: number, ground: number, o: { tint?: THREE.ColorRepresentation; life?: [number, number]; cold?: boolean } = {}): void {
    const r = this.rand;
    for (let i = 0; i < n; i++) {
      const p = this.t0.copy(at);
      r.dir(this.t1);
      p.addScaledVector(this.t1, spread * Math.sqrt(r.next()));
      const v = r.cone(UP, 1.3, this.t1).multiplyScalar(r.range(0.8, 2.6));
      this.spark({
        p,
        v,
        life: r.range(o.life?.[0] ?? 2, o.life?.[1] ?? 3.6),
        heat: o.cold ? r.range(0.95, 1.15) : r.range(0.72, 0.95),
        cool: o.cold ? 0.3 : 0.16,
        width: r.range(2.0, 3.0),
        tail: 0.012,
        drag: 1.3,
        grav: -0.35,
        sway: 0.7,
        bounce: 0.2,
        ground,
        flicker: 1,
        tint: o.tint ?? 0xffffff,
        fadeIn: 0.1,
        cold: o.cold,
      });
    }
  }

  protected smokeLinger(at: V3, n: number, size: number, light: THREE.Color, ground: number, o: { delay?: number; life?: number; tint?: THREE.ColorRepresentation; alpha?: number; spread?: number; steam?: boolean } = {}): void {
    const r = this.rand;
    const base = at.clone();
    this.over(
      0.3,
      n,
      () => {
        const p = this.t0.copy(base);
        const sp = (o.spread ?? 0.6) * size;
        p.x += r.range(-sp, sp);
        p.z += r.range(-sp * 0.6, sp * 0.6);
        p.y += r.range(0.5, 1.1) * size;
        const life = (o.life ?? 2.6) * r.range(0.85, 1.15);
        this.sprite('smoke', {
          p,
          v: this.t1.set(r.range(-0.3, 0.3), r.range(0.9, 1.4), r.range(-0.15, 0.15)),
          life,
          size: [size * r.range(1.4, 1.9), size * r.range(3.2, 4.2)],
          sizeEase: 1.7,
          overLife: 0.6,
          rot: r.range(-0.25, 0.25),
          grav: -0.35,
          drag: 0.6,
          lit: 1,
          light,
          tint: o.tint ?? (o.steam ? '#e8f0f8' : '#b4aca4'),
          alpha: o.alpha ?? 0.5,
          alphaEase: 0.8,
          fadeIn: 0.35,
          fadeOut: 0.4,
          ground,
          soft: 0.6,
          minY: 0.5 * size,
          smoke: 1,
          smokeFade: [0.5, life * 0.7],
          smokeLinger: 0.35,
          steam: o.steam,
        });
      },
      o.delay ?? 0.35,
    );
  }

  protected dustRing(feet: V3, radius: number, light: THREE.Color, o: { n?: number; tint?: THREE.ColorRepresentation; alpha?: number; speed?: number; puff?: number } = {}): void {
    const r = this.rand;
    const gy = this.groundUnder(feet);
    if (gy < -1e3) return;
    const at = this.t2.set(feet.x, gy, feet.z);
    this.decal({ p: at, mode: 'mark', cell: MISC.dust_ring, size0: radius * 0.15, size: radius * 2, grow: 0.65, growEase: 2.6, color: '#8a8479', alpha: o.alpha ?? 0.6, rot: r.range(0, 6.28), fadeIn: 0.02, fade: 0.9, fadeEase: 1.4 });
    const n = this.n(o.n ?? 10, 3);
    const speed = o.speed ?? radius * 2.2;
    const puff = o.puff ?? radius * 0.3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r.range(-0.2, 0.2);
      const p = this.t0.set(feet.x + Math.cos(a) * radius * 0.15, gy + puff * 0.35, feet.z + Math.sin(a) * radius * 0.15);
      this.sprite('cloud', {
        p,
        v: this.t1.set(Math.cos(a) * speed * r.range(0.8, 1.1), r.range(0.1, 0.5), Math.sin(a) * speed * r.range(0.8, 1.1)),
        life: r.range(1.2, 1.8),
        size: [puff * r.range(0.8, 1.1), puff * r.range(2.4, 3.2)],
        sizeEase: 2,
        drag: 2.6,
        lit: 1,
        light,
        tint: o.tint ?? '#9a9082',
        alpha: (o.alpha ?? 0.6) * r.range(0.6, 0.9),
        fps: 14,
        fadeIn: 0.05,
        fadeOut: 0.6,
        ground: gy,
        minY: puff * 0.3,
        soft: 0.4,
      });
    }
  }

  protected shock(at: V3, ground: number, size: number, o: { column?: number; strength?: number } = {}): void {
    if (!this.hazeOn) return;
    const st = o.strength ?? 1;
    this.hazeShape({ p: at, kind: 'ring', size: size, life: 0.5, strength: 0.9 * st, ringWidth: 0.1 });
    this.hazeShape({ p: at, kind: 'puff', size: size * 0.35, life: 0.7, strength: 0.5 * st, flow: 1.4, grow: [0.6, 1.4] });
    if (ground > -1e3) {
      this.hazeShape({ p: this.t0.set(at.x, ground + 0.05, at.z), kind: 'ring', size: size * 1.15, life: 0.75, strength: 0.7 * st, flat: true, ringWidth: 0.08 });
      if (o.column) this.hazeShape({ p: this.t0.set(at.x, ground, at.z), kind: 'column', size: [size * 0.25, size * 0.55], life: o.column, strength: 0.45, flow: 0.7, fadeIn: 0.25 });
    }
  }

  protected deckFlames(feet: V3, ground: number, n: number, spread: number, size: number, life: [number, number], delay = 0): void {
    if (ground < -1e3) return;
    const r = this.rand;
    const c = feet.clone();
    this.over(
      0.3,
      n,
      () => {
        const w = size * r.range(0.6, 1.0);
        const p = this.t0.set(c.x + r.range(-spread, spread), ground + w * 0.92, c.z + r.range(-spread, spread) * 0.6);
        this.sprite('flame', {
          p,
          life: r.range(life[0], life[1]),
          size: [w, w * 0.8],
          rot: 0,
          flip: 'u',
          emissive: 0.9,
          alpha: 0.95,
          fadeIn: 0.2,
          fadeOut: 0.45,
          ground,
          soft: 0.15,
          fps: r.range(24, 32),
        });
      },
      delay,
    );
  }

  blaze(from: V3, to: V3, size = 1): FxTiming {
    const s = Math.max(0.6, size);
    const r = this.rand;
    const a = from.clone();
    const b = to.clone();
    const gather = 0.36;
    const travel = 0.2;
    const hit = gather + travel;
    const La = this.lightAt(a);
    const Lb = this.lightAt(b);
    const gy = this.groundUnder(b);
    this.flash(a, '#ff9a48', 2.4, 4.5, gather + 0.3, false);
    this.glowAt(a, '#ff7a30', [0.4, 1.6], gather + 0.1, 0.9, { fadeIn: gather * 0.6, fadeOut: 0.2, sizeEase: 1 });
    this.glowAt(a, '#fff0d0', [0.06, 0.55], gather + 0.06, 1, { cell: 'core', fadeIn: gather * 0.7, fadeOut: 0.15, sizeEase: 1, front: true });
    this.over(gather * 0.75, this.n(42, 12), () => {
      const d = r.dir(this.t1);
      const rad = r.range(0.7, 1.5);
      const p = this.t0.copy(a).addScaledVector(d, rad);
      const life = r.range(0.2, 0.3);
      const v = this.t2.copy(a).sub(p).multiplyScalar(1 / life);
      v.x += -d.z * 1.5;
      v.z += d.x * 1.5;
      this.spark({ p, v, life, heat: 0.75, cool: -1.8, width: r.range(0.9, 1.4), tail: 0.04, drag: 0, grav: 0, fadeIn: 0.05, tint: '#ffd0a0' });
    });
    this.over(gather * 0.8, this.n(10, 4), () => {
      const d = r.dir(this.t1);
      const p = this.t0.copy(a).addScaledVector(d, r.range(0.5, 0.9));
      this.sprite('fireLoop', {
        p,
        v: this.t2.set(-d.z * 2.2, 0.4, d.x * 2.2),
        life: r.range(0.22, 0.3),
        size: [0.45 * s, 0.12],
        pull: a,
        pullK: 40,
        tint: '#ffb070',
        alpha: 0.85,
        fadeIn: 0.06,
        fadeOut: 0.3,
        emissive: 0.4,
        light: La,
      });
    });
    const dist = a.distanceTo(b);
    const vel = b.clone().sub(a).multiplyScalar(1 / travel);
    const path = (u: number, out: V3): V3 => out.lerpVectors(a, b, u);
    this.after(gather, () => {
      this.sprite('fireLoop', { p: a, v: vel, life: travel, size: 0.5 * s, stretch: 0.01, tint: '#ffd8a8', alpha: 1, emissive: 1.4, fadeOut: 0, spin: 6 });
      this.ribbon({ path, color: '#ff8a3a', intensity: 1.5, width: 0.08 * s, travel, tail: Math.min(0.25, 1.2 / Math.max(dist, 0.1)), fade: 0.06, core: 0.9 });
      this.flash(this.t0.copy(a).lerp(b, 0.5), '#ff9a48', 3, 6, travel + 0.15, false);
      this.kick(0.12, a);
    });
    this.run(
      travel,
      (k) => {
        const h = path(k, this.t2);
        this.sprite('fireLoop', { p: h, v: this.t1.copy(vel).multiplyScalar(0.25).add(r.dir(this.t3).multiplyScalar(0.4)), life: r.range(0.04, 0.065), size: [0.42 * s, 0.16 * s], stretch: 0.012, tint: '#ffc890', tintEnd: '#ff5a1c', alpha: 0.85, emissive: 1, fadeOut: 0.7, spin: r.range(-4, 4) });
        if (r.next() < 0.6) this.spark({ p: h, v: this.t1.copy(vel).multiplyScalar(-0.04).add(r.dir(this.t3).multiplyScalar(r.range(0.6, 2))), life: r.range(0.3, 0.7), heat: r.range(0.9, 1.15), cool: 0.7, width: r.range(1.2, 1.8), tail: 0.02, grav: 6, drag: 1.4, ground: gy });
        this.glowAt(h, '#fff2dc', 0.45 * s, 0.03, 1, { cell: 'core', fadeOut: 0.6, front: true });
        this.glowAt(h, '#ff8a3a', 1.2 * s, 0.04, 0.55, { fadeOut: 0.7 });
      },
      gather,
    );
    this.after(hit, () => this.detonate(b, s, Lb, gy));
    return { hit, end: hit + 5.2 };
  }

  private detonate(b: V3, s: number, L: THREE.Color, gy: number): void {
    const r = this.rand;
    const ss = Math.sqrt(s);
    this.flash(b, '#ffb060', 9 * ss, 9 * s, 0.95);
    this.kick(0.7, b);
    const near = this.toCam(b, 0.9 * s, v3());
    this.glowAt(near, '#fff6e8', [0.6 * s, 3.4 * s], 0.2, 1, { cell: 'core', sizeEase: 3, fadeOut: 0.8, front: true });
    this.glowAt(near, '#ff9a40', [2.2 * s, 7 * s], 0.6, 0.7, { fadeOut: 0.9 });
    const front = this.toCam(b, 0.75 * s, v3());
    this.sprite('big', {
      p: this.t0.copy(front).add(this.t1.set(0, 0.25 * s, 0)),
      v: this.t1.set(0, 0.9, 0),
      life: 2.1,
      size: [2.3 * s, 4.8 * s],
      sizeEase: 2.4,
      overLife: 0.75,
      rot: r.range(-0.15, 0.15),
      grav: -0.7,
      drag: 0.4,
      lit: 1,
      light: L,
      emissive: 1.6,
      fadeOut: 0.3,
      ground: gy,
      soft: 0.5,
      shimmer: 0.012,
      smoke: 0.6,
      smokeFade: [0.3, 0.85],
      smokeLinger: 0.12,
    });
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      this.after(0.04 + i * 0.08, () =>
        this.sprite('fire', {
          p: this.t0.copy(front).add(this.t1.set(side * r.range(0.4, 0.7) * s, r.range(-0.1, 0.4) * s, 0)),
          v: this.t1.set(side * 0.8, 0.6, 0.3),
          life: r.range(1.1, 1.4),
          size: [1.3 * s, 2.7 * s],
          sizeEase: 2.2,
          overLife: 0.85,
          rot: r.range(-0.4, 0.4),
          drag: 1.2,
          grav: -0.8,
          lit: 1,
          light: L,
          emissive: 1.4,
          fadeOut: 0.3,
          ground: gy,
          soft: 0.4,
          smoke: 0.6,
          smokeFade: [0.25, 0.75],
          smokeLinger: 0.1,
        }),
      );
    }
    for (let i = 0, n = this.n(9, 4); i < n; i++) {
      const d = r.cone(UP, 1.1, this.t2);
      this.sprite('fireLoop', {
        p: this.t0.copy(b).addScaledVector(d, 0.3 * s),
        v: this.t1.copy(d).multiplyScalar(r.range(3, 6) * ss),
        life: r.range(0.45, 0.75),
        size: [0.8 * s, 1.5 * s],
        sizeEase: 2,
        drag: 3,
        grav: -1.2,
        tint: '#ffc080',
        tintEnd: '#ff4a14',
        alpha: 0.8,
        alphaEase: 0.6,
        emissive: 0.7,
        spin: r.range(-2, 2),
      });
    }
    this.shower(near, this.n(56, 16), { dir: UP, spread: 1.0, speed: [4 * ss, 13 * ss], life: [0.9, 2.1], heat: [0.9, 1.2], cool: 0.55, width: [0.9, 1.5], tail: 0.045, drag: 0.6, bounce: 0.45, ground: gy, jitter: 0.3 * s, chunks: this.n(7, 3) });
    this.after(0.12, () => this.embers(this.t3.copy(b).add(this.t4.set(0, 0.3 * s, 0)), this.n(24, 8), 0.9 * s, gy));
    for (let i = 0, n = this.n(8, 3); i < n; i++) {
      this.bit('chip', { p: b, v: r.cone(UP, 1.2, this.t1).multiplyScalar(r.range(3, 7)), spin: r.range(8, 18), scale: r.range(0.03, 0.06) * s, life: r.range(1.6, 2.6), color: '#2c2a28', heat: 1, cool: 0.5, bounce: 0.35, ground: gy });
    }
    this.shock(b, gy, 9 * s, { column: 3.2 });
    if (gy > -1e3) this.dustRing(this.t3.set(b.x, gy, b.z), 3.8 * s, L, { n: 11, puff: 0.75 * s });
    this.smokeLinger(b, this.n(3, 2), s, L, gy, { delay: 0.45 });
    if (gy > -1e3) {
      const f = this.t3.set(b.x, gy, b.z);
      this.decal({ p: f, mode: 'mark', cell: MISC.scorch, size: 3.6 * s, rot: r.range(0, 6.28), alpha: 0.92, fadeIn: 0.25, hold: 5, fade: 3 });
      this.decal({ p: f, mode: 'glow', cell: MISC.embers, size: 2.8 * s, rot: r.range(0, 6.28), color: '#ff7a30', intensity: 1.6, fadeIn: 0.15, hold: 1.2, fade: 3, fadeEase: 1.6 });
      this.deckFlames(f, gy, this.n(4, 2), 0.9 * s, 0.75 * s, [2.2, 3.4], 0.12);
      this.after(0.3, () => this.flash(this.t0.set(b.x, gy + 0.6, b.z), '#ff7a30', 2.6, 5.5 * s, 3.2));
    }
  }

  gale(from: V3, through: V3[]): GaleTiming {
    if (!through.length) return { hit: 0, hits: [], end: 0 };
    const r = this.rand;
    const c = through.reduce((acc, p) => acc.add(p), v3()).multiplyScalar(1 / through.length);
    const dir = c.clone().sub(from).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
    dir.normalize();
    const side = v3(-dir.z, 0, dir.x);
    let lo = -1.2;
    let hi = 1.2;
    let far = 2;
    const depth = through.map((p) => {
      const d = this.t0.copy(p).sub(from);
      const lat = d.dot(side);
      lo = Math.min(lo, lat - 1.6);
      hi = Math.max(hi, lat + 1.6);
      const dd = d.dot(dir);
      far = Math.max(far, dd);
      return dd;
    });
    const speed = 11;
    const start = 0.4;
    const reach = far + 3.5;
    const sweep = (reach - start) / speed;
    const wind = 0.18;
    const gy = this.groundUnder(from);
    const floorY = gy > -1e3 ? gy : from.y - 1;
    const L = this.lightAt(c);
    const o = from.clone();
    const lum = L.r * 0.2126 + L.g * 0.7152 + L.b * 0.0722;
    const lv = Math.max(lum, 0.16);
    const Lc = new THREE.Color(lv * 0.95, lv * 1.0, lv * 1.08).multiplyScalar(1.8);
    const lean = -Math.sign(dir.dot(v3(1, 0, 0).applyQuaternion(this.camera.quaternion)) || 1) * 0.4;
    this.over(
      sweep,
      this.n(110, 36),
      (_i, k) => {
        const x = start + (reach - start) * k - r.range(0, 1.6);
        const lat = r.range(lo, hi);
        const h = Math.pow(r.next(), 2) * 2.0;
        const p = this.t0.copy(o).addScaledVector(dir, x).addScaledVector(side, lat);
        p.y = floorY + 0.35 + h;
        const streak = r.next() < 0.55;
        const v = this.t1.copy(dir).multiplyScalar(speed * r.range(0.8, 1.05));
        v.y += r.range(0.05, 0.6);
        this.sprite(streak ? 'wisp' : 'cloud', {
          p,
          v,
          life: r.range(1.0, 1.5),
          size: streak ? [1.4, 2.6] : [1.5, 3.2],
          sizeEase: 1.6,
          aspect: streak ? 0.4 : 0.6,
          stretch: streak ? 0.16 : 0.08,
          rot: r.range(-0.3, 0.3),
          drag: 0.8,
          lit: 1,
          light: Lc,
          tint: streak ? '#eef3f7' : '#d4dce3',
          alpha: (streak ? 0.5 : 0.46) * r.range(0.8, 1.1),
          alphaEase: 0.6,
          fadeIn: 0.06,
          fadeOut: 0.5,
          fps: 22,
          ground: floorY,
          soft: 0.5,
          minY: 0.45,
        });
      },
      wind,
    );
    this.over(
      sweep,
      this.n(50, 16),
      (_i, k) => {
        const x = start + (reach - start) * k + r.range(-0.3, 0.2);
        const p = this.t0.copy(o).addScaledVector(dir, x).addScaledVector(side, r.range(lo, hi));
        p.y = floorY + 0.3 + Math.pow(r.next(), 1.5) * 2.2;
        const v = this.t1.copy(dir).multiplyScalar(speed).add(this.t2.set(0, r.range(0.2, 0.8), 0));
        this.sprite(r.next() < 0.7 ? 'wisp' : 'cloud', { p, v, life: r.range(0.4, 0.55), size: [1.4, 2.4], aspect: 0.8, stretch: 0.06, rot: lean * 0.5, lit: 1, light: Lc, add: 0.15, tint: '#f2f6fa', alpha: 0.62, fadeIn: 0.05, fadeOut: 0.5, fps: 22, ground: floorY, soft: 0.4, minY: 0.4 });
      },
      wind,
    );
    this.over(
      sweep,
      this.n(22, 8),
      (_i, k) => {
        const x = start + (reach - start) * k - r.range(1.2, 3.2);
        if (x < 0.3) return;
        const p = this.t0.copy(o).addScaledVector(dir, x).addScaledVector(side, r.range(lo, hi));
        p.y = floorY + r.range(0.6, 1.4);
        const v = this.t1.copy(dir).multiplyScalar(speed * r.range(0.45, 0.6)).add(this.t2.set(0, r.range(0.3, 0.7), 0));
        this.sprite('wisp', { p, v, life: r.range(1.0, 1.4), size: [1.2, 2.4], aspect: 1.35, stretch: 0.03, rot: lean + r.range(-0.1, 0.1), drag: 0.6, lit: 1, light: Lc, tint: '#e4eaf0', alpha: 0.32, fadeIn: 0.12, fadeOut: 0.55, fps: 18, ground: floorY, soft: 0.5, minY: 0.5 });
      },
      wind + 0.1,
    );
    this.over(
      sweep,
      this.n(26, 8),
      (_i, k) => {
        const x = start + (reach - start) * k - r.range(0.5, 2);
        const p = this.t0.copy(o).addScaledVector(dir, x).addScaledVector(side, r.range(lo, hi));
        p.y = floorY + 0.3;
        this.sprite('cloud', { p, v: this.t1.copy(dir).multiplyScalar(speed * r.range(0.5, 0.8)), life: r.range(0.9, 1.3), size: [0.8, 2.2], aspect: 0.55, stretch: 0.04, drag: 1, lit: 1, light: L, tint: '#8d8478', alpha: 0.45, fadeIn: 0.1, fadeOut: 0.6, fps: 20, ground: floorY, soft: 0.4, minY: 0.3 });
      },
      wind + 0.1,
    );
    this.over(
      sweep,
      this.n(60, 16),
      (_i, k) => {
        const x = start + (reach - start) * k * 0.8;
        const p = this.t0.copy(o).addScaledVector(dir, x).addScaledVector(side, r.range(lo, hi));
        p.y = floorY + r.range(0.05, 0.8);
        const v = this.t1.copy(dir).multiplyScalar(r.range(7, 13));
        v.y = r.range(0.5, 3);
        const big = r.next() < 0.18;
        this.bit(big ? 'plate' : 'chip', { p, v, spin: r.range(8, 20), scale: big ? r.range(0.3, 0.6) : r.range(0.03, 0.07), life: r.range(1.0, 1.6), color: r.pick(STEEL), bounce: 0.3, ground: floorY, drag: 0.4, dissolve: 0.3 });
      },
      wind,
    );
    const len = reach + 1.5;
    for (let k = 0; k < 5; k++) {
      const lat = lo + ((k + 0.5) / 5) * (hi - lo);
      const h = 0.4 + (k % 3) * 0.55;
      const swell = 0.2 + 0.15 * (k % 2);
      const st = o.clone().addScaledVector(side, lat);
      st.y = floorY + h;
      const path = (u: number, out: V3): V3 => {
        out.copy(st).addScaledVector(dir, u * len).addScaledVector(side, Math.sin(u * Math.PI * 1.3 + k) * swell);
        out.y += Math.sin(u * Math.PI) * 0.25;
        return out;
      };
      this.after(wind + k * 0.03, () => this.ribbon({ path, style: 'slash', color: '#e6eef4', intensity: 0.5, width: 0.06, travel: (len / speed) * 1.05, tail: 0.3, fade: 0.3, alpha: 0.5, core: 0 }));
    }
    this.dustRing(this.t3.set(from.x, floorY, from.z), 1.3, L, { n: 6, alpha: 0.4, puff: 0.5 });
    const hits = depth.map((d) => wind + Math.max(0, d - start) / speed);
    through.forEach((p, i) => {
      const at = p.clone();
      this.after(hits[i], () => {
        for (let j = 0, n = this.n(7, 3); j < n; j++) {
          const q = this.t0.copy(at).addScaledVector(side, r.range(-0.8, 0.8));
          q.y += r.range(-0.7, 0.6);
          const v = this.t1.copy(dir).multiplyScalar(r.range(4, 7)).addScaledVector(side, r.range(-2, 2));
          v.y = r.range(0, 1.2);
          this.sprite('cloud', { p: q, v, life: r.range(0.8, 1.2), size: [1.2, 2.8], drag: 2, lit: 1, light: Lc, tint: '#dfe6ec', alpha: 0.42, fadeOut: 0.6, stretch: 0.04, ground: floorY, soft: 0.4 });
        }
        for (let j = 0, n = this.n(6, 2); j < n; j++) {
          const v = this.t1.copy(dir).multiplyScalar(r.range(5, 9));
          v.y = r.range(1, 3);
          this.bit('chip', { p: at, v, spin: 14, scale: r.range(0.02, 0.045), life: 1.2, color: '#34302c', bounce: 0.3, ground: floorY });
        }
        if (i === 0) this.kick(0.25, at);
      });
    });
    const first = Math.min(...hits);
    return { hit: first, hits, end: wind + sweep + 1.3 };
  }

  shatterFreeze(center: V3, height: number, radius: number): ShatterTiming {
    return this.shatter(center, height, radius);
  }

  shatter(center: V3, height: number, radius: number): ShatterTiming {
    const r = this.rand;
    const c = center.clone();
    const s = Math.max(0.8, height / 1.7);
    const gy = this.groundUnder(c.clone().setY(c.y + 0.2));
    const floorY = gy > -1e3 ? gy : c.y;
    const mid = c.clone().setY(c.y + height * 0.5);
    const L0 = this.lightAt(mid);
    const lum = L0.r * 0.2126 + L0.g * 0.7152 + L0.b * 0.0722;
    const L = new THREE.Color(lum * 0.8, lum * 0.95, lum * 1.2).multiplyScalar(1.5);
    const grow = 0.42;
    this.flash(mid, '#bfe4ff', 2.6, 5 * s, 1.1);
    this.decal({ p: this.t0.set(c.x, floorY, c.z), mode: 'mark', cell: MISC.frost, size0: radius * 1.6, size: radius * 5.5, grow: 0.5, growEase: 2, color: '#e2f2ff', alpha: 0.9, rot: r.range(0, 6.28), fadeIn: 0.2, hold: 4.5, fade: 2.5 });
    for (let i = 0, n = this.n(12, 5); i < n; i++) {
      const a = r.range(0, Math.PI * 2);
      const d = r.range(1.4, 2.4) * s;
      const p = this.t0.set(c.x + Math.cos(a) * d, floorY + r.range(0.2, 0.6), c.z + Math.sin(a) * d);
      this.sprite('cloud', {
        p,
        v: this.t1.set(-Math.cos(a) * 1.3, 0.05, -Math.sin(a) * 1.3),
        life: r.range(1.6, 2.2),
        size: [1.0 * s, 1.9 * s],
        drag: 0.9,
        lit: 1,
        light: L,
        tint: '#d4eaff',
        alpha: 0.38,
        fadeIn: 0.3,
        fadeOut: 0.5,
        fps: 8,
        ground: floorY,
        minY: 0.35,
        soft: 0.5,
      });
    }
    const nc = this.n(36, 18);
    const q = new THREE.Quaternion();
    for (let i = 0; i < nc; i++) {
      const a = (i / nc) * Math.PI * 2 * 2.618 + r.range(-0.3, 0.3);
      const yk = i < 5 ? r.range(0, 0.15) : Math.pow(r.next(), 0.8) * 0.95;
      const rr = radius * r.range(0.72, 1.0) * (1 - 0.25 * yk);
      const p = this.t0.set(c.x + Math.cos(a) * rr, c.y + yk * height, c.z + Math.sin(a) * rr);
      const out = this.t1.set(Math.cos(a), i < 5 ? r.range(1.4, 2.4) : r.range(0.1, 0.9), Math.sin(a)).normalize();
      q.setFromUnitVectors(UP, out);
      const w = r.range(0.09, 0.2) * s;
      const len = (i < 5 ? r.range(0.6, 0.95) : r.range(0.3, 0.75)) * s * (1 - 0.3 * yk);
      this.bit('crystal', { p, quat: q, scale: this.t2.set(w, len, w * r.range(0.8, 1.2)), life: 99, hold: true, grow: r.range(0.2, 0.32), delay: 0.04 + yk * 0.18 + r.range(0, 0.05), color: '#ffffff', ground: floorY, dissolve: 0.35 });
    }
    this.over(grow, this.n(10, 4), () => {
      const a = r.range(0, Math.PI * 2);
      const p = this.t0.set(c.x + Math.cos(a) * radius * 1.05, c.y + r.range(0.1, 0.95) * height, c.z + Math.sin(a) * radius * 1.05);
      this.spark({ p, v: this.t1.set(0, 0.2, 0), life: r.range(0.2, 0.35), heat: 1.3, cool: 0, width: 2.6, tail: 0, drag: 0, grav: 0, tint: '#d6ecff', fadeIn: 0.05 });
    });
    this.glowAt(mid, '#bfe4ff', 2.4 * s, 0.6, 0.45, { fadeIn: 0.2 });
    let cracked = false;
    const crack = (): FxTiming => {
      if (cracked) return { hit: 0, end: 0 };
      cracked = true;
      this.debris.crystal.release(c, [2.5 * s, 6 * s], [1.5, 4.5], floorY, [0.9, 1.5]);
      for (let i = 0, n = this.n(40, 14); i < n; i++) {
        const a = r.range(0, Math.PI * 2);
        const yk = r.range(0.05, 0.95);
        const p = this.t0.set(c.x + Math.cos(a) * radius * r.range(0.3, 0.95), c.y + yk * height, c.z + Math.sin(a) * radius * r.range(0.3, 0.95));
        const sp = r.range(3, 8) * s;
        const v = this.t1.set(Math.cos(a) * sp, r.range(1, 5), Math.sin(a) * sp);
        this.bit('shard', { p, v, spin: r.range(8, 22), scale: r.range(0.06, 0.15) * s, life: r.range(0.9, 1.7), color: '#ffffff', bounce: 0.25, ground: floorY, dissolve: 0.4, drag: 0.3 });
      }
      this.glowAt(mid, '#ffffff', [0.5, 2.8 * s], 0.16, 1, { cell: 'core', sizeEase: 3, front: true });
      this.glowAt(mid, '#bfe4ff', 4.2 * s, 0.45, 0.6);
      this.flash(mid, '#d8eeff', 5, 7 * s, 0.5);
      this.kick(0.4, mid);
      for (let i = 0, n = this.n(14, 5); i < n; i++) {
        const a = r.range(0, Math.PI * 2);
        const p = this.t0.set(c.x + Math.cos(a) * radius * 0.6, c.y + r.range(0.1, 0.8) * height, c.z + Math.sin(a) * radius * 0.6);
        const sp = r.range(2, 4.5);
        this.sprite('cloud', {
          p,
          v: this.t1.set(Math.cos(a) * sp, r.range(0, 0.8), Math.sin(a) * sp),
          life: r.range(2.4, 3.4),
          size: [1.0 * s, 2.6 * s],
          sizeEase: 2,
          drag: 1.5,
          grav: 0.08,
          lit: 1,
          light: L,
          tint: '#e6f3ff',
          alpha: 0.34,
          fadeIn: 0.05,
          fadeOut: 0.55,
          fps: 10,
          ground: floorY,
          minY: 0.35,
          soft: 0.5,
        });
      }
      for (let i = 0, n = this.n(6, 2); i < n; i++) {
        const p = this.t0.set(c.x + r.range(-0.4, 0.4) * radius, floorY + 0.3, c.z + r.range(-0.4, 0.4) * radius);
        this.sprite('wisp', { p, v: this.t1.set(0, 0.25, 0), life: r.range(2, 2.8), size: [0.8 * s, 1.6 * s], lit: 1, light: L, tint: '#eef7ff', alpha: 0.3, fadeIn: 0.4, fadeOut: 0.5, fps: 9, ground: floorY, soft: 0.4 });
      }
      this.shower(mid, this.n(22, 8), { dir: UP, spread: 1.4, speed: [3, 7], life: [0.4, 0.8], heat: [1.2, 1.3], cool: 0.4, width: [1.4, 2.0], tail: 0.025, drag: 1.2, grav: 6, bounce: 0.3, ground: floorY, tint: '#cfe6ff', jitter: radius * 0.6 });
      return { hit: 0, end: 3.4 };
    };
    return { hit: grow, time: grow, end: 99, crack };
  }

  restore(feet: V3, height: number, scale = 1): FxTiming {
    const r = this.rand;
    const k = Math.max(0.85, height / 1.7) * scale;
    const f = feet.clone();
    const chest = f.clone().setY(f.y + height * 0.55);
    const mid = f.clone().setY(f.y + height * 0.5);
    const gy = this.groundUnder(f.clone().setY(f.y + 0.2));
    this.flash(chest, '#ffe2a8', 4.5 * k, 5.5 * k, 1.7);
    const front = this.toCam(mid, 0.45, v3());
    const ff = this.toCam(f, 0.4, v3());
    if (gy > -1e3) {
      const g = this.t0.set(f.x, gy, f.z);
      this.decal({ p: g, mode: 'glow', cell: MISC.dust_ring, size0: 0.8 * k, size: 3.8 * k, grow: 1.0, growEase: 2, color: '#ffd890', intensity: 2.6, fadeIn: 0.1, fade: 1.2 });
      this.decal({ p: g, mode: 'glow', cell: MISC.glow, size: 3.2 * k, color: '#ffd890', intensity: 1.1, fadeIn: 0.2, hold: 0.6, fade: 0.9 });
    }
    const gold = new THREE.Color('#ffd890').multiplyScalar(2.2);
    this.over(1.0, this.n(16, 6), () => {
      const p = this.t0.copy(ff);
      r.disc(0.35 * k, p);
      p.y += r.range(0.0, 0.35) * height;
      this.sprite('wisp', { p, v: this.t1.set(0, r.range(1.2, 1.8) * k, 0), life: r.range(1.1, 1.5), size: [0.7 * k, 1.15 * k], aspect: 2.0, rot: r.range(-0.15, 0.15), add: 1, tint: gold, alpha: 0.7, fadeIn: 0.25, fadeOut: 0.5, fps: 14 });
    });
    const cw = 1.1 * k;
    this.glowAt(front, '#fff0c8', [cw * 0.9, cw], 1.5, 0.6, { aspect: (height * 1.7) / cw, rot: 0, fadeIn: 0.35, fadeOut: 0.5, sizeEase: 1 });
    const kw = 0.42 * k;
    this.glowAt(front, '#fff6e0', [kw * 0.7, kw], 1.3, 0.65, { cell: 'core', aspect: (height * 1.25) / kw, rot: 0, fadeIn: 0.3, fadeOut: 0.5, sizeEase: 1, front: true });
    this.after(0.5, () => this.glowAt(this.t0.copy(front).setY(f.y + height * 1.05), '#fff0c8', [0.4 * k, 1.1 * k], 0.9, 0.5, { fadeIn: 0.2, fadeOut: 0.6, sizeEase: 1 }));
    this.over(1.1, this.n(40, 12), () => {
      const p = this.t0.copy(f);
      r.disc(0.7 * k, p);
      p.y += r.range(0.05, 0.95) * height;
      this.spark({ p, v: this.t1.set(r.range(-0.15, 0.15), r.range(0.5, 1.3) * k, r.range(-0.15, 0.15)), life: r.range(1.2, 2.0), heat: r.range(1.15, 1.3), cool: 0.12, width: r.range(1.8, 2.7), tail: 0.015, drag: 0.5, grav: -0.25, sway: 0.4, fadeIn: 0.2, flicker: 0.4, tint: '#fff0d0' });
    });
    return { hit: 0.3, end: 2.6 };
  }

  guard(feet: V3, height: number): FxTiming {
    const r = this.rand;
    const k = Math.max(0.85, height / 1.7);
    const f = feet.clone();
    const chest = f.clone().setY(f.y + height * 0.55);
    const mid = f.clone().setY(f.y + height * 0.5);
    const gy = this.groundUnder(f.clone().setY(f.y + 0.2));
    this.flash(chest, '#ffb45a', 3.2 * k, 4.5 * k, 0.6);
    if (gy > -1e3) {
      const g = this.t0.set(f.x, gy, f.z);
      this.decal({ p: g, mode: 'glow', cell: MISC.dust_ring, size0: 1.4 * k, size: 3.1 * k, grow: 0.35, color: '#ffb45a', intensity: 2.1, fadeIn: 0.05, fade: 0.7 });
      this.decal({ p: g, mode: 'glow', cell: MISC.glow, size: 2.6 * k, color: '#ffb45a', intensity: 0.7, fadeIn: 0.05, hold: 0.15, fade: 0.6 });
    }
    const front = this.toCam(mid, 0.4, v3());
    const ff = this.toCam(f, 0.35, v3());
    const right = v3().crossVectors(this.toCam(mid, 1, v3()).sub(mid), UP).normalize();
    const w = 1.5 * k;
    this.glowAt(front, '#ffc070', [w * 0.85, w], 0.65, 0.75, { aspect: (height * 1.5) / w, rot: 0, fadeIn: 0.08, sizeEase: 1 });
    this.glowAt(front, '#ffe2b0', [0.3 * k, 0.4 * k], 0.5, 0.6, { cell: 'core', aspect: (height * 1.1) / (0.4 * k), rot: 0, fadeIn: 0.08, sizeEase: 1, front: true });
    const bw = 0.26 * k;
    for (const sd of [-1, 1])
      this.glowAt(this.t0.copy(front).addScaledVector(right, sd * 0.5 * k), '#ffd29a', [bw * 0.8, bw], 0.55, 0.7, { cell: 'core', aspect: (height * 1.2) / bw, rot: 0, fadeIn: 0.1, sizeEase: 1, front: true });
    const amber = new THREE.Color('#ffb45a').multiplyScalar(1.8);
    this.over(0.3, this.n(10, 4), () => {
      const p = this.t0.copy(ff);
      r.disc(0.55 * k, p);
      p.y += r.range(0.05, 0.6) * height;
      this.sprite('wisp', { p, v: this.t1.set(0, 1.5 * k, 0), life: 0.65, size: [0.6 * k, 1.0 * k], aspect: 1.8, rot: r.range(-0.2, 0.2), add: 1, tint: amber, alpha: 0.55, fadeIn: 0.12, fadeOut: 0.5, fps: 14 });
    });
    this.over(0.35, this.n(18, 6), () => {
      const p = this.t0.copy(ff);
      r.disc(0.6 * k, p);
      p.y += r.range(0.05, 0.95) * height;
      this.spark({ p, v: this.t1.set(r.range(-0.2, 0.2), r.range(0.4, 0.9) * k, r.range(-0.2, 0.2)), life: r.range(0.45, 0.65), heat: r.range(1.0, 1.15), cool: 0.3, width: r.range(2.2, 3.0), tail: 0.01, drag: 1, grav: -0.3, fadeIn: 0.08, flicker: 0.3, tint: '#ffd29a' });
    });
    return { hit: 0, end: 1.0 };
  }

  warmth(feet: V3): FxTiming {
    const r = this.rand;
    const f = feet.clone();
    this.over(1.8, this.n(24, 8), () => {
      const p = this.t0.copy(f);
      r.disc(1.2, p);
      p.y += 0.3;
      this.spark({ p, v: this.t1.set(r.range(-0.1, 0.1), r.range(0.25, 0.6), r.range(-0.1, 0.1)), life: r.range(1.6, 2.4), heat: r.range(0.9, 1.05), cool: 0.1, width: r.range(2, 2.6), tail: 0, drag: 0.3, grav: -0.1, sway: 0.3, fadeIn: 0.4, flicker: 0.5, tint: '#ffe3b8' });
    });
    return { hit: 0, end: 4.3 };
  }

  stormCut(points: V3[], k: number, right: V3, toCam: V3): FxTiming {
    if (!points.length) return { hit: 0, end: 0 };
    const travel = 0.22;
    const c = points.reduce((a, p) => a.add(p), v3()).multiplyScalar(1 / points.length);
    let span = 2.2;
    for (const p of points) span = Math.max(span, p.distanceTo(c) * 2 + 1.6);
    const tilt = [0.35, -0.35, 0.12][k % 3];
    const dir = k % 3 === 1 ? -1 : 1;
    const R = right.clone();
    const T = toCam.clone();
    const path = (u: number, out: V3): V3 => {
      const x = (u - 0.5) * span * dir;
      out.copy(c).addScaledVector(R, x).addScaledVector(T, Math.sin(u * Math.PI) * 0.7);
      out.y += tilt * x + Math.sin(u * Math.PI) * 0.3;
      return out;
    };
    this.ribbon({ path, style: 'slash', color: '#ffd6a0', intensity: 2.2, width: 0.075, travel, tail: 0.6, fade: 0.22, core: 1.3 });
    this.ribbon({ path, style: 'slash', color: '#ff9a50', intensity: 0.9, width: 0.2, travel: travel * 1.05, tail: 0.7, fade: 0.32, alpha: 0.3, core: 0 });
    this.flash(c, '#ffd6a0', 2.4, 5, 0.3, false);
    this.kick(0.25, c);
    const gy = this.groundUnder(c);
    for (const p of points) {
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i <= 24; i++) {
        const d = path(i / 24, this.t0).distanceToSquared(p);
        if (d < bd) {
          bd = d;
          best = i / 24;
        }
      }
      const at = p.clone();
      const tan = path(Math.min(1, best + 0.04), v3()).sub(path(Math.max(0, best - 0.04), v3())).normalize();
      this.after(travel * best, () => {
        this.glowAt(at, '#ffe2b8', 1.3, 0.13, 0.9);
        this.glowAt(at, '#fff8ee', [0.15, 0.6], 0.07, 1, { cell: 'core', front: true });
        this.shower(at, this.n(14, 5), { dir: tan, spread: 0.6, speed: [4, 9], life: [0.3, 0.8], heat: [1.1, 1.3], cool: 1.2, width: [1.3, 1.9], tail: 0.03, drag: 1.0, bounce: 0.4, ground: gy });
      });
    }
    return { hit: travel * 0.55, end: travel + 0.9 };
  }

  arc(from: V3, to: V3, others: readonly V3[], size = 1): ArcTiming {
    const s = Math.max(0.7, Math.min(2.6, size));
    const a = from.clone();
    const b = to.clone();
    const hit = ARC_WIND + ARC_LEAD;
    const gy = this.floorNear(b, 1.0 * s);
    const strikeAt = this.time + hit;
    this.arcWindup(a, hit);
    this.after(ARC_WIND, () => this.arcStrike(b, gy, s, strikeAt));
    const forks = others.map((o, i) => {
      const start = hit + 0.03 + i * 0.02;
      const p = o.clone();
      const travel = this.forkRoute(b, p, gy, s, null) / FORK_SPEED;
      const startAt = this.time + start;
      this.after(start, () => this.arcFork(b, p, gy, s, startAt, travel, i));
      return start + travel;
    });
    return { hit, end: hit + 1.25, forks };
  }

  private floorNear(p: V3, drop: number): number {
    const g = this.groundUnder(p);
    return g > -1e3 ? g : p.y - drop;
  }

  private viewAxes(p: V3, back: V3, right: V3): void {
    const c = this.camera.getWorldPosition(this.t5);
    back.set(c.x - p.x, 0, c.z - p.z);
    if (back.lengthSq() < 1e-6) back.set(0, 0, 1);
    back.normalize();
    right.set(back.z, 0, -back.x);
  }

  private arcWindup(at: V3, dur: number): void {
    const gy = this.floorNear(at, 1.3);
    const p = this.toCam(at, 0.3, v3());
    this.glowAt(p, ARC_GLOW, [0.35, 1.3], dur, 0.75, { fadeIn: dur * 0.85, fadeOut: 0.08 });
    this.glowAt(p, '#f6f2ff', [0.08, 0.32], dur, 0.95, { cell: 'core', fadeIn: dur * 0.85, fadeOut: 0.08, front: true });
    const lp = v3(p.x, p.y + 0.25, p.z);
    for (let i = 0; i < 4; i++) this.after(0.03 + i * 0.1, () => this.flash(lp, '#cdbcff', 1.4 + i * 0.9, 2.6 + i * 0.4, 0.16));
    this.hazeShape({ p, kind: 'puff', size: [0.8, 0.8], life: dur, strength: 0.3, fadeIn: dur * 0.7, flow: 1.6 });
    this.crawl(p, 0.12, -0.12, 0.12, 3, dur, { floorY: gy, build: true, sphere: true, len: [0.1, 0.26], width: 0.09, core: 0.011, level: 1.3, nearer: 0.3, reflect: 0.2 });
    this.crawl(p, 0.1, -0.2, 0.2, 2, dur * 0.85, { delay: dur * 0.15, floorY: gy, build: true, sphere: true, reach: true, len: [0.25, 0.55], width: 0.06, core: 0.006, level: 0.6, nearer: 0.3, reflect: 0.1, jump: [0.03, 0.06] });
    const r = this.rand;
    this.over(dur * 0.9, this.n(18, 6), () => {
      r.dir(this.t1);
      const q = this.t0.copy(p).addScaledVector(this.t1, r.range(0.35, 0.7));
      const v = this.t2.copy(p).sub(q).multiplyScalar(r.range(1.6, 2.4));
      this.spark({ p: q, v, life: r.range(0.18, 0.3), heat: r.range(1.05, 1.25), cool: -0.3, width: r.range(1.4, 2.2), tail: 0, maxTail: 0, drag: 0, grav: 0, fadeIn: 0.06, flicker: 0.6, cold: true, tint: ARC_SPARK });
    });
  }

  private arcStrike(to: V3, gy: number, s: number, strikeAt: number): void {
    const r = this.rand;
    const B = this.bolts;
    const back = v3();
    const right = v3();
    this.viewAxes(to, back, right);
    const sx = this.t0.copy(to).project(this.camera).x;
    const lean = r.range(0.16, 0.38) * (Math.abs(sx) > 0.25 ? -Math.sign(sx) : r.sign());
    const top = v3();
    for (let H = 3; H <= 48; H += 1.5) {
      top.copy(to).addScaledVector(right, lean * H).addScaledVector(back, -0.12 * H);
      top.y += H;
      if (this.t0.copy(top).project(this.camera).y > 1.12) break;
    }
    const seedA = (r.next() * 4294967296) >>> 0;
    let seedB = (r.next() * 4294967296) >>> 0;
    const route = { rough: 0.09, grow: 1.3, side: right, sideW: 1, depthW: 0.55, coarse: 3, seedA, seedB };
    const buf = this.boltA;
    const n = boltPath(buf, top, to, 6, route);
    const cpm = this.cssPerMetre(to);
    const main = B.take();
    B.setup(main, Math.max(0.4 * Math.sqrt(s), 24 / cpm), Math.max(0.021 * Math.sqrt(s), 2 / cpm), gy, 0.35);
    B.shape(main, buf, n);
    const branches: number[] = [];
    const bAlong: number[] = [];
    const nb = this.n(r.int(3, 5), 2);
    const p0 = v3();
    const p1 = v3();
    const dir = v3();
    const end = v3();
    const total = pathLength(buf, n);
    for (let i = 0; i < nb; i++) {
      const k = r.int(5, 42);
      pathPoint(buf, k, p0);
      pathPoint(buf, Math.min(n - 1, k + 3), p1);
      const sideSign = r.sign();
      const ang = r.range(0.45, 0.95);
      dir.copy(p1).sub(p0).normalize().addScaledVector(right, sideSign * Math.tan(ang)).addScaledVector(back, r.range(-0.35, 0.35)).normalize();
      const len = total * (1 - k / (n - 1)) * r.range(0.16, 0.42);
      end.copy(p0).addScaledVector(dir, len);
      end.y = Math.max(end.y, gy + 0.6 * s);
      const bn = boltPath(this.boltB, p0, end, 5, { rough: 0.13, grow: 1.28, side: right, depthW: 0.6, seedA: (r.next() * 4294967296) >>> 0, seedB: (r.next() * 4294967296) >>> 0 });
      const h = B.take();
      B.setup(h, Math.max(0.22 * Math.sqrt(s), 13 / cpm), Math.max(0.012 * Math.sqrt(s), 1.2 / cpm), gy, 0.25);
      B.shape(h, this.boltB, bn, { w0: 0.8, w1: 0.25, i0: 0.95, i1: 0 });
      branches.push(h);
      bAlong.push(k / (n - 1));
      if (len > total * 0.12 && r.next() < 0.6) {
        const kk = r.int(10, 20);
        pathPoint(this.boltB, kk, p0);
        dir.addScaledVector(right, -sideSign * r.range(0.3, 0.8)).normalize();
        end.copy(p0).addScaledVector(dir, len * r.range(0.25, 0.45));
        end.y = Math.max(end.y, gy + 0.6 * s);
        const tn = boltPath(this.boltB, p0, end, 4, { rough: 0.15, grow: 1.2, side: right, depthW: 0.6, seedA: (r.next() * 4294967296) >>> 0, seedB: (r.next() * 4294967296) >>> 0 });
        const t = B.take();
        B.setup(t, Math.max(0.16 * Math.sqrt(s), 9 / cpm), Math.max(0.008 * Math.sqrt(s), 0.9 / cpm), gy, 0.2);
        B.shape(t, this.boltB, tn, { w0: 0.6, w1: 0.2, i0: 0.7, i1: 0 });
        branches.push(t);
        bAlong.push(Math.min(0.95, k / (n - 1) + 0.12));
      }
    }
    const strokes = ARC_STROKES;
    let stroke = 0;
    const life = strikeAt - this.time + 0.72;
    this.run(life, (k) => {
      const t = this.time - strikeAt;
      if (t < 0) {
        const head = Math.min(0.98, (Math.floor((t + ARC_LEAD) / 0.009) + 1) * 0.19);
        B.set(main, 0.07, 0.1, head);
        for (let i = 0; i < branches.length; i++) B.set(branches[i], 0.05, 0.08, Math.max(0.001, Math.min(1, (head - bAlong[i]) / 0.3)));
        return;
      }
      while (stroke + 1 < strokes.length && t >= strokes[stroke + 1][0]) {
        stroke++;
        seedB = (seedB * 1664525 + 1013904223) >>> 0;
        route.seedB = seedB;
        boltPath(buf, top, to, 6, route);
        B.shape(main, buf, n);
        this.arcRestroke(to, back, gy, s, strokes[stroke][1]);
      }
      let pulse = 0;
      let glow = 0;
      for (let i = 0; i <= stroke; i++) {
        const dt0 = t - strokes[i][0];
        pulse = Math.max(pulse, strokes[i][1] * Math.exp(-dt0 / 0.028));
        glow = Math.max(glow, strokes[i][1] * Math.exp(-dt0 / 0.045));
      }
      const last = strokes[strokes.length - 1][0];
      const flow = t < last + 0.02 ? 0.12 : 0.12 * Math.exp(-(t - last - 0.02) / 0.035);
      const after = t < last ? 0.25 : 0.25 * Math.exp(-(t - last) / 0.12);
      const flick = 0.78 + 0.22 * r.next();
      B.set(main, (pulse + flow) * flick, Math.max(glow + flow * 0.8, after) * flick);
      for (let i = 0; i < branches.length; i++) B.set(branches[i], 0.85 * Math.exp(-t / 0.024) * flick, 0.8 * Math.exp(-t / 0.05) * flick);
      if (k >= 1) {
        B.release(main);
        for (const h of branches) B.release(h);
      }
    });
    this.after(strikeAt - this.time, () => this.arcLand(to, top, back, gy, s));
  }

  private arcRestroke(to: V3, back: V3, gy: number, s: number, level: number): void {
    const at = this.t3.copy(to).addScaledVector(back, -0.6 * s);
    at.y += 1.8 * s;
    this.flash(at, '#d9ccff', 3 * level, 4 * s, 0.1);
    if (gy > -1e3) this.decal({ p: this.t4.set(to.x, gy, to.z), mode: 'glow', cell: MISC.glow, size: 2.4 * s, color: ARC_GLOW, intensity: 2.2 * level, fadeIn: 0.01, fade: 0.1 });
    if (!REDUCED_MOTION.matches) this.sky.flash(0.08 * level, 0.03, this.c0.set(ARC_SKY), this.skyFoot, this.skyTop, this.skyAspect);
  }

  private arcLand(to: V3, top: V3, back: V3, gy: number, s: number): void {
    const r = this.rand;
    const feet = v3(to.x, gy, to.z);
    const v = this.viewport();
    this.skyAspect = v.w / Math.max(1, v.h);
    const pf = this.t0.copy(to).project(this.camera);
    const pt = this.t1.copy(top).project(this.camera);
    this.skyFoot.set(pf.x * 0.5 + 0.5, pf.y * 0.5 + 0.5);
    this.skyTop.set(pt.x * 0.5 + 0.5, Math.max(pt.y, 1.0) * 0.5 + 0.5);
    this.sky.flash(ARC_SKY_GAIN * (REDUCED_MOTION.matches ? 1 / 3 : 1), 0.05, this.c0.set(ARC_SKY), this.skyFoot, this.skyTop, this.skyAspect);
    const above = v3().copy(to).addScaledVector(back, -2 * s);
    above.y = gy + 6 * s;
    this.flash(above, '#d6c8ff', 6, 24, 0.2);
    const rim = this.t2.copy(to).addScaledVector(back, -0.5 * s);
    rim.y += 1.4 * s;
    this.flash(rim, '#e4dcff', 5, 3.2 * s, 0.12);
    this.kick(0.55, to);
    this.glowAt(this.toCam(to, 0.35 * s, this.t2), '#ffffff', [0.4 * s, 1.0 * s], 0.05, 1, { cell: 'core', front: true });
    this.glowAt(this.toCam(to, -0.6 * s, this.t2), ARC_GLOW, [1.4 * s, 2.8 * s], 0.3, 0.5);
    if (gy > -1e3) {
      this.decal({ p: feet, mode: 'glow', cell: MISC.glow, size: 3.0 * s, color: ARC_GLOW, intensity: 3.0, fadeIn: 0.01, hold: 0.06, fade: 0.55, fadeEase: 1.6 });
      this.decal({ p: feet, mode: 'glow', cell: MISC.dust_ring, size0: 0.4 * s, size: 3.6 * s, grow: 0.22, growEase: 2.2, color: ARC_GLOW, intensity: 1.5, fadeIn: 0.01, fade: 0.32 });
      this.decal({ p: feet, mode: 'mark', cell: MISC.scorch, size: 1.5 * s, rot: r.range(0, 6.28), alpha: 0.8, fadeIn: 0.05, hold: 3, fade: 2.5 });
      this.decal({ p: feet, mode: 'glow', cell: MISC.embers, size: 1.4 * s, rot: r.range(0, 6.28), color: '#cdb6ff', intensity: 1.7, fadeIn: 0.02, hold: 0.15, fade: 0.8, fadeEase: 1.5 });
    }
    const nj = r.int(3, 4);
    for (let j = 0; j < nj; j++) {
      const a = r.range(0, Math.PI * 2);
      const d = this.t3.set(Math.cos(a), r.range(0.04, 0.18), Math.sin(a)).normalize();
      this.shower(this.t4.copy(feet).setY(gy + 0.06), this.n(18, 6), { dir: d, spread: 0.45, speed: [3, 11 * Math.sqrt(s)], life: [0.25, 0.7], heat: [1.15, 1.3], cool: 1.1, width: [1.1, 1.9], tail: 0.03, drag: 1.0, bounce: 0.5, ground: gy, cold: true, tint: ARC_SPARK });
    }
    this.shower(this.toCam(to, 0.2 * s, this.t3), this.n(20, 6), { dir: this.t4.copy(back).add(UP).normalize(), spread: 1.1, speed: [2, 8], life: [0.2, 0.55], heat: [1.15, 1.3], cool: 1.2, width: [1.1, 1.8], tail: 0.03, drag: 1.2, bounce: 0.4, ground: gy, cold: true, tint: ARC_SPARK, chunks: 2 });
    const L = this.lightAt(feet, this.c0.clone());
    this.footVapour(feet, gy, s, this.n(12, 5), L);
    for (let i = 0; i < 3; i++) this.groundArc(feet, gy, r.range(0.5, 1.1) * s, i * 0.04, 0.16);
    this.crawl(to, 0.34 * s, -0.55 * s, 0.35 * s, 3, 0.55, { floorY: gy, len: [0.2 * s, 0.5 * s], width: 0.1, core: 0.0075, nearer: 0.6 * s, reflect: 0.3 });
    this.hazeShape({ p: this.t3.set(to.x, gy + 2.6 * s, to.z), kind: 'column', size: [0.6 * s, 1.8 * s], life: 0.5, strength: 0.45, fadeIn: 0.02, flow: 2.2 });
    this.glowAt(this.toCam(this.t3.set(to.x, gy + 1.8 * s, to.z), -1.4 * s, this.t4), ARC_HAZE, [4 * s, 5.5 * s], 1.0, 0.4, { fadeIn: 0.02, fadeOut: 0.95 });
    const clear = gy + 2.4 * s;
    this.over(0.35, this.n(6, 3), (i) => {
      let j = Math.round((0.35 + 0.5 * (i / 6)) * 64);
      while (j > 0 && this.boltA[j * 3 + 1] < clear) j--;
      const q = pathPoint(this.boltA, j, this.t3);
      if (q.y < clear) return;
      this.sprite('wisp', {
        p: q,
        v: this.t4.set(r.range(-0.25, 0.25), r.range(0.15, 0.45), r.range(-0.1, 0.1)),
        life: r.range(0.8, 1.0),
        size: [0.4 * s, 0.9 * s],
        aspect: 1.6,
        drag: 0.8,
        rot: r.range(-0.5, 0.5),
        lit: 0.7,
        light: L,
        tint: '#cfcbe2',
        alpha: 0.2,
        fadeIn: 0.12,
        fadeOut: 0.6,
        soft: 0.5,
        steam: true,
      });
    }, 0.12);
  }

  private footVapour(feet: V3, gy: number, s: number, n: number, light: THREE.Color): void {
    const r = this.rand;
    for (let i = 0; i < n; i++) {
      const a = r.range(0, Math.PI * 2);
      const d = r.range(0.3, 0.85) * s;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      this.sprite('wisp', {
        p: this.t4.set(feet.x + c * d, gy + 0.06, feet.z + sn * d),
        v: this.t5.set(c * r.range(0.5, 0.9), r.range(0.06, 0.2), sn * r.range(0.5, 0.9)),
        life: r.range(0.55, 0.85),
        size: [r.range(0.15, 0.22) * s, r.range(0.32, 0.42) * s],
        aspect: 0.6,
        sizeEase: 1.6,
        drag: 2.0,
        rot: r.range(-0.2, 0.2),
        lit: 0.7,
        light,
        tint: '#cfcbe2',
        alpha: 0.3,
        fadeIn: 0.03,
        fadeOut: 0.7,
        ground: gy,
        soft: 0.5,
        steam: true,
      });
    }
  }

  private groundArc(feet: V3, gy: number, len: number, delay: number, dur: number): void {
    const r = this.rand;
    const a = r.range(0, Math.PI * 2);
    const from = v3(feet.x, gy + 0.04, feet.z);
    const to = v3(feet.x + Math.cos(a) * len, gy + 0.03, feet.z + Math.sin(a) * len);
    const side = v3(-Math.sin(a), 0, Math.cos(a));
    const route = { rough: 0.2, grow: 1.2, side, sideW: 1, depthW: 0.15, coarse: 1, seedA: (r.next() * 4294967296) >>> 0, seedB: (r.next() * 4294967296) >>> 0, yMin: gy + 0.015, yMax: gy + 0.12 };
    let h = -1;
    let shaped = 0;
    this.run(
      dur,
      (k) => {
        if (h < 0) {
          h = this.bolts.take();
          this.bolts.setup(h, 0.14, 0.008, gy, 0.6);
        }
        const want = k < 0.45 ? 1 : 2;
        if (shaped < want) {
          shaped = want;
          route.seedB = (route.seedB * 1664525 + 1013904223) >>> 0;
          const n = boltPath(this.boltB, from, to, 4, route);
          this.bolts.shape(h, this.boltB, n, TAPER_GROUND);
        }
        const f = (1 - k) * (0.6 + 0.4 * r.next());
        this.bolts.set(h, f, f * 0.8, Math.min(1, k * 6 + 0.2));
        if (k >= 1) this.bolts.release(h);
      },
      delay,
    );
  }

  private forkRoute(a: V3, o: V3, gy: number, s: number, out: { pts: Float32Array; seedA: number; seedB: number; right: V3 } | null): number {
    const dir = this.t3.set(o.x - a.x, 0, o.z - a.z);
    const dist = dir.length();
    if (dist < 1e-3) dir.set(1, 0, 0);
    else dir.multiplyScalar(1 / dist);
    const go = this.groundAt(o.x, o.z, o.y);
    const fy = go > -1e3 ? go : gy;
    const S = this.t4.set(a.x, gy + 0.05, a.z).addScaledVector(dir, Math.min(0.3 * s, dist * 0.3));
    const E = this.t5.set(o.x, fy + 0.05, o.z).addScaledVector(dir, -Math.min(0.65, dist * 0.22));
    const rise = Math.max(0.2, o.y - fy);
    const len = S.distanceTo(E) + rise;
    if (out) {
      const side = this.t2.set(-dir.z, 0, dir.x);
      const O = this.t1.copy(o).addScaledVector(dir, -0.22);
      boltPath(out.pts, S, E, 5, { rough: 0.15, grow: 1.3, side, sideW: 1, depthW: 0.1, coarse: 2, seedA: out.seedA, seedB: out.seedB, yMin: Math.min(gy, fy) + 0.02, yMax: Math.max(gy, fy) + 0.16 });
      boltPath(out.pts, E, O, 4, { rough: 0.18, grow: 1.25, side: out.right, depthW: 0.5, coarse: 1, seedA: out.seedA ^ 0x5bd1e995, seedB: out.seedB ^ 0x5bd1e995 }, 32);
    }
    return len;
  }

  private arcFork(a: V3, o: V3, gy: number, s: number, startAt: number, travel: number, slot: number): void {
    const r = this.rand;
    const B = this.bolts;
    const back = v3();
    const right = v3();
    this.viewAxes(o, back, right);
    const pts = this.forkBufs[slot % this.forkBufs.length];
    const route = { pts, seedA: (r.next() * 4294967296) >>> 0, seedB: (r.next() * 4294967296) >>> 0, right };
    this.forkRoute(a, o, gy, s, route);
    const N = 49;
    const cum = this.forkCums[slot % this.forkCums.length];
    cum[0] = 0;
    for (let j = 1; j < N; j++) cum[j] = cum[j - 1] + (j > 32 ? 0.15 : 1) * Math.hypot(pts[j * 3] - pts[j * 3 - 3], pts[j * 3 + 1] - pts[j * 3 - 2], pts[j * 3 + 2] - pts[j * 3 - 1]);
    const total = cum[N - 1] || 1;
    const headAt = (u: number): number => {
      const d = u * total;
      let j = 0;
      while (j < N - 2 && cum[j + 1] < d) j++;
      const seg = cum[j + 1] - cum[j];
      return (j + (seg > 0 ? Math.min(1, (d - cum[j]) / seg) : 1)) / (N - 1);
    };
    const h = B.take();
    const cpm = this.cssPerMetre(o);
    B.setup(h, Math.max(0.2, 14 / cpm), Math.max(0.013, 1.5 / cpm), gy, 0.55);
    B.shape(h, pts, N, TAPER_FORK);
    const strokes = ARC_STROKES;
    const t0 = 0.03 + slot * 0.02;
    let stroke = 0;
    let arrived = false;
    const spit: SparkOpts = { p: v3(), v: v3(), life: 0.2, heat: 1.25, cool: 1.3, width: 1.3, tail: 0.025, drag: 1, grav: 9.8, bounce: 0.4, ground: gy, cold: true, tint: ARC_SPARK };
    this.run(startAt + travel + 0.42 - this.time, (k) => {
      const age = this.time - startAt;
      if (age < travel) {
        const u = headAt(Math.max(0, age / travel));
        B.set(h, 0.85, 0.7, Math.max(0.02, u), 2);
        if (r.next() < 0.6) {
          pathPoint(pts, Math.min(N - 1, Math.floor(u * (N - 1))), spit.p);
          spit.v.set(r.range(-2, 2), r.range(1, 3.5), r.range(-2, 2));
          spit.life = r.range(0.15, 0.35);
          spit.width = r.range(1.1, 1.6);
          this.spark(spit);
        }
        return;
      }
      if (!arrived) {
        arrived = true;
        this.arcSnap(o, gy, back);
      }
      const ta = age - travel;
      const tm = ta + travel + t0;
      while (stroke + 1 < strokes.length && tm >= strokes[stroke + 1][0]) {
        stroke++;
        route.seedB = (route.seedB * 1664525 + 1013904223) >>> 0;
        this.forkRoute(a, o, gy, s, route);
        B.shape(h, pts, N, TAPER_FORK);
      }
      let pulse = Math.exp(-ta / 0.04);
      for (let i = 1; i <= stroke; i++) pulse = Math.max(pulse, 0.6 * strokes[i][1] * Math.exp(-(tm - strokes[i][0]) / 0.03));
      const fade = Math.max(0, 1 - ta / 0.42);
      const flick = 0.75 + 0.25 * r.next();
      B.set(h, pulse * flick, (0.25 * fade + pulse * 0.8) * flick);
      if (k >= 1) B.release(h);
    });
  }

  private arcSnap(o: V3, gy: number, back: V3): void {
    const r = this.rand;
    const go = this.groundAt(o.x, o.z, o.y);
    const fy = go > -1e3 ? go : gy;
    const front = this.toCam(o, 0.25, v3());
    this.glowAt(front, '#ffffff', [0.3, 0.8], 0.05, 1, { cell: 'core', front: true });
    this.glowAt(this.toCam(o, -0.5, this.t3), ARC_GLOW, [0.9, 2.0], 0.25, 0.45);
    const lp = this.t3.copy(o).addScaledVector(back, -0.4);
    lp.y += 1.0;
    this.flash(lp, '#dcd0ff', 3, 2.6, 0.12);
    this.shower(front, this.n(14, 5), { dir: this.t4.copy(back).add(UP).normalize(), spread: 1.1, speed: [2, 7], life: [0.2, 0.5], heat: [1.15, 1.3], cool: 1.2, width: [1.1, 1.7], tail: 0.03, drag: 1.2, bounce: 0.4, ground: fy, cold: true, tint: ARC_SPARK });
    const feet = this.t3.set(o.x, fy, o.z);
    this.decal({ p: feet, mode: 'glow', cell: MISC.glow, size: 1.6, color: ARC_GLOW, intensity: 2.2, fadeIn: 0.01, hold: 0.04, fade: 0.4 });
    this.decal({ p: feet, mode: 'mark', cell: MISC.scorch, size: 0.7, rot: r.range(0, 6.28), alpha: 0.6, fadeIn: 0.05, hold: 2.5, fade: 2 });
    this.footVapour(v3(o.x, fy, o.z), fy, 0.8, this.n(5, 2), this.lightAt(feet, this.c0.clone()));
    this.crawl(o, 0.3, -Math.min(0.5, o.y - fy - 0.05), 0.3, 2, 0.4, { floorY: fy, len: [0.15, 0.4], width: 0.09, core: 0.0065, nearer: 0.5, reflect: 0.3 });
  }

  private crawl(
    c: V3,
    R: number,
    h0: number,
    h1: number,
    count: number,
    dur: number,
    o: { floorY: number; delay?: number; level?: number; build?: boolean; sphere?: boolean; reach?: boolean; len: [number, number]; width: number; core: number; nearer?: number; reflect?: number; jump?: [number, number] },
  ): void {
    const r = this.rand;
    const C = c.clone();
    const back = v3();
    const right = v3();
    this.viewAxes(C, back, right);
    const hs: number[] = [];
    const nextAt = new Float32Array(count);
    const lv = new Float32Array(count);
    const level = o.level ?? 1;
    const [j0, j1] = o.jump ?? [0.035, 0.075];
    const A = v3();
    const Bp = v3();
    const nrm = v3();
    const route: BoltPathOpts = { rough: 0.3, grow: 1.15, side: o.sphere ? right : nrm, sideW: o.sphere ? 1 : 0.6, depthW: 1, seedA: 1, seedB: 1 };
    const jumpOne = (h: number): void => {
      route.seedA = (r.next() * 4294967296) >>> 0;
      route.seedB = (r.next() * 4294967296) >>> 0;
      const len = r.range(o.len[0], o.len[1]);
      const th = r.range(-1.25, 1.25);
      let n: number;
      if (o.sphere) {
        const el = r.range(-1.1, 1.1);
        nrm.copy(back).multiplyScalar(Math.cos(th) * Math.cos(el)).addScaledVector(right, Math.sin(th) * Math.cos(el));
        nrm.y = Math.sin(el);
        A.copy(C).addScaledVector(nrm, R);
        if (o.reach) {
          Bp.copy(nrm).add(this.t1.set(r.range(-0.5, 0.5), r.range(-0.5, 0.5), r.range(-0.5, 0.5))).normalize();
          Bp.multiplyScalar(R + len).add(C);
        } else {
          const th2 = th + ((r.next() * 2 - 1) * len) / R;
          const el2 = el + ((r.next() * 2 - 1) * len) / R;
          this.t1.copy(back).multiplyScalar(Math.cos(th2) * Math.cos(el2)).addScaledVector(right, Math.sin(th2) * Math.cos(el2));
          this.t1.y = Math.sin(el2);
          Bp.copy(C).addScaledVector(this.t1, R);
        }
        n = boltPath(this.boltB, A, Bp, o.reach ? 4 : 3, route);
        if (!o.reach) this.bulge(C, R, len, n, false);
      } else {
        const hh = r.range(h0, h1);
        nrm.copy(back).multiplyScalar(Math.cos(th)).addScaledVector(right, Math.sin(th));
        A.copy(C).addScaledVector(nrm, R);
        A.y += hh;
        const th2 = th + ((r.next() * 2 - 1) * len) / R;
        const hh2 = Math.max(h0 - 0.05, Math.min(h1 + 0.05, hh + (r.next() * 2 - 1) * len * 0.8));
        Bp.copy(C).addScaledVector(this.t1.copy(back).multiplyScalar(Math.cos(th2)).addScaledVector(right, Math.sin(th2)), R);
        Bp.y += hh2;
        n = boltPath(this.boltB, A, Bp, len > 0.3 ? 4 : 3, route);
        this.bulge(C, R, len, n, true);
      }
      this.bolts.shape(h, this.boltB, n, o.reach ? TAPER_REACH : TAPER_CRAWL);
    };
    this.run(
      dur,
      (k, _dt, age) => {
        if (hs.length === 0) {
          for (let i = 0; i < count; i++) {
            const h = this.bolts.take();
            this.bolts.setup(h, o.width, o.core, o.floorY, o.reflect ?? 0.3, o.nearer ?? 0);
            hs.push(h);
            nextAt[i] = r.range(0, j0);
          }
        }
        const env = o.build ? 0.3 + 0.7 * k : k < 0.55 ? 1 : Math.max(0, 1 - (k - 0.55) / 0.45);
        for (let i = 0; i < count; i++) {
          if (age >= nextAt[i]) {
            jumpOne(hs[i]);
            nextAt[i] = age + r.range(j0, j1);
            lv[i] = r.next() < 0.2 ? 0 : r.range(0.4, 1);
          }
          const f = lv[i] * env * level * (0.65 + 0.35 * r.next());
          this.bolts.set(hs[i], f, f * 0.85);
        }
        if (k >= 1) for (const h of hs) this.bolts.release(h);
      },
      o.delay ?? 0,
    );
  }

  private bulge(C: V3, R: number, len: number, n: number, cylinder: boolean): void {
    const P = this.boltB;
    for (let j = 0; j < n; j++) {
      const u = j / (n - 1);
      const want = R + len * 0.28 * Math.sin(Math.PI * u);
      const dx = P[j * 3] - C.x;
      const dy = cylinder ? 0 : P[j * 3 + 1] - C.y;
      const dz = P[j * 3 + 2] - C.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < want && d > 1e-4) {
        const f = want / d;
        P[j * 3] = C.x + dx * f;
        if (!cylinder) P[j * 3 + 1] = C.y + dy * f;
        P[j * 3 + 2] = C.z + dz * f;
      }
    }
  }

  impact(at: V3, o: { color?: string[]; n?: number; heavy?: boolean; size?: number; dir?: V3; cold?: boolean } = {}): FxTiming {
    const s = o.size ?? 1;
    const heavy = !!o.heavy;
    const gy = this.groundUnder(at);
    const cold = !!o.cold;
    this.glowAt(at, cold ? '#f0f8ff' : '#fff6e6', [0.2 * s, (heavy ? 1.3 : 0.8) * s], heavy ? 0.14 : 0.09, 1, { cell: 'core', sizeEase: 3, front: true });
    this.glowAt(at, cold ? '#a8d4ff' : '#ffc890', (heavy ? 2.0 : 1.2) * s, heavy ? 0.2 : 0.13, 0.6);
    const away = o.dir ? this.t4.copy(o.dir).normalize() : this.toCam(at, 1, this.t4).sub(at).setY(0).normalize();
    const d = this.t5.copy(away).multiplyScalar(0.6).add(UP).normalize();
    this.shower(at, this.n(o.n ?? (heavy ? 26 : 14), 4), {
      dir: d,
      spread: 0.9,
      speed: heavy ? [3, 10] : [2.5, 7],
      life: heavy ? [0.5, 1.3] : [0.35, 0.85],
      heat: [1.1, 1.3],
      cool: 1.2,
      width: [1.2, 1.8],
      tail: 0.03,
      drag: 1,
      bounce: 0.4,
      ground: gy,
      tint: o.color,
      chunks: heavy ? this.n(4, 2) : 1,
      cold,
    });
    this.flash(at, cold ? '#cfe8ff' : '#ffc890', heavy ? 3 : 1.2, heavy ? 4.5 : 3, heavy ? 0.22 : 0.12, heavy);
    this.kick(heavy ? 0.4 : 0.15, at);
    if (heavy) this.hazeShape({ p: at, kind: 'ring', size: 3 * s, life: 0.3, strength: 0.6, ringWidth: 0.12 });
    return { hit: 0, end: heavy ? 1.5 : 1.0 };
  }

  breakBurst(at: V3, ground: V3, size = 1): FxTiming {
    const s = size;
    const L = this.lightAt(at);
    const gy = this.groundUnder(ground.clone().setY(ground.y + 0.2));
    this.glowAt(at, '#ffd29a', 2.4 * s, 0.32, 0.85);
    this.glowAt(at, '#fff4e0', [0.3, 1.2 * s], 0.12, 1, { cell: 'core', front: true });
    this.shower(at, this.n(34, 10), { spread: 1.0, speed: [3, 9], life: [0.6, 1.5], heat: [1.0, 1.25], cool: 0.9, width: [1.3, 1.9], tail: 0.03, bounce: 0.45, ground: gy, tint: ['#fff4dc', '#ffd29a', '#ffb45a'], chunks: this.n(5, 2) });
    if (gy > -1e3) {
      this.decal({ p: this.t0.set(ground.x, gy, ground.z), mode: 'glow', cell: MISC.dust_ring, size0: 0.4 * s, size: 2.6 * s, grow: 0.5, color: '#ffb45a', intensity: 1.8, fadeIn: 0.02, fade: 0.6 });
      this.dustRing(this.t1.set(ground.x, gy, ground.z), 1.8 * s, L, { n: 8, alpha: 0.5, puff: 0.5 * s });
    }
    this.flash(at, '#ffc070', 3.5, 5, 0.35);
    this.kick(0.35, at);
    return { hit: 0, end: 1.8 };
  }

  ram(at: V3, feet: V3): FxTiming {
    const r = this.rand;
    const L = this.lightAt(at);
    this.impact(at, { heavy: true, n: 24 });
    const gy = this.groundUnder(feet.clone().setY(feet.y + 0.2));
    if (gy > -1e3) {
      const f = this.t3.set(feet.x, gy, feet.z);
      this.dustRing(f, 2.0, L, { n: 12, alpha: 0.6, puff: 0.6 });
      for (let i = 0, n = this.n(10, 3); i < n; i++) this.bit('chip', { p: f, v: r.cone(UP, 1.3, this.t1).multiplyScalar(r.range(2, 5)), spin: 15, scale: r.range(0.025, 0.05), life: r.range(1.2, 2), color: r.pick(STEEL), bounce: 0.35, ground: gy });
      this.hazeShape({ p: f, kind: 'ring', size: 5, life: 0.45, strength: 0.6, flat: true });
    }
    this.kick(0.55, at);
    return { hit: 0, end: 2 };
  }

  burner(from: V3, to: V3): FxTiming {
    const r = this.rand;
    const a = from.clone();
    const b = to.clone();
    const dir = b.clone().sub(a);
    const dist = Math.max(0.5, dir.length());
    dir.normalize();
    const drag = 0.9;
    const v0 = Math.max(6, dist * 2.6);
    const reach = Math.min(0.99, (dist * drag) / v0);
    const hit = -Math.log(1 - reach) / drag;
    const dur = 0.95;
    const L = this.lightAt(b);
    const gy = this.groundUnder(b);
    const mid = a.clone().lerp(b, 0.5);
    this.flash(mid, '#ff9a48', 4, 6, dur + 0.4);
    this.after(hit, () => {
      this.flash(b, '#ffb060', 3, 4, 0.6, false);
      this.kick(0.2, b);
    });
    this.over(dur, this.n(90, 30), (i) => {
      const p = this.t0.copy(a).addScaledVector(dir, 0.08);
      const v = r.cone(dir, 0.07, this.t1).multiplyScalar(v0 * r.range(0.9, 1.08));
      this.sprite('fireLoop', {
        p,
        v,
        life: r.range(0.5, 0.62),
        size: [0.14, 0.95],
        sizeEase: 1.4,
        tint: '#ffd9a0',
        tintEnd: '#ff4a14',
        alpha: 0.85,
        alphaEase: 0.7,
        emissive: 0.6,
        stretch: 0.025,
        spin: r.range(-3, 3),
        drag,
        grav: -1.6,
      });
      if (i % 3 === 0) this.glowAt(p, '#fff0d0', 0.32, 0.06, 0.9, { cell: 'core', front: true });
      if (i % 3 === 1)
        this.spark({ p, v: r.cone(dir, 0.25, this.t2).multiplyScalar(v0 * r.range(0.5, 0.9)), life: r.range(0.5, 1.0), heat: 1.05, cool: 0.8, width: 1.4, tail: 0.03, drag: 0.8, grav: 2.5, bounce: 0.35, ground: gy });
    });
    this.over(
      dur,
      this.n(12, 4),
      () => {
        const p = this.t0.copy(a).addScaledVector(dir, dist * r.range(0.75, 1.0));
        p.y += 0.3;
        this.sprite('smoke', { p, v: this.t1.copy(dir).multiplyScalar(0.8).add(this.t2.set(0, 0.8, 0)), life: r.range(1.4, 1.9), size: [0.5, 1.8], sizeEase: 1.6, overLife: 0.6, rot: r.range(-0.3, 0.3), drag: 0.6, grav: -0.2, lit: 1, light: L, tint: '#5e5a56', alpha: 0.5, fadeIn: 0.2, fadeOut: 0.5, ground: gy, soft: 0.4 });
      },
      hit,
    );
    if (this.hazeOn)
      this.over(dur, 8, () => {
        this.hazeShape({ p: this.t0.copy(a).addScaledVector(dir, 0.4), kind: 'puff', size: 0.9, life: 0.55, strength: 0.75, v: this.t1.copy(dir).multiplyScalar(v0 * 0.55), grow: [0.6, 2.0], flow: 1.4 });
      });
    return { hit, end: dur + 2 };
  }

  vent(from: V3, to: V3): FxTiming {
    const r = this.rand;
    const a = from.clone();
    const b = to.clone();
    const dir = b.clone().sub(a);
    const dist = Math.max(0.5, dir.length());
    dir.normalize();
    const drag = 2.0;
    const v0 = Math.max(6, dist * drag * 1.35);
    const reach = Math.min(0.99, (dist * drag) / v0);
    const hit = -Math.log(1 - reach) / drag;
    const dur = 0.75;
    const L = this.lightAt(a.clone().lerp(b, 0.5));
    const Lw = L.clone();
    Lw.r = Math.max(Lw.r, 0.27);
    Lw.g = Math.max(Lw.g, 0.28);
    Lw.b = Math.max(Lw.b, 0.3);
    const gy = this.groundUnder(b);
    this.over(dur, this.n(100, 30), (i) => {
      const p = this.t0.copy(a);
      r.dir(this.t2);
      p.addScaledVector(this.t2, 0.12);
      const core = i % 3 === 0;
      const v = r.cone(dir, core ? 0.05 : 0.13, this.t1).multiplyScalar(v0 * r.range(0.9, 1.1));
      this.sprite(core || i % 2 ? 'wisp' : 'cloud', {
        p,
        v,
        life: r.range(0.7, 1.0),
        size: core ? [0.3, 1.2] : [0.4, 2.2],
        sizeEase: 1.5,
        stretch: core ? 0.06 : 0.035,
        drag,
        grav: -0.4,
        lit: 1,
        light: Lw,
        add: core ? 0.35 : 0.1,
        tint: core ? '#ffffff' : '#f4f6f8',
        alpha: core ? 0.7 : 0.58,
        fadeIn: 0.03,
        fadeOut: 0.55,
        fps: 22,
        ground: gy,
        soft: 0.4,
        steam: true,
      });
    });
    if (this.hazeOn) this.over(dur, 8, () => this.hazeShape({ p: a, kind: 'puff', size: 1.0, life: 0.6, strength: 0.8, v: this.t1.copy(dir).multiplyScalar(v0 * 0.5), grow: [0.7, 2.4], flow: 1.4 }));
    this.after(hit, () => {
      const side = v3(-dir.z, 0, dir.x);
      for (let i = 0, n = this.n(14, 4); i < n; i++) {
        const a2 = r.range(0, Math.PI * 2);
        const v = this.t1.copy(side).multiplyScalar(Math.cos(a2) * r.range(1.6, 3.2)).addScaledVector(dir, Math.abs(Math.sin(a2)) * r.range(1.0, 2.6));
        v.y = r.range(-0.3, 0.25);
        const q = this.t0.copy(b).addScaledVector(dir, -0.25);
        q.y -= r.range(0.3, 0.7);
        this.sprite('cloud', { p: q, v, life: r.range(1.0, 1.4), size: [0.9, 2.2], aspect: 0.65, sizeEase: 2, spin: r.range(-1.5, 1.5), drag: 2.2, lit: 1, light: Lw, tint: '#f2f2f0', alpha: 0.5, fadeOut: 0.6, ground: gy, soft: 0.5, steam: true });
      }
      this.glowAt(b, '#ffffff', [0.4, 1.4], 0.12, 0.6, { cell: 'core' });
      if (this.hazeOn) this.hazeShape({ p: b, kind: 'puff', size: 1.6, life: 0.5, strength: 0.6, grow: [0.6, 1.6] });
      for (let i = 0, n = this.n(4, 2); i < n; i++) this.sprite('wisp', { p: this.t0.copy(b).add(this.t1.set(r.range(-0.4, 0.4), -0.4, r.range(-0.3, 0.3))), v: this.t1.set(0, 0.35, 0), life: r.range(1.4, 2.0), size: [0.6, 1.3], lit: 1, light: Lw, tint: '#f2f0ec', alpha: 0.3, fadeIn: 0.2, fadeOut: 0.5, ground: gy, soft: 0.4, steam: true });
    });
    return { hit, end: dur + 2.2 };
  }

  grasp(at: V3, side: V3): FxTiming {
    const p = at.clone();
    const sd = side.clone().normalize();
    for (const sg of [-1, 1]) {
      const a = p.clone().addScaledVector(sd, sg * 1.0);
      a.y += 0.3;
      this.ribbon({ path: (u, out) => out.lerpVectors(a, p, u), style: 'slash', color: '#cfe6ff', intensity: 1.7, width: 0.06, travel: 0.14, tail: 0.8, fade: 0.2, core: 1 });
    }
    this.after(0.14, () => {
      this.impact(p, { color: ['#eef8ff', '#cfe6ff', '#bfe4ff'], n: 16 });
      this.glowAt(p, '#bfe4ff', 1.6, 0.25, 0.7);
      this.kick(0.3, p);
    });
    return { hit: 0.14, end: 1.0 };
  }

  chargeIn(at: V3, radius: number): FxTiming {
    const r = this.rand;
    const c = at.clone();
    const dur = 1.5;
    const second = this.time - this.lastCharge < 30;
    this.lastCharge = this.time;
    const lv = second ? 1.35 : 1;
    const front = this.toCam(c, radius * 0.5 + 0.15, v3());
    const gy = this.groundUnder(c);
    const srcs: V3[] = [];
    if (this.host.light) {
      const smp = { ambient: new THREE.Color(), lamps: [] as { p: V3; color: THREE.Color; radius: number }[] };
      this.host.light(c, smp);
      for (const l of smp.lamps) srcs.push(l.p.clone());
    }
    for (let i = srcs.length; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + r.range(-0.4, 0.4);
      srcs.push(c.clone().add(v3(Math.cos(a) * radius * 4, r.range(0.5, 2.5), Math.sin(a) * radius * 4)));
    }
    this.over(dur * 0.9, this.n(Math.round(80 * lv), 24), (_i, k) => {
      const src = srcs[Math.floor(r.next() * srcs.length)];
      const p = this.t0.copy(src).addScaledVector(r.dir(this.t1), 1.2);
      const life = r.range(0.9, 1.3) * (1 - 0.3 * k);
      const v = this.t2.copy(c).sub(p).multiplyScalar(1 / life);
      this.spark({ p, v, life, heat: r.range(1.0, 1.25), cool: -0.2, width: r.range(2.6, 3.8), tail: 0, maxTail: 0, drag: 0, grav: 0, fadeIn: 0.2, flicker: 0.3, cold: true });
    });
    const cr = v3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const cu = v3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const cf = this.toCam(c, radius * 0.3, v3());
    this.over(dur * 0.85, this.n(Math.round(22 * lv), 8), () => {
      const a = r.range(0, Math.PI * 2);
      const R = radius * r.range(1.1, 1.7);
      const p = this.t0.copy(cf).addScaledVector(cr, Math.cos(a) * R).addScaledVector(cu, Math.sin(a) * R * 0.8);
      const life = r.range(0.8, 1.1);
      const v = this.t1.copy(cf).sub(p).multiplyScalar(0.85 / life);
      this.sprite('wisp', { p, v, life, size: [radius * 0.75, radius * 0.12], rot: Math.atan2(Math.sin(a), Math.cos(a)), lit: 0.6, light: this.lightAt(c), tint: '#d8e8f8', alpha: 0.38, fadeIn: 0.3, fadeOut: 0.3, fps: 18, steam: true });
    });
    if (this.hazeOn) this.over(dur, 6, () => this.hazeShape({ p: c, kind: 'puff', size: radius * 2.2 * lv, life: 0.45, strength: 0.45 * lv, flow: 2.2, grow: [0.7, 1.1] }));
    this.glowAt(front, '#9fd0ff', [0.6, 3.6 * lv], dur + 0.15, 0.95, { fadeIn: dur * 0.5, fadeOut: 0.15, sizeEase: 1, front: true });
    this.glowAt(front, '#ffffff', [0.2, 1.3 * lv], dur + 0.1, 1, { cell: 'core', fadeIn: dur * 0.6, fadeOut: 0.12, sizeEase: 1, front: true });
    this.after(dur * 0.35, () => this.flash(c, '#bfe4ff', 1.6 * lv, radius * 2.5, 0.5, false));
    this.after(dur * 0.7, () => this.flash(c, '#bfe4ff', 3 * lv, radius * 2.8, 0.5, false));
    this.after(dur, () => {
      this.flash(c, '#dff0ff', 5 * lv, radius * 3.4, 0.5);
      this.glowAt(front, '#f4faff', [0.6, 2.6 * lv], 0.22, 1, { cell: 'core', sizeEase: 3, front: true });
      this.shower(front, this.n(10, 4), { dir: UP, spread: 1.3, speed: [1.5, 4], life: [0.4, 0.9], heat: [1.1, 1.3], width: [1.2, 1.7], ground: gy, cold: true });
      if (this.hazeOn) this.hazeShape({ p: c, kind: 'ring', size: radius * 5, life: 0.4, strength: 0.6, ringWidth: 0.1 });
    });
    return { hit: dur, end: dur + 0.4 };
  }

  blast(from: V3, to: V3, toFeet: V3): FxTiming {
    const r = this.rand;
    const a = from.clone();
    const b = to.clone();
    const travel = 0.1;
    const s = 1.6;
    const L = this.lightAt(b);
    const gy = this.groundUnder(toFeet.clone().setY(toFeet.y + 0.2));
    this.glowAt(a, '#ffffff', [0.4, 2.6], 0.12, 1, { cell: 'core', sizeEase: 3, front: true });
    this.glowAt(a, '#9fd0ff', 4, 0.45, 0.8);
    this.flash(a, '#cfe8ff', 6, 8, 0.5, false);
    const path = (u: number, out: V3): V3 => out.lerpVectors(a, b, u);
    this.ribbon({ path, style: 'beam', color: '#9fd0ff', intensity: 1.7, width: 0.42, travel, tail: 1, hold: 0.35, fade: 0.45, core: 0.8, flow: 2.2 });
    this.ribbon({ path, style: 'beam', color: '#4a90ff', intensity: 1.0, width: 1.0, travel, tail: 1, hold: 0.3, fade: 0.5, core: 0.2, alpha: 0.45, flow: 1.4 });
    this.run(travel + 0.3, (k) => {
      const u = Math.min(1, k * ((travel + 0.3) / travel));
      const h = path(u, this.t0);
      if (u < 1) this.glowAt(h, '#ffffff', 0.9, 0.05, 1, { cell: 'core', front: true });
      const q = path(r.next() * u, this.t1);
      this.sprite('fireLoop', { p: q, v: r.dir(this.t2).multiplyScalar(0.8), life: 0.25, size: [0.7, 0.3], recolor: 1, tint: '#bfe4ff', alpha: 0.7, emissive: 0.8, spin: r.range(-3, 3) });
    });
    if (this.hazeOn) for (let i = 1; i <= 4; i++) this.hazeShape({ p: path(i / 5, this.t0), kind: 'puff', size: 1.4, life: 0.6, strength: 0.7, flow: 2, grow: [0.6, 1.4] });
    this.after(travel, () => {
      const ss = Math.sqrt(s);
      const back = this.toCam(b, -0.7, v3());
      this.flash(b, '#cfe8ff', 8, 10, 0.6);
      this.kick(1, b);
      this.glowAt(b, '#ffffff', [1, 4.2], 0.07, 1, { cell: 'core', sizeEase: 3, front: true, fadeOut: 0.6 });
      this.glowAt(back, '#8fc8ff', [2.5, 6.5], 0.45, 0.55, { fadeOut: 0.8 });
      this.sprite('big', {
        p: this.t0.copy(back).add(this.t1.set(0, 0.3, 0)),
        v: this.t1.set(0, 0.5, 0),
        life: 1.8,
        size: [2.4, 5.0],
        sizeEase: 2.4,
        overLife: 0.8,
        rot: r.range(-0.15, 0.15),
        grav: -0.35,
        drag: 0.4,
        recolor: 1,
        tint: '#a8d4ff',
        lit: 1,
        light: L,
        emissive: 0.75,
        alpha: 0.85,
        fadeOut: 0.35,
        ground: gy,
        soft: 0.5,
        shimmer: 0.012,
        steam: true,
        smoke: 0.5,
        smokeFade: [0.12, 0.6],
        smokeLinger: 0.1,
      });
      this.after(0.06, () =>
        this.sprite('fire', {
          p: this.t0.copy(back).add(this.t1.set(r.range(-0.3, 0.3), -0.2, 0)),
          v: this.t1.set(0, 0.4, 0),
          life: 1.3,
          size: [1.4, 2.8],
          sizeEase: 2.2,
          overLife: 0.85,
          rot: r.range(-0.3, 0.3),
          drag: 1,
          recolor: 0.9,
          tint: '#bfe0ff',
          lit: 1,
          light: L,
          emissive: 0.8,
          alpha: 0.85,
          fadeOut: 0.3,
          ground: gy,
          soft: 0.4,
          steam: true,
          smoke: 0.5,
          smokeFade: [0.1, 0.5],
          smokeLinger: 0.1,
        }),
      );
      for (let i = 0, n = this.n(10, 4); i < n; i++) {
        const d = r.cone(UP, 1.2, this.t2);
        this.sprite('fireLoop', { p: this.t0.copy(back).addScaledVector(d, 0.4), v: this.t1.copy(d).multiplyScalar(r.range(4, 7.5)), life: r.range(0.35, 0.55), size: [0.9, 1.6], sizeEase: 2, drag: 3, grav: -1, recolor: 1, tint: '#9fd0ff', alpha: 0.55, alphaEase: 0.6, emissive: 0.6, spin: r.range(-2, 2) });
      }
      const away = this.toCam(b, 1, this.t5).sub(b).setY(0).normalize().multiplyScalar(0.5).add(UP).normalize();
      this.shower(b, this.n(40, 12), { dir: away, spread: 1.0, speed: [4 * ss, 14 * ss], life: [0.6, 1.6], heat: [1.2, 1.3], cool: 0.6, width: [1.3, 2.1], tail: 0.035, drag: 0.6, bounce: 0.45, ground: gy, jitter: 0.4, chunks: this.n(6, 2), cold: true });
      this.shower(b, this.n(30, 10), { dir: UP, spread: 0.9, speed: [3 * ss, 10 * ss], life: [1.0, 2.2], heat: [1.0, 1.25], cool: 0.5, width: [1.3, 2.0], tail: 0.035, drag: 0.6, bounce: 0.45, ground: gy, jitter: 0.4, cold: true });
      this.after(0.15, () => this.embers(this.t3.copy(b).add(this.t4.set(0, 0.4, 0)), this.n(20, 6), 1.2, gy, { cold: true }));
      for (let i = 0, n = this.n(6, 2); i < n; i++)
        this.bit('chip', { p: b, v: r.cone(UP, 1.2, this.t1).multiplyScalar(r.range(3, 8)), spin: r.range(8, 18), scale: r.range(0.03, 0.06), life: r.range(1.6, 2.6), color: '#9aa4b0', heat: 0, bounce: 0.35, ground: gy });
      this.shock(b, gy, 13, { column: 0 });
      this.smokeLinger(back, this.n(4, 2), s, L, gy, { delay: 0.4, life: 2.6, steam: true, alpha: 0.3 });
      if (gy > -1e3) {
        const f = this.t3.set(toFeet.x, gy, toFeet.z);
        this.dustRing(f, 5.5, L, { n: 14, puff: 1.1 });
        const rot = r.range(0, 6.28);
        this.decal({ p: f, mode: 'mark', cell: MISC.scorch, size: 4.6, rot: r.range(0, 6.28), alpha: 0.95, fadeIn: 0.2, hold: 6, fade: 3 });
        this.decal({ p: f, mode: 'mark', cell: MISC.crack, size: 3.8, rot, color: '#ffffff', alpha: 0.9, fadeIn: 0.05, hold: 6, fade: 3 });
        this.decal({ p: f, mode: 'glow', cell: MISC.crack, size: 3.8, rot, color: '#8fc8ff', intensity: 2.4, fadeIn: 0.03, hold: 0.5, fade: 2.2, fadeEase: 1.5 });
        this.decal({ p: f, mode: 'glow', cell: MISC.embers, size: 3.0, rot: r.range(0, 6.28), color: '#9fd0ff', intensity: 1.5, fadeIn: 0.05, hold: 0.35, fade: 1.6, fadeEase: 1.6 });
        this.after(0.25, () => this.flash(this.t0.set(b.x, gy + 0.6, b.z), '#cfe8ff', 1.5, 6, 0.8));
        const fx0 = f.x;
        const fz0 = f.z;
        this.over(
          0.8,
          this.n(10, 4),
          () => {
            const a2 = r.range(0, Math.PI * 2);
            const q = this.t0.set(fx0 + Math.cos(a2) * 0.6, gy + 0.25, fz0 + Math.sin(a2) * 0.6);
            this.sprite('cloud', { p: q, v: this.t1.set(Math.cos(a2) * r.range(1.2, 2.2), r.range(0.2, 0.6), Math.sin(a2) * r.range(1.2, 2.2)), life: r.range(1.4, 2.0), size: [0.8, 2.4], aspect: 0.6, sizeEase: 1.6, drag: 1.2, lit: 1, light: L, tint: '#e4edf6', alpha: 0.28, alphaEase: 0.6, fadeIn: 0.2, fadeOut: 0.5, fps: 14, ground: gy, soft: 0.4, minY: 0.2, steam: true });
          },
          0.3,
        );
      }
    });
    return { hit: travel, end: travel + 5.6 };
  }

  wake(chest: V3, feet: V3, height: number): FxTiming {
    const r = this.rand;
    const c = chest.clone();
    const f = feet.clone();
    const L = this.lightAt(c);
    const gy = this.groundUnder(f.clone().setY(f.y + 0.2));
    const k = Math.max(1, height / 3);
    const R = 0.3 * height;
    const right = v3(1, 0, 0).applyQuaternion(this.camera.quaternion).setY(0).normalize();
    const toward = this.toCam(c, 1, v3()).sub(c).setY(0).normalize();
    const front = this.toCam(c, R * 0.8, v3());
    this.glowAt(front, '#ffffff', [0.3, 2.4 * k], 0.25, 1, { cell: 'core', sizeEase: 3, front: true });
    this.glowAt(front, '#8fc8ff', [1.0, 6 * k], 0.9, 0.8, { sizeEase: 2.5, fadeOut: 0.8, front: true });
    this.glowAt(front, '#bfe4ff', [0.5, 2.2 * k], 1.6, 0.6, { fadeIn: 0.4, sizeEase: 1, front: true });
    this.flash(c, '#cfe8ff', 6, 9 * k, 1.0);
    this.kick(0.35, c);
    this.shock(c, gy, 8 * k, { strength: 0.6 });
    this.shower(front, this.n(16, 5), { spread: 1.2, speed: [2, 6], life: [0.5, 1.1], heat: [1.1, 1.3], width: [1.2, 1.7], ground: gy, chunks: 2, cold: true });
    if (gy > -1e3) {
      this.decal({ p: this.t0.set(f.x, gy, f.z), mode: 'glow', cell: MISC.dust_ring, size0: 1.0 * k, size: 7 * k, grow: 0.6, growEase: 2.2, color: '#9fd0ff', intensity: 1.5, fadeIn: 0.02, fade: 0.8 });
      const n = this.n(20, 6);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r.range(-0.15, 0.15);
        const p = this.t0.set(f.x + Math.cos(a) * R, gy + 0.2 * k, f.z + Math.sin(a) * R);
        const sp = r.range(4.5, 7) * k;
        this.sprite('cloud', { p, v: this.t1.set(Math.cos(a) * sp, r.range(0.05, 0.3), Math.sin(a) * sp), life: r.range(1.1, 1.5), size: [1.0 * k, 2.4 * k], aspect: 0.5, sizeEase: 2, drag: 1.8, lit: 0.7, light: L, tint: '#c8d4e0', alpha: 0.2, alphaEase: 0.5, fadeIn: 0.15, fadeOut: 0.55, fps: 16, ground: gy, soft: 0.6, minY: 0.15 * k, steam: true });
      }
    }
    const vents: [number, number][] = [
      [-1, 0.5],
      [1, 0.5],
      [-1, 1],
      [1, 1],
    ];
    vents.forEach(([sg, up], j) => {
      const d = v3().addScaledVector(right, sg).addScaledVector(toward, 0.35);
      d.y = r.range(0.15, 0.5);
      d.normalize();
      const at = c.clone().addScaledVector(right, sg * R * 0.85).addScaledVector(toward, R * 0.3);
      at.y = f.y + (c.y - f.y) * up;
      this.over(
        0.6,
        this.n(12, 4),
        () => this.sprite('wisp', { p: at, v: r.cone(d, 0.15, this.t1).multiplyScalar(r.range(3.5, 5)), life: r.range(0.7, 1.0), size: [0.15 * k, 0.9 * k], stretch: 0.03, sizeEase: 1.5, drag: 2.5, grav: -0.3, lit: 0.8, light: L, tint: '#dfe7ef', alpha: 0.2, fadeIn: 0.05, fadeOut: 0.5, fps: 18, soft: 0.3, ground: gy, steam: true }),
        0.15 + j * 0.1,
      );
    });
    return { hit: 0, end: 2.4 };
  }

  shutters(chest: V3, height: number, side: V3): FxTiming {
    const r = this.rand;
    const c = chest.clone();
    const sd = side.clone().normalize();
    const k = Math.max(1, height / 3);
    const L = this.lightAt(c);
    const gy = this.groundUnder(c);
    for (const sg of [-1, 1]) {
      const at = c.clone().addScaledVector(sd, sg * 0.9);
      const d = sd.clone().multiplyScalar(sg).add(v3(0, 0.45, 0)).normalize();
      this.over(0.95, this.n(26, 8), (i) =>
        this.sprite(i % 2 ? 'wisp' : 'cloud', { p: at, v: r.cone(d, 0.18, this.t1).multiplyScalar(r.range(4, 6)), life: r.range(0.9, 1.2), size: [0.4 * k, 2.0 * k], sizeEase: 1.5, stretch: 0.02, drag: 1.4, grav: -0.4, lit: 1, light: L, tint: '#eef4fa', alpha: 0.34, fadeIn: 0.04, fadeOut: 0.55, fps: 18, ground: gy, soft: 0.4, steam: true }),
      );
      if (this.hazeOn) this.over(0.95, 5, () => this.hazeShape({ p: at, kind: 'puff', size: 1.0 * k, life: 0.7, strength: 0.6, v: this.t1.copy(d).multiplyScalar(3), grow: [0.7, 2.2], flow: 1.2 }));
    }
    const front = this.toCam(c, 0.35 * height, v3());
    this.glowAt(front, '#9fd0ff', [0.6, 3.2 * k], 1.0, 0.75, { fadeIn: 0.1, front: true });
    this.glowAt(front, '#ffffff', [0.2, 1.0 * k], 0.9, 0.9, { cell: 'core', fadeIn: 0.08, front: true });
    this.flash(c, '#cfe8ff', 4, 7, 1.2);
    this.shower(front, this.n(18, 6), { spread: 1.2, speed: [2, 6], life: [0.5, 1.1], heat: [1.05, 1.3], width: [1.3, 1.8], ground: gy, chunks: 2, cold: true });
    this.kick(0.25, c);
    return { hit: 0, end: 2.4 };
  }

  machineDeath(center: V3, feet: V3, height: number, big = false): FxTiming {
    const r = this.rand;
    const s = big ? 1.8 : 1;
    const glint = big;
    const c = center.clone();
    const f = feet.clone();
    const L = this.lightAt(c);
    const gy0 = this.groundUnder(f.clone().setY(f.y + 0.2));
    const gy = gy0 > -1e3 ? gy0 : f.y;
    const hit = 0.6;
    const near = this.toCam(c, 0.6 * s, v3());
    const hotCol = glint ? '#cfe8ff' : '#ffd8a0';
    this.impact(c, { heavy: true, n: big ? 26 : 18, size: s, cold: glint });
    const pops = big ? 4 : 2;
    for (let i = 1; i <= pops; i++) {
      const at = c.clone().add(v3(r.range(-0.35, 0.35) * s, r.range(-0.2, 0.35) * height * 0.4, r.range(-0.3, 0.3) * s));
      const atF = this.toCam(at, 0.5 * s, v3());
      this.after(i * (hit / (pops + 1)), () => {
        this.glowAt(atF, glint ? '#e8f4ff' : '#ffe0b0', [0.2, 1.0 * s], 0.1, 1, { cell: 'core', front: true });
        this.shower(atF, this.n(12, 4), { spread: 0.9, speed: [2, 6], life: [0.4, 1.0], heat: [1.1, 1.3], width: [1.2, 1.7], ground: gy, bounce: 0.4, chunks: 1, cold: glint });
        this.flash(at, hotCol, 1.5, 3.5, 0.15, false);
        this.sprite('wisp', { p: atF, v: this.t1.set(0, 1.0, 0), life: 1.0, size: [0.3 * s, 1.0 * s], lit: 1, light: L, tint: glint ? '#dfe8f0' : '#8a8680', alpha: 0.35, fadeOut: 0.6, ground: gy, soft: 0.3, steam: glint, smoke: glint ? undefined : 0.8 });
      });
    }
    this.after(hit, () => {
      const ss = Math.sqrt(s);
      this.flash(c, glint ? '#cfe8ff' : '#ffb060', 7 * ss, 8 * s, 0.85);
      this.kick(big ? 0.8 : 0.5, c);
      this.glowAt(near, glint ? '#f4faff' : '#fff4e0', [0.5 * s, 2.6 * s], 0.18, 1, { cell: 'core', sizeEase: 3, front: true });
      this.glowAt(near, glint ? '#8fc8ff' : '#ff9a40', [1.8 * s, 5.5 * s], 0.5, 0.7);
      if (glint) {
        const top = c.clone().add(v3(0, 3.2 * s, 0));
        const col = (u: number, out: V3): V3 => out.lerpVectors(c, top, u);
        this.ribbon({ path: col, style: 'beam', color: '#9fd0ff', intensity: 2.2, width: 0.5 * s, travel: 0.08, tail: 1, hold: 0.12, fade: 0.45, core: 1.3, flow: 3 });
        this.ribbon({ path: col, style: 'beam', color: '#4a90ff', intensity: 0.9, width: 1.1 * s, travel: 0.08, tail: 1, hold: 0.1, fade: 0.5, core: 0.2, alpha: 0.4, flow: 2 });
        this.sprite('big', { p: this.t0.copy(near).add(this.t1.set(0, 0.2 * s, 0)), v: this.t1.set(0, 0.8, 0), life: 1.9, size: [1.6 * s, 3.6 * s], sizeEase: 2.4, overLife: 0.75, rot: r.range(-0.2, 0.2), grav: -0.6, drag: 0.5, recolor: 1, tint: '#cfe8ff', lit: 1, light: L, emissive: 1.8, fadeOut: 0.3, ground: gy, soft: 0.5, steam: true, smoke: 0.55, smokeFade: [0.3, 0.9], smokeLinger: 0.12 });
        for (let i = 0, n = this.n(8, 3); i < n; i++) {
          const d = r.cone(UP, 1.1, this.t2);
          this.sprite('fireLoop', { p: this.t0.copy(c).addScaledVector(d, 0.3 * s), v: this.t1.copy(d).multiplyScalar(r.range(3, 6) * ss), life: r.range(0.4, 0.65), size: [0.8 * s, 1.5 * s], sizeEase: 2, drag: 3, grav: -1, recolor: 1, tint: '#bfe4ff', alpha: 0.75, alphaEase: 0.6, emissive: 0.8, spin: r.range(-2, 2) });
        }
      } else {
        this.sprite('fire', { p: this.t0.copy(near), v: this.t1.set(0, 0.8, 0), life: 1.3, size: [1.6 * s, 3.4 * s], sizeEase: 2.2, overLife: 0.85, rot: r.range(-0.3, 0.3), drag: 1, grav: -0.8, lit: 1, light: L, emissive: 1.4, fadeOut: 0.3, ground: gy, soft: 0.4, smoke: 0.6, smokeFade: [0.25, 0.75], smokeLinger: 0.1 });
        this.after(0.1, () =>
          this.sprite('smoky', { p: this.t0.copy(near).add(this.t1.set(r.range(-0.3, 0.3) * s, 0.3 * s, 0)), v: this.t1.set(0, 0.9, 0), life: 1.8, size: [1.6 * s, 3.4 * s], sizeEase: 2, overLife: 0.8, rot: r.range(-0.2, 0.2), drag: 0.6, grav: -0.6, lit: 1, light: L, emissive: 1.2, fadeOut: 0.3, ground: gy, soft: 0.5, smoke: 0.6, smokeFade: [0.3, 0.9], smokeLinger: 0.12 }),
        );
      }
      for (let i = 0, n = this.n(big ? 12 : 7, 3); i < n; i++) {
        const d = r.cone(UP, 1.3, this.t2);
        this.bit('plate', { p: this.t0.copy(c).addScaledVector(d, 0.2 * s), v: this.t1.copy(d).multiplyScalar(r.range(3, 7) * ss), spin: r.range(6, 16), scale: r.range(0.5, 1.1) * s, life: r.range(2.6, 3.4), color: r.pick(PANEL), heat: glint ? 0 : r.range(0.1, 0.4), cool: 0.5, bounce: 0.3, ground: gy, dissolve: 0.8, drag: 0.2 });
      }
      for (let i = 0, n = this.n(14, 4); i < n; i++) this.bit('chip', { p: c, v: r.cone(UP, 1.3, this.t1).multiplyScalar(r.range(3, 7)), spin: 15, scale: r.range(0.03, 0.06) * s, life: r.range(1.5, 2.5), color: r.pick(STEEL), heat: glint ? 0 : 0.8, cool: 0.5, bounce: 0.35, ground: gy });
      this.shower(near, this.n(40, 12), { dir: UP, spread: 1.0, speed: [3 * ss, 11 * ss], life: [0.9, 2.0], heat: [1.0, 1.3], cool: 0.6, width: [1.2, 2.0], tail: 0.035, drag: 0.6, bounce: 0.45, ground: gy, jitter: 0.3 * s, chunks: this.n(6, 2), cold: glint });
      this.after(0.1, () => this.embers(c, this.n(16, 5), 0.8 * s, gy, { cold: glint }));
      this.smokeLinger(c, this.n(3, 2), s * 0.85, L, gy, { delay: 0.4, steam: glint });
      this.shock(c, gy, 7 * s, { column: glint ? 0 : 2.6 });
      const fl = this.t3.set(f.x, gy, f.z);
      this.dustRing(fl, 2.6 * s, L, { n: 10, puff: 0.6 * s, tint: glint ? '#c8d2dc' : undefined });
      this.decal({ p: fl, mode: 'mark', cell: MISC.scorch, size: 3.0 * s, rot: r.range(0, 6.28), alpha: glint ? 0.7 : 0.9, fadeIn: 0.25, hold: 5, fade: 3 });
      if (glint) {
        this.decal({ p: fl, mode: 'glow', cell: MISC.embers, size: 2.6 * s, rot: r.range(0, 6.28), color: '#9fd0ff', intensity: 1.6, fadeIn: 0.05, hold: 0.3, fade: 1.4, fadeEase: 1.6 });
        this.after(0.2, () => this.flash(this.t0.set(c.x, gy + 0.5, c.z), '#cfe8ff', 2.2, 5 * s, 1.2));
      } else {
        this.decal({ p: fl, mode: 'glow', cell: MISC.embers, size: 2.2 * s, rot: r.range(0, 6.28), color: '#ff7a30', intensity: 1.4, fadeIn: 0.15, hold: 1, fade: 2.6 });
        this.deckFlames(fl, gy, this.n(3, 2), 0.7 * s, 0.6 * s, [2, 3.2], 0.15);
        this.after(0.3, () => this.flash(this.t0.set(c.x, gy + 0.5, c.z), '#ff7a30', 2, 4.5 * s, 2.8));
      }
    });
    return { hit, end: hit + 5 };
  }

  slump(feet: V3): FxTiming {
    const r = this.rand;
    const gy = this.groundUnder(feet.clone().setY(feet.y + 0.2));
    if (gy < -1e3) return { hit: 0, end: 0 };
    const L = this.lightAt(feet);
    const f = this.t3.set(feet.x, gy, feet.z);
    this.dustRing(f, 1.1, L, { n: 6, alpha: 0.45, puff: 0.45, speed: 1.6 });
    for (let i = 0, n = this.n(3, 1); i < n; i++) this.bit('chip', { p: f, v: r.cone(UP, 1.5, this.t1).multiplyScalar(r.range(1, 2.5)), spin: 10, scale: 0.025, life: 1.4, color: '#34302c', bounce: 0.3, ground: gy });
    return { hit: 0, end: 1.9 };
  }

  burnTick(chest: V3): FxTiming {
    const r = this.rand;
    const c = chest.clone();
    const gy = this.groundUnder(c);
    this.flash(c, '#ff8a3d', 1.4, 2.8, 0.45, false);
    for (let i = 0; i < 2; i++) {
      const w = r.range(0.3, 0.42);
      this.sprite('flame', { p: this.t0.copy(c).add(this.t1.set(r.range(-0.15, 0.15), w * 0.6, r.range(-0.1, 0.1))), v: this.t1.set(0, 0.6, 0), life: r.range(0.5, 0.7), size: [w, w * 0.7], rot: 0, emissive: 0.9, fadeIn: 0.06, fadeOut: 0.5, fps: 30 });
    }
    for (let i = 0, n = this.n(6, 2); i < n; i++) this.sprite('fireLoop', { p: this.t0.copy(c).add(this.t1.set(r.range(-0.2, 0.2), r.range(-0.1, 0.2), r.range(-0.1, 0.1))), v: this.t1.set(0, r.range(0.6, 1.2), 0), life: r.range(0.35, 0.5), size: [0.32, 0.08], grav: -2, tint: '#ffc080', tintEnd: '#ff4a14', alpha: 0.85, emissive: 0.5, fadeOut: 0.5 });
    this.embers(c, this.n(4, 2), 0.2, gy, { life: [0.8, 1.4] });
    this.glowAt(c, '#ff8a3d', 0.9, 0.35, 0.6);
    return { hit: 0, end: 1.4 };
  }

  muzzleFlash(at: V3, dir: V3, size = 1): FxTiming {
    const r = this.rand;
    const d = dir.clone().normalize();
    const L = this.lightAt(at);
    const heavy = size > 1.3;
    const k = heavy ? size * 1.25 : size;
    const cell = r.pick([MISC.muzzle_side0, MISC.muzzle_side1, MISC.muzzle_side2]);
    this.sp.glowFront.spawn({ p: at, life: 0.036, size: 0.95 * k * r.range(0.9, 1.1), aspect: r.range(0.5, 0.62), axis: d, pivot: 0.5, frame: cell, fps: 0, add: 1, tint: '#ffe2b0', alpha: 1, fadeOut: 0.5, flip: 'none', emissive: 1.2 });
    this.sp.glowFront.spawn({ p: this.t0.copy(at).addScaledVector(d, 0.05), life: 0.03, size: 0.38 * k, frame: MISC.muzzle_front, fps: 0, add: 1, tint: '#fff4e0', alpha: 1, fadeOut: 0.5, flip: 'uv' });
    this.glowAt(at, '#fff0d0', [0.25 * k, 0.6 * k], 0.04, 1, { cell: 'core', front: true });
    this.glowAt(at, '#ffb050', 2.0 * k, 0.08, 0.6);
    this.flash(at, '#ffc070', (heavy ? 4.5 : 3.0) * size, heavy ? 4.5 : 3.5, 0.07);
    for (let i = 0; i < (heavy ? 2 : 1); i++)
      this.sprite('cloud', { p: this.t0.copy(at).addScaledVector(d, 0.2 + 0.15 * i), v: this.t1.copy(d).multiplyScalar(r.range(0.6, 1.1)).add(this.t2.set(0, r.range(0.25, 0.45), 0)), life: r.range(1.2, 1.7), size: [0.15 * k, 0.8 * k], sizeEase: 1.8, drag: 1.4, sway: 0.15, lit: 0.6, light: L, tint: '#aab3bc', alpha: 0.32, alphaEase: 0.7, fadeIn: 0.04, fadeOut: 0.6, fps: 14, smoke: 1, soft: 0.3 });
    this.sprite('wisp', { p: this.t0.copy(at).addScaledVector(d, 0.3), v: this.t1.copy(d).multiplyScalar(1.6), life: 0.5, size: [0.12 * k, 0.5 * k], drag: 2.5, lit: 0.6, light: L, tint: '#d0d6dc', alpha: 0.25, fadeOut: 0.6, fps: 22, smoke: 1 });
    this.shower(at, this.n(heavy ? 5 : 3, 2), { dir: d, spread: 0.15, speed: [8, 16], life: [0.05, 0.12], heat: [1.15, 1.3], width: [1.2, 1.5], tail: 0.02, drag: 4, grav: 0, bounce: 0, even: true });
    if (heavy && this.hazeOn) this.hazeShape({ p: this.t0.copy(at).addScaledVector(d, 0.2), kind: 'ring', size: 1.6, life: 0.22, strength: 0.7, ringWidth: 0.12 });
    this.kick(heavy ? 0.12 : 0.05, at);
    return { hit: 0, end: 1.7 };
  }

  tracers(from: V3, to: V3, count = 3, spread = 0.09, speed = 70, size = 1): GunTiming {
    const a = from.clone();
    const dir = to.clone().sub(a);
    const dist = Math.max(0.1, dir.length());
    dir.normalize();
    const heavy = size > 1.3;
    const hits: number[] = [];
    for (let i = 0; i < count; i++) {
      const delay = i * spread;
      hits.push(delay + dist / speed);
      this.after(delay, () => {
        const v = this.t1.copy(dir).multiplyScalar(speed);
        const life = dist / speed + 0.05;
        this.spark({ p: a, v, life, stopAt: dist, heat: heavy ? 1.2 : 1.12, cool: 0, width: heavy ? 2.4 : 1.8, tail: heavy ? 0.02 : 0.013, maxTail: heavy ? 1.8 : 1.0, drag: 0, grav: 0, bounce: 0, tint: '#ffe6b8' });
        this.spark({ p: a, v, life, stopAt: dist, heat: 0.95, cool: 0, width: heavy ? 7 : 5, tail: heavy ? 0.02 : 0.013, maxTail: heavy ? 1.8 : 1.0, drag: 0, grav: 0, bounce: 0, tint: '#ffb870', alpha: 0.22 });
      });
    }
    return { hit: hits[0] ?? 0, hits, end: (hits[hits.length - 1] ?? 0) + 0.1 };
  }

  tracer(from: V3, to: V3, travel: number, size = 1): FxTiming {
    const dist = from.distanceTo(to);
    return this.tracers(from, to, 1, 0, dist / Math.max(0.02, travel), size);
  }

  bulletImpact(at: V3, normal: V3, surface: Surface, n?: number): FxTiming {
    const r = this.rand;
    const nn = normal.clone().normalize();
    const gy = this.groundUnder(at);
    const L = this.lightAt(at);
    const spit = this.t4.copy(nn).add(this.t5.set(0, 0.35, 0)).normalize();
    const count = Math.max(2, Math.min(7, Math.round((n ?? 6) * 0.45)));
    if (surface === 'steel') {
      this.glowAt(at, '#f4fbff', [0.12, 0.6], 0.05, 1, { cell: 'core', front: true });
      this.glowAt(at, '#ffe6b0', 1.0, 0.09, 0.55);
      this.spark({ p: at, v: this.t1.copy(spit).multiplyScalar(r.range(18, 26)), life: 0.16, heat: 1.25, cool: 1, width: 1.7, tail: 0.012, maxTail: 0.6, drag: 2, grav: 4, bounce: 0, tint: '#fff4e0' });
      this.shower(at, count, { dir: spit, spread: 0.35, speed: [4, 11], life: [0.15, 0.45], heat: [1.15, 1.3], cool: 1.6, width: [1.2, 1.6], tail: 0.015, drag: 1.5, bounce: 0.4, ground: gy, tint: ['#ffffff', '#eef8ff', '#ffe6b0'], even: true });
      this.flash(at, '#fff0d8', 1.2, 2.4, 0.07, false);
      return { hit: 0, end: 0.7 };
    }
    const puffs = surface === 'deck' ? 2 : 1;
    for (let i = 0; i < puffs; i++)
      this.sprite('wisp', { p: this.t0.copy(at).addScaledVector(nn, 0.06), v: this.t1.copy(spit).multiplyScalar(r.range(0.8, 1.4)).add(this.t2.set(r.range(-0.5, 0.5), 0.15, r.range(-0.5, 0.5))), life: r.range(0.55, 0.8), size: [0.15, surface === 'deck' ? 0.8 : 0.55], aspect: surface === 'deck' ? 0.6 : 1, sizeEase: 2.2, drag: 3, lit: 0.7, light: L, tint: '#a6abb0', alpha: surface === 'deck' ? 0.5 : 0.4, fadeOut: 0.6, fps: 16, ground: gy, soft: 0.2, smoke: 1 });
    this.glowAt(at, '#fff0d8', [0.12, 0.5], 0.07, 1, { cell: 'core', front: true });
    this.glowAt(at, '#ffc890', 0.9, 0.1, 0.65);
    this.shower(at, count, { dir: spit, spread: 0.45, speed: [2.5, 6], life: [0.15, 0.4], heat: [1.0, 1.2], width: [1.1, 1.4], tail: 0.015, drag: 1.2, ground: gy, even: true });
    if (surface === 'deck') {
      for (let i = 0, k = this.n(3, 2); i < k; i++) this.bit('chip', { p: at, v: r.cone(spit, 0.5, this.t1).multiplyScalar(r.range(2.5, 5)), spin: 20, scale: r.range(0.012, 0.025), life: 1, color: '#3a3632', bounce: 0.3, ground: gy });
      if (gy > -1e3 && Math.abs(at.y - gy) < 0.15) this.decal({ p: this.t0.set(at.x, gy, at.z), mode: 'mark', cell: MISC.scorch, size: 0.22, rot: r.range(0, 6.28), alpha: 0.8, fadeIn: 0.02, hold: 3, fade: 2 });
      return { hit: 0, end: 1.1 };
    }
    this.flash(at, '#ffd0a0', 1.0, 2, 0.07, false);
    return { hit: 0, end: 1.0 };
  }

  ricochet(at: V3, dir: V3): FxTiming {
    const d = dir.clone().normalize();
    const gy = this.groundUnder(at);
    this.spark({ p: at, v: this.t1.copy(d).multiplyScalar(30), life: 0.25, heat: 1.25, cool: 0.6, width: 1.8, tail: 0.02, maxTail: 1.2, drag: 1, grav: 3, bounce: 0, tint: '#fff4e0' });
    this.shower(at, 3, { dir: d, spread: 0.3, speed: [4, 9], life: [0.12, 0.35], heat: [1.15, 1.3], width: [1.1, 1.4], tail: 0.015, ground: gy, even: true });
    this.glowAt(at, '#f4fbff', [0.05, 0.3], 0.05, 1, { cell: 'core', front: true });
    return { hit: 0, end: 0.5 };
  }

  glance(at: V3, back: V3 | null, n = 12): FxTiming {
    return this.bulletImpact(at, back ?? UP, 'steel', n);
  }
  roundHit(at: V3, n = 6): FxTiming {
    return this.bulletImpact(at, this.toCam(at, 1, v3()).sub(at).setY(0).normalize(), 'neri', n);
  }

  cases(at: V3, side: V3, n: number): FxTiming {
    const r = this.rand;
    const p = at.clone();
    const sd = side.clone().setY(0).normalize();
    const gy = this.groundUnder(p);
    this.over(Math.max(0.01, (n - 1) * 0.08), n, () => {
      const v = this.t1.copy(sd).multiplyScalar(r.range(1.4, 2.4));
      v.y = r.range(1.6, 2.6);
      v.x += r.range(-0.3, 0.3);
      v.z += r.range(-0.3, 0.3);
      this.bit('case', { p, v, spin: r.range(18, 30), scale: r.range(0.012, 0.015), life: r.range(2.2, 2.8), color: '#d8b25a', bounce: 0.45, ground: gy, drag: 0.1, dissolve: 0.3 });
    });
    return { hit: 0, end: n * 0.08 + 2.8 };
  }

  glow(at: V3, color: string, size: number, life: number, alpha = 1, tex: 'soft' | 'core' = 'core'): void {
    this.glowAt(at, color, size, life, alpha, { cell: tex === 'core' ? 'core' : 'glow' });
  }
  groundRing(at: V3, color: string, r0: number, r1: number, life: number, alpha = 0.9): void {
    const gy = this.groundUnder(this.t0.copy(at).setY(at.y + 0.2));
    if (gy < -1e3) return;
    this.decal({ p: this.t0.set(at.x, gy, at.z), mode: 'glow', cell: MISC.dust_ring, size0: r0 * 2, size: r1 * 2, grow: life * 0.7, color, intensity: 1.6 * alpha, fadeIn: 0.02, fade: life });
  }
  sparks(at: V3, n: number, color: string | string[] = ['#fff1d6', '#ffc070', '#ff9a40'], speed: [number, number] = [3, 7.5], dir: V3 | null = null): void {
    this.shower(at, this.n(n, 2), { dir: dir ?? UP, spread: dir ? 0.8 : 1.4, speed, life: [0.35, 0.9], heat: [1.05, 1.3], width: [1.2, 1.7], ground: this.groundUnder(at), tint: color });
  }
  steam(at: V3, n: number, o: { color?: string; spread?: number; size?: number; dir?: V3; speed?: number; alpha?: number } = {}): void {
    const r = this.rand;
    const L = this.lightAt(at);
    const gy = this.groundUnder(at);
    const size = o.size ?? 1;
    for (let i = 0, k = this.n(n, 1); i < k; i++) {
      const p = this.t0.copy(at);
      r.disc(o.spread ?? 0.4, p);
      const v = o.dir ? r.cone(this.t2.copy(o.dir).normalize(), 0.25, this.t1).multiplyScalar(o.speed ?? 1.5) : this.t1.set(r.range(-0.2, 0.2), o.speed ?? 0.8, r.range(-0.2, 0.2));
      this.sprite('wisp', { p, v, life: r.range(1.2, 1.8), size: [0.4 * size, 1.4 * size], drag: 1, grav: -0.3, lit: 1, light: L, tint: o.color ?? '#f2f0ec', alpha: o.alpha ?? 0.4, fadeIn: 0.1, fadeOut: 0.55, ground: gy, soft: 0.4 });
    }
  }
  dust(at: V3, n: number, size = 1): void {
    const gy = this.groundUnder(this.t0.copy(at).setY(at.y + 0.2));
    if (gy < -1e3) return;
    this.dustRing(this.t3.set(at.x, gy, at.z), 1.1 * size, this.lightAt(at), { n, alpha: 0.5, puff: 0.5 * size, speed: 1.6 * size });
  }
  plates(at: V3, n: number, groundY: number, colors = PANEL): void {
    const r = this.rand;
    for (let i = 0, k = this.n(n, 1); i < k; i++) this.bit('plate', { p: at, v: r.cone(UP, 1.2, this.t1).multiplyScalar(r.range(2.5, 5.5)), spin: r.range(6, 14), scale: r.range(0.7, 1.2), life: r.range(2.5, 3.5), color: r.pick(colors), bounce: 0.3, ground: groundY, dissolve: 0.5 });
  }
}
