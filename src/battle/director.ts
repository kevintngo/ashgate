import * as THREE from 'three';
import { Clock } from '../core/clock';
import { finePointer } from '../core/device';
import { ease } from '../core/math';
import { Rng } from '../core/rng';
import { tween } from '../core/tween';
import {
  ARTS,
  CORES,
  ENCOUNTERS,
  FOES,
  ITEMS,
  MOVES,
  RULES,
  TIMING,
  type Element,
  type FoeKind,
  type Grade,
} from '../data/defs';
import { MODELS } from '../render/actor';
import {
  BOTS,
  botCommand,
  botParry,
  commit,
  createBattle,
  heroOut,
  next,
  resolveFoe,
  summary,
  turnLine,
  type BattleEvent,
  type BattleSetup,
  type BattleState,
  type BotOpts,
  type Command,
  type CommandInfo,
  type FoeAction,
  type FoeView,
  type Intent,
  type Resolution,
  type Step,
} from '../sim';
import { Hud, type ChoosePorts, type Choice, type VictoryData, type Who } from '../ui/battle/hud';
import { Arena, type CastSpot } from './arena';
import type { Fighter } from './fighter';
import {
  AIM_IN,
  GUN_MOVES,
  ROUND_FLIGHT,
  SHOT_ONSETS,
  VOLT_CRACK,
  isGunMove,
  roundMarkNames,
  type GunMoveId,
} from './gunfire';
import { RING_REACH, ringSpot, TimingRing } from './timing';
import type { BattleHost, BattleRequest, BattleResult, BattleStats } from './types';
import type { ArcTiming } from '../vfx';

type V3 = THREE.Vector3;
type Phase = 'idle' | 'loading' | 'opening' | 'hero' | 'foe' | 'victory' | 'defeat' | 'done';
type Awaiting = 'command' | 'timing' | 'parry' | 'dismiss' | null;
type EventOf<T extends BattleEvent['type']> = Extract<BattleEvent, { type: T }>;

interface Style {
  kind: 'strike' | 'storm' | 'art' | 'guard' | 'item' | 'foe' | 'none';
  element?: Element | null;
  source?: Fighter | null;
  target?: Fighter | null;
  move?: string;
  onHit?: (e: EventOf<'damage'>) => number | void;
  due?: Map<string, number>;
  jolts?: Set<string>;
  early?: Map<BattleEvent, Promise<void>>;
}

interface FoeMirror {
  intent: Intent | null;
  overload: number | null;
  broken: boolean;
  shelled: boolean;
  notWeak: Element[];
}

interface ParryWatch {
  preset: Grade | null;
  grade: Grade | null;
}

interface GunSync {
  move: GunMoveId;
  clip: string;
  rounds: { mark: number; sound: number; ms: number }[];
  heard: number[];
  markLag: number | null;
  aim: { yaw: number; pitch: number }[];
}

interface FoePlan {
  D: number;
  heavy: boolean;
  approach?: () => Promise<void>;
  blow?: (k: number, closeIn: number, parry: ParryWatch) => Promise<void>;
  perform?: () => Promise<void>;
  home?: boolean;
}

const NONE: Style = { kind: 'none' };
const HERO_WHO: Who = { name: 'Neri', kind: 'hero', letter: null, boss: false };
const HERO_CUT: BattleEvent['type'][] = ['phase', 'turn', 'xp', 'end'];
const VOLT_SPARKS = ['#ffffff', '#f1ebff', '#d9c8ff', '#b9a2ff'];
const FOE_CUT: BattleEvent['type'][] = ['turn', 'xp', 'end'];
const UP = new THREE.Vector3(0, 1, 0);
const OWN_BLOW = new Set(['ram', 'overload', 'burner', 'vent', 'grasp']);

function offLine(barrel: V3, line: V3): { yaw: number; pitch: number } {
  const d = (r: number): number => Math.round(THREE.MathUtils.radToDeg(r) * 10) / 10;
  let yaw = Math.atan2(barrel.x, barrel.z) - Math.atan2(line.x, line.z);
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  const pitch =
    Math.asin(THREE.MathUtils.clamp(barrel.y / barrel.length(), -1, 1)) -
    Math.asin(THREE.MathUtils.clamp(line.y / line.length(), -1, 1));
  return { yaw: d(yaw), pitch: d(pitch) };
}
const SFX_UI = {
  tap: 'ui_tap',
  confirm: 'ui_confirm',
  back: 'ui_back',
  error: 'ui_error',
} as const;

class Halt extends Error {
  constructor() {
    super('battle disposed');
  }
}

function idOf(cmd: Command): string {
  switch (cmd.kind) {
    case 'art':
      return `art:${cmd.art}`;
    case 'item':
      return `item:${cmd.item}`;
    default:
      return cmd.kind;
  }
}

function whoOf(v: FoeView): Who {
  const m = /\s([A-P])$/.exec(v.name);
  return { name: v.name, kind: v.kind, letter: m ? m[1] : null, boss: v.boss };
}

function cutAt(evs: BattleEvent[], from: number, types: BattleEvent['type'][]): number {
  for (let i = from; i < evs.length; i++) if (types.includes(evs[i].type)) return i;
  return evs.length;
}

export class Director {
  private readonly clock = new Clock();
  private fakeMs = 0;
  private baseScale = 1;
  private frozen = false;
  private hud: Hud | null = null;
  private arena: Arena | null = null;
  private s: BattleState | null = null;
  private setup: BattleSetup | null = null;
  private phase: Phase = 'idle';
  private awaiting: Awaiting = null;
  private auto: { bot: BotOpts; rng: Rng } | null = null;
  private autoName: string | null = null;
  private autoWake: (() => void) | null = null;
  private readonly rings = new Set<TimingRing>();
  private ringAt: (() => V3) | null = null;
  private readonly mirror = new Map<string, FoeMirror>();
  private readonly sights = new Map<string, { stop(fade?: number): void }>();
  private firing: string | null = null;
  private guarding = false;
  private snapUntil = -1;
  private readonly gunSync: GunSync[] = [];
  private acts = 0;
  private lastAct: { actor: string; name: string; kind: string } | null = null;
  private readonly lead = new Map<string, number>();
  private readonly sightOff = new Map<string, { yaw: number; pitch: number }>();
  private pushed: string[] = [];
  private gust = false;
  private spoils: {
    xp: number | null;
    levels: VictoryData['levels'];
    items: VictoryData['items'];
  } = { xp: null, levels: [], items: [] };
  private readonly tips = { offence: 0, defence: 0 };
  private startedAt = 0;
  private disposed = false;
  private readonly offs: (() => void)[] = [];
  private panelAt = 0;
  private readonly pauseOn = new Set<string>();
  private paused: string | null = null;
  private resumeFn: (() => void) | null = null;
  private readonly tmp = new THREE.Vector3();
  played = 0;
  mismatches = 0;

  constructor(private readonly host: BattleHost) {}

  async run(req: BattleRequest): Promise<BattleResult & { stats: BattleStats }> {
    if (this.phase !== 'idle') throw new Error('battle: one run per battle mode');
    const enc = ENCOUNTERS[req.encounterId];
    if (!enc) throw new Error(`battle: unknown encounter ${String(req.encounterId)}`);
    this.phase = 'loading';
    const seed = req.seed ?? (Math.random() * 2 ** 31) >>> 0;
    this.setup = {
      encounter: enc.id,
      hero: structuredClone(req.hero),
      seed,
      ambush: req.advantage === 'foe' ? 'foes' : req.advantage,
      assist: !!req.assist,
    };
    const hud = new Hud(this.host.uiRoot);
    this.hud = hud;
    hud.setSpeed(this.baseScale);
    hud.setVisible(false);
    this.arena = await Arena.open(this.host, enc.arena);
    this.arena.region = () => hud.fightRegion();
    hud.onLayout = () => this.arena?.reframe();
    this.arena.plan(this.castOf(enc.foes));
    this.installInput();
    this.startedAt = performance.now();
    let outcome: BattleResult['outcome'];
    for (;;) {
      const r = await this.fight();
      if (r === 'retry') {
        await this.reset();
        continue;
      }
      outcome = r === 'victory' ? 'victory' : 'defeat';
      break;
    }
    const s = this.s!;
    const result: BattleResult & { stats: BattleStats } = {
      outcome,
      hero: heroOut(s),
      stats: {
        turns: s.stats.heroTurns + s.stats.foeTurns,
        seconds: Math.round((performance.now() - this.startedAt) / 100) / 10,
        perfectParries: s.stats.perfectParries,
        perfectStrikes: s.stats.perfects,
      },
    };
    this.phase = 'done';
    if (this.host.wipe) {
      this.sfx('battle_wipe');
      await this.host.wipe.cover();
    }
    this.teardown();
    return result;
  }

  update(dt: number): void {
    if (this.disposed) return;
    this.fakeMs += Math.max(0, dt) * 1000;
    this.clock.tick(this.fakeMs);
    for (const r of this.rings) r.update();
    const a = this.arena;
    if (!a) return;
    a.update(this.clock.dt, this.clock.rawDt);
    const hud = this.hud;
    if (hud) {
      hud.setRinging(this.rings.size > 0);
      hud.placeChips((id) => {
        const f = a.get(id);
        return f && !f.out ? a.chipAnchor(f) : null;
      });
      if (this.auto && hud.panelOpen && !this.paused && performance.now() - this.panelAt > 1500 / this.baseScale)
        hud.dismiss(this.phase === 'defeat' ? 'giveup' : 'first');
    }
  }

  resize(): void {
    this.hud?.resize();
    this.arena?.restage();
  }

  autoplay(on: boolean, bot = 'sensible'): void {
    const name = on ? (BOTS[bot] ? bot : 'sensible') : null;
    this.autoName = name;
    if (!name) {
      this.auto = null;
      return;
    }
    if (!this.auto || this.auto.bot.name !== name)
      this.auto = {
        bot: BOTS[name],
        rng: new Rng(`bot:${this.setup?.seed ?? 0}`),
      };
    this.autoWake?.();
  }

  setTimeScale(v: number): void {
    this.baseScale = Math.max(0.05, v);
    if (!this.frozen && !this.paused) this.clock.timeScale = this.baseScale;
    this.hud?.setSpeed(this.baseScale);
  }

  pauseAt(types: string[]): void {
    this.pauseOn.clear();
    for (const t of types) this.pauseOn.add(t);
  }
  resume(): void {
    const r = this.resumeFn;
    this.resumeFn = null;
    this.paused = null;
    if (!this.frozen) this.clock.timeScale = this.baseScale;
    r?.();
  }

