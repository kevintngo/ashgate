import '../ui/theme.css';
import * as THREE from 'three';
import { ModelLibrary, type Actor } from '../render/actor';
import { Renderer } from '../render/renderer';
import { Stage, type LampPick, type LightSample } from '../render/stage';
import type { FxTiming } from './vfx';
import { Vfx } from './vfx';

const q = new URLSearchParams(location.search);
const flag = (k: string): boolean => q.has(k) && q.get(k) !== '0' && q.get(k) !== 'false';
const num = (k: string): number | null => {
  const v = q.get(k);
  return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
};

class Body {
  constructor(readonly actor: Actor) {}
  get pos(): THREE.Vector3 {
    return this.actor.object.position;
  }
  get height(): number {
    return this.actor.height;
  }
  get radius(): number {
    return this.actor.radius;
  }
  at(frac: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + this.height * frac, this.pos.z);
  }
  chest(out = new THREE.Vector3()): THREE.Vector3 {
    const d = this.actor.def;
    return out.set(this.pos.x, this.pos.y + ((d.hover ?? 0) + d.height * 0.58) * this.actor.object.scale.y, this.pos.z);
  }
}

interface Ctx {
  vfx: Vfx;
  hero: Body;
  foes: Body[];
  boss: Body | null;
  cam: THREE.PerspectiveCamera;
}
interface Recipe {
  boss?: boolean;
  cast?: string[];
  frames?: number[];
  play(c: Ctx): FxTiming;
}

const v3 = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
function tip(c: Ctx, toward: THREE.Vector3): THREE.Vector3 {
  const p = c.hero.at(0.78);
  const d = toward.clone().sub(p).setY(0).normalize();
  return p.addScaledVector(d, 0.55);
}
function camAxes(c: Ctx, at: THREE.Vector3): { right: THREE.Vector3; toCam: THREE.Vector3 } {
  const right = v3(1, 0, 0).applyQuaternion(c.cam.quaternion).setY(0).normalize();
  const toCam = c.cam.position.clone().sub(at).setY(0).normalize();
  return { right, toCam };
}
function gunAt(b: Body, target: THREE.Vector3): { muzzle: THREE.Vector3; dir: THREE.Vector3; side: THREE.Vector3 } {
  const chest = b.at(0.62);
  const dir = target.clone().sub(chest).normalize();
  const side = v3(-dir.z, 0, dir.x);
  const muzzle = chest.addScaledVector(dir, 0.6).addScaledVector(side, 0.12);
  return { muzzle, dir: target.clone().sub(muzzle).normalize(), side };
}
const DEFAULT_CAST = ['trooper', 'drone', 'trooper'];
const ARC_FRAMES = [-0.1, 0.005, 0.03, 0.08, 0.15, 0.3, 0.6, 1.0].map((d) => +(0.445 + d).toFixed(3));
const span = (end: number, a = 0.06, b = 0.8): number[] => Array.from({ length: 6 }, (_, i) => +(end * (a + ((b - a) * i) / 5)).toFixed(3));

