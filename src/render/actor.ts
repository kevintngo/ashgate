import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { assetUrl, hasAsset } from '../core/assets';
import { clamp01, damp, lerp, TAU } from '../core/math';
import modelsJson from '../data/models.json';
import { loadGltf, type GLTF } from './loader';
import { MAX_LAMPS, RIM_AMOUNT, lampFalloff, makeActorDepthMaterial, makeActorStandIn, makeActorUniforms, makeMirrorMaterial, makeOutlineMaterial, makeXrayMaterial, patchActorMaterial, type ActorUniforms } from './materials';
import { WORLD } from './shared';
import type { Body, LampPick, LightSample, V3 } from './stage';

export const LIGHT_KNEE = 1.6;
export const LIGHT_SLOPE = 0.15;
export const FLASH_KNEE = 3;
export const FLASH_SLOPE = 0.35;

export const LIGHT_SATURATION = 0.5;
export const FILL_FLOOR = 0.3;
const FILL_TINT = new THREE.Color(0.94, 1.0, 1.1);

export function desaturate(c: THREE.Color, keep: number): number {
  const y = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  c.r = y + (c.r - y) * keep;
  c.g = y + (c.g - y) * keep;
  c.b = y + (c.b - y) * keep;
  return y;
}

export const XRAY_HERO = new THREE.Color(0.62, 0.8, 1.0);
export const XRAY_FOE = new THREE.Color(1.0, 0.52, 0.14);

export interface AttachDef {
  bone: string;
  p?: V3;
  r?: V3;
  s?: number;
}
export interface ModelDef {
  file: string;
  height: number;
  radius: number;
  clips?: Record<string, string>;
  marks?: Record<string, number>;
  attach?: Record<string, AttachDef>;
  procedural?: boolean;
  color?: string;
  label?: string;
  prop?: boolean;
  outline?: boolean;
  hover?: number;
  loops?: string[];
}
export const MODELS = modelsJson as unknown as Record<string, ModelDef>;

export const DEFAULT_LOOPS: readonly string[] = ['idle', 'walk', 'run', 'guard', 'dormant', 'victory'];

const FALLBACK: Record<string, string[]> = {
  cast: ['attack'],
  attack2: ['attack'],
  guard: ['idle'],
  victory: ['idle'],
  run: ['walk', 'idle'],
  walk: ['idle'],
  wake: ['idle'],
  dormant: ['idle'],
};

interface Pose {
  y: number;
  fwd: number;
  side: number;
  pitch: number;
  roll: number;
  yaw: number;
  sx: number;
  sy: number;
}
const ZERO: Pose = { y: 0, fwd: 0, side: 0, pitch: 0, roll: 0, yaw: 0, sx: 1, sy: 1 };
const P = (o: Partial<Pose>): Pose => ({ ...ZERO, ...o });
const S = Math.sin;
const hump = (t: number, a: number, b: number): number => (t <= a || t >= b ? 0 : S(((t - a) / (b - a)) * Math.PI));

interface ProcClip {
  dur: number;
  loop: boolean;
  mark?: number;
  hold?: boolean;
  pose: (t: number, k: number, r: number) => Pose;
}