  state(): Record<string, unknown> {
    const s = this.s;
    const a = this.arena;
    return {
      phase: this.phase,
      awaiting: this.awaiting,
      inputFrom: this.auto ? `bot:${this.auto.bot.name}` : 'player',
      paused: this.paused,
      encounter: this.setup?.encounter ?? null,
      seed: this.setup?.seed ?? null,
      arena: a?.stageId ?? null,
      framing: a?.framing ?? null,
      drawnIn: a?.drawnIn ?? null,
      ...(a ? a.restLook() : {}),
      clearH: this.hud ? Math.round(this.hud.clearRect().y1 - this.hud.clearRect().y0) : null,
      offSpot: a
        ? [a.hero, ...a.foes()]
            .filter((f): f is Fighter => !!f && !f.out && !f.away && f.pos.distanceTo(f.home) > 0.6)
            .map((f) => f.id)
        : [],
      dim: a ? Math.round(a.stage.dim * 100) / 100 : null,
      xray: a
        ? Object.fromEntries(
            [...a.fighters.values()]
              .filter((f) => !f.out)
              .map((f) => [f.id, Math.round(a.stage.silhouette(f.actor) * 100) / 100]),
          )
        : {},
      rings: this.rings.size,
      sights: [...this.sights.keys()],
      sightOff: Object.fromEntries(this.sightOff),
      time: Math.round(this.clock.time * 1000) / 1000,
      clips: a ? Object.fromEntries([...a.fighters.values()].map((f) => [f.id, f.actor.clip])) : {},
      firing: this.firing,
      gunSync: this.gunSync,
      act: this.lastAct ? { n: this.acts, ...this.lastAct } : null,
      onScreen: a ? a.onScreen() : {},
      bodies: a
        ? Object.fromEntries(
            [...a.fighters.values()]
              .filter((f) => !f.out)
              .map((f) => {
                const b = a.screenBox(f, f.pos);
                return [f.id, [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)]];
              }),
          )
        : {},
      clear: this.hud ? this.hud.clearRect() : null,
      clearNow: this.hud ? this.hud.clearNow() : null,
      played: this.played,
      mismatches: this.mismatches,
      ...(s ? summary(s) : {}),
      line: s && !s.result ? turnLine(s, 6).map((e) => e.id) : [],
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const r of this.rings) r.cancel();
    this.rings.clear();
    this.teardown();
  }

  private teardown(): void {
    for (const o of this.offs.splice(0)) o();
    this.arena?.dispose();
    this.arena = null;
    this.hud?.destroy();
    this.hud = null;
  }

  private halt(): void {
    if (this.disposed) throw new Halt();
  }
  private async wait(s: number): Promise<void> {
    this.halt();
    await this.clock.wait(s);
    this.halt();
  }
  private hitStop(s: number): void {
    this.clock.hitStop(s / this.baseScale);
  }
  private freeze(on: boolean): void {
    this.frozen = on;
    this.clock.timeScale = on || this.paused ? 0 : this.baseScale;
  }
  private sfx(name: string, opts?: { gain?: number; pan?: number; rate?: number }): void {
    this.host.audio.sfx(name, opts);
  }
  private panOf(f: Fighter | null | undefined): number {
    if (!f || !this.arena) return 0;
    const p = this.arena.screen(f.chest(this.tmp));
    return Math.max(-1, Math.min(1, (p.x / Math.max(1, this.host.renderer.width)) * 2 - 1));
  }
  private fighter(id: string): Fighter | null {
    return this.arena?.get(id) ?? null;
  }
  private pop(f: Fighter, text: string, kind: Parameters<Hud['pop']>[3], color?: string): void {
    const a = this.arena;
    if (!a || !this.hud) return;
    const hero = f.kind === 'hero';
    const p = a.screen(hero ? f.at(0.95, this.tmp) : f.homeAt(0.9, this.tmp));
    const box = a.screenBox(f, hero ? f.pos : f.home);
    const others = [...a.fighters.values()].filter((o) => o !== f && !o.out).map((o) => a.screenBox(o, o.pos));
    this.hud.pop(p.x, p.y, text, kind, color, { id: f.id, box, body: a.screenBox(f, f.pos), others });
  }
  private popGrade(f: Fighter, text: string, kind: Parameters<Hud['pop']>[3]): void {
    const a = this.arena;
    if (!a || !this.hud) return;
    const p = a.screen(f.chest(this.tmp));
    this.hud.pop(p.x, p.y - 8, text, kind);
  }
  private popAt(p: V3, text: string, kind: Parameters<Hud['pop']>[3], dy = 0): void {
    const a = this.arena;
    if (!a || !this.hud) return;
    const s = a.screen(p);
    this.hud.pop(s.x, s.y + dy, text, kind);
  }
  private centreOf(fs: Fighter[], out = new THREE.Vector3()): V3 {
    out.set(0, 0, 0);
    if (!fs.length) return out;
    for (const f of fs) out.add(f.chest(this.tmp));
    return out.multiplyScalar(1 / fs.length);
  }
  private strikeSpot(hero: Fighter, t: Fighter): V3 {
    const a = this.arena!;
    const { right, toCam } = a.axes();
    const ang = 0.98;
    const dir = toCam.clone().multiplyScalar(Math.cos(ang)).addScaledVector(right, -Math.sin(ang)).normalize();
    const p = t.home.clone().addScaledVector(dir, t.radius + hero.radius + 0.42);
    return a.floorAt(p.setY(t.home.y)) ?? this.meleeSpot(hero, t);
  }

  private meleeSpot(from: Fighter, to: Fighter, gap = 0.45): V3 {
    const dir = to.home.clone().sub(from.pos).setY(0);
    const len = dir.length();
    if (len < 1e-3) return from.pos.clone();
    dir.multiplyScalar(1 / len);
    const stop = Math.min(len, to.radius + from.radius + gap);
    return to.home.clone().addScaledVector(dir, -stop).setY(from.home.y);
  }

  private installInput(): void {
    const onPointer = (e: PointerEvent): void => {
      this.host.audio.unlock();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.rings.size && this.pressRing(performance.now())) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      this.host.audio.unlock();
      const hud = this.hud;
      if (!hud) return;
      const confirm = e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter';
      if (confirm && this.rings.size) {
        if (!e.repeat) this.pressRing(performance.now());
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const el = document.activeElement;
      if (confirm && !e.repeat && el instanceof HTMLButtonElement && hud.root.contains(el) && !el.disabled) {
        e.preventDefault();
        e.stopPropagation();
        el.click();
        return;
      }
      if (hud.key(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('pointerdown', onPointer, { capture: true });
    window.addEventListener('keydown', onKey, { capture: true });
    this.offs.push(() => window.removeEventListener('pointerdown', onPointer, { capture: true }));
    this.offs.push(() => window.removeEventListener('keydown', onKey, { capture: true }));
  }

  private pressRing(t: number): boolean {
    for (const r of this.rings) if (!r.done && r.press(t)) return true;
    return false;
  }

  private async tap(
    side: 'offence' | 'defence',
    at: () => V3,
    D: number,
    widen: number,
    preset: Grade | null,
    blow: (closeIn: number) => Promise<void>,
    onGrade?: (g: Grade) => void,
  ): Promise<Grade> {
    const hud = this.hud!;
    const a = this.arena!;
    let tip: string | null = null;
    if (!this.auto && this.tips[side] < 2) {
      const press = finePointer ? 'Press Space' : 'Tap';
      tip = side === 'offence' ? `${press} as the rings meet` : `${press} to Parry`;
      this.tips[side]++;
    }
    this.ringAt = at;
    const ring = new TimingRing(hud.ringLayer, {
      side,
      at: () => a.screen(at()),
      closeInMs: (D * 1000) / this.baseScale,
      widen: widen * (this.setup?.assist ? 1.25 : 1),
      tip,
      preset: this.auto ? (preset ?? 'miss') : null,
      now: () => performance.now(),
    });
    this.rings.add(ring);
    this.awaiting = side === 'offence' ? 'timing' : 'parry';
    let graded = false;
    const result = ring.result.then((g) => {
      graded = true;
      this.rings.delete(ring);
      onGrade?.(g);
      return g;
    });
    await blow(D);
    if (!graded) this.freeze(true);
    const g = await result;
    this.freeze(false);
    this.awaiting = null;
    this.halt();
    return g;
  }

  private async swing(f: Fighter, clip: string, closeIn: number, sound?: string): Promise<void> {
    const mark = f.markOf(clip);
    const lead = closeIn - mark;
    if (lead > 0) await this.wait(lead);
    if (sound) this.sfx(sound, { pan: this.panOf(f) });
    const t0 = this.clock.time;
    void f.play(clip, { fade: 0.08 });
    await f.actor.waitMark(clip);
    const el = this.clock.time - t0;
    if (el < mark * 0.5) await this.wait(Math.max(0, mark - el));
    this.halt();
  }

  private castOf(foes: readonly FoeKind[]): CastSpot[] {
    const dims = (id: string): { height: number; radius: number } => {
      const d = MODELS[id];
      return d ? { height: d.height + (d.hover ?? 0), radius: d.radius } : { height: 1.8, radius: 0.4 };
    };
    const cast: CastSpot[] = [{ at: 'hero', ...dims('neri') }];
    let slot = 0;
    for (const k of foes) {
      if (FOES[k].boss) cast.push({ at: 'boss', ...dims(k) });
      else if (slot < 3) cast.push({ at: slot++ as 0 | 1 | 2, ...dims(k) });
    }
    if (foes.some((k) => FOES[k].boss))
      for (; slot < 3; slot++) cast.push({ at: slot as 0 | 1 | 2, ...dims('drone'), later: true });
    return cast;
  }

  private async fight(): Promise<'victory' | 'retry' | 'giveup'> {
    const setup = this.setup!;
    const r0 = createBattle(setup);
    this.s = r0.state;
    if (this.autoName)
      this.auto = {
        bot: BOTS[this.autoName],
        rng: new Rng(`bot:${setup.seed}`),
      };
    const start = r0.events[0];
    if (start?.type !== 'start') throw new Error('battle: the sim did not open with a start event');
    await this.standUp(start);
    await this.opening();
    await this.present(r0.events.slice(1), NONE);
    for (;;) {
      this.halt();
      const step = next(this.s);
      if (step.kind === 'ended') break;
      if (step.kind === 'hero_turn') await this.heroTurn(step.commands);
      else await this.foeTurn(step);
    }
    if (this.s.result === 'victory') {
      await this.victory();
      return 'victory';
    }
    return this.defeat();
  }

  private async standUp(e: EventOf<'start'>): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    hud.setWho('hero', HERO_WHO);
    if (!a.hero) await a.addHero(e.hero.name);
    await Promise.all([
      ...e.foes.map((v) => this.addFoe(v, false)),
      a.stage.preloadVfx(this.effectsFor()),
      a.warm(this.calledIn(e.foes.map((v) => v.kind))),
    ]);
    hud.setHero(e.hero);
    for (const v of e.foes) {
      const f = a.get(v.id);
      if (f?.boss) void f.play('dormant', { loop: true, fade: 0 });
    }
    a.frame('establish', [], true);
  }

  private calledIn(present: FoeKind[]): FoeKind[] {
    const out = new Set<FoeKind>();
    for (const k of new Set(present)) {
      const def = FOES[k];
      const moves = [...def.moves, ...(def.phases ?? []).flatMap((p) => p.moves)];
      for (const m of moves) {
        const s = MOVES[m]?.summon;
        if (s) out.add(s.kind);
      }
      for (const p of def.phases ?? []) if (p.summon) out.add(p.summon.kind);
    }
    for (const k of present) out.delete(k);
    return [...out];
  }

  private effectsFor(): string[] {
    const setup = this.setup!;
    const need = new Set(['impact', 'breakBurst', 'stormCut', 'restore', 'guard', 'warmth', 'burnTick']);
    for (const c of setup.hero.cores) need.add(CORES[c].art === 'shatter' ? 'shatterFreeze' : CORES[c].art);
    const gun = ['gunfire', 'muzzleFlash', 'tracers', 'bulletImpact', 'ricochet', 'cases'];
    const kinds = new Set<FoeKind>(ENCOUNTERS[setup.encounter].foes);
    if (kinds.has('warden')) kinds.add('drone');
    for (const k of kinds) {
      if (k === 'trooper') for (const n of [...gun, 'slump']) need.add(n);
      if (k === 'drone') for (const n of [...gun, 'burner', 'machineDeath']) need.add(n);
      if (k === 'crawler') need.add('machineDeath');
      if (k === 'warden')
        for (const n of ['wake', 'ram', 'vent', 'grasp', 'chargeIn', 'blast', 'shutters', 'machineDeath']) need.add(n);
    }
    return [...need];
  }

  private async addFoe(v: FoeView, arriving: boolean, beforeDrop?: () => Promise<void>): Promise<Fighter> {
    const a = this.arena!;
    const who = whoOf(v);
    this.hud!.setWho(v.id, who);
    const f = await a.addFoe(v.id, v.kind, v.name, v.boss, v.slot);
    this.mirror.set(v.id, {
      intent: v.intent,
      overload: v.overload,
      broken: v.broken,
      shelled: v.guarding,
      notWeak: [...v.notWeak],
    });
    if (arriving) {
      const y = f.home.y;
      f.pos.y = y + 3.2;
      if (beforeDrop) {
        f.actor.object.visible = false;
        await beforeDrop();
        f.actor.object.visible = true;
      }
      await tween(this.clock, 0.45, (t) => (f.pos.y = y + 3.2 * (1 - t)), ease.inQuad);
      a.vfx.dust(f.pos.clone(), 6, 1);
      a.shake(0.12);
    }
    this.hud!.foeAdd(v, who);
    return f;
  }

  private async opening(): Promise<void> {
    this.phase = 'opening';
    const enc = ENCOUNTERS[this.setup!.encounter];
    const a = this.arena!;
    const hud = this.hud!;
    this.host.audio.music(enc.music);
    if (this.host.wipe?.covered) await this.host.wipe.reveal();
    const amb = this.setup!.ambush;
    hud.banner(
      enc.name,
      amb === 'hero' ? 'Caught them off guard' : amb === 'foes' ? 'Caught off guard' : null,
      1900,
      'enc',
    );
    const boss = a.foes().find((f) => f.boss);
    if (boss) {
      await this.wait(0.7);
      a.frame('boss', [boss.id]);
      await this.wait(0.4);
      void boss.play('wake', { fade: 0.2 });
      this.sfx('boss_wake');
      a.vfx.wake(this.core(boss), boss.pos.clone(), boss.height);
      await this.wait(1.5);
      a.frame('wide');
      await this.wait(0.35);
    } else {
      await this.wait(1.5);
      a.frame('wide');
      await this.wait(0.5);
    }
    hud.setVisible(true);
  }

  private ports(): ChoosePorts {
    return {
      preview: (cmd) => {
        if (!cmd || !this.s) {
          this.hud?.clearPreview();
          return;
        }
        try {
          this.hud?.setLine(turnLine(this.s, 6, cmd), { preview: true });
        } catch {
          this.hud?.clearPreview();
        }
      },
      pickAt: (x, y) => this.arena?.pickAt(x, y) ?? null,
      mark: (_ids, focus) => this.arena?.markTarget(focus),
      tap: (k) => this.sfx(SFX_UI[k], { gain: 0.8 }),
    };
  }

  private async heroTurn(commands: CommandInfo[]): Promise<void> {
    this.phase = 'hero';
    const a = this.arena!;
    const hud = this.hud!;
    hud.caption(null);
    hud.holdPanelRoom(true, commands);
    a.frame('wide');
    this.sfx('turn_hero', { gain: 0.7 });
    let choice: Choice | null = null;
    let preset: Grade[] | null = null;
    if (!this.auto) {
      this.awaiting = 'command';
      const woke = new Promise<null>((res) => (this.autoWake = () => res(null)));
      choice = await Promise.race([hud.choose(commands, this.ports()), woke]);
      this.autoWake = null;
      this.awaiting = null;
      if (!choice) hud.closeCommands();
    }
    this.halt();
    if (!choice) {
      const auto = this.auto!;
      const bot = botCommand(auto.bot, this.s!, auto.rng);
      const info = commands.find((c) => c.id === idOf(bot.cmd));
      if (!info) throw new Error(`battle: the bot chose ${idOf(bot.cmd)}, which is not on the panel`);
      choice = { cmd: bot.cmd, info };
      preset = bot.grades;
      await hud.autoChoose(commands, choice, this.ports(), (s) => this.wait(s));
    }
    a.markTarget(null);
    const cmd = choice.cmd;
    switch (cmd.kind) {
      case 'strike':
        return this.heroStrike(cmd, preset);
      case 'surge':
        return this.heroStorm(cmd, preset);
      case 'art':
        return ARTS[cmd.art].taps > 0 ? this.heroArc(cmd, preset) : this.heroArt(cmd);
      case 'guard':
      case 'item':
        return this.heroSelf(cmd);
    }
  }

  private async timed(
    n: number,
    resolve: (g: Grade[]) => Resolution,
    hit: (k: number) => Promise<Grade>,
    style: Style,
    cut: BattleEvent['type'][],
    afterHead?: () => Promise<void>,
  ): Promise<{ res: Resolution; at: number }> {
    const pad = (g: Grade[]): Grade[] => {
      const o = g.slice();
      while (o.length < n) o.push('miss');
      return o;
    };
    let res = resolve(pad([]));
    const first = res.events.findIndex((e) => e.type === 'timing');
    const head = first < 0 ? cutAt(res.events, 0, cut) : first;
    const shown = res.events.slice(0, head);
    await this.present(shown, style);
    if (afterHead) await afterHead();
    let at = head;
    if (first < 0) return { res, at };
    const grades: Grade[] = [];
    for (let k = 0; k < n; k++) {
      grades.push(await hit(k));
      res = resolve(pad(grades));
      const nx = res.events.findIndex((e) => e.type === 'timing' && e.hit === k + 1);
      const end = nx < 0 ? cutAt(res.events, at, cut) : nx;
      if (JSON.stringify(res.events.slice(0, at)) !== JSON.stringify(shown)) {
        this.mismatches++;
        console.warn('battle: shown events disagree with the final answer');
      }
      const part = res.events.slice(at, end);
      shown.push(...part);
      const ringAt = this.ringAt;
      if (nx >= 0 && ringAt && this.arena)
        this.hud?.expectRing({ ...ringSpot(this.arena.screen(ringAt())), r: RING_REACH + 16 });
      await this.present(part, style);
      at = end;
      if (nx < 0) break;
    }
    this.hud?.expectRing(null);
    return { res, at };
  }

  private async after(res: Resolution, at: number, homes: Fighter[]): Promise<void> {
    this.s = res.state;
    await this.wait(0.16);
    const rest = [...(this.arena?.fighters.values() ?? [])].filter(
      (f) => !homes.includes(f) && !(f.kind === 'hero' && (this.guarding || f.actor.clip === 'guard')),
    );
    const settling = Promise.all(rest.map((f) => f.settle(this.clock)));
    const step = this.s.result ? null : next(this.s);
    if (step?.kind === 'hero_turn') this.hud?.holdPanelRoom(true, step.commands);
    this.arena?.frame('wide');
    await Promise.all(homes.map((f) => f.goHome(this.clock, 0.42)));
    await this.present(res.events.slice(at), NONE);
    const hero = this.arena?.hero;
    const late =
      hero && !homes.includes(hero) && !rest.includes(hero) && !this.guarding && hero.actor.clip !== 'guard'
        ? hero.settle(this.clock)
        : null;
    await this.wait(0.18);
    await Promise.all([settling, late]);
  }

  private offenceWiden(): number {
    return 1;
  }

  private async heroStrike(cmd: Extract<Command, { kind: 'strike' }>, preset: Grade[] | null): Promise<void> {
    const a = this.arena!;
    const hero = a.hero!;
    const t = a.get(cmd.target)!;
    const spot = this.strikeSpot(hero, t);
    a.frame('pair', ['hero', t.id], false, { hero: spot });
    const D = Math.max(0.62, hero.markOf('attack') + 0.2);
    const { res, at } = await this.timed(
      1,
      (g) => commit(this.s!, cmd, g),
      (k) =>
        this.tap(
          'offence',
          () => t.chest(),
          D,
          this.offenceWiden(),
          preset?.[k] ?? null,
          (closeIn) => this.swing(hero, 'attack', closeIn, 'strike_swing'),
        ),
      { kind: 'strike', source: hero, target: t },
      HERO_CUT,
      async () => {
        await hero.moveTo(this.clock, spot, 0.36, 'run');
        hero.face(t.pos);
      },
    );
    await this.after(res, at, [hero]);
  }

  private async heroStorm(cmd: Extract<Command, { kind: 'surge' }>, preset: Grade[] | null): Promise<void> {
    const a = this.arena!;
    const hero = a.hero!;
    const ax = a.axes();
    a.frame('wide');
    const taps = 3;
    const { res, at } = await this.timed(
      taps,
      (g) => commit(this.s!, cmd, g),
      (k) => {
        const living = a.foes();
        const centre = (): V3 => this.centreOf(a.foes());
        return this.tap('offence', centre, 0.6, this.offenceWiden(), preset?.[k] ?? null, async (closeIn) => {
          const travel = this.lead.get('stormCut') ?? 0.12;
          await this.swing(hero, k === 1 ? 'cast' : 'attack', Math.max(0.2, closeIn - travel), 'strike_swing');
          const cut = a.vfx.stormCut(
            living.map((f) => f.chest()),
            k,
            ax.right,
            ax.toCam,
          );
          this.lead.set('stormCut', cut.hit);
          await this.wait(cut.hit);
        });
      },
      { kind: 'storm', source: hero },
      HERO_CUT,
      async () => {
        const living = a.foes();
        const c = new THREE.Vector3();
        for (const f of living) c.add(f.home);
        if (living.length) c.multiplyScalar(1 / living.length);
        const spot = hero.home.clone().lerp(c, 0.45).setY(hero.home.y);
        await hero.moveTo(this.clock, spot, 0.4, 'run');
        hero.face(c);
        a.vfx.glow(hero.at(0.6), '#ffb45a', 2.4, 0.5, 0.6, 'soft');
      },
    );
    await this.after(res, at, [hero]);
  }

  private async heroArt(cmd: Extract<Command, { kind: 'art' }>): Promise<void> {
    const a = this.arena!;
    const hero = a.hero!;
    const art = ARTS[cmd.art];
    const res = commit(this.s!, cmd, []);
    const ev = res.events;
    const actI = ev.findIndex((e) => e.type === 'act');
    const act = ev[actI] as EventOf<'act'>;
    await this.present(ev.slice(0, actI + 1), NONE);
    const targets = act.targets.map((id) => a.get(id)).filter((f): f is Fighter => !!f && f.kind !== 'hero');
    const one = targets.length === 1 && art.target === 'one' ? targets[0] : null;
    if (art.target === 'self') a.frame('hero', ['hero']);
    else if (one) a.frame('pair', ['hero', one.id], false, undefined, { [one.id]: 0.3 });
    else a.frame('wide');
    if (one) hero.face(one.pos);
    const style: Style = {
      kind: 'art',
      element: art.element,
      source: hero,
      target: one,
    };
    this.sfx(
      art.element === 'fire'
        ? 'art_fire'
        : art.element === 'wind'
          ? 'art_wind'
          : art.element === 'frost'
            ? 'art_frost'
            : 'art_mend',
    );
    await this.wait(0.12);
    switch (art.id) {
      case 'blaze': {
        await this.swing(hero, 'cast', 0.5);
        if (one) await this.wait(a.vfx.blaze(hero.at(0.78), one.chest(), Math.max(1, one.height / 1.6)).hit);
        break;
      }
      case 'gale': {
        await this.swing(hero, 'cast', 0.5);
        const gale = a.vfx.gale(
          hero.at(0.5),
          targets.map((f) => f.chest()),
        );
        const now = this.clock.time;
        style.due = new Map(targets.map((f, i) => [f.id, now + (gale.hits[i] ?? gale.hit)]));
        await this.wait(gale.hit);
        break;
      }
      case 'shatter': {
        if (one) {
          void hero.play('cast', { fade: 0.08 });
          const fr = a.vfx.shatterFreeze(one.pos.clone(), one.height, one.radius);
          one.actor.setTint('#bfe6ff', 0.35);
          style.onHit = (e) => {
            if (e.target !== one.id) return;
            one.actor.setTint('#ffffff', 0);
            return fr.crack().hit;
          };
          await this.wait(fr.time + 0.18);
        } else await this.swing(hero, 'cast', 0.5);
        break;
      }
      case 'restore': {
        await this.swing(hero, 'cast', 0.45);
        a.vfx.restore(hero.pos.clone(), hero.height);
        await this.wait(0.25);
        break;
      }
    }
    const cut = cutAt(ev, actI + 1, HERO_CUT);
    await this.present(ev.slice(actI + 1, cut), style);
    await this.after(res, cut, [hero]);
  }

  private async heroArc(cmd: Extract<Command, { kind: 'art' }>, preset: Grade[] | null): Promise<void> {
    const a = this.arena!;
    const hero = a.hero!;
    const t = a.get(cmd.target!)!;
    const forks = this.s!.foes.filter((f) => !f.ko && f.id !== t.id)
      .map((f) => a.get(f.id))
      .filter((f): f is Fighter => !!f && !f.out);
    if (forks.length) a.frame('wide');
    else a.frame('pair', ['hero', t.id], false, undefined, { [t.id]: 0.3 });
    const style: Style = { kind: 'art', element: 'volt', source: hero, target: t };
    const lead = (): number => this.lead.get('arc') ?? 0.45;
    const D = Math.max(1, hero.markOf('cast') + lead() + 0.1);
    const size = Math.max(1, t.height / 1.6);
    const { res, at } = await this.timed(
      1,
      (g) => commit(this.s!, cmd, g),
      (k) =>
        this.tap(
          'offence',
          () => t.chest(),
          D,
          this.offenceWiden(),
          preset?.[k] ?? null,
          async (closeIn) => {
            const strikeIn = closeIn;
            const castIn = Math.max(0, strikeIn - lead());
            void this.clock
              .wait(Math.max(0, strikeIn - VOLT_CRACK))
              .then(() => this.sfx('art_volt', { pan: this.panOf(t) }));
            const crackling = this.crackle(hero, castIn);
            await this.swing(hero, 'cast', castIn);
            crackling.stop();
            const from = a.glaivePoint(0.85) ?? hero.at(0.95);
            const fx: ArcTiming = a.vfx.arc(
              from,
              t.chest(),
              forks.map((f) => f.chest()),
              size,
            );
            this.lead.set('arc', fx.hit);
            const now = this.clock.time;
            style.due = new Map([
              [t.id, now + fx.hit],
              ...forks.map((f, i): [string, number] => [f.id, now + (fx.forks[i] ?? fx.hit)]),
            ]);
            await this.wait(fx.hit);
            a.vfx.kick(0.35, t.chest());
          },
        ),
      style,
      HERO_CUT,
      async () => {
        hero.face(t.pos);
      },
    );
    await this.after(res, at, [hero]);
  }

  private crackle(hero: Fighter, seconds: number): { stop(): void } {
    const a = this.arena!;
    let on = true;
    void (async () => {
      const t0 = this.clock.time;
      while (on && this.clock.time - t0 < seconds + 0.05) {
        const p = a.glaivePoint(0.8) ?? hero.at(0.8);
        a.vfx.glow(p, '#d9c8ff', 0.5, 0.12, 0.8);
        a.vfx.sparks(p, 3, VOLT_SPARKS, [1.2, 3.2]);
        await this.clock.wait(0.09);
      }
    })();
    return { stop: () => (on = false) };
  }

  private async heroSelf(cmd: Extract<Command, { kind: 'guard' | 'item' }>): Promise<void> {
    const a = this.arena!;
    const hero = a.hero!;
    const res = commit(this.s!, cmd, []);
    const ev = res.events;
    const actI = ev.findIndex((e) => e.type === 'act');
    await this.present(ev.slice(0, actI + 1), NONE);
    a.frame('hero', ['hero']);
    if (cmd.kind === 'item') {
      this.sfx('aid_heal');
      await hero.hop(this.clock, 0.16, 0.34);
      a.vfx.restore(hero.pos.clone(), hero.height, 0.7);
    }
    const cut = cutAt(ev, actI + 1, HERO_CUT);
    await this.present(ev.slice(actI + 1, cut), {
      kind: cmd.kind === 'item' ? 'item' : 'guard',
      source: hero,
    });
    await this.wait(0.25);
    await this.after(res, cut, []);
  }

  private async foeTurn(step: Extract<Step, { kind: 'foe_action' }>): Promise<void> {
    this.phase = 'foe';
    const a = this.arena!;
    const f = a.get(step.foe);
    const hero = a.hero!;
    if (!f) throw new Error(`battle: no fighter for ${step.foe}`);
    this.hud!.caption(null);
    const preset = this.auto ? botParry(this.auto.bot, step, this.auto.rng) : null;
    if (isGunMove(step.action.move) || isGunMove(step.action.windingUp))
      a.frame('pair', [f.id, 'hero'], false, undefined, { hero: 0.6 });
    else a.frame(f.boss ? 'boss' : 'pair', [f.id, 'hero']);
    await this.wait(0.28);
    const plan = this.foePlan(f, step.action);
    const style: Style = { kind: 'foe', source: f, move: step.action.move };
    if (step.hits === 0 || !plan.blow) {
      const res = resolveFoe(this.s!, []);
      const ev = res.events;
      const actI = Math.max(
        0,
        ev.findIndex((e) => e.type === 'act'),
      );
      await this.present(ev.slice(0, actI + 1), style);
      if (plan.perform) {
        this.hud!.setActing(true);
        await plan.perform();
        this.hud!.setActing(false);
      }
      const cut = cutAt(ev, actI + 1, FOE_CUT);
      await this.present(ev.slice(actI + 1, cut), style);
      await this.after(res, cut, plan.home ? [f] : []);
      return;
    }
    const widen = step.window === 'wide' ? TIMING.guardWiden : 1;
    const blow = plan.blow;
    const ranged = isGunMove(step.action.move);
    this.firing = ranged ? f.id : null;
    this.hud!.setActing(true);
    const { res, at } = await this.timed(
      step.hits,
      (g) => resolveFoe(this.s!, g),
      (k) => {
        const watch: ParryWatch = { preset: preset?.[k] ?? null, grade: null };
        return this.tap(
          'defence',
          () => hero.chest(),
          plan.D,
          widen,
          watch.preset,
          (closeIn) => blow(k, closeIn, watch),
          (g) => {
            watch.grade = g;
            if (ranged && g !== 'miss') this.parrySnap(f);
          },
        );
      },
      style,
      FOE_CUT,
      plan.approach,
    );
    this.firing = null;
    this.hud!.setActing(false);
    await this.after(res, at, plan.home ? [f] : []);
  }

  private foePlan(f: Fighter, act: FoeAction): FoePlan {
    const a = this.arena!;
    const hero = a.hero!;
    const run =
      (seconds: number, clip: 'run' | 'walk' | null = 'run', gap = 0.45) =>
      async (): Promise<void> => {
        await f.moveTo(this.clock, this.meleeSpot(f, hero, gap), seconds, clip);
        f.face(hero.pos);
      };
    const stepIn = (dist: number) => async (): Promise<void> => {
      const dir = hero.pos.clone().sub(f.pos).setY(0).normalize();
      await f.moveTo(this.clock, f.pos.clone().addScaledVector(dir, dist), 0.4, 'walk');
      f.face(hero.pos);
    };
    switch (act.move) {
      case 'windup':
        if (isGunMove(act.windingUp))
          return {
            D: 0,
            heavy: false,
            perform: () => this.takeAim(f),
          };
        return {
          D: 0,
          heavy: false,
          perform: async () => {
            f.lean = f.kind === 'drone' ? -0.25 : -0.14;
            a.vfx.glow(f.chest(), '#ffb45a', Math.max(1.4, f.height * 0.9), 0.7, 0.55, 'soft');
            a.vfx.dust(f.pos.clone(), 3, 0.8);
            await this.wait(0.7);
          },
        };
      case 'recover':
        return {
          D: 0,
          heavy: false,
          perform: async () => {
            f.lean = 0;
            if (act.name === 'Jolted') a.vfx.sparks(f.chest(), 6, VOLT_SPARKS, [1.5, 3.5]);
            await f.hop(this.clock, 0.14, 0.32);
            await this.wait(0.2);
          },
        };
      case 'shell_up':
        return {
          D: 0,
          heavy: false,
          perform: async () => {
            this.sfx('crawler_guard', { pan: this.panOf(f) });
            void f.play('guard', { loop: true, fade: 0.12 });
            a.vfx.dust(f.pos.clone(), 6, 1.1);
            a.shake(0.12);
            await this.wait(0.55);
          },
        };
      case 'call':
        return {
          D: 0,
          heavy: false,
          perform: async () => {
            this.sfx('boss_overload_tick', { gain: 0.6 });
            a.vfx.glow(this.core(f), '#bfe4ff', 2.6, 0.8, 0.6, 'soft');
            f.actor.flash(0.25);
            await this.wait(0.6);
          },
        };
      case 'charge':
        return {
          D: 0,
          heavy: false,
          perform: async () => {
            const c = this.mirror.get(f.id)?.overload ?? 3;
            this.sfx('boss_overload_tick');
            const t = a.vfx.chargeIn(this.core(f), Math.max(1.6, f.radius * 2.2));
            a.dim(c >= 3 ? 0.36 : c === 2 ? 0.56 : 0.7, Math.max(0.3, t.hit * 0.5));
            await this.wait(Math.max(0.8, t.hit));
          },
        };
      case 'burst':
      case 'aimed_shot':
      case 'shot':
        return this.gunPlan(f, act.move);
      case 'burner':
        return {
          D: 0.8,
          heavy: false,
          blow: async (_k, c) => {
            f.face(hero.pos);
            const reach = this.lead.get('burner') ?? 0.3;
            await this.swing(f, 'attack2', Math.max(0.2, c - reach), 'drone_burn');
            const jet = a.vfx.burner(f.point('burner') ?? f.chest(), hero.chest());
            this.lead.set('burner', jet.hit);
            await this.wait(jet.hit);
          },
        };
      case 'claw':
        return {
          D: 0.78,
          heavy: true,
          home: true,
          approach: run(0.6, 'walk', 0.35),
          blow: (_k, c) => this.swing(f, 'attack', c, 'crawler_attack'),
        };
      case 'ram':
        return {
          D: 0.95,
          heavy: true,
          home: true,
          approach: stepIn(1.1),
          blow: async (_k, c) => {
            await this.swing(f, 'attack', c, 'boss_ram');
            a.vfx.ram(hero.chest(), hero.pos.clone());
          },
        };
      case 'vent':
        return {
          D: 0.95,
          heavy: false,
          blow: async (_k, c) => {
            f.face(hero.pos);
            const reach = this.lead.get('vent') ?? 0.38;
            await this.swing(f, 'attack2', Math.max(0.2, c - reach), 'boss_vent');
            const jet = a.vfx.vent(f.at(0.82), hero.chest());
            this.lead.set('vent', jet.hit);
            await this.wait(jet.hit);
          },
        };
      case 'grasp':
        return {
          D: 0.75,
          heavy: false,
          home: true,
          approach: stepIn(0.8),
          blow: async (_k, c) => {
            const close = this.lead.get('grasp') ?? 0.14;
            await this.swing(f, 'attack', Math.max(0.2, c - close));
            const g = a.vfx.grasp(hero.chest(), a.axes().right);
            this.lead.set('grasp', g.hit);
            await this.wait(g.hit);
          },
        };
      case 'overload':
        return {
          D: 0.72,
          heavy: true,
          blow: async (k, c) => {
            const travel = this.lead.get('blast') ?? 0.1;
            await this.wait(Math.max(0, c - travel - 0.28));
            if (k === 0) {
              this.sfx('boss_overload');
              a.dim(0.8, 0.25);
            }
            a.vfx.glow(this.core(f), '#eef8ff', 0.9, 0.32, 0.9, 'soft');
            await this.wait(0.28);
            const b = a.vfx.blast(this.core(f), hero.chest(), hero.pos.clone());
            this.lead.set('blast', b.hit);
            await this.wait(b.hit);
          },
        };
      default:
        return {
          D: 0.7,
          heavy: act.kind === 'heavy',
          home: true,
          approach: run(0.4),
          blow: (_k, c) => this.swing(f, 'attack', c),
        };
    }
  }

  private gunPlan(f: Fighter, id: GunMoveId): FoePlan {
    const g = GUN_MOVES[id];
    const clip = f.actor.hasModelClip(g.clip) ? g.clip : 'attack';
    return {
      D: Math.max(g.D, f.markOf(clip) + ROUND_FLIGHT + 0.08),
      heavy: MOVES[id].kind === 'heavy',
      approach: async () => {
        const hero = this.arena?.hero;
        if (hero) f.face(hero.pos);
        await this.wait(0.12);
      },
      blow: (_k, closeIn, parry) => this.fire(f, id, clip, closeIn, parry),
    };
  }

  private fire(f: Fighter, id: GunMoveId, clip: string, closeIn: number, parry: ParryWatch): Promise<void> {
    const a = this.arena!;
    const g = GUN_MOVES[id];
    const onsets = SHOT_ONSETS[g.sound];
    const mark = f.markOf(clip);
    const after = roundMarkNames(clip, onsets.length).map((name, r) => {
      const m = r ? f.actor.def.marks?.[name] : mark;
      return m !== undefined ? m - mark : onsets[r] - onsets[0];
    });
    const first = Math.max(closeIn - ROUND_FLIGHT, mark, onsets[0]);
    const pan = this.panOf(f);
    const graded = (): Grade | null => parry.grade ?? parry.preset;
    const ms = (s: number): number => Math.round(s * 1000);
    const log: GunSync = {
      move: id,
      clip,
      rounds: after.map((t, r) => ({
        mark: Math.round(t * 1000) / 1000,
        sound: Math.round((onsets[r] - onsets[0]) * 1000) / 1000,
        ms: ms(t - (onsets[r] - onsets[0])),
      })),
      heard: [],
      markLag: null,
      aim: [],
    };
    this.gunSync.push(log);
    if (this.gunSync.length > 12) this.gunSync.shift();
    let heardAt = -1;
    let leftAt = -1;
    let markAt = -1;
    const lag = (): void => {
      if (leftAt >= 0 && markAt >= 0) log.markLag = Math.round(markAt - leftAt);
    };
    const barrel = new THREE.Vector3();
    const shot = (r: number): void => {
      const hero = a.hero;
      if (!hero || f.out) return;
      if (r === 0 && id === 'aimed_shot') this.stopSight(f.id);
      const now = performance.now();
      if (heardAt >= 0) log.heard.push(Math.round(now - heardAt - onsets[r] * 1000));
      if (r === 0) {
        leftAt = now;
        lag();
      }
      const from = f.muzzle();
      const gr = graded();
      const to =
        (gr && gr !== 'miss' ? a.glaiveHit(from, hero.chest()) : null) ?? this.bodyPoint(hero, from, r ? 0.12 : 0);
      const line = to.clone().sub(from).normalize();
      const bore = f.pointDir('muzzle', barrel);
      if (bore) log.aim.push(offLine(bore, line));
      a.vfx.muzzleFlash(from, bore ?? line, g.size);
      a.vfx.tracer(from, to, ROUND_FLIGHT, g.size);
      if (g.cases) this.spentCase(f);
    };
    const land = (): void => {
      const hero = a.hero;
      if (!hero || hero.out) return;
      const from = f.muzzle();
      const gr = graded() ?? 'miss';
      if (gr !== 'miss') {
        this.glanceOff(a.glaiveHit(from, hero.chest()) ?? hero.chest(), from, gr === 'perfect' ? 12 : 8);
        this.sfx('ricochet', { pan: this.panOf(hero), gain: 0.7 });
      } else {
        const at = this.bodyPoint(hero, from, 0.12);
        a.vfx.bulletImpact(at, from.clone().sub(at), 'neri');
        this.sfx('bullet_hit', { pan: this.panOf(hero), gain: 0.8 });
        hero.actor.flash(0.06);
      }
    };
    return new Promise<void>((resolve, reject) => {
      const steps: { t: number; fn: () => void }[] = [
        {
          t: first - mark,
          fn: () => {
            void f.play(clip, { fade: f.actor.clip === 'aim' ? 0.06 : 0.08 });
            void f.actor.waitMark(clip).then(() => {
              markAt = performance.now();
              lag();
            });
          },
        },
        {
          t: first - onsets[0],
          fn: () => {
            heardAt = performance.now();
            this.sfx(g.sound, { pan });
          },
        },
      ];
      after.forEach((o, r) => {
        steps.push({ t: first + o, fn: () => shot(r) });
        steps.push({ t: first + o + ROUND_FLIGHT, fn: r === 0 ? resolve : land });
      });
      if (g.cases)
        steps.push({ t: first + after[after.length - 1] + 0.45, fn: () => this.sfx('cases', { pan, gain: 0.8 }) });
      if (parry.preset && parry.preset !== 'miss')
        steps.push({ t: first + ROUND_FLIGHT - 0.12, fn: () => this.parrySnap(f) });
      steps.sort((x, y) => x.t - y.t);
      void (async () => {
        try {
          const t0 = this.clock.time;
          for (const st of steps) {
            const left = t0 + st.t - this.clock.time;
            if (left > 0) await this.wait(left);
            st.fn();
          }
        } catch (e) {
          if (!(e instanceof Halt)) reject(e);
        }
        resolve();
      })();
    });
  }

  private spentCase(f: Fighter): void {
    const a = this.arena;
    if (!a || f.out) return;
    const barrel = f.pointDir('muzzle') ?? new THREE.Vector3(Math.sin(f.yaw), 0, Math.cos(f.yaw));
    const right = barrel.clone().cross(UP);
    if (right.lengthSq() < 1e-4) right.set(-Math.cos(f.yaw), 0, Math.sin(f.yaw));
    right.normalize();
    const at = f.point('eject') ?? f.muzzle().addScaledVector(barrel, -0.3);
    a.vfx.cases(at.addScaledVector(right, 0.03), right, 1);
  }

  private glanceOff(at: V3, from: V3, n: number): void {
    const a = this.arena;
    if (!a) return;
    a.vfx.bulletImpact(at, from.clone().sub(at), 'steel', n);
    const d = at.clone().sub(from).normalize();
    const axis = a.glaiveAxis();
    const nrm = from.clone().sub(at);
    if (axis) nrm.addScaledVector(axis, -nrm.dot(axis));
    nrm.normalize();
    const out = d.addScaledVector(nrm, -2 * d.dot(nrm));
    if (axis) out.addScaledVector(axis, (Math.random() * 2 - 1) * 0.6);
    out.y += 0.25 + Math.random() * 0.35;
    a.vfx.ricochet(at, out.normalize());
  }

  private core(f: Fighter): V3 {
    return f.boss ? (f.point('core') ?? f.at(0.72)) : f.chest();
  }

  private bodyPoint(hero: Fighter, from: V3, scatter = 0): V3 {
    const p = hero.chest();
    const d = new THREE.Vector3(from.x - p.x, 0, from.z - p.z);
    if (d.lengthSq() > 1e-6) p.addScaledVector(d.normalize(), hero.radius * 0.55);
    if (scatter) {
      p.y += (Math.random() * 2 - 1) * scatter;
      p.addScaledVector(new THREE.Vector3(-d.z, 0, d.x), (Math.random() * 2 - 1) * scatter);
    }
    return p;
  }

  private parrySnap(f: Fighter): void {
    const hero = this.arena?.hero;
    if (!hero || hero.out || f.out) return;
    if (this.clock.time < this.snapUntil) return;
    this.snapUntil = this.clock.time + 0.5;
    if (hero.actor.clip === 'guard') return;
    void hero.play('guard', { loop: true, fade: 0.06 });
    void this.clock.wait(0.6).then(() => {
      if (!this.guarding && !hero.out && hero.actor.clip === 'guard')
        void hero.play('idle', { loop: true, fade: 0.25 });
    });
  }

  private async takeAim(f: Fighter): Promise<void> {
    const hero = this.arena?.hero;
    if (hero) f.face(hero.pos);
    this.sfx('gun_aim', { pan: this.panOf(f) });
    if (f.actor.hasModelClip('aim_in')) {
      void f.play('aim_in', { fade: 0.12 });
      await this.wait(AIM_IN - 0.1);
    }
    if (f.actor.hasModelClip('aim')) void f.play('aim', { loop: true, fade: 0.1 });
    this.aimSight(f);
    await this.wait(0.6);
  }

  private reshoulder(f: Fighter): void {
    if (!f.actor.hasModelClip('aim')) return;
    const held = (): boolean => this.sights.has(f.id) && !f.out;
    if (!f.actor.hasModelClip('aim_in')) {
      void f.play('aim', { loop: true, fade: 0.2 });
      return;
    }
    void f.play('aim_in', { fade: 0.15 });
    void this.clock.wait(AIM_IN - 0.1).then(() => {
      if (held() && f.actor.clip === 'aim_in') void f.play('aim', { loop: true, fade: 0.1 });
    });
  }

  private aimSight(f: Fighter): void {
    const a = this.arena;
    if (!a || this.sights.has(f.id)) return;
    const barrel = new THREE.Vector3();
    const line = new THREE.Vector3();
    const mean = new THREE.Vector3();
    let seeded = false;
    this.sights.set(
      f.id,
      a.fx.sight((from, to) => {
        const hero = a.hero;
        if (!hero || hero.out || f.out) return false;
        if (!f.point('lamp', from)) f.muzzle(from);
        to.copy(this.bodyPoint(hero, from));
        if (f.pointDir('lamp', barrel) ?? f.pointDir('muzzle', barrel)) {
          line.subVectors(to, from);
          if (this.sights.has(f.id)) this.sightOff.set(f.id, offLine(barrel, line));
          if (!seeded) mean.copy(barrel);
          else mean.lerp(barrel, 1 - Math.exp(-this.clock.dt / 1.5)).normalize();
          seeded = true;
          const drift = barrel.clone().sub(mean).multiplyScalar(line.length());
          const most = hero.radius * 0.6;
          if (drift.length() > most) drift.setLength(most);
          to.add(drift);
        }
        return true;
      }),
    );
  }

  private stopSight(id: string, fade?: number): void {
    this.sights.get(id)?.stop(fade);
    this.sights.delete(id);
    this.sightOff.delete(id);
  }

  private async victory(): Promise<void> {
    this.phase = 'victory';
    const a = this.arena!;
    const hud = this.hud!;
    const hero = a.hero!;
    hud.caption(null);
    hud.hint(null);
    await this.wait(0.5);
    hud.setEnding(true);
    this.host.audio.music('victory');
    this.sfx('victory');
    void hero.play('victory', { loop: true, fade: 0.25 });
    const cam = a.stage.fullCam.position;
    hero.faceYaw(hero.yawTo(new THREE.Vector3(cam.x, hero.pos.y, cam.z)) + 0.45);
    const reach = hero.box(false);
    reach.max.y = hero.pos.y + hero.height * 1.32;
    reach.expandByVector(new THREE.Vector3(0.3, 0, 0.3));
    a.framePose('hero', ['hero'], [reach]);
    void this.followPose(hero, reach, 'victory');
    a.vfx.warmth(hero.pos.clone());
    hud.bloom(true);
    await this.wait(1.5);
    const enc = ENCOUNTERS[this.setup!.encounter];
    const st = this.s!.stats;
    const lines: string[] = [`${st.heroTurns} turns`];
    if (st.perfects) lines.push(`${st.perfects} Perfect ${st.perfects === 1 ? 'strike' : 'strikes'}`);
    if (st.perfectParries) lines.push(`${st.perfectParries} Perfect ${st.perfectParries === 1 ? 'parry' : 'parries'}`);
    if (st.breaks) lines.push(`${st.breaks} ${st.breaks === 1 ? 'Break' : 'Breaks'}`);
    if (st.interrupts) lines.push(`${st.interrupts} ${st.interrupts === 1 ? 'wind-up' : 'wind-ups'} stopped`);
    const prize = enc.reward?.core;
    const d: VictoryData = {
      title: 'Victory',
      encounter: enc.name,
      xp: this.spoils.xp,
      levels: this.spoils.levels,
      items: this.spoils.items,
      cores: prize ? [{ id: prize, name: CORES[prize].name }] : [],
      lines,
    };
    if (d.levels.length) this.sfx('levelup');
    if (d.items.length) this.sfx('item_get');
    this.awaiting = 'dismiss';
    this.panelAt = performance.now();
    if (this.pauseOn.has('panel')) this.paused = 'panel';
    await hud.victory(d);
    this.sfx('ui_confirm');
    this.awaiting = null;
  }

  private async settle(f: Fighter, clip: Promise<void>, most = 6): Promise<void> {
    let done = false;
    void clip.then(() => (done = true));
    const b = new THREE.Box3();
    const last = f.poseBox();
    let still = 0;
    for (let t = 0; !done && t < most; t += 0.1) {
      await this.wait(0.1);
      f.poseBox(b);
      const moved = Math.max(b.min.distanceTo(last.min), b.max.distanceTo(last.max));
      last.copy(b);
      still = moved < 0.008 ? still + 0.1 : 0;
      if (t >= 1 && still >= 0.3 - 1e-6) break;
    }
  }

  private async followPose(f: Fighter, box: THREE.Box3, phase: Phase): Promise<void> {
    const b = new THREE.Box3();
    const framed = box.clone();
    const grown = (): boolean =>
      box.max.y > framed.max.y + 0.03 ||
      box.min.x < framed.min.x - 0.05 ||
      box.max.x > framed.max.x + 0.05 ||
      box.min.z < framed.min.z - 0.05 ||
      box.max.z > framed.max.z + 0.05;
    try {
      while (this.phase === phase && !this.disposed) {
        await this.wait(0.1);
        if (this.phase !== phase) break;
        box.union(f.poseBox(b));
        if (grown()) {
          framed.copy(box);
          this.arena?.framePose('hero', [f.id], [framed]);
        }
      }
    } catch (e) {
      if (!(e instanceof Halt)) throw e;
    }
  }

  private async defeat(): Promise<'retry' | 'giveup'> {
    this.phase = 'defeat';
    const a = this.arena!;
    const hud = this.hud!;
    hud.caption(null);
    hud.hint(null);
    this.host.audio.music(null, 1.2);
    this.sfx('defeat');
    const hero = a.hero;
    const ko = hero ? hero.play('ko', { fade: 0.1 }) : Promise.resolve();
    if (hero) hero.down = true;
    hud.setEnding(true);
    a.frame('hero', ['hero']);
    a.dim(0.4, 1.4);
    if (hero) {
      await this.settle(hero, ko);
      const b = hero.poseBox();
      const gap = b.min.y - hero.home.y;
      if (Math.abs(gap) > 0.003 && Math.abs(gap) < 0.25) hero.pos.y -= gap;
      if (await a.dropWeapon(hero, this.clock)) this.sfx('glaive_drop');
      void tween(this.clock, 0.4, (k) => a.layRestShade(hero, k));
      a.framePose('hero', ['hero'], [hero.poseBox()]);
      await this.wait(0.45);
    } else await this.wait(1.5);
    const boss = this.setup!.encounter === 'boss';
    this.awaiting = 'dismiss';
    this.panelAt = performance.now();
    if (this.pauseOn.has('panel')) this.paused = 'panel';
    const v = await hud.defeat(
      'Neri falls',
      boss
        ? 'The Warden still holds the door. Try the battle again from the start, or give up for now.'
        : 'The machines hold the deck. Try the battle again from the start, or give up for now.',
    );
    this.sfx(v === 'retry' ? 'ui_confirm' : 'ui_back');
    this.awaiting = null;
    return v;
  }

  private async reset(): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    if (this.host.wipe) {
      this.sfx('battle_wipe');
      await this.host.wipe.cover();
    }
    hud.setVisible(false);
    hud.setEnding(false);
    hud.foeClear();
    hud.bloom(false);
    hud.caption(null);
    hud.hint(null);
    for (const id of [...this.sights.keys()]) this.stopSight(id);
    this.firing = null;
    hud.setActing(false);
    this.guarding = false;
    for (const f of [...a.fighters.values()]) if (f.kind !== 'hero') a.remove(f.id);
    this.mirror.clear();
    this.pushed = [];
    this.spoils = { xp: null, levels: [], items: [] };
    const hero = a.hero!;
    hero.out = false;
    hero.away = false;
    hero.down = false;
    a.layRestShade(null);
    a.restoreWeapon();
    hero.resetPose();
    void hero.play('idle', { loop: true, fade: 0 });
    a.dim(0, 0.01);
    a.resetPlaces();
  }

  private async present(evs: BattleEvent[], style: Style): Promise<void> {
    this.foresee(evs, style);
    for (const e of evs) {
      this.halt();
      this.played++;
      await this.show(e, style);
      const key = e.type === 'overload' ? `overload:${e.op}` : e.type;
      if (this.pauseOn.has(key) || this.pauseOn.has(e.type)) {
        this.paused = key;
        this.clock.timeScale = 0;
        await new Promise<void>((r) => (this.resumeFn = r));
        this.halt();
      }
    }
  }

  private foresee(evs: BattleEvent[], style: Style): void {
    for (const e of evs) if (e.type === 'interrupt') (style.jolts ??= new Set()).add(e.target);
    if (!style.due) return;
    for (const e of evs) {
      if (e.type !== 'damage' || !e.fork || style.early?.has(e)) continue;
      const blow = this.showDamage(e, style);
      blow.catch(() => undefined);
      (style.early ??= new Map()).set(e, blow);
    }
  }

  private jolt(id: string): void {
    this.stopSight(id, 0);
    const m = this.mirror.get(id);
    if (m) m.intent = null;
    this.refreshIntent(id);
    this.hud?.foeTag(id, 'windup', false);
  }

  private refreshIntent(id: string): void {
    const m = this.mirror.get(id);
    if (m) this.hud?.foeIntent(id, m.intent, m.overload, m.broken);
  }

  private async show(e: BattleEvent, style: Style): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    switch (e.type) {
      case 'start':
        return;
      case 'turn':
        return;
      case 'hint':
        hud.hint(e.text, 6500);
        return;
      case 'act':
        return this.showAct(e);
      case 'timing': {
        if (e.grade === 'miss') return;
        if (e.side === 'offence') {
          const t = style.target && !style.target.out ? style.target : null;
          const label = e.grade === 'perfect' ? 'Perfect' : 'Clean';
          if (t) this.popGrade(t, label, e.grade === 'perfect' ? 'grade-perfect' : 'grade');
          else this.popAt(this.centreOf(a.foes()), label, e.grade === 'perfect' ? 'grade-perfect' : 'grade', -70);
          this.sfx(e.grade === 'perfect' ? 'timing_perfect' : 'timing_clean');
        } else {
          const hero = a.hero!;
          this.popGrade(
            hero,
            e.grade === 'perfect' ? 'Perfect' : 'Parry',
            e.grade === 'perfect' ? 'grade-perfect' : 'grade-parry',
          );
          this.sfx(e.grade === 'perfect' ? 'parry_perfect' : 'parry');
        }
        return;
      }
      case 'damage':
        return style.early?.get(e) ?? this.showDamage(e, style);
      case 'poise': {
        const m = this.mirror.get(e.target);
        hud.foePoise(e.target, e.poise, e.max, m?.broken ?? false);
        return;
      }
      case 'break': {
        const t = this.fighter(e.target);
        const m = this.mirror.get(e.target);
        if (m) m.broken = true;
        hud.foePoise(e.target, 0, this.s?.foes.find((f) => f.id === e.target)?.maxPoise ?? 3, true);
        this.refreshIntent(e.target);
        if (!t) return;
        const size = Math.max(1, t.height / 1.7);
        a.vfx.breakBurst(t.chest(), t.pos.clone(), size);
        this.pop(t, 'Break!', 'call-break');
        this.sfx('break', { pan: this.panOf(t) });
        this.hitStop(0.14);
        t.lean = 0.3;
        t.actor.setTint('#ffb45a', 0.12);
        if (m?.shelled) void t.play('idle', { loop: true, fade: 0.2 });
        await this.wait(0.45);
        return;
      }
      case 'recover': {
        const t = this.fighter(e.target);
        const m = this.mirror.get(e.target);
        if (m) m.broken = false;
        hud.foePoise(e.target, e.poise, e.max, false);
        this.refreshIntent(e.target);
        if (t) {
          t.lean = 0;
          t.actor.setTint('#ffffff', 0);
        }
        return;
      }
      case 'push':
        this.pushed.push(e.target);
        if (e.reason === 'gale') this.gust = true;
        return;
      case 'flow':
        hud.setFlow(e.flow);
        if (e.delta > 0) this.sfx('flow_gain', { gain: 0.55 });
        return;
      case 'surge':
        hud.setSurge(e.surge, RULES.surgeMax);
        if (e.reason === 'spend') this.sfx('surge_cast');
        else if (e.ready && e.delta > 0 && e.surge - e.delta < RULES.surgeMax) this.sfx('surge_ready');
        return;
      case 'status':
        return this.showStatus(e);
      case 'heal': {
        const t = this.fighter(e.target);
        if (e.target === 'hero') hud.heroHp(e.hp, e.maxHp);
        if (t) this.pop(t, `+${e.amount}`, 'heal');
        await this.wait(0.3);
        return;
      }
      case 'item':
        return;
      case 'intent': {
        const m = this.mirror.get(e.foe);
        if (m) m.intent = e.intent;
        this.refreshIntent(e.foe);
        const t = this.fighter(e.foe);
        if (e.reason === 'cancel' && t && !t.out) t.lean = this.mirror.get(e.foe)?.broken ? 0.3 : 0;
        return;
      }
      case 'interrupt': {
        const t = this.fighter(e.target);
        if (!t || t.out) return;
        this.pop(t, 'Interrupted!', 'call-interrupt');
        a.vfx.sparks(t.chest(), 12, VOLT_SPARKS, [2, 6]);
        a.vfx.glow(t.chest(), '#d9c8ff', Math.max(1, t.height * 0.7), 0.2, 0.8);
        t.lean = 0;
        await this.wait(0.3);
        return;
      }
      case 'reveal':
        for (const id of e.foes) {
          const m = this.mirror.get(id);
          if (m) m.notWeak = [];
          hud.foeWeak(id, e.element, [], true);
        }
        return;
      case 'notweak':
        for (const id of e.foes) {
          const m = this.mirror.get(id);
          if (m && !m.notWeak.includes(e.element)) m.notWeak.push(e.element);
          hud.foeWeak(id, '?', m?.notWeak ?? [e.element]);
        }
        return;
      case 'turnline':
        hud.setLine(e.line, { pushed: this.pushed, gust: this.gust });
        this.pushed = [];
        this.gust = false;
        return;
      case 'phase':
        return this.showPhase(e);
      case 'summon': {
        await this.addFoe(e.foe, true, () => {
          this.arena?.frame('wide');
          return this.wait(0.35);
        });
        await this.wait(0.25);
        return;
      }
      case 'overload':
        return this.showOverload(e);
      case 'ko':
        return this.showKo(e);
      case 'xp':
        this.spoils.xp = e.amount;
        return;
      case 'levelup':
        this.spoils.levels.push({ level: e.level, maxHp: e.maxHp, str: e.str });
        hud.setLevel(e.level);
        hud.heroHp(e.hp, e.maxHp);
        return;
      case 'reward':
        this.spoils.items.push({
          id: e.item,
          name: ITEMS[e.item].name,
          count: e.count,
        });
        return;
      case 'end':
        return;
    }
  }

  private async showAct(e: EventOf<'act'>): Promise<void> {
    const hud = this.hud!;
    this.acts++;
    this.lastAct = { actor: e.actor, name: e.name, kind: e.kind };
    if (e.actor === 'hero') {
      if (e.kind === 'art' || e.kind === 'item' || e.kind === 'surge' || e.kind === 'guard') hud.caption(e.name);
      return;
    }
    const f = this.fighter(e.actor);
    const name = f?.name ?? e.actor;
    if (e.kind === 'windup')
      hud.caption(
        isGunMove(this.mirror.get(e.actor)?.intent?.move)
          ? `${name} takes aim: ${e.name} next`
          : `${name} winds up ${e.name}`,
      );
    else if (e.kind === 'recover')
      hud.caption(
        this.mirror.get(e.actor)?.broken
          ? `${name} gets up`
          : e.name === 'Jolted'
            ? `${name} shakes off the jolt`
            : null,
      );
    else hud.caption(`${name}: ${e.name}`);
  }

  private async showDamage(e: EventOf<'damage'>, style: Style): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    const t = this.fighter(e.target);
    if (e.target === 'hero') {
      hud.heroHp(e.hp, e.maxHp);
      const hero = a.hero;
      if (!hero) return;
      if (e.tick) {
        a.vfx.burnTick(hero.chest());
        this.pop(hero, String(e.amount), 'dmg-tick');
        hero.actor.flash(0.1);
        await this.wait(0.35);
        return;
      }
      const src = this.fighter(e.source);
      const parried = e.parry === 'clean' || e.parry === 'perfect';
      const perfect = e.parry === 'perfect';
      const chest = hero.chest();
      const gun = style.kind === 'foe' && isGunMove(style.move) && src ? GUN_MOVES[style.move] : null;
      const own = style.kind === 'foe' && OWN_BLOW.has(style.move ?? '');
      let shake = 0;
      let punch = 0;
      if (gun && src) {
        const from = src.muzzle();
        if (parried) {
          this.glanceOff(a.glaiveHit(from, chest) ?? chest, from, perfect ? 16 : 12);
          this.sfx('ricochet', { pan: this.panOf(hero) });
          shake = perfect ? (e.heavy ? 0.12 : 0) : 0.08;
          punch = perfect ? 0 : 0.03;
        } else {
          const at = this.bodyPoint(hero, from);
          a.vfx.bulletImpact(at, from.clone().sub(at), 'neri', e.heavy ? 12 : 7);
          if (e.heavy) a.vfx.impact(chest, { heavy: true, n: 10 });
          else {
            shake = 0.16;
            punch = 0.03;
          }
          this.sfx('bullet_hit', { pan: this.panOf(hero) });
          this.sfx('hurt_hero');
        }
      } else if (parried) {
        const dir = src ? src.chest().sub(chest).normalize() : null;
        a.vfx.sparks(chest, perfect ? 26 : 16, ['#ffffff', '#eef8ff', '#bfe4ff'], [3, 8], dir);
        a.vfx.glow(chest, '#eef8ff', 1.1, 0.14, 0.9);
        shake = 0.08;
        punch = e.heavy ? 0.05 : 0.03;
      } else {
        if (!own) a.vfx.impact(chest, { heavy: e.heavy });
        this.sfx('hurt_hero');
      }
      const still = !!gun && perfect;
      if (!still) hero.actor.flash(parried ? 0.08 : 0.16);
      if (!e.guarded && !parried) void hero.play('hurt', { fade: 0.05 });
      if (src && !still)
        void hero.knock(
          this.clock,
          src.pos,
          a.shoveRoom(hero, src.pos, parried ? (gun ? 0.05 : 0.08) : e.heavy ? 0.4 : 0.22),
        );
      if (e.amount > 0) this.pop(hero, String(e.amount), 'dmg-hero');
      if (!gun || SHOT_ONSETS[gun.sound].length === 1) this.hitStop(e.heavy ? 0.12 : 0.07);
      if (punch) a.punch(punch, chest);
      if (shake) a.shake(shake);
      await this.wait(0.2);
      return;
    }
    const due = style.due?.get(e.target);
    if (due !== undefined && due > this.clock.time) await this.wait(due - this.clock.time);
    const lag = t ? style.onHit?.(e) : undefined;
    if (lag) await this.wait(lag);
    hud.foeHp(e.target, e.hp, e.maxHp);
    if (style.jolts?.has(e.target)) this.jolt(e.target);
    if (!t) return;
    const m = this.mirror.get(e.target);
    const chest = t.chest();
    const big = e.crit || e.weak;
    let punch = 0;
    switch (style.kind) {
      case 'strike':
        if (e.armour && !e.broken) {
          a.vfx.sparks(chest, 10, ['#e8eef5', '#aeb8c4'], [2, 5]);
          a.vfx.glow(chest, '#dfe8f2', 0.7, 0.1, 0.8);
          punch = 0.04;
        } else a.vfx.impact(chest, { heavy: big });
        break;
      case 'storm':
        a.vfx.impact(chest, { n: 16, size: 0.9 });
        break;
      case 'art':
        if (style.element === 'wind') a.vfx.sparks(chest, 8, ['#f4fff8', '#dff5e8'], [2, 5]);
        else if (style.element === 'volt') a.vfx.sparks(chest, e.fork ? 6 : 14, VOLT_SPARKS, e.fork ? [2, 4] : [3, 7]);
        else if (!style.element) a.vfx.glow(chest, '#fff3dc', 1.2, 0.2, 0.7);
        break;
      default:
        a.vfx.impact(chest, { heavy: big });
    }
    t.actor.flash(style.element === 'volt' ? 0.08 : 0.16);
    if (!m?.shelled && !m?.broken)
      void t.play('hurt', { fade: 0.05 }).then(() => {
        if (this.sights.has(t.id) && !t.out && t.actor.clip === 'idle') this.reshoulder(t);
      });
    const hero = a.hero;
    if (hero)
      void t.knock(
        this.clock,
        hero.pos,
        a.shoveRoom(
          t,
          hero.pos,
          style.kind === 'art' && style.element === 'wind' ? 0.45 : e.fork ? 0.1 : big ? 0.3 : 0.18,
        ),
      );
    const kind = e.weak ? 'dmg-weak' : e.crit ? 'dmg-crit' : e.armour || e.fork ? 'dmg-small' : 'dmg';
    this.pop(t, String(e.amount), kind);
    if (e.weak) this.pop(t, 'Weak!', 'call-weak');
    const pan = this.panOf(t);
    if (e.crit) this.sfx('strike_crit', { pan });
    else if (style.kind === 'strike' || style.kind === 'storm') this.sfx('strike_hit', { pan });
    else this.sfx('foe_hit', { pan });
    this.hitStop(e.crit ? 0.11 : e.weak ? 0.1 : style.kind === 'storm' || e.fork ? 0.05 : 0.06);
    if (punch) a.punch(punch, chest);
    await this.wait(style.kind === 'storm' || e.fork ? 0.06 : 0.18);
  }

  private async showStatus(e: EventOf<'status'>): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    const t = this.fighter(e.target);
    const on = e.op !== 'clear';
    if (e.target === 'hero') {
      const hero = a.hero;
      if (e.status === 'guard') {
        this.guarding = on;
        hud.heroStatus('guard', on);
        if (on && hero) {
          this.sfx('guard_up');
          a.vfx.guard(hero.pos.clone(), hero.height);
          void hero.play('guard', { loop: true, fade: 0.12 });
          await this.wait(0.35);
        } else if (!on && hero?.actor.clip === 'guard') void hero.play('idle', { loop: true, fade: 0.2 });
      } else if (e.status === 'burn') {
        hud.heroStatus('burn', on);
        if (hero) hero.actor.setTint('#ff8a3d', on ? 0.12 : 0);
      }
      return;
    }
    const m = this.mirror.get(e.target);
    switch (e.status) {
      case 'shelled':
        if (m) m.shelled = on;
        hud.foeTag(e.target, 'shelled', on);
        if (!on && t?.actor.clip === 'guard') void t.play('idle', { loop: true, fade: 0.2 });
        return;
      case 'windup':
        hud.foeTag(e.target, 'windup', on);
        if (t && !on && !m?.broken) t.lean = 0;
        if (!on && this.firing !== e.target) {
          this.stopSight(e.target);
          if (t && !t.out && (t.actor.clip === 'aim' || t.actor.clip === 'aim_in'))
            void t.play('idle', { loop: true, fade: 0.3 });
        }
        return;
      case 'burn':
        hud.foeTag(e.target, 'burn', on);
        return;
      case 'broken':
        if (m) m.broken = on;
        this.refreshIntent(e.target);
        if (t && !on) {
          t.lean = 0;
          t.actor.setTint('#ffffff', 0);
        }
        return;
      case 'guard':
        return;
    }
  }

  private async showPhase(e: EventOf<'phase'>): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    const t = this.fighter(e.foe);
    const m = this.mirror.get(e.foe);
    if (m) m.notWeak = [];
    hud.foeWeak(e.foe, e.weak, [], true);
    hud.foePoise(e.foe, e.poise, e.maxPoise, m?.broken ?? false);
    hud.banner(e.name, e.line || null, 2800, 'phase');
    if (!t) return;
    a.frame('boss', [t.id]);
    await this.wait(0.35);
    this.sfx('boss_shutters');
    void t.play('cast', { fade: 0.15 });
    await this.wait(Math.min(0.8, t.markOf('cast')));
    a.vfx.shutters(this.core(t), t.height, a.axes().right);
    await this.wait(1.4);
    a.frame('wide');
  }

  private async showOverload(e: EventOf<'overload'>): Promise<void> {
    const a = this.arena!;
    const m = this.mirror.get(e.foe);
    if (m) m.overload = e.op === 'begin' || e.op === 'tick' ? e.count : null;
    this.refreshIntent(e.foe);
    switch (e.op) {
      case 'begin':
      case 'tick':
        return;
      case 'land':
        a.dim(0, 0.7);
        return;
      case 'cancel': {
        a.dim(0, 0.45);
        const t = this.fighter(e.foe);
        if (t) this.pop(t, 'Overload stopped', 'call');
        this.sfx('core_shutdown', { gain: 0.7 });
        await this.wait(0.4);
        return;
      }
    }
  }

  private async showKo(e: EventOf<'ko'>): Promise<void> {
    const a = this.arena!;
    const hud = this.hud!;
    const t = this.fighter(e.target);
    if (!t || t.kind === 'hero') return;
    hud.foeKo(e.target);
    a.markTarget(null);
    this.stopSight(e.target);
    t.out = true;
    t.lean = 0;
    const feet = t.pos.clone();
    const pan = this.panOf(t);
    const machine = t.kind !== 'trooper';
    let blast = 0;
    if (t.boss) {
      this.sfx('core_shutdown', { pan });
      this.sfx('foe_ko', { pan });
      blast = a.vfx.machineDeath(this.core(t), feet, t.height, true).hit;
      void t.play('ko', { fade: 0.1 });
      a.dim(0, 0.5);
    } else if (machine) {
      this.sfx('foe_ko', { pan });
      blast = a.vfx.machineDeath(t.chest(), feet, t.height, false).hit;
      void t.play('ko', { fade: 0.1 });
    } else {
      this.sfx('foe_ko', { pan, gain: 0.8 });
      void t.play('ko', { fade: 0.1 });
      a.vfx.after(0.5, () => a.vfx.slump(feet));
    }
    const delay = machine ? Math.max(0.1, blast - 0.08) : 0.75;
    const dur = t.boss ? 1.6 : machine ? 0.6 : 0.7;
    const id = t.id;
    void (async () => {
      await this.clock.wait(delay);
      await tween(
        this.clock,
        dur,
        (k) => {
          t.actor.setDissolve(k);
          t.gun?.setDissolve(k);
        },
        ease.inQuad,
      );
      if (!this.disposed && this.arena === a) {
        a.remove(id);
        a.reframe();
      }
    })();
    await this.wait(t.boss ? Math.max(1.2, blast + 0.3) : machine ? Math.max(0.45, blast + 0.1) : 0.45);
  }
}