const RECIPES: Record<string, Recipe> = {
  blaze: { frames: [0.3, 0.5, 0.6, 0.8, 1.06, 2.0], play: (c) => c.vfx.blaze(tip(c, c.foes[0].chest()), c.foes[0].chest(), 1) },
  blazeWarden: { boss: true, frames: [0.3, 0.5, 0.62, 0.85, 1.1, 2.2], play: (c) => c.vfx.blaze(tip(c, c.boss!.chest()), c.boss!.chest(), c.boss!.height / 1.6) },
  gale: { frames: [0.25, 0.45, 0.65, 0.85, 1.1, 1.6], play: (c) => c.vfx.gale(c.hero.at(0.5), c.foes.map((f) => f.chest())) },
  shatter: {
    frames: [0.12, 0.3, 0.55, 0.72, 1.0, 2.0],
    play: (c) => {
      const f = c.foes[0];
      const s = c.vfx.shatter(f.pos.clone(), f.height, f.radius);
      c.vfx.after(s.time + 0.2, () => s.crack());
      return { hit: s.time + 0.2, end: s.time + 0.2 + 3.4 };
    },
  },
  restore: { frames: [0.15, 0.4, 0.7, 1.0, 1.4, 2.0], play: (c) => c.vfx.restore(c.hero.pos.clone(), c.hero.height) },
  guard: { play: (c) => c.vfx.guard(c.hero.pos.clone(), c.hero.height) },
  warmth: { play: (c) => c.vfx.warmth(c.hero.pos.clone()) },
  stormCut: {
    frames: [0.08, 0.16, 0.3, 0.45, 0.62, 0.9],
    play: (c) => {
      const pts = c.foes.map((f) => f.chest());
      const mid = pts.reduce((a, p) => a.add(p), v3()).multiplyScalar(1 / pts.length);
      const { right, toCam } = camAxes(c, mid);
      let end = 0;
      for (let k = 0; k < 3; k++) c.vfx.after(k * 0.28, () => void c.vfx.stormCut(pts, k, right, toCam));
      end = 0.56 + 1.1;
      return { hit: 0.12, end };
    },
  },
  impact: {
    frames: [0.03, 0.1, 0.25, 0.48, 0.6, 0.9],
    play: (c) => {
      c.vfx.impact(c.foes[0].chest());
      c.vfx.after(0.45, () => void c.vfx.impact(c.foes[2].chest(), { heavy: true }));
      return { hit: 0, end: 2 };
    },
  },
  breakBurst: { frames: [0.04, 0.12, 0.25, 0.45, 0.8, 1.3], play: (c) => c.vfx.breakBurst(c.foes[0].chest(), c.foes[0].pos.clone(), 1) },
  gunfire: {
    frames: [0.02, 0.1, 0.19, 0.3, 0.6, 1.4],
    play: (c) => {
      const shooter = c.foes[0];
      const target = c.hero.chest();
      const g = gunAt(shooter, target);
      const misses = [c.hero.pos.clone().add(v3(0.6, 0, 0.4)), c.hero.at(0.7).add(v3(0.25, 0, 0.1)), target.clone()];
      const t = c.vfx.tracers(g.muzzle, misses[0], 1, 0);
      for (let i = 0; i < 3; i++) {
        c.vfx.after(i * 0.09, () => {
          c.vfx.muzzleFlash(g.muzzle, g.dir, 1);
          c.vfx.cases(g.muzzle.clone().addScaledVector(g.side, 0.1), g.side, 1);
          if (i > 0) c.vfx.tracers(g.muzzle, misses[i], 1, 0);
        });
      }
      const fly = (p: THREE.Vector3): number => g.muzzle.distanceTo(p) / 70;
      c.vfx.after(fly(misses[0]), () => void c.vfx.bulletImpact(misses[0], v3(0, 1, 0), 'deck'));
      c.vfx.after(0.09 + fly(misses[1]), () => {
        c.vfx.bulletImpact(misses[1], g.dir.clone().negate(), 'steel');
        c.vfx.ricochet(misses[1], g.dir.clone().reflect(v3(0, 0, 1)).add(v3(0, 0.6, 0)));
      });
      c.vfx.after(0.18 + fly(misses[2]), () => void c.vfx.bulletImpact(misses[2], g.dir.clone().negate(), 'neri'));
      return { hit: t.hit, end: 3 };
    },
  },
  aimedShot: {
    frames: [0.012, 0.03, 0.065, 0.12, 0.35, 1.2],
    play: (c) => {
      const g = gunAt(c.foes[0], c.hero.chest());
      const target = c.hero.chest();
      const travel = 0.06;
      c.vfx.muzzleFlash(g.muzzle, g.dir, 1.6);
      c.vfx.tracer(g.muzzle, target, travel, 1.6);
      c.vfx.after(travel, () => void c.vfx.bulletImpact(target, g.muzzle.clone().sub(target), 'neri'));
      return { hit: travel, end: 2 };
    },
  },
  burner: {
    frames: [0.08, 0.25, 0.45, 0.75, 1.1, 1.9],
    play: (c) => {
      const d = c.foes[1];
      const g = gunAt(d, c.hero.chest());
      return c.vfx.burner(d.chest().addScaledVector(g.dir, d.radius * 0.8), c.hero.chest());
    },
  },
  machineDeath: { frames: [0.1, 0.45, 0.68, 0.95, 1.6, 3.4], play: (c) => c.vfx.machineDeath(c.foes[0].chest(), c.foes[0].pos.clone(), c.foes[0].height, false) },
  slump: { play: (c) => c.vfx.slump(c.foes[0].pos.clone()) },
  burnTick: { play: (c) => c.vfx.burnTick(c.hero.chest()) },
  vent: {
    boss: true,
    frames: [0.1, 0.25, 0.45, 0.7, 1.2, 2.2],
    play: (c) => {
      const b = c.boss!;
      const from = b.at(0.95);
      return c.vfx.vent(from, c.hero.chest());
    },
  },
  ram: { boss: true, frames: [0.03, 0.12, 0.3, 0.6, 1.0, 1.6], play: (c) => c.vfx.ram(c.hero.chest(), c.hero.pos.clone()) },
  grasp: { boss: true, play: (c) => c.vfx.grasp(c.hero.chest(), camAxes(c, c.hero.pos).right) },
  chargeIn: { boss: true, play: (c) => c.vfx.chargeIn(c.boss!.at(0.72), Math.max(1.6, c.boss!.radius * 2.2)) },
  blast: { boss: true, frames: [0.04, 0.1, 0.2, 0.45, 1.0, 2.6], play: (c) => c.vfx.blast(c.boss!.at(0.72), c.hero.chest(), c.hero.pos.clone()) },
  wake: { boss: true, play: (c) => c.vfx.wake(c.boss!.at(0.72), c.boss!.pos.clone(), c.boss!.height) },
  shutters: { boss: true, play: (c) => c.vfx.shutters(c.boss!.at(0.72), c.boss!.height, camAxes(c, c.boss!.pos).right) },
  machineDeathBig: { boss: true, frames: [0.15, 0.45, 0.7, 1.0, 1.8, 3.6], play: (c) => c.vfx.machineDeath(c.boss!.at(0.72), c.boss!.pos.clone(), c.boss!.height, true) },
  overload: {
    boss: true,
    frames: [0.14, 0.45, 0.75, 1.02, 1.4, 3.2],
    play: (c) => {
      const b = c.boss!;
      for (let i = 0; i < 3; i++) c.vfx.after(i * 0.89, () => void c.vfx.blast(b.at(0.72), c.hero.chest(), c.hero.pos.clone()));
      return { hit: 0.1, end: 2 * 0.89 + 3 };
    },
  },
  debrisDeck: { frames: [1.2, 1.8, 2.4, 2.9, 3.3, 3.8], play: (c) => c.vfx.machineDeath(c.foes[0].chest(), c.foes[0].pos.clone(), c.foes[0].height, false) },
  debrisCore: {
    boss: true,
    frames: [1.2, 1.8, 2.4, 2.9, 3.3, 3.8],
    play: (c) => {
      const b = c.boss!;
      const drone = c.hero.pos.clone().lerp(b.pos, 0.45);
      c.vfx.machineDeath(drone.clone().setY(drone.y + 1.1), drone, 1.0, false);
      return c.vfx.machineDeath(b.at(0.72), b.pos.clone(), b.height, true);
    },
  },
  arc: { cast: ['trooper', 'trooper'], frames: ARC_FRAMES, play: (c) => c.vfx.arc(c.hero.at(0.78), c.foes[0].chest(), [c.foes[1].chest()], Math.max(1, c.foes[0].height / 1.6)) },
  arcSwarm: { cast: ['drone', 'crawler', 'drone'], frames: ARC_FRAMES, play: (c) => c.vfx.arc(c.hero.at(0.78), c.foes[1].chest(), [c.foes[0].chest(), c.foes[2].chest()], Math.max(1, c.foes[1].height / 1.6)) },
  arcWarden: { boss: true, frames: ARC_FRAMES, play: (c) => c.vfx.arc(c.hero.at(0.78), c.boss!.chest(), [], Math.max(1, c.boss!.height / 1.6)) },
  vapour: { frames: [0, 1, 2, 3, 4, 5], play: () => ({ hit: 0, end: 6 }) },
  vapourCore: { boss: true, frames: [0, 1, 2, 3, 4, 5], play: () => ({ hit: 0, end: 6 }) },
};