const PROC: Record<string, ProcClip> = {
  idle: { dur: 2.8, loop: true, pose: (t, k) => P({ y: 0.012 * k * S(t * TAU), sy: 1 + 0.014 * S(t * TAU), roll: 0.018 * S(t * TAU * 0.5 + 0.7) }) },
  walk: {
    dur: 0.92,
    loop: true,
    pose: (t, k) => P({ y: 0.035 * k * Math.abs(S(t * TAU)), roll: 0.045 * S(t * TAU), pitch: 0.06, sy: 1 - 0.02 * Math.abs(S(t * TAU)) }),
  },
  run: {
    dur: 0.62,
    loop: true,
    pose: (t, k) => P({ y: 0.07 * k * Math.abs(S(t * TAU)), roll: 0.06 * S(t * TAU), pitch: 0.16, sy: 1 - 0.035 * Math.abs(S(t * TAU)) }),
  },
  attack: {
    dur: 0.8,
    loop: false,
    mark: 0.42,
    pose: (t, k) => {
      const wind = hump(t, 0, 0.36);
      const lunge = hump(t, 0.3, 0.75);
      return P({ fwd: (-0.12 * wind + 0.55 * lunge) * k, y: 0.08 * k * hump(t, 0.3, 0.55), pitch: -0.18 * wind + 0.34 * lunge, sy: 1 - 0.06 * wind + 0.04 * lunge });
    },
  },
  attack2: {
    dur: 1.0,
    loop: false,
    mark: 0.5,
    pose: (t, k) => {
      const crouch = hump(t, 0, 0.42);
      const hop = hump(t, 0.36, 0.72);
      return P({ y: 0.38 * k * hop, fwd: 0.35 * k * hop, sy: 1 - 0.12 * crouch + 0.06 * hop, pitch: 0.2 * hop - 0.1 * crouch });
    },
  },
  cast: {
    dur: 1.0,
    loop: false,
    mark: 0.55,
    pose: (t, k) => {
      const up = hump(t, 0.1, 0.95);
      return P({ y: 0.14 * k * up, sy: 1 + 0.05 * up, pitch: -0.12 * up, roll: 0.05 * S(t * TAU * 3) * up });
    },
  },
  guard: { dur: 1.4, loop: true, pose: (t, k) => P({ sy: 0.9 + 0.01 * S(t * TAU), pitch: 0.12, fwd: -0.04 * k }) },
  hurt: {
    dur: 0.48,
    loop: false,
    pose: (t, k) => {
      const f = Math.pow(1 - t, 2);
      return P({ pitch: -0.32 * f * S(Math.min(1, t * 6) * Math.PI * 0.5), fwd: -0.14 * k * f, roll: 0.08 * f * S(t * 30), sy: 1 - 0.05 * f });
    },
  },
  ko: {
    dur: 0.95,
    loop: false,
    hold: true,
    pose: (t, _k, r) => {
      const e = t < 0.25 ? 0.15 * (t / 0.25) : 0.15 + 0.85 * Math.pow((t - 0.25) / 0.75, 2);
      const pitch = -1.45 * clamp01(e);
      return P({ pitch, y: r * Math.sin(-pitch) * 0.9, sy: 1 - 0.06 * clamp01(e), roll: 0.12 * clamp01(e) });
    },
  },
  victory: { dur: 1.2, loop: true, pose: (t, k) => P({ y: 0.12 * k * Math.abs(S(t * TAU)), sy: 1 + 0.04 * Math.abs(S(t * TAU)), pitch: -0.06 }) },
  dormant: { dur: 4.5, loop: true, pose: (t) => P({ sy: 0.74 + 0.012 * S(t * TAU), pitch: 0.38, fwd: 0.05 }) },
  wake: {
    dur: 1.5,
    loop: false,
    mark: 0.7,
    pose: (t, k) => {
      const e = clamp01(t / 0.85);
      const shudder = hump(t, 0.0, 0.5) * 0.04 * S(t * 60);
      return P({ sy: lerp(0.74, 1, e * e * (3 - 2 * e)), pitch: lerp(0.38, 0, e), roll: shudder, y: 0.06 * k * hump(t, 0.75, 1) });
    },
  },
  open: { dur: 0.8, loop: false, hold: true, pose: (t) => P({ sy: 1 + 0.3 * clamp01(t * 1.5) - 0.12 * hump(t, 0.5, 1), sx: 1 + 0.08 * hump(t, 0, 0.4) }) },
};

const lerpPose = (a: Pose, b: Pose, w: number): Pose => ({
  y: lerp(a.y, b.y, w),
  fwd: lerp(a.fwd, b.fwd, w),
  side: lerp(a.side, b.side, w),
  pitch: lerp(a.pitch, b.pitch, w),
  roll: lerp(a.roll, b.roll, w),
  yaw: lerp(a.yaw, b.yaw, w),
  sx: lerp(a.sx, b.sx, w),
  sy: lerp(a.sy, b.sy, w),
});

