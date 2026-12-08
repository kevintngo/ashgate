import * as THREE from 'three';
import type { SheetInfo } from './assets';
import { BAND, type Shared } from './glsl';
import type { VfxHost, VfxLightSample } from './host';
import type { Rand } from './rand';
import { SpriteSystem } from './sprites';

export type VapourKind = 'pool' | 'vent' | 'drift';
export interface VapourDef {
  p: [number, number, number];
  kind: VapourKind;
  size: number;
  rate: number;
  dir: [number, number, number];
}

export const VAPOUR_LIMITS: Record<VapourKind, { rise: number; widen: number }> = {
  pool: { rise: 3, widen: 2 },
  vent: { rise: 3, widen: 2 },
  drift: { rise: 2, widen: 2 },
};

interface Emitter {
  def: VapourDef;
  p: THREE.Vector3;
  dir: THREE.Vector3;
  ground: number;
  light: THREE.Color;
  next: number;
  interval: number;
  life: number;
  visible: boolean;
}

const KINDS: readonly VapourKind[] = ['pool', 'vent', 'drift'];
const CAP: Record<VapourKind, number> = { pool: 72, vent: 40, drift: 48 };

const tmpV = new THREE.Vector3();
const tmpP = new THREE.Vector3();

function falloff(d: number, r: number): number {
  const x = d / r;
  if (x >= 1) return 0;
  const w = 1 - x * x * x * x;
  return (w * w) / (1 + 4 * x * x);
}

export class VapourField {
  readonly group = new THREE.Group();
  private readonly systems: Record<VapourKind, SpriteSystem>;
  private emitters: Emitter[] = [];
  private readonly level: Record<VapourKind, { v: number; to: number; rate: number }> = {
    pool: { v: 1, to: 1, rate: 0 },
    vent: { v: 1, to: 1, rate: 0 },
    drift: { v: 1, to: 1, rate: 0 },
  };
  private lightCursor = 0;
  private lightClock = 0;
  private readonly sample: VfxLightSample = { ambient: new THREE.Color(), lamps: [] };
  private readonly proj = new THREE.Vector3();
  density = 1;
  private time = 0;

  constructor(
    info: SheetInfo,
    map: THREE.Texture,
    shared: Shared,
    private readonly rand: Rand,
    private readonly host: VfxHost,
    private readonly ambientFloor: THREE.Color,
  ) {
    this.group.name = 'vfx:vapour';
    const rnd = (): number => rand.next();
    this.systems = {
      pool: new SpriteSystem('vapour-pool', info, map, CAP.pool, shared, rnd, BAND.vapour),
      vent: new SpriteSystem('vapour-vent', info, map, CAP.vent, shared, rnd, BAND.vapour + 1),
      drift: new SpriteSystem('vapour-drift', info, map, CAP.drift, shared, rnd, BAND.vapour - 1),
    };
    for (const k of KINDS) this.group.add(this.systems[k].mesh);
  }

  setInfo(info: SheetInfo): void {
    for (const k of KINDS) this.systems[k].setInfo(info);
  }

  get live(): number {
    return this.systems.pool.live + this.systems.vent.live + this.systems.drift.live;
  }

  get emitterCount(): number {
    return this.emitters.length;
  }

  set(defs: readonly VapourDef[] | undefined, warm = 6): void {
    this.clear();
    this.emitters = (defs ?? []).map((def) => {
      const p = new THREE.Vector3(def.p[0], def.p[1], def.p[2]);
      const dir = new THREE.Vector3(def.dir[0], def.dir[1], def.dir[2]);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize();
      const g = this.host.groundAt ? this.host.groundAt(p.x, p.z, p.y) : null;
      const ground = g ?? (def.kind === 'pool' ? p.y - 0.25 : p.y - 0.15);
      const life = def.kind === 'drift' ? 9 : def.kind === 'vent' ? 6.5 : 8.5;
      const e: Emitter = { def, p, dir, ground: Math.min(ground, p.y), light: new THREE.Color(), next: 0, interval: 1, life, visible: true };
      this.relight(e);
      return e;
    });
    this.reinterval();
    if (warm > 0) {
      const step = 0.25;
      for (let t = 0; t < warm; t += step) this.step(step, null);
    }
  }

  setLevel(kind: VapourKind | 'all', level: number, seconds = 2): void {
    const v = Math.max(0, Math.min(1, level));
    for (const k of KINDS) {
      if (kind !== 'all' && kind !== k) continue;
      const L = this.level[k];
      L.to = v;
      L.rate = seconds > 0 ? Math.abs(v - L.v) / seconds : Infinity;
      if (!(seconds > 0)) L.v = v;
    }
  }

  getLevel(kind: VapourKind): number {
    return this.level[kind].v;
  }

  private reinterval(): void {
    for (const e of this.emitters) {
      const n = Math.max(1.5, (2 + 5 * Math.max(0, Math.min(1, e.def.rate))) * this.density);
      e.interval = e.life / n;
      e.next = Math.min(e.next, e.interval * this.rand.next());
    }
  }

  private relight(e: Emitter): void {
    const at = tmpP.copy(e.p).addScaledVector(e.dir, 0.6);
    at.y += 0.8;
    const out = e.light;
    if (this.host.light) {
      const s = this.sample;
      s.lamps.length = 0;
      this.host.light(at, s);
      out.copy(s.ambient);
      for (const l of s.lamps) {
        const f = falloff(l.p.distanceTo(at), l.radius) * 0.22;
        out.r += l.color.r * f;
        out.g += l.color.g * f;
        out.b += l.color.b * f;
      }
    } else out.copy(this.ambientFloor);
  }