const fxName = q.get('fx') && RECIPES[q.get('fx')!] ? q.get('fx')! : 'blaze';
const stageId = q.get('stage') ?? (RECIPES[fxName].boss ? 'arena_core' : 'arena_deck');
const slow = num('slow') ?? 1;
const manual = flag('manual');

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const pr = num('pr');
renderer.pinPixelRatio(pr ?? renderer.maxPixelRatio);
const models = new ModelLibrary();

interface Handle {
  ready: boolean;
  error: string | null;
  names: string[];
  stage: string;
  cast: string;
  castOf(name: string): string;
  t: number;
  timing: FxTiming | null;
  play(name: string): FxTiming;
  step(seconds: number): void;
  stats(): Record<string, number>;
  frames(name: string): number[];
  perfAt(name: string, t: number, n?: number): Record<string, number>;
  loadMs?: number;
}
const handle: Handle = {
  ready: false,
  error: null,
  names: Object.keys(RECIPES),
  stage: stageId,
  cast: (RECIPES[fxName].cast ?? DEFAULT_CAST).join(','),
  castOf: (name: string) => (RECIPES[name]?.cast ?? DEFAULT_CAST).join(','),
  t: 0,
  timing: null,
  play: () => ({ hit: 0, end: 0 }),
  step: () => undefined,
  stats: () => ({}),
  frames: () => [],
  perfAt: () => ({}),
};
(window as unknown as { __vfx: Handle }).__vfx = handle;

