import * as THREE from 'three';
import { hasAsset } from '../core/assets';
import type { Clock } from '../core/clock';
import { clamp, damp } from '../core/math';
import { tween } from '../core/tween';
import { MODELS, type Actor } from '../render/actor';
import type { Renderer } from '../render/renderer';
import { WORLD } from '../render/shared';
import {
  raycastTriangles,
  type LampPick,
  type LightSample,
  type Rect,
  type Stage,
  type StagePoint,
} from '../render/stage';
import { Fighter, type FighterKind } from './fighter';
import { Fx } from './fx';
import type { FxTiming, Vfx } from '../vfx';

export type FrameName = 'establish' | 'wide' | 'hero' | 'pair' | 'boss' | 'foe';

export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  avoid?: { x0: number; y0: number; x1: number; y1: number }[];
  tallest?: number;
}

const SPACE = 1.3;

const ZOOMS = [1, 1.08, 1.16, 1.25, 1.35, 1.5, 1.7, 2];

export interface ArenaHost {
  renderer: Renderer;
  loadStage(id: string): Promise<Stage>;
  spawnActor(modelId: string): Promise<Actor>;
  show?(stage: Stage | null): void;
}

interface Spot {
  p: THREE.Vector3;
  yaw: number | null;
}
interface Formation {
  hero: Spot;
  foes: Spot[];
  boss: Spot;
}
export interface CastSpot {
  at: 'hero' | 'boss' | 0 | 1 | 2;
  height: number;
  radius: number;
  later?: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);

const NONE_TIMING: FxTiming & { hits: number[]; forks: number[]; time: number; crack: () => FxTiming } = {
  hit: 0,
  end: 0,
  hits: [],
  forks: [],
  time: 0,
  crack: () => ({ hit: 0, end: 0 }),
};
const NO_VFX = new Proxy(
  {},
  {
    get: (_t, key) =>
      key === 'after' ? (s: number, fn: () => void) => void setTimeout(fn, s * 1000) : () => NONE_TIMING,
  },
) as Vfx;

export class Arena {
  readonly fighters = new Map<string, Fighter>();
  hero: Fighter | null = null;
  readonly fx: Fx;
  private portrait: boolean;
  private authored: Formation;
  private form: Formation;
  private cast: CastSpot[] = [
    { at: 'hero', height: 1.72, radius: 0.32 },
    { at: 0, height: 1.8, radius: 0.36 },
    { at: 1, height: 1.8, radius: 0.36 },
  ];
  private squeezed = false;
  private frameReq: {
    name: FrameName;
    ids: string[];
    at?: Record<string, THREE.Vector3>;
    boxes?: THREE.Box3[];
    room?: Record<string, number>;
  } = {
    name: 'wide',
    ids: [],
  };
  private punchK = 0;
  private readonly punchAt = new THREE.Vector2(0.5, 0.5);
  private readonly props: Actor[] = [];
  private readonly hidden: THREE.Object3D[] = [];
  private readonly ls: LightSample = {
    tint: new THREE.Color(),
    sun: 1,
    color: new THREE.Color(),
    ambient: new THREE.Color(),
  };
  private readonly lamps: LampPick[] = [];
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private ringFor: string | null = null;
  private ringT = 0;
  private time = 0;
  private readonly selfDraw: boolean;
  region: () => Region;

  get vfx(): Vfx {
    return (this.stage.vfx as unknown as Vfx | null) ?? NO_VFX;
  }

  private constructor(
    readonly stage: Stage,
    readonly stageId: string,
    private readonly host: ArenaHost,
  ) {
    this.portrait = host.renderer.portrait;
    this.region = () => ({
      x0: 0,
      y0: 0,
      x1: host.renderer.width,
      y1: host.renderer.height,
    });
    this.fx = new Fx(stage.fx);
    stage.vfxClock = 'external';
    for (const o of stage.actors.children) {
      if (o.visible) {
        o.visible = false;
        this.hidden.push(o);
      }
    }
    this.authored = this.resolveFormation();
    this.form = this.authored;
    this.ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffb45a'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 56).rotateX(-Math.PI / 2), this.ringMat);
    this.ring.visible = false;
    this.ring.renderOrder = 590;
    stage.fx.add(this.ring);
    const orig = stage.update;
    stage.update = (dt: number): void => {
      orig.call(stage, dt);
      this.afterStageUpdate();
    };
    if (host.show) {
      this.selfDraw = false;
      host.show(stage);
    } else {
      this.selfDraw = true;
      stage.applyLight();
      stage.snap();
    }
  }

  static async open(host: ArenaHost, wanted: string): Promise<Arena> {
    const ids = [wanted, '_dev'].filter((id, i, a) => a.indexOf(id) === i && hasAsset(`stages/${id}/stage.json`));
    let lastErr: unknown = null;
    for (const id of ids) {
      try {
        const stage = await host.loadStage(id);
        return new Arena(stage, id, host);
      } catch (e) {
        lastErr = e;
        console.warn(`battle: stage ${id} did not load (${String(e)}); trying the next`);
      }
    }
    throw new Error(`battle: no arena stage could be loaded (${String(lastErr)})`);
  }

  private spotOf(sp: StagePoint | undefined): Spot | null {
    return sp ? { p: new THREE.Vector3(sp.p[0], sp.p[1], sp.p[2]), yaw: sp.yaw ?? null } : null;
  }

  private resolveFormation(): { hero: Spot; foes: Spot[]; boss: Spot } {
    const fs = this.stage.data.formations;
    const f = this.portrait ? (fs?.portrait ?? fs?.landscape) : (fs?.landscape ?? fs?.portrait);
    const fb = this.fallbackFormation(this.portrait);
    const foes: Spot[] = [];
    for (let i = 0; i < 3; i++) foes.push(this.spotOf(f?.foes?.[i]) ?? fb.foes[i]);
    return {
      hero: this.spotOf(f?.hero) ?? fb.hero,
      foes,
      boss: this.spotOf(f?.boss) ?? fb.boss,
    };
  }