export interface PlayOptions {
  loop?: boolean;
  fade?: number;
  speed?: number;
}

interface Playing {
  name: string;
  loop: boolean;
  t: number;
  dur: number;
  speed: number;
  mark: number | null;
  proc: ProcClip | null;
  action: THREE.AnimationAction | null;
  hold: boolean;
  done: boolean;
  resolve: () => void;
  promise: Promise<void>;
  markWaiters: (() => void)[];
}

export class Actor implements Body {
  readonly object = new THREE.Group();
  readonly body = new THREE.Group();
  readonly u: ActorUniforms = makeActorUniforms();
  readonly dummy: boolean;
  castShadow = true;
  readonly light = { ambient: new THREE.Color(0.08, 0.09, 0.11), key: 1 };
  private mixer: THREE.AnimationMixer | null = null;
  private readonly clips = new Map<string, THREE.AnimationClip>();
  private cur: Playing | null = null;
  private fromPose: Pose = ZERO;
  private poseNow: Pose = ZERO;
  private fadeLeft = 0;
  private fadeDur = 0;
  private flashLeft = 0;
  private flashDur = 0;
  private readonly attached = new Map<string, THREE.Object3D>();
  private readonly owned: (THREE.Material | THREE.BufferGeometry | THREE.Texture)[] = [];
  private readonly mirrorable: THREE.Mesh[] = [];
  private mirrors: THREE.Mesh[] | null = null;
  private xrays: THREE.Mesh[] | null = null;
  xrayColor: THREE.Color | null;
  private figure = true;
  private lightInit = false;
  private hoverT = Math.random() * 10;

  constructor(
    readonly id: string,
    readonly def: ModelDef,
    model: THREE.Object3D | null,
    animations: THREE.AnimationClip[] = [],
  ) {
    this.object.name = `actor:${id}`;
    this.object.add(this.body);
    this.dummy = !model;
    this.u.uOutlineWidth.value = def.outline === true ? 1.1 : 0;
    this.xrayColor = def.prop ? null : id === 'neri' ? XRAY_HERO : XRAY_FOE;
    this.setFigure(!def.prop);
    this.body.add(model ? this.dress(model) : this.makeDummy());
    if (model && animations.length && !def.procedural) {
      this.mixer = new THREE.AnimationMixer(model);
      for (const c of animations) this.clips.set(c.name, c);
    }
    this.play('idle', { loop: true, fade: 0 });
  }

  get height(): number {
    return (this.def.height + (this.def.hover ?? 0)) * this.object.scale.y;
  }
  get radius(): number {
    return this.def.radius * this.object.scale.x;
  }
  get position(): THREE.Vector3 {
    return this.object.position;
  }
  get yaw(): number {
    return this.object.rotation.y;
  }
  set yaw(v: number) {
    this.object.rotation.y = v;
  }
  get clip(): string {
    return this.cur?.name ?? '';
  }