async function main(): Promise<void> {
  const stage = await Stage.load(stageId, renderer, { tiles: false });
  stage.vfxClock = 'external';
  const vfx = stage.vfx as unknown as Vfx | null;
  if (!vfx || !(vfx instanceof Vfx)) throw new Error('the stage has no effects library');
  vfx.setQuality(flag('auto') ? 'auto' : 'high');
  vfx.rand.seed(num('seed') ?? 1);
  const t0 = performance.now();
  await vfx.preload('all');
  handle.loadMs = Math.round(performance.now() - t0);

  const portrait = renderer.height >= renderer.width;
  const fs = stage.data.formations;
  const f = portrait ? (fs?.portrait ?? fs?.landscape) : (fs?.landscape ?? fs?.portrait);
  const place = async (id: string, sp: { p: number[]; yaw?: number } | undefined, fallback: THREE.Vector3): Promise<Body> => {
    const a = await models.spawn(id);
    const p = sp ? v3(sp.p[0], sp.p[1], sp.p[2]) : fallback;
    a.object.position.copy(p);
    a.yaw = sp?.yaw ?? 0;
    stage.add(a);
    return new Body(a);
  };
  const hero = await place('neri', f?.hero, v3(-2, 0, -1));
  const boss = stageId === 'arena_core' ? await place('warden', f?.boss, v3(2, 0, -4)) : null;
  const foes: Body[] = [];
  if (!boss) {
    const kinds = RECIPES[fxName].cast ?? DEFAULT_CAST;
    for (let i = 0; i < kinds.length; i++) foes.push(await place(kinds[i], f?.foes?.[i], v3(2 + i, 0, -3 - i)));
  } else foes.push(boss);
  const bodies = [hero, ...foes.filter((b) => b !== boss), ...(boss ? [boss] : [])];
  if (portrait && !flag('spread')) {
    const mid = v3();
    for (const b of bodies) mid.add(b.pos);
    mid.multiplyScalar(1 / bodies.length);
    for (const b of bodies) b.actor.object.position.sub(mid).multiplyScalar(0.55).add(mid);
  }
  const boxes = bodies.map((b) => new THREE.Box3().setFromCenterAndSize(b.at(0.5), v3(b.radius * 2, b.height, b.radius * 2)));
  stage.frame(boxes, { pad: 0.32, smooth: false });
  stage.applyLight();
  stage.snap();
  for (let i = 0; i < 90; i++) stage.update(1 / 60);
  const ctx: Ctx = { vfx, hero, foes, boss, cam: stage.camera };

  const ls: LightSample = { tint: new THREE.Color(), sun: 1, color: new THREE.Color(), ambient: new THREE.Color() };
  const lamps: LampPick[] = [];
  let time = 0;
  let cpuAcc = 0;
  let cpuN = 0;
  const tick = (dt: number, raw: number): void => {
    for (const b of bodies) {
      b.actor.setLight(stage.sampleLight(b.pos, ls), stage.lampsNear(b.pos, lamps), dt);
      b.actor.update(dt);
    }
    const c0 = performance.now();
    stage.vfxTick(dt);
    cpuAcc += performance.now() - c0;
    cpuN++;
    stage.update(raw);
  };
  const draw = (): void => renderer.render(stage.scene, stage.camera, time, stage.actors);

  let current = fxName;
  let started = 0;
  const play = (name: string): FxTiming => {
    const r = RECIPES[name];
    if (!r) throw new Error(`no recipe ${name}`);
    vfx.clear();
    vfx.rand.seed(num('seed') ?? 1);
    current = name;
    started = time;
    handle.t = 0;
    const t = r.play(ctx);
    handle.timing = t;
    return t;
  };
  handle.play = play;
  handle.step = (seconds: number): void => {
    const n = Math.max(1, Math.round(seconds * 60));
    const dt = seconds / n;
    for (let i = 0; i < n; i++) {
      time += dt;
      handle.t = time - started;
      tick(dt, dt);
    }
    draw();
  };
  handle.stats = () => vfx.stats();
  handle.frames = (name: string) => RECIPES[name]?.frames ?? span((handle.timing?.end ?? 2) || 2);
  handle.perfAt = (name: string, at: number, n = 40): Record<string, number> => {
    const gl = renderer.gl.getContext();
    const px = new Uint8Array(4);
    const timeDraws = (): number => {
      draw();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      return (performance.now() - t0) / n;
    };
    play(name);
    cpuAcc = 0;
    cpuN = 0;
    handle.step(Math.max(0, at - 0.15));
    cpuAcc = 0;
    cpuN = 0;
    handle.step(0.15);
    const cpu = cpuAcc / Math.max(1, cpuN);
    const st = vfx.stats();
    const live = vfx.live;
    const withFx = timeDraws();
    vfx.clear();
    handle.step(1 / 60);
    const base = timeDraws();
    return { frameMs: +withFx.toFixed(2), baseMs: +base.toFixed(2), fxMs: +(withFx - base).toFixed(2), updateMs: +cpu.toFixed(3), live, ...st, buffer: renderer.bufferWidth * 10000 + renderer.bufferHeight };
  };

  let hud: HTMLElement | null = null;
  if (flag('hud')) {
    hud = document.createElement('div');
    Object.assign(hud.style, { position: 'absolute', left: '10px', top: '10px', color: '#e8eef5', font: '500 14px "IBM Plex Sans Condensed", sans-serif', textShadow: '0 1px 2px #000, 0 0 6px #000', pointerEvents: 'none' });
    document.body.appendChild(hud);
  }
  if (flag('ui')) {
    const bar = document.createElement('div');
    Object.assign(bar.style, { position: 'absolute', left: '0', right: '0', bottom: '0', display: 'flex', gap: '6px', padding: '10px', flexWrap: 'wrap', justifyContent: 'center' });
    for (const n of Object.keys(RECIPES)) {
      if (!!RECIPES[n].boss !== !!boss) continue;
      const b = document.createElement('button');
      b.textContent = n;
      Object.assign(b.style, { font: '500 14px "IBM Plex Sans Condensed", sans-serif', padding: '6px 10px', borderRadius: '6px', border: '1px solid #6b7684', background: 'rgba(8,12,18,0.6)', color: '#e8eef5' });
      b.onclick = () => void play(n);
      bar.appendChild(b);
    }
    document.body.appendChild(bar);
  }

  play(current);
  handle.ready = true;
  let last = -1;
  const frame = (t: number): void => {
    requestAnimationFrame(frame);
    const raw = last < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, (t - last) / 1000));
    last = t;
    if (!manual) {
      const dt = raw * slow;
      time += dt;
      handle.t = time - started;
      tick(dt, raw);
      if (handle.timing && handle.t > handle.timing.end + 0.8) play(current);
    }
    if (hud) hud.textContent = `${current}  ${handle.t.toFixed(2)} s  live ${vfx.live}`;
    draw();
  };
  requestAnimationFrame(frame);
}

main().catch((e: unknown) => {
  handle.error = String(e);
  console.error(e);
});