  private ground(p: THREE.Vector3, y: number): THREE.Vector3 {
    const hit = raycastTriangles(
      this.stage.walkTriangles,
      new THREE.Ray(new THREE.Vector3(p.x, y + 25, p.z), new THREE.Vector3(0, -1, 0)),
    );
    return hit ?? new THREE.Vector3(p.x, y, p.z);
  }

  private refPoint(): THREE.Vector3 {
    const r = this.stage.data.views?.ref;
    if (r) return new THREE.Vector3(r[0], r[1], r[2]);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, -0.2), this.stage.fullCam);
    return raycastTriangles(this.stage.walkTriangles, ray.ray) ?? new THREE.Vector3();
  }

  private fallbackFormation(portrait: boolean): {
    hero: Spot;
    foes: Spot[];
    boss: Spot;
  } {
    const q = this.stage.fullCam.quaternion;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0).normalize();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q).setY(0).normalize();
    const ref = this.refPoint();
    const at = (r: number, f: number): Spot => {
      for (const k of [1, 0.8, 0.6, 0.4]) {
        const p = ref
          .clone()
          .addScaledVector(right, r * k)
          .addScaledVector(fwd, f * k);
        const hit = raycastTriangles(
          this.stage.walkTriangles,
          new THREE.Ray(new THREE.Vector3(p.x, ref.y + 25, p.z), new THREE.Vector3(0, -1, 0)),
        );
        if (hit) return { p: hit, yaw: null };
      }
      return {
        p: this.ground(ref.clone().addScaledVector(right, r).addScaledVector(fwd, f), ref.y),
        yaw: null,
      };
    };
    return portrait
      ? {
          hero: at(-0.8, -1.5),
          foes: [at(0.9, 1.0), at(-0.8, 2.1), at(2.0, 2.3)],
          boss: at(0.5, 1.9),
        }
      : {
          hero: at(-2.7, 0.1),
          foes: [at(1.7, -0.2), at(2.8, 1.3), at(3.0, -1.3)],
          boss: at(2.4, 0.6),
        };
  }

  private spotFor(f: { boss: boolean; slot: number; kind: FighterKind }): Spot {
    if (f.kind === 'hero') return this.form.hero;
    if (f.boss) return this.form.boss;
    return this.form.foes[clamp(f.slot, 0, 2)];
  }

  plan(cast: CastSpot[]): void {
    this.cast = cast;
    this.refit();
  }

  private refit(): void {
    this.form = this.fit(this.authored);
    this.placeAll();
    this.applyFrame(true);
  }

  private spotsOf(g: Formation): { c: CastSpot; s: Spot }[] {
    return this.cast.map((c) => ({
      c,
      s: c.at === 'hero' ? g.hero : c.at === 'boss' ? g.boss : g.foes[c.at],
    }));
  }

  private gaps(list: { c: CastSpot; s: Spot }[]): number[] {
    const out: number[] = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        out.push(Math.hypot(a.s.p.x - b.s.p.x, a.s.p.z - b.s.p.z) - a.c.radius - b.c.radius);
      }
    return out;
  }

  private overlaps(list: { c: CastSpot; s: Spot }[]): { cover: number; side: number; hero: boolean }[] {
    const rects = this.boxesAt(list).map((b) => this.rectOfBoxes([b], 0));
    const out: { cover: number; side: number; hero: boolean }[] = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = rects[i];
        const b = rects[j];
        if (!a || !b) {
          out.push({ cover: 0, side: 0, hero: false });
          continue;
        }
        const ov = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
        out.push({
          cover: ov / Math.max(1, Math.min(a.w, b.w)),
          side: Math.sign(a.x + a.w / 2 - (b.x + b.w / 2)),
          hero: list[i].c.at === 'hero' || list[j].c.at === 'hero',
        });
      }
    return out;
  }

  private scaleAt(list: { c: CastSpot; s: Spot }[]): number | null {
    const boxes = this.boxesAt(list);
    const S = this.subject(boxes);
    if (!S) return null;
    const F = this.pullBack(S, boxes);
    if (!F) return null;
    const sc = Math.max(1, this.host.renderer.height) / this.clampCrop(this.cropFor(F)).h;
    const cap = this.capScale(boxes);
    return cap === null ? sc : Math.min(sc, cap);
  }

  private capScale(boxes: THREE.Box3[]): number | null {
    const want = this.region().tallest;
    if (!want) return null;
    let tall = 0;
    for (const b of boxes) tall = Math.max(tall, this.rectOfBoxes([b], 0)?.h ?? 0);
    return tall > 0 ? want / tall : null;
  }

  private groundAxes(): { right: THREE.Vector3; fwd: THREE.Vector3 } {
    const q = this.stage.fullCam.quaternion;
    return {
      right: new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0).normalize(),
      fwd: new THREE.Vector3(0, 0, -1).applyQuaternion(q).setY(0).normalize(),
    };
  }

  private onFloor(p: THREE.Vector3): boolean {
    return !!raycastTriangles(
      this.stage.walkTriangles,
      new THREE.Ray(new THREE.Vector3(p.x, p.y + 25, p.z), new THREE.Vector3(0, -1, 0)),
    );
  }

  private spacing(list: { c: CastSpot; s: Spot }[]): number | null {
    const h = list.find((x) => x.c.at === 'hero');
    if (!h) return null;
    const hr = this.rectOfBoxes(this.boxesAt([h]), 0);
    if (!hr) return null;
    let m = Infinity;
    for (const x of list) {
      if (x.c.at === 'hero') continue;
      const r = this.rectOfBoxes(this.boxesAt([x]), 0);
      if (r) m = Math.min(m, (r.x - (hr.x + hr.w)) / Math.max(1, hr.w));
    }
    return Number.isFinite(m) ? m : null;
  }

  private apart(g: Formation): Formation {
    const { right } = this.groundAxes();
    const out: Formation = { hero: { p: g.hero.p, yaw: null }, foes: [...g.foes], boss: g.boss };
    const hc = this.cast.find((c) => c.at === 'hero');
    if (!hc) return out;
    const rect = (c: CastSpot, sp: Spot): Rect | null => this.rectOfBoxes(this.boxesAt([{ c, s: sp }]), 0);
    for (let pass = 0; pass < 2; pass++)
      for (const c of this.cast) {
        if (c.at === 'hero') continue;
        let sp = c.at === 'boss' ? out.boss : out.foes[c.at];
        for (let it = 0; it < 4; it++) {
          const hr = rect(hc, out.hero);
          const fr = rect(c, sp);
          if (!hr || !fr) break;
          const short = hr.x + hr.w * (1 + SPACE) - fr.x;
          if (short <= 0.5) break;
          const pf = sp.p.clone().addScaledVector(right, (short / Math.max(1, fr.w)) * 2 * c.radius * 1.02);
          if (this.onFloor(pf)) sp = { p: this.ground(pf, sp.p.y), yaw: null };
          else {
            const ph = out.hero.p.clone().addScaledVector(right, -(short / Math.max(1, hr.w)) * 2 * hc.radius * 1.02);
            out.hero = { p: this.ground(ph, out.hero.p.y), yaw: null };
          }
        }
        if (c.at === 'boss') out.boss = sp;
        else out.foes[c.at] = sp;
      }
    return out;
  }

  private fit(authored: Formation): Formation {
    const f = this.apart(authored);
    const list = this.spotsOf(f);
    const mid = (l: { s: Spot }[]): THREE.Vector3 => {
      const v = new THREE.Vector3();
      for (const { s } of l) v.add(s.p);
      return v.multiplyScalar(1 / Math.max(1, l.length));
    };
    const centre = mid(list);
    const present = list.filter((x) => x.c.at !== 'hero' && !x.c.later);
    const foeMid = mid(present.length ? present : list.filter((x) => x.c.at !== 'hero'));
    const { right, fwd } = this.groundAxes();
    const toward = (sp: Spot, c: THREE.Vector3, kl: number, kd: number): Spot => {
      if (kl === 1 && kd === 1) return sp;
      const d = sp.p.clone().sub(c);
      const p = c
        .clone()
        .addScaledVector(right, d.dot(right) * kl)
        .addScaledVector(fwd, d.dot(fwd) * kd);
      return { p: this.ground(p, sp.p.y), yaw: sp.yaw };
    };
    const gap0 = this.gaps(list);
    const pairs: boolean[] = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) pairs.push(list[i].c.at === 'hero' || list[j].c.at === 'hero');
    const needs = gap0.map((g, i) => Math.min(g, Math.max(pairs[i] ? 0.9 : 0.6, g * 0.3)));
    const roomy = (l: { c: CastSpot; s: Spot }[]): boolean => this.gaps(l).every((g, i) => g >= needs[i] - 0.05);
    const relax = (g: Formation): Formation => {
      const l = this.spotsOf(g).map(({ c, s }) => ({
        c,
        p: s.p.clone(),
        yaw: s.yaw,
      }));
      for (let it = 0; it < 8; it++) {
        let moved = false;
        let n = 0;
        for (let i = 0; i < l.length; i++)
          for (let j = i + 1; j < l.length; j++) {
            const a = l[i];
            const b = l[j];
            const need = needs[n++];
            const dx = b.p.x - a.p.x;
            const dz = b.p.z - a.p.z;
            const d = Math.hypot(dx, dz);
            const short = need - (d - a.c.radius - b.c.radius);
            if (short <= 0.005) continue;
            const ux = d > 1e-6 ? dx / d : right.x;
            const uz = d > 1e-6 ? dz / d : right.z;
            const push = short / 2 + 0.005;
            a.p.x -= ux * push;
            a.p.z -= uz * push;
            b.p.x += ux * push;
            b.p.z += uz * push;
            moved = true;
          }
        if (!moved) break;
      }
      const out: Formation = { hero: g.hero, foes: [...g.foes], boss: g.boss };
      for (const { c, p, yaw } of l) {
        const sp = { p: this.ground(p, p.y), yaw };
        if (c.at === 'hero') out.hero = sp;
        else if (c.at === 'boss') out.boss = sp;
        else out.foes[c.at] = sp;
      }
      return out;
    };
    const squeeze = (kl: number, kd: number, all = true): Formation => {
      let g: Formation = all
        ? {
            hero: toward(f.hero, centre, kl, kd),
            foes: f.foes.map((s) => toward(s, centre, kl, kd)),
            boss: toward(f.boss, centre, kl, kd),
          }
        : { hero: toward(f.hero, foeMid, kl, kd), foes: f.foes, boss: f.boss };
      for (let i = 0; i < 4; i++) g = this.apart(relax(g));
      return g;
    };
    const look0 = this.overlaps(list);
    const ok: { amount: number; g: Formation; sc: number }[] = [];
    const ks = [1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6, 0.55, 0.5, 0.45, 0.4];
    const deep = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.42, 0.35, 0.28];
    const families: [number[], (k: number) => [number, number, boolean]][] = [
      [ks, (k) => [k, k, true]],
      [ks, (k) => [(1 + k) / 2, k, true]],
      [ks, (k) => [(1 + k) / 2, k, false]],
      [deep, (k) => [1, k, false]],
    ];
    for (const [kk, fam] of families)
      for (const k of kk) {
        const [kl, kd, all] = fam(k);
        const g = squeeze(kl, kd, all);
        const l = this.spotsOf(g);
        if (k < 1 && !roomy(l)) break;
        if (k < 1 && this.overlaps(l).some((o, i) => o.cover > Math.max(o.hero ? 0.15 : 0.4, look0[i].cover + 0.02)))
          break;
        if ((this.spacing(l) ?? SPACE) < SPACE - 0.05) continue;
        const sc = this.scaleAt(l.filter((x) => !x.c.later));
        if (sc !== null) ok.push({ amount: (2 - kl - kd) * (all ? 1 : 0.5), g, sc });
      }
    ok.sort((a, b) => a.amount - b.amount);
    this.squeezed = true;
    if (!ok.length) {
      for (const k of [0.5, 0.45, 0.4]) {
        const g = squeeze(k, k);
        if (this.scaleAt(this.spotsOf(g).filter((x) => !x.c.later)) !== null) return g;
      }
      return squeeze(0.4, 0.4);
    }
    const top = Math.max(...ok.map((o) => o.sc));
    const pick = ok.find((o) => o.sc >= top * 0.96) ?? ok[0];
    this.squeezed = pick.amount > 0;
    return pick.g;
  }

  private boxesAt(list: { c: CastSpot; s: Spot }[]): THREE.Box3[] {
    return list.map(
      ({ c, s }) =>
        new THREE.Box3(
          new THREE.Vector3(s.p.x - c.radius, s.p.y, s.p.z - c.radius),
          new THREE.Vector3(s.p.x + c.radius, s.p.y + c.height, s.p.z + c.radius),
        ),
    );
  }

  private subject(boxes: THREE.Box3[]): Rect | null {
    const R = this.rectOfBoxes(boxes, 0);
    if (!R) return null;
    return {
      x: R.x - R.w * 0.04,
      y: R.y - R.h * 0.08,
      w: R.w * 1.08,
      h: R.h * 1.11,
    };
  }

  private pullBack(F: Rect, boxes: THREE.Box3[]): Rect | null {
    const maxH = this.maxCropH();
    for (const z of ZOOMS) {
      const Fz =
        z === 1
          ? F
          : {
              x: F.x + (F.w * (1 - z)) / 2,
              y: F.y + (F.h * (1 - z)) / 2,
              w: F.w * z,
              h: F.h * z,
            };
      const c = this.cropFor(Fz);
      if (this.clear(boxes, this.clampCrop(c))) return Fz;
      if (c.h >= maxH - 1) break;
    }
    return null;
  }

  private maxCropH(): number {
    const A = Math.max(1, this.host.renderer.width) / Math.max(1, this.host.renderer.height);
    return Math.min(this.stage.paintH, this.stage.paintW / A);
  }

  private clear(boxes: THREE.Box3[], crop: Rect, room = 0): boolean {
    const W = Math.max(1, this.host.renderer.width);
    const H = Math.max(1, this.host.renderer.height);
    const r = this.region();
    const tol = 6 - room;
    for (const b of boxes) {
      const R = this.rectOfBoxes([b], 0);
      if (!R) continue;
      const x0 = ((R.x - crop.x) / crop.w) * W;
      const x1 = ((R.x + R.w - crop.x) / crop.w) * W;
      const y0 = ((R.y - crop.y) / crop.h) * H;
      const y1 = ((R.y + R.h - crop.y) / crop.h) * H;
      if (x0 < r.x0 - tol || x1 > r.x1 + tol || y0 < r.y0 - tol || y1 > r.y1 + tol) return false;
      for (const a of r.avoid ?? []) if (x1 > a.x0 && x0 < a.x1 && y1 > a.y0 && y0 < a.y1) return false;
    }
    return true;
  }

  private clampCrop(c: Rect): Rect {
    const st = this.stage;
    const w = Math.min(c.w, st.paintW);
    const h = Math.min(c.h, st.paintH);
    return {
      x: clamp(c.x + (c.w - w) / 2, 0, st.paintW - w),
      y: clamp(c.y + (c.h - h) / 2, 0, st.paintH - h),
      w,
      h,
    };
  }

  private placeAll(): void {
    const hero = this.hero;
    const foes = [...this.fighters.values()].filter((f) => f.kind !== 'hero' && !f.out);
    const centre = new THREE.Vector3();
    for (const f of foes) centre.add(this.spotFor(f).p);
    if (foes.length) centre.multiplyScalar(1 / foes.length);
    for (const f of this.fighters.values()) {
      const s = this.spotFor(f);
      let yaw = s.yaw;
      if (yaw === null) {
        const target =
          f.kind === 'hero'
            ? foes.length
              ? centre
              : s.p.clone().add(new THREE.Vector3(1, 0, 0))
            : hero
              ? this.form.hero.p
              : centre;
        yaw = Math.atan2(target.x - s.p.x, target.z - s.p.z);
      }
      f.place(s.p, yaw);
    }
  }

  async addHero(name: string): Promise<Fighter> {
    const actor = await this.host.spawnActor('neri');
    this.hideLabel(actor);
    this.stage.add(actor);
    const f = new Fighter('hero', 'hero', name, actor, false, 0);
    this.fighters.set('hero', f);
    this.hero = f;
    if (MODELS.glaive && !this.props.length) {
      try {
        const g = await this.host.spawnActor('glaive');
        actor.attach('weapon', g);
        this.props.push(g);
      } catch {
      }
    }
    this.placeAll();
    return f;
  }

  async addFoe(id: string, kind: FighterKind, name: string, boss: boolean, slot: number): Promise<Fighter> {
    const actor = await this.host.spawnActor(kind);
    this.hideLabel(actor);
    this.stage.add(actor);
    const f = new Fighter(id, kind, name, actor, boss, slot);
    if (kind === 'trooper' && MODELS.carbine && MODELS[kind]?.attach?.weapon && !actor.dummy) {
      try {
        const gun = await this.host.spawnActor('carbine');
        actor.attach('weapon', gun);
        f.gun = gun;
      } catch {
      }
    }
    this.fighters.set(id, f);
    this.placeAll();
    return f;
  }

  async warm(ids: string[]): Promise<void> {
    const got = await Promise.all(ids.map((id) => this.host.spawnActor(id).catch(() => null)));
    const actors = got.filter((x): x is Actor => !!x && !x.dummy);
    if (!actors.length) return;
    for (const a of actors) {
      a.object.position.set(0, -60, 0);
      this.stage.add(a);
      this.props.push(a);
    }
    await new Promise<void>((done) => {
      const t = window.setTimeout(done, 300);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          window.clearTimeout(t);
          done();
        }),
      );
    });
    for (const a of actors) this.stage.remove(a);
  }

  private hideLabel(actor: Actor): void {
    if (!actor.dummy) return;
    actor.body.traverse((o) => {
      if (o instanceof THREE.Sprite) o.visible = false;
    });
  }

  remove(id: string): void {
    const f = this.fighters.get(id);
    if (!f) return;
    this.fighters.delete(id);
    this.stage.remove(f.actor);
    f.gun?.dispose();
    f.actor.dispose();
    if (this.hero === f) this.hero = null;
  }

  get(id: string): Fighter | undefined {
    return this.fighters.get(id);
  }

  layRestShade(f: Fighter | null, amount = 1): void {
    if (!f || amount <= 0) {
      if (this.restShade) this.restShade.visible = false;
      return;
    }
    if (!this.restShade) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g = cv.getContext('2d');
      if (g) {
        const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        grd.addColorStop(0, 'rgba(0,0,0,1)');
        grd.addColorStop(0.5, 'rgba(0,0,0,0.8)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grd;
        g.fillRect(0, 0, 64, 64);
      }
      const mat = new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(cv),
        color: new THREE.Color('#04070c'),
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      this.restShade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat);
      this.restShade.renderOrder = 580;
      this.stage.fx.add(this.restShade);
    }
    const fp = f.footprint();
    const m = this.restShade;
    m.position.set(fp.x, f.home.y + 0.004, fp.z);
    m.rotation.set(0, -fp.angle, 0);
    m.scale.set(fp.len * 1.08 + 0.3, 1, Math.max(0.4, fp.wid * 1.35 + 0.25));
    (m.material as THREE.MeshBasicMaterial).opacity = 0.62 * Math.min(1, amount);
    m.visible = true;
  }
  private restShade: THREE.Mesh | null = null;

  async dropWeapon(f: Fighter, clock: Clock, seconds = 0.32): Promise<boolean> {
    const g = this.props[0];
    if (!g || f !== this.hero || this.weaponDown) return false;
    const obj = g.object;
    const shape = this.propShape(g);
    if (!shape) return false;
    obj.updateWorldMatrix(true, true);
    const geo = shape.box;
    const size = geo.getSize(new THREE.Vector3());
    const dims = [size.x, size.y, size.z];
    const order = [0, 1, 2].sort((a, b) => dims[b] - dims[a]);
    const axis = (i: number): THREE.Vector3 => new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
    const longL = axis(order[0]);
    const thinL = axis(order[2]);
    const fp = f.footprint(obj);
    const u = new THREE.Vector3(Math.cos(fp.angle), 0, Math.sin(fp.angle));
    const wq = obj.getWorldQuaternion(new THREE.Quaternion());
    const longW = longL.clone().applyQuaternion(wq);
    if (longW.dot(u) < 0) u.negate();
    const thinW = thinL.clone().applyQuaternion(wq);
    const up = new THREE.Vector3(0, thinW.y >= 0 ? 1 : -1, 0);
    const third = new THREE.Vector3().crossVectors(u, up);
    const thirdL = new THREE.Vector3().crossVectors(longL, thinL);
    const mw = new THREE.Matrix4().makeBasis(u, up, third);
    const ml = new THREE.Matrix4().makeBasis(longL, thinL, thirdL);
    const q1 = new THREE.Quaternion().setFromRotationMatrix(mw.multiply(ml.transpose()));
    const { toCam } = this.axes();
    const n = new THREE.Vector3(-u.z, 0, u.x);
    if (n.dot(toCam) < 0) n.negate();
    const centreL = geo.getCenter(new THREE.Vector3());
    const across = fp.wid / 2 + size.getComponent(order[1]) / 2 + 0.06;
    const floorY = f.home.y;
    const centreW = new THREE.Vector3(fp.x, floorY + size.getComponent(order[2]) / 2, fp.z).addScaledVector(n, across);
    const heldW = centreL.clone().applyMatrix4(obj.matrixWorld);
    centreW.addScaledVector(u, (heldW.x - fp.x) * u.x + (heldW.z - fp.z) * u.z);
    const p1 = centreW.clone().sub(centreL.clone().applyQuaternion(q1));
    const root = f.actor.object;
    root.updateWorldMatrix(true, false);
    root.attach(obj);
    const rootInv = root.matrixWorld.clone().invert();
    p1.applyMatrix4(rootInv);
    q1.premultiply(root.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.weaponDown = true;
    const p0 = obj.position.clone();
    const q0 = obj.quaternion.clone();
    await tween(
      clock,
      seconds,
      (k) => {
        obj.position.lerpVectors(p0, p1, k);
        obj.quaternion.slerpQuaternions(q0, q1, Math.min(1, k * 1.15));
      },
      (k) => k * k,
    );
    obj.position.copy(p1);
    obj.quaternion.copy(q1);
    return true;
  }

  glaiveHit(from: THREE.Vector3, to: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 | null {
    const ends = this.haft();
    if (!ends) return null;
    const [a, b] = ends;
    const d1 = b.clone().sub(a);
    const d2 = to.clone().sub(from);
    const r = a.clone().sub(from);
    const A = d1.dot(d1);
    const E = d2.dot(d2);
    const F = d2.dot(r);
    const C = d1.dot(r);
    const B = d1.dot(d2);
    const den = A * E - B * B;
    let s = den > 1e-8 ? THREE.MathUtils.clamp((B * F - C * E) / den, 0, 1) : 0.5;
    const t = THREE.MathUtils.clamp((B * s + F) / Math.max(1e-8, E), 0, 1);
    s = THREE.MathUtils.clamp((B * t - C) / Math.max(1e-8, A), 0, 1);
    s = THREE.MathUtils.clamp(s, 0.2, 0.9);
    return out.copy(a).addScaledVector(d1, s);
  }

  glaivePoint(frac: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    const ends = this.haft();
    return ends ? out.copy(ends[0]).lerp(ends[1], frac) : null;
  }

  glaiveAxis(out = new THREE.Vector3()): THREE.Vector3 | null {
    const ends = this.haft();
    return ends ? out.subVectors(ends[1], ends[0]).normalize() : null;
  }

  private haft(): [THREE.Vector3, THREE.Vector3] | null {
    const g = this.props[0];
    if (!g || !this.hero) return null;
    const shape = this.propShape(g);
    if (!shape) return null;
    const obj = g.object;
    obj.updateWorldMatrix(true, false);
    const c = shape.box.getCenter(new THREE.Vector3());
    const a = c.clone().setComponent(shape.long, shape.box.min.getComponent(shape.long)).applyMatrix4(obj.matrixWorld);
    const b = c.clone().setComponent(shape.long, shape.box.max.getComponent(shape.long)).applyMatrix4(obj.matrixWorld);
    return [a, b];
  }

  private propShape(g: Actor): { box: THREE.Box3; long: number } | null {
    const have = this.shapes.get(g);
    if (have !== undefined) return have;
    const obj = g.object;
    const box = new THREE.Box3();
    obj.updateWorldMatrix(true, true);
    const inv = obj.matrixWorld.clone().invert();
    const v = new THREE.Vector3();
    obj.traverse((n) => {
      const m = n as THREE.Mesh;
      if (!m.isMesh || m.name === 'reflection' || m.name === 'silhouette') return;
      const pos = m.geometry.getAttribute('position');
      if (!pos) return;
      const toLocal = inv.clone().multiply(m.matrixWorld);
      const step = Math.max(1, Math.ceil(pos.count / 3000));
      for (let i = 0; i < pos.count; i += step) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(toLocal));
    });
    if (box.isEmpty()) {
      this.shapes.set(g, null);
      return null;
    }
    const size = box.getSize(new THREE.Vector3());
    const long = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
    const out = { box, long };
    this.shapes.set(g, out);
    return out;
  }
  private readonly shapes = new Map<Actor, { box: THREE.Box3; long: number } | null>();

  restoreWeapon(): void {
    const g = this.props[0];
    if (!g || !this.hero || !this.weaponDown) return;
    this.hero.actor.attach('weapon', g);
    this.weaponDown = false;
  }
  private weaponDown = false;

  foes(): Fighter[] {
    return [...this.fighters.values()]
      .filter((f) => f.kind !== 'hero' && !f.out)
      .sort((a, b) => Number(b.boss) - Number(a.boss) || a.slot - b.slot);
  }

  axes(): { right: THREE.Vector3; toCam: THREE.Vector3 } {
    const q = this.stage.fullCam.quaternion;
    return {
      right: new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0).normalize(),
      toCam: new THREE.Vector3(0, 0, 1).applyQuaternion(q).setY(0).normalize(),
    };
  }

  frame(
    name: FrameName,
    ids: string[] = [],
    snap = false,
    at?: Record<string, THREE.Vector3>,
    room?: Record<string, number>,
  ): void {
    this.frameReq = { name, ids, at, room };
    this.applyFrame(snap);
  }

  framePose(name: FrameName, ids: string[], boxes: THREE.Box3[], snap = false): void {
    this.frameReq = { name, ids, boxes: boxes.map((b) => b.clone()) };
    this.applyFrame(snap);
  }

  reframe(): void {
    this.applyFrame(false);
  }

  get framing(): FrameName {
    return this.frameReq.name;
  }

  get drawnIn(): boolean {
    return this.squeezed;
  }

  private rectOfBoxes(boxes: THREE.Box3[], pad: number): Rect | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const c = new THREE.Vector3();
    const pp = new THREE.Vector2();
    const q = this.stage.fullCam.quaternion;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0).normalize();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q).setY(0).normalize();
    for (const box of boxes) {
      const cx = (box.min.x + box.max.x) / 2;
      const cz = (box.min.z + box.max.z) / 2;
      const r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
      for (let i = 0; i < 8; i++) {
        const sx = i & 1 ? r : -r;
        const sz = i & 4 ? r * 0.35 : -r * 0.35;
        c.set(cx + right.x * sx + fwd.x * sz, i & 2 ? box.max.y : box.min.y, cz + right.z * sx + fwd.z * sz);
        this.stage.projectPaint(c, pp);
        x0 = Math.min(x0, pp.x);
        y0 = Math.min(y0, pp.y);
        x1 = Math.max(x1, pp.x);
        y1 = Math.max(y1, pp.y);
      }
    }
    if (!Number.isFinite(x0)) return null;
    const w = x1 - x0;
    const h = y1 - y0;
    return {
      x: x0 - w * pad,
      y: y0 - h * pad,
      w: w * (1 + 2 * pad),
      h: h * (1 + 2 * pad),
    };
  }

  private wideRect(): Rect | null {
    const boxes = [...this.fighters.values()].map((f) => f.box(true));
    const S = this.subject(boxes);
    if (!S) return null;
    const F = this.pullBack(S, boxes) ?? S;
    const cap = this.capScale(boxes);
    const sc = Math.max(1, this.host.renderer.height) / this.clampCrop(this.cropFor(F)).h;
    if (cap === null || sc <= cap) return F;
    const z = sc / cap;
    return { x: F.x + (F.w * (1 - z)) / 2, y: F.y + (F.h * (1 - z)) / 2, w: F.w * z, h: F.h * z };
  }

  private establishRect(): Rect | null {
    const fr = this.stage.data.frames;
    const w = (this.portrait ? (fr?.portrait ?? fr?.landscape) : (fr?.landscape ?? fr?.portrait))?.wide;
    if (w) {
      const F = { x: w[0], y: w[1], w: w[2], h: w[3] };
      if (this.cropFor(F).h <= this.maxCropH() + 1) return F;
    }
    return this.wideRect();
  }

  private cropFor(F: Rect): Rect {
    const W = Math.max(1, this.host.renderer.width);
    const H = Math.max(1, this.host.renderer.height);
    const A = W / H;
    const r = this.region();
    const rx = Math.max(0.2, (r.x1 - r.x0) / W);
    const ry = Math.max(0.2, (r.y1 - r.y0) / H);
    const rcx = (r.x0 + r.x1) / 2 / W;
    const rcy = (r.y0 + r.y1) / 2 / H;
    let ch = Math.max(F.h / ry, F.w / (rx * A));
    const maxH = Math.min(this.stage.paintH, this.stage.paintW / A);
    ch = Math.min(ch, maxH);
    const cw = ch * A;
    const fcx = F.x + F.w / 2;
    const fcy = F.y + F.h / 2;
    const cx = fcx - (rcx - 0.5) * cw;
    const cy = fcy - (rcy - 0.5) * ch;
    return { x: cx - cw / 2, y: cy - ch / 2, w: cw, h: ch };
  }

  private applyFrame(snap: boolean): void {
    const wide = this.wideRect();
    if (!wide) return;
    let rect = wide;
    const { name, ids, at, boxes: poseBoxes, room } = this.frameReq;
    if (poseBoxes?.length) {
      const S = this.subject(poseBoxes);
      if (S) {
        const air = 1.12;
        const A = { x: S.x - (S.w * (air - 1)) / 2, y: S.y - (S.h * (air - 1)) / 2, w: S.w * air, h: S.h * air };
        rect = this.pullBack(A, poseBoxes) ?? A;
      }
    } else if (name === 'establish') rect = this.establishRect() ?? wide;
    else if (name !== 'wide') {
      const fs = ids.map((id) => this.fighters.get(id)).filter((f): f is Fighter => !!f);
      const boxesOf = (): THREE.Box3[] =>
        fs.map((f) => {
          const b = at?.[f.id] ? f.boxAt(at[f.id]) : f.box(true);
          const m = room?.[f.id];
          return m ? b.expandByVector(new THREE.Vector3(m, 0, m)) : b;
        });
      const r = fs.length ? this.rectOfBoxes(boxesOf(), name === 'pair' ? 0.18 : 0.28) : null;
      const core = fs.length ? this.rectOfBoxes(boxesOf(), 0.03) : null;
      if (r && core) {
        const big = Math.min(this.host.renderer.width, this.host.renderer.height) >= 600;
        const minH = wide.h * (name === 'boss' ? 0.8 : big ? 0.78 : 0.62);
        const h = Math.max(r.h, minH);
        const w = Math.max(r.w, (minH * wide.w) / wide.h);
        if (h < wide.h && w < wide.w) {
          const x = clamp(r.x + r.w / 2 - w / 2, core.x + core.w - w, core.x);
          const y = clamp(r.y + r.h / 2 - h / 2, core.y + core.h - h, core.y);
          const push = { x, y, w, h };
          const boxes = boxesOf();
          const kickRoom = Math.round(Math.max(1, this.host.renderer.height) * 0.014);
          for (const t of [0, 0.35, 0.7]) {
            const c = {
              x: push.x + (wide.x - push.x) * t,
              y: push.y + (wide.y - push.y) * t,
              w: push.w + (wide.w - push.w) * t,
              h: push.h + (wide.h - push.h) * t,
            };
            if (this.clear(boxes, this.clampCrop(this.cropFor(c)), kickRoom)) {
              rect = c;
              break;
            }
          }
        } else if (room) {
          const boxes = boxesOf();
          if (!this.clear(boxes, this.clampCrop(this.cropFor(wide)))) {
            const S = this.subject(boxes);
            if (S) rect = this.pullBack(S, boxes) ?? wide;
          }
        }
      }
    }
    this.stage.setCrop(this.cropFor(rect), { smooth: !snap });
    if (snap) this.stage.snap();
  }

  static calm = false;

  punch(amount: number, at: THREE.Vector3): void {
    if (Arena.calm) return;
    const s = this.stage.project(at);
    const W = Math.max(1, this.host.renderer.width);
    const H = Math.max(1, this.host.renderer.height);
    this.punchAt.set(clamp(s.x / W, 0.1, 0.9), clamp(s.y / H, 0.1, 0.9));
    this.punchK = Math.max(this.punchK, amount);
  }

  shake(amount: number): void {
    this.stage.shake(amount);
  }

  dim(v: number, halfLife = 0.6): void {
    this.stage.setDim(v, halfLife);
  }

  private afterStageUpdate(): void {
    const k = this.punchK;
    if (k < 0.0005) return;
    const st = this.stage;
    const c = st.crop;
    const px = c.x + c.w * this.punchAt.x;
    const py = c.y + c.h * this.punchAt.y;
    const w = c.w * (1 - k);
    const h = c.h * (1 - k);
    const x = clamp(px - (px - c.x) * (1 - k), 0, st.paintW - w);
    const y = clamp(py - (py - c.y) * (1 - k), 0, st.paintH - h);
    c.x = x;
    c.y = y;
    c.w = w;
    c.h = h;
    st.camera.setViewOffset(st.paintW, st.paintH, x, y, w, h);
    WORLD.uCrop.value.set(x / st.paintW, y / st.paintH, w / st.paintW, h / st.paintH);
  }

  onScreen(): Record<string, [number, number, number, number]> {
    const out: Record<string, [number, number, number, number]> = {};
    for (const f of this.fighters.values()) {
      if (f.out || f.away) continue;
      const b = this.screenBox(f, f.pos);
      out[f.id] = [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)];
    }
    return out;
  }

  screenBox(f: Fighter, at: THREE.Vector3): { x0: number; y0: number; x1: number; y1: number } {
    const box = f.boxAt(at);
    const right = this.tmpV.set(1, 0, 0).applyQuaternion(this.stage.fullCam.quaternion).setY(0).normalize();
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    const r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    const c = new THREE.Vector3();
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 4; i++) {
      const sx = i & 1 ? r : -r;
      c.set(cx + right.x * sx, i & 2 ? box.max.y : box.min.y, cz + right.z * sx);
      const p = this.stage.project(c);
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    return { x0, y0, x1, y1 };
  }
  private readonly tmpV = new THREE.Vector3();

  shoveRoom(f: Fighter, from: THREE.Vector3, want: number): number {
    const dir = f.pos.clone().sub(from).setY(0);
    if (want <= 0 || dir.lengthSq() < 1e-6) return want;
    dir.normalize();
    const r = this.region();
    const m = Math.max(4, Math.round(Math.max(1, this.host.renderer.height) * 0.014));
    const p = new THREE.Vector3();
    const inside = (d: number): boolean => {
      const b = this.screenBox(f, p.copy(f.pos).addScaledVector(dir, d));
      if (b.x0 < r.x0 + m || b.x1 > r.x1 - m || b.y1 > r.y1 - m) return false;
      for (const a of r.avoid ?? []) if (b.x1 > a.x0 && b.x0 < a.x1 && b.y1 > a.y0 && b.y0 < a.y1) return false;
      return true;
    };
    if (inside(want)) return want;
    if (!inside(0)) return Math.min(want, 0.06);
    let lo = 0;
    let hi = want;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if (inside(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  screen(p: THREE.Vector3): { x: number; y: number; ok: boolean } {
    const s = this.stage.project(p);
    return {
      x: s.x,
      y: s.y,
      ok:
        s.depth < 1 &&
        s.x > -200 &&
        s.y > -200 &&
        s.x < this.host.renderer.width + 200 &&
        s.y < this.host.renderer.height + 200,
    };
  }

  floorAt(p: THREE.Vector3): THREE.Vector3 | null {
    return this.onFloor(p) ? this.ground(p, p.y) : null;
  }

  chipAnchor(f: Fighter): { x: number; y: number; ok: boolean; half: number } {
    const head = f.homeAt(1.02);
    const s = this.screen(head);
    const side = this.screen(head.clone().addScaledVector(this.groundAxes().right, Math.max(0.25, f.radius)));
    return { ...s, half: Math.abs(side.x - s.x) };
  }

  restLook(): { spacing: number | null; tallest: number } {
    const hero = this.hero;
    const H = Math.max(1, this.host.renderer.height);
    const crop = this.stage.crop;
    let tallest = 0;
    let spacing: number | null = null;
    const hr = hero && !hero.out ? this.rectOfBoxes([hero.box(true)], 0) : null;
    for (const f of this.fighters.values()) {
      if (f.out) continue;
      const r = this.rectOfBoxes([f.box(true)], 0);
      if (!r) continue;
      tallest = Math.max(tallest, (r.h / Math.max(1, crop.h)) * H);
      if (f !== hero && hr) {
        const g = (r.x - (hr.x + hr.w)) / Math.max(1, hr.w);
        spacing = spacing === null ? g : Math.min(spacing, g);
      }
    }
    return { spacing: spacing === null ? null : Math.round(spacing * 100) / 100, tallest: Math.round(tallest) };
  }

  pickAt(x: number, y: number, among?: string[]): string | null {
    let best: string | null = null;
    let bestD = Infinity;
    const tmp = new THREE.Vector3();
    for (const f of this.foes()) {
      if (among && !among.includes(f.id)) continue;
      const top = this.stage.project(f.at(1.05, tmp));
      const feet = this.stage.project(f.at(0, tmp));
      const mid = this.stage.project(f.at(0.55, tmp));
      const side = this.stage.project(tmp.copy(f.pos).add(new THREE.Vector3(f.radius, f.height * 0.55, 0)));
      const halfW = Math.max(30, Math.abs(side.x - mid.x) * 1.5);
      if (x < mid.x - halfW || x > mid.x + halfW || y < top.y - 24 || y > feet.y + 16) continue;
      const d = Math.hypot(x - mid.x, y - mid.y);
      if (d < bestD) {
        bestD = d;
        best = f.id;
      }
    }
    return best;
  }

  markTarget(id: string | null): void {
    this.ringFor = id;
    this.ring.visible = !!id;
  }

  update(dt: number, rawDt: number): void {
    this.time += rawDt;
    const st = this.stage;
    for (const f of this.fighters.values()) {
      f.update(dt);
      const a = f.actor;
      a.setLight(st.sampleLight(f.pos, this.ls), st.lampsNear(f.pos, this.lamps), dt);
      a.update(dt);
      if (f.gun) {
        f.gun.setLight(st.sampleLight(f.pos, this.ls), st.lampsNear(f.pos, this.lamps), dt);
        f.gun.update(dt);
      }
    }
    if (this.hero) {
      for (const p of this.props) {
        p.setLight(st.sampleLight(this.hero.pos, this.ls), st.lampsNear(this.hero.pos, this.lamps), dt);
        p.update(dt);
      }
    }
    this.fx.update(dt, st.camera);
    st.vfxTick(dt);
    this.punchK = damp(this.punchK, 0, 0.055, rawDt);
    const t = this.ringFor ? this.fighters.get(this.ringFor) : null;
    if (t && !t.out) {
      this.ringT += rawDt;
      this.ring.position.set(t.pos.x, t.home.y + 0.03, t.pos.z);
      this.ring.scale.setScalar(Math.max(0.5, t.radius * 1.7) * (1 + 0.06 * Math.sin(this.ringT * 5)));
      this.ringMat.opacity = 0.65 + 0.25 * Math.sin(this.ringT * 5);
    } else this.ring.visible = false;
    this.applyFrame(false);
    if (this.selfDraw) {
      st.update(rawDt);
      this.host.renderer.render(st.scene, st.camera, this.time);
    }
  }

  restage(): void {
    this.portrait = this.host.renderer.portrait;
    this.authored = this.resolveFormation();
    this.refit();
  }

  resetPlaces(): void {
    this.placeAll();
    this.applyFrame(true);
  }

  dispose(): void {
    for (const id of [...this.fighters.keys()]) this.remove(id);
    for (const p of this.props) p.dispose();
    this.props.length = 0;
    this.fx.dispose();
    this.stage.vfxClock = 'stage';
    this.ring.removeFromParent();
    this.ring.geometry.dispose();
    this.ringMat.dispose();
    if (this.restShade) {
      const mat = this.restShade.material as THREE.MeshBasicMaterial;
      this.restShade.removeFromParent();
      this.restShade.geometry.dispose();
      mat.map?.dispose();
      mat.dispose();
      this.restShade = null;
    }
    Reflect.deleteProperty(this.stage, 'update');
    this.stage.setDim(0, 0.01);
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }
}

export { UP };