  private dress(model: THREE.Object3D): THREE.Object3D {
    const outlines: [THREE.Object3D, THREE.Mesh][] = [];
    const convert = (src: THREE.Material): THREE.MeshStandardMaterial => {
      let m: THREE.MeshStandardMaterial;
      if ((src as THREE.MeshStandardMaterial).isMeshStandardMaterial) m = (src as THREE.MeshStandardMaterial).clone();
      else {
        const b = src as THREE.MeshBasicMaterial;
        m = new THREE.MeshStandardMaterial({ color: b.color ?? 0xffffff, map: b.map ?? null, roughness: 0.7, metalness: 0, side: src.side, transparent: src.transparent, alphaTest: src.alphaTest });
      }
      this.owned.push(m);
      return patchActorMaterial(m, this.u);
    };
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.customDepthMaterial = makeActorDepthMaterial(this.u);
      mesh.frustumCulled = false;
      this.mirrorable.push(mesh);
      if (this.u.uOutlineWidth.value > 0) {
        const om = makeOutlineMaterial(this.u);
        this.owned.push(om);
        const line = this.twin(mesh, om);
        line.castShadow = false;
        outlines.push([mesh.parent ?? model, line]);
      }
    });
    for (const [parent, line] of outlines) parent.add(line);
    return model;
  }

  private twin(mesh: THREE.Mesh, mat: THREE.Material | THREE.Material[]): THREE.Mesh {
    let t: THREE.Mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const sk = mesh as THREE.SkinnedMesh;
      const s = new THREE.SkinnedMesh(sk.geometry, mat);
      s.bind(sk.skeleton, sk.bindMatrix);
      t = s;
    } else t = new THREE.Mesh(mesh.geometry, mat);
    t.frustumCulled = false;
    t.position.copy(mesh.position);
    t.quaternion.copy(mesh.quaternion);
    t.scale.copy(mesh.scale);
    return t;
  }

  setReflection(on: boolean): void {
    if (on && !this.mirrors) {
      this.mirrors = [];
      for (const mesh of this.mirrorable) {
        const src = mesh.material;
        const mk = (m: THREE.Material): THREE.Material => {
          const mm = makeMirrorMaterial(m as THREE.MeshStandardMaterial, this.u);
          this.owned.push(mm);
          return mm;
        };
        const tw = this.twin(mesh, Array.isArray(src) ? src.map(mk) : mk(src));
        tw.castShadow = false;
        tw.name = 'reflection';
        (mesh.parent ?? this.body).add(tw);
        this.mirrors.push(tw);
      }
    }
    if (this.mirrors) for (const m of this.mirrors) m.visible = on;
  }

  setXray(amount: number, order: number): void {
    if (!this.xrayColor) return;
    if (amount <= 0.001) {
      if (this.xrays) for (const m of this.xrays) m.visible = false;
      return;
    }
    if (!this.xrays) {
      this.xrays = [];
      const mat = makeXrayMaterial(this.u);
      this.owned.push(mat);
      for (const mesh of this.mirrorable) {
        const tw = this.twin(mesh, mat);
        tw.castShadow = false;
        tw.name = 'silhouette';
        (mesh.parent ?? this.body).add(tw);
        this.xrays.push(tw);
      }
    }
    const c = this.xrayColor;
    this.u.uXray.value.set(c.r, c.g, c.b, amount);
    for (const m of this.xrays) {
      m.visible = true;
      m.renderOrder = order;
    }
  }

  setReflectSpot(u: number, v: number, iu: number, iv: number, amount: number): void {
    this.u.uReflectSpot.value.set(u, v, iu, iv);
    this.u.uReflectAmt.value = amount;
  }

  private makeDummy(): THREE.Object3D {
    const d = this.def;
    const g = new THREE.Group();
    g.name = 'dummy';
    const r = d.radius;
    const squat = !!d.prop && d.height <= r * 4;
    const h = squat ? d.height : Math.max(d.height, r * 2 + 0.01);
    const add = (geo: THREE.BufferGeometry, col: THREE.ColorRepresentation, rough: number, metal: number): THREE.Mesh => {
      const mat = makeActorStandIn(this.u, col, { roughness: rough, metalness: metal });
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.customDepthMaterial = makeActorDepthMaterial(this.u);
      this.owned.push(geo, mat);
      g.add(m);
      this.mirrorable.push(m);
      if (this.u.uOutlineWidth.value > 0) {
        const om = makeOutlineMaterial(this.u);
        this.owned.push(om);
        g.add(new THREE.Mesh(geo, om));
      }
      return m;
    };
    const body = squat ? new THREE.BoxGeometry(r * 1.9, h, r * 1.4) : new THREE.CapsuleGeometry(r, h - 2 * r, 6, 20);
    body.translate(0, h / 2, 0);
    add(body, d.color ?? '#9a8f80', squat ? 0.7 : 0.55, 0.0);
    if (!d.prop || h > r * 4) {
      const nose = new THREE.ConeGeometry(Math.max(0.04, r * 0.34), Math.max(0.08, r * 0.75), 4, 1);
      nose.rotateX(Math.PI / 2);
      nose.translate(0, h * 0.7, r * 1.02);
      add(nose, '#d98f3e', 0.4, 0.85);
    }
    const hand = new THREE.Object3D();
    hand.name = 'hand_r';
    hand.position.set(-r * 1.05, h * 0.5, r * 0.25);
    g.add(hand);
    if (!d.prop) g.add(this.makeLabel(d.label ?? this.id, h));
    return g;
  }

  private makeLabel(text: string, h: number): THREE.Sprite {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 64;
    const c = cv.getContext('2d')!;
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-body').trim() || 'system-ui, sans-serif';
    c.font = `600 30px ${family}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.shadowColor = 'rgba(0, 0, 0, 0.75)';
    c.shadowBlur = 8;
    c.strokeStyle = 'rgba(6, 9, 14, 0.95)';
    c.lineWidth = 7;
    c.strokeText(text, 128, 33);
    c.shadowBlur = 0;
    c.fillStyle = '#f3ede2';
    c.fillText(text, 128, 33);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true });
    this.owned.push(tex, mat);
    const s = new THREE.Sprite(mat);
    s.name = 'label';
    const sc = 0.32 * Math.max(0.8, Math.min(1.6, h / 1.5));
    s.scale.set(sc * 4, sc, 1);
    s.position.set(0, h + sc * 0.8, 0);
    s.renderOrder = 900;
    return s;
  }

  hasClip(name: string): boolean {
    return this.resolveClip(name) !== null;
  }

  hasModelClip(name: string): boolean {
    return !!this.mixer && this.clips.has(this.def.clips?.[name] ?? name);
  }

  private resolveClip(name: string): { clip: THREE.AnimationClip | null; proc: ProcClip | null; as: string } | null {
    const tries = [name, ...(FALLBACK[name] ?? [])];
    if (this.mixer) {
      for (const n of tries) {
        const inner = this.def.clips?.[n] ?? n;
        const c = this.clips.get(inner);
        if (c) return { clip: c, proc: null, as: n };
      }
    }
    if (PROC[name]) return { clip: null, proc: PROC[name], as: name };
    for (const n of tries) if (PROC[n]) return { clip: null, proc: PROC[n], as: n };
    return null;
  }

  play(name: string, opts: PlayOptions = {}): Promise<void> {
    const r = this.resolveClip(name);
    const speed = opts.speed ?? 1;
    const fade = opts.fade ?? 0.2;
    if (this.cur && this.cur.name === name && this.cur.loop && !this.cur.done) {
      this.cur.speed = speed;
      if (this.cur.action) this.cur.action.timeScale = speed;
      return this.cur.promise;
    }
    const prev = this.cur;
    if (!r) {
      return Promise.resolve();
    }
    const loops = this.def.loops ?? DEFAULT_LOOPS;
    const loop =
      opts.loop ?? (r.proc ? r.proc.loop : loops.includes(name) || (r.as !== name && DEFAULT_LOOPS.includes(name) && loops.includes(r.as)));
    let resolve!: () => void;
    const promise = new Promise<void>((res) => (resolve = res));
    let action: THREE.AnimationAction | null = null;
    let dur: number;
    let mark: number | null = null;
    if (r.clip && this.mixer) {
      action = this.mixer.clipAction(r.clip);
      action.reset();
      action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = !loop;
      action.timeScale = speed;
      action.setEffectiveWeight(1);
      if (prev?.action && prev.action !== action && fade > 0) {
        action.play();
        prev.action.crossFadeTo(action, fade, false);
      } else {
        if (prev?.action && prev.action !== action) prev.action.stop();
        action.play();
      }
      dur = r.clip.duration;
      const m = this.def.marks?.[name] ?? this.def.marks?.[r.as];
      mark = m ?? (r.as.startsWith('attack') || r.as === 'cast' ? dur * 0.45 : null);
    } else {
      const proc = r.proc!;
      dur = proc.dur;
      const m = this.def.marks?.[name];
      mark = m ?? (proc.mark !== undefined ? proc.mark * dur : null);
      if (prev?.action) prev.action.fadeOut(fade);
    }
    this.fromPose = this.poseNow;
    this.fadeDur = this.fadeLeft = r.proc ? fade : 0;
    this.cur = { name, loop, t: 0, dur, speed, mark, proc: r.proc, action, hold: !!r.proc?.hold || name === 'ko' || name === 'open', done: false, resolve, promise, markWaiters: [] };
    if (prev && !prev.done) {
      prev.done = true;
      prev.resolve();
      for (const w of prev.markWaiters) w();
    }
    return promise;
  }

  waitMark(name?: string): Promise<void> {
    const c = this.cur;
    if (!c || c.done || (name && c.name !== name) || c.mark === null || c.t >= c.mark) return Promise.resolve();
    return new Promise((res) => c.markWaiters.push(res));
  }

  stop(): void {
    void this.play('idle', { loop: true });
  }

  flash(seconds = 0.14): void {
    this.flashDur = this.flashLeft = seconds;
  }
  setTint(color: THREE.ColorRepresentation, amount: number): void {
    const c = new THREE.Color(color);
    this.u.uTint.value.set(c.r, c.g, c.b, amount);
  }
  setDissolve(v: number): void {
    this.u.uDissolve.value = v;
  }
  setOutline(px: number): void {
    this.u.uOutlineWidth.value = px;
  }

  setLight(s: LightSample, lamps: readonly LampPick[], dt: number): void {
    const hl = this.lightInit ? 0.12 : 0;
    this.lightInit = true;
    const L = this.light;
    L.key = hl ? damp(L.key, s.sun, hl, dt) : s.sun;
    L.ambient.r = hl ? damp(L.ambient.r, s.ambient.r, hl, dt) : s.ambient.r;
    L.ambient.g = hl ? damp(L.ambient.g, s.ambient.g, hl, dt) : s.ambient.g;
    L.ambient.b = hl ? damp(L.ambient.b, s.ambient.b, hl, dt) : s.ambient.b;
    const amb = this.u.uAmbient.value.copy(L.ambient);
    const aLum = this.figure ? desaturate(amb, LIGHT_SATURATION) : FILL_FLOOR;
    if (aLum < FILL_FLOOR) {
      const add = FILL_FLOOR - aLum;
      amb.r += add * FILL_TINT.r;
      amb.g += add * FILL_TINT.g;
      amb.b += add * FILL_TINT.b;
    }
    const chest = this.tmpV.copy(this.object.position);
    chest.y += this.height * 0.55;
    const sun = WORLD.uSunColor.value;
    let direct = L.key * (sun.r * 0.2126 + sun.g * 0.7152 + sun.b * 0.0722);
    let burst = 0;
    const n = Math.min(MAX_LAMPS, lamps.length);
    for (let i = 0; i < n; i++) {
      const l = lamps[i];
      const lum = (l.color.r * 0.2126 + l.color.g * 0.7152 + l.color.b * 0.0722) * lampFalloff(l.p.distanceTo(chest), l.radius);
      if (l.transient) burst += lum;
      else direct += lum;
    }
    const k = direct > LIGHT_KNEE ? (LIGHT_KNEE + (direct - LIGHT_KNEE) * LIGHT_SLOPE) / direct : 1;
    const kb = burst > FLASH_KNEE ? (FLASH_KNEE + (burst - FLASH_KNEE) * FLASH_SLOPE) / burst : 1;
    this.lightScale = k;
    this.flashScale = kb;
    this.u.uKeyAmt.value = L.key * k;
    for (let i = 0; i < n; i++) {
      const l = lamps[i];
      this.u.uLampPos.value[i].copy(l.p);
      const c = this.tmpC.copy(l.color);
      const s = l.transient ? kb : k;
      if (this.figure && !l.transient) desaturate(c, LIGHT_SATURATION);
      this.u.uLampColor.value[i].set(c.r * s, c.g * s, c.b * s);
      this.u.uLampRadius.value[i] = l.radius;
    }
    this.u.uLampN.value = n;
  }
  lightScale = 1;
  flashScale = 1;
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpC = new THREE.Color();

  setFigure(on: boolean): void {
    this.figure = on;
    this.u.uRim.value.w = on ? RIM_AMOUNT : 0;
  }
  get isFigure(): boolean {
    return this.figure;
  }

  bone(name: string): THREE.Object3D | null {
    return this.body.getObjectByName(name) ?? null;
  }

  attach(slot: string, child: Actor | THREE.Object3D): void {
    const obj = child instanceof Actor ? child.object : child;
    if (child instanceof Actor) child.setFigure(this.figure);
    const a = this.def.attach?.[slot];
    const at = (a && this.bone(a.bone)) || this.bone('hand_r') || this.body;
    this.detach(slot);
    obj.position.fromArray(a?.p ?? [0, 0, 0]);
    obj.rotation.set(...((a?.r ?? [0, 0, 0]) as V3));
    obj.scale.setScalar(a?.s ?? 1);
    if (this.dummy && child instanceof Actor && child.dummy) {
      obj.position.set(0, -child.def.height * 0.35, 0);
    }
    at.add(obj);
    this.attached.set(slot, obj);
  }

  detach(slot: string): void {
    const o = this.attached.get(slot);
    if (o) o.removeFromParent();
    this.attached.delete(slot);
  }

  update(dt: number): void {
    this.object.getWorldPosition(this.u.uAxis.value);
    const c = this.cur;
    if (c && !c.done) {
      c.t += dt * c.speed;
      if (c.mark !== null && c.t >= c.mark && c.markWaiters.length) {
        for (const w of c.markWaiters.splice(0)) w();
      }
      if (!c.loop && c.t >= c.dur) {
        c.done = true;
        c.resolve();
        if (!c.hold) void this.play('idle', { loop: true, fade: 0.25 });
      }
    }
    this.mixer?.update(dt);
    let pose = ZERO;
    if (c?.proc) {
      const k = this.def.height / 1.72;
      const phase = c.loop ? (c.t / c.dur) % 1 : clamp01(c.t / c.dur);
      pose = c.proc.pose(phase, k, this.def.radius);
    }
    if (this.fadeLeft > 0) {
      this.fadeLeft = Math.max(0, this.fadeLeft - dt);
      const w = 1 - this.fadeLeft / Math.max(1e-4, this.fadeDur);
      pose = lerpPose(this.fromPose, pose, w * w * (3 - 2 * w));
    }
    this.poseNow = pose;
    const b = this.body;
    const hover = this.def.hover ?? 0;
    if (hover) this.hoverT += dt;
    b.position.set(pose.side, pose.y + (hover ? hover + 0.045 * Math.sin(this.hoverT * 2.3) : 0), pose.fwd);
    b.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
    b.scale.set(pose.sx, pose.sy, pose.sx);
    if (this.flashLeft > 0) {
      this.flashLeft = Math.max(0, this.flashLeft - dt);
      this.u.uFlash.value = Math.pow(this.flashLeft / this.flashDur, 1.5);
    } else this.u.uFlash.value = 0;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.mixer?.stopAllAction();
    for (const o of this.owned) o.dispose();
  }
}

export class ModelLibrary {
  private readonly cache = new Map<string, Promise<GLTF | null>>();

  def(id: string): ModelDef {
    const d = MODELS[id];
    if (d) return d;
    return { file: `models/${id}.glb`, height: 1.6, radius: 0.35, label: id };
  }

  has(id: string): boolean {
    return hasAsset(this.def(id).file);
  }

  private load(id: string): Promise<GLTF | null> {
    let p = this.cache.get(id);
    if (!p) {
      const d = this.def(id);
      p = hasAsset(d.file)
        ? loadGltf(assetUrl(d.file)).catch((e: unknown) => {
            console.warn(`model ${id}: ${String(e)}; using a stand-in`);
            return null;
          })
        : Promise.resolve(null);
      this.cache.set(id, p);
    }
    return p;
  }

  preload(ids: string[]): Promise<unknown> {
    return Promise.all(ids.map((i) => this.load(i)));
  }

  async spawn(id: string): Promise<Actor> {
    const g = await this.load(id);
    if (!g) return new Actor(id, this.def(id), null);
    const scene = cloneSkinned(g.scene);
    return new Actor(id, this.def(id), scene, g.animations);
  }
}