  private spawn(e: Emitter, sys: SpriteSystem): void {
    const r = this.rand;
    const d = e.def;
    const lim = VAPOUR_LIMITS[d.kind];
    const size = Math.max(0.3, d.size);
    const p = tmpP.copy(e.p);
    const v = tmpV;
    let w0: number;
    let w1: number;
    let alpha: number;
    let grav: number;
    let drag = 0;
    const life = e.life * r.range(0.85, 1.1);
    if (d.kind === 'pool') {
      r.disc(size * 0.4, p);
      p.y += 0.15;
      const rise = lim.rise * r.range(0.8, 1.0);
      const up = (rise / life) * 1.25;
      v.copy(e.dir).multiplyScalar(up);
      drag = 0.25;
      grav = 0;
      w0 = size * r.range(0.55, 0.8);
      w1 = Math.min(size * lim.widen, w0 * 2.6);
      alpha = r.range(0.22, 0.34);
    } else if (d.kind === 'vent') {
      r.disc(size * 0.15, p);
      const speed = r.range(1.4, 2.0);
      v.copy(e.dir).multiplyScalar(speed);
      drag = 0.55;
      grav = -0.12;
      w0 = size * r.range(0.45, 0.6);
      w1 = Math.min(size * lim.widen, w0 * 3.2);
      alpha = r.range(0.26, 0.38);
    } else {
      r.disc(size * 0.45, p);
      p.y += 0.1 + size * 0.12;
      const rise = Math.min(lim.rise, 0.5 + 1.5 * Math.max(0, e.dir.y));
      v.set(e.dir.x * 0.3, rise / life, e.dir.z * 0.3);
      grav = 0;
      w0 = size * r.range(0.55, 0.75);
      w1 = Math.min(size * lim.widen, w0 * 1.9);
      alpha = r.range(0.14, 0.22);
    }
    sys.spawn({
      p,
      v,
      life,
      size: [w0, w1],
      sizeEase: 1.6,
      aspect: d.kind === 'drift' ? 0.75 : 1.15,
      rot: r.range(-0.35, 0.35),
      spin: r.range(-0.05, 0.05),
      fps: r.range(5, 8),
      alpha,
      fadeIn: life * 0.25,
      fadeOut: 0.45,
      drag,
      grav,
      tint: d.kind === 'pool' ? 0xe8f2ff : 0xf2f4f6,
      lit: 1,
      light: e.light,
      soft: 0.5,
      ground: e.ground,
      sway: d.kind === 'drift' ? 0.08 : 0.05,
      flip: 'u',
    });
  }

  private step(dt: number, cam: THREE.Camera | null): void {
    for (const k of KINDS) {
      const L = this.level[k];
      if (L.v !== L.to) L.v = L.v < L.to ? Math.min(L.to, L.v + L.rate * dt) : Math.max(L.to, L.v - L.rate * dt);
    }
    for (const e of this.emitters) {
      const lv = this.level[e.def.kind].v;
      e.next -= dt;
      if (e.next > 0) continue;
      e.next += e.interval * this.rand.range(0.7, 1.3);
      if (e.next < 0) e.next = e.interval * 0.5;
      if (lv <= 0.01 || (cam && !e.visible)) continue;
      if (lv < 1 && this.rand.next() > lv) continue;
      this.spawn(e, this.systems[e.def.kind]);
    }
    for (const k of KINDS) this.systems[k].update(dt, CAM_NONE, this.time);
  }

  update(dt: number, cam: THREE.Camera): void {
    this.time += dt;
    if (!this.emitters.length) {
      for (const k of KINDS) if (this.systems[k].live) this.systems[k].update(dt, cam, this.time);
      return;
    }
    this.lightClock += dt;
    const per = this.emitters.length * 4 * this.lightClock;
    if (per >= 1) {
      const n = Math.min(this.emitters.length, Math.floor(per));
      for (let i = 0; i < n; i++) {
        this.relight(this.emitters[this.lightCursor % this.emitters.length]);
        this.lightCursor++;
      }
      this.lightClock = 0;
    }
    for (const e of this.emitters) {
      this.proj.copy(e.p);
      this.proj.y += 1.2;
      this.proj.project(cam);
      e.visible = this.proj.z < 1 && Math.abs(this.proj.x) < 1.35 && this.proj.y > -1.6 && this.proj.y < 1.35;
    }
    for (const k of KINDS) {
      const L = this.level[k];
      if (L.v !== L.to) L.v = L.v < L.to ? Math.min(L.to, L.v + L.rate * dt) : Math.max(L.to, L.v - L.rate * dt);
      this.systems[k].gain = L.v;
      this.systems[k].mesh.visible = L.v > 0.001;
    }
    for (const e of this.emitters) {
      const lv = this.level[e.def.kind].v;
      e.next -= dt;
      if (e.next > 0) continue;
      e.next += e.interval * this.rand.range(0.7, 1.3);
      if (e.next < 0) e.next = e.interval * 0.5;
      if (lv <= 0.01 || !e.visible) continue;
      if (lv < 1 && this.rand.next() > lv) continue;
      this.spawn(e, this.systems[e.def.kind]);
    }
    for (const k of KINDS) this.systems[k].update(dt, cam, this.time);
  }

  setDensity(d: number): void {
    if (Math.abs(d - this.density) < 0.05) return;
    this.density = d;
    this.reinterval();
  }

  clear(): void {
    for (const k of KINDS) this.systems[k].clear();
  }

  dispose(): void {
    for (const k of KINDS) this.systems[k].dispose();
    this.emitters = [];
    this.group.removeFromParent();
  }
}

const CAM_NONE = new THREE.PerspectiveCamera();
