import { Audio } from './audio/audio';
import { runBattle, type BattleResult } from './battle';
import { stageIds } from './core/assets';
import { Clock } from './core/clock';
import { Emitter, type GameEvents } from './core/events';
import { readParams } from './core/params';
import { Save, freshGame, type GameSave, type Settings } from './core/save';
import { ENCOUNTERS, START_HERO, type EncounterId } from './data/defs';
import { DebugOverlay } from './debug/overlay';
import { installTestHandle } from './debug/handle';
import { FieldMode } from './field/field';
import { Input } from './input/input';
import { TitleMode } from './modes/title';
import { ModelLibrary } from './render/actor';
import { Renderer } from './render/renderer';
import { Stage } from './render/stage';
import type { Ambush, BattleSetup, HeroSnapshot } from './sim';
import { h } from './ui/el';
import { clearResults } from './ui/screens';
import { UI } from './ui/ui';

export interface Mode {
  readonly name: 'boot' | 'title' | 'field' | 'battle';
  enter?(): void | Promise<void>;
  update(dt: number): void;
  exit?(): void;
  state?(): Record<string, unknown>;
}

export interface GameContext {
  readonly renderer: Renderer;
  readonly clock: Clock;
  readonly input: Input;
  readonly audio: Audio;
  readonly ui: UI;
  readonly save: Save;
  readonly params: ReturnType<typeof readParams>;
  readonly models: ModelLibrary;
  readonly events: Emitter<GameEvents>;
  readonly stage: Stage | null;
  show(stage: Stage | null): void;
  loadStage(id: string): Promise<Stage>;
  dropStage(id: string): void;
  hero: HeroSnapshot;
  autoplay: boolean;
  readonly battlePreloads: Set<(arena: Stage, setup: BattleSetup) => Promise<unknown>>;
}

const BATTLE_PRELOAD_MS = 5000;

class BootMode implements Mode {
  readonly name = 'boot' as const;
  private el: HTMLElement | null = null;
  private t = 0;
  constructor(private readonly ui: UI) {}
  enter(): void {
    this.el = h('div.on-picture', { style: { position: 'absolute', left: '0', right: '0', bottom: 'calc(var(--safe-b) + 28px)', textAlign: 'center', color: 'var(--ink-dim)', opacity: '0', transition: 'opacity 0.4s' } }, 'Loading');
    this.ui.screen.appendChild(this.el);
  }
  update(dt: number): void {
    this.t += dt;
    if (this.el && this.t > 0.5) this.el.style.opacity = '1';
  }
  exit(): void {
    this.el?.remove();
    this.el = null;
  }
}

class BattleMode implements Mode {
  readonly name = 'battle' as const;
  constructor(readonly setup: BattleSetup) {}
  update(): void {
  }
  state(): Record<string, unknown> {
    return { encounter: this.setup.encounter, ambush: this.setup.ambush ?? 'none' };
  }
}

interface WakeLockLike {
  release(): Promise<void>;
  addEventListener(type: 'release', fn: () => void): void;
}

export class App implements GameContext {
  readonly params = readParams();
  readonly renderer: Renderer;
  readonly clock = new Clock();
  readonly input: Input;
  readonly audio: Audio;
  readonly ui: UI;
  readonly save = new Save();
  readonly models = new ModelLibrary();
  readonly events = new Emitter<GameEvents>();
  readonly battlePreloads = new Set<(arena: Stage, setup: BattleSetup) => Promise<unknown>>();
  run: GameSave | null = null;
  autoplay = false;
  mode: Mode;
  field: FieldMode | null = null;
  debug: DebugOverlay | null = null;
  ready = false;
  private spareHero: HeroSnapshot = structuredClone({ ...START_HERO });
  private current: Stage | null = null;
  private readonly stages = new Map<string, Promise<Stage>>();
  private readonly dropped = new Set<Stage>();
  private seed: number;
  private wake: WakeLockLike | null = null;
  private wantWake = false;
  private switching = false;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.renderer = new Renderer(canvas);
    if (this.params.half) this.renderer.hazeAllowed = false;
    this.ui = new UI(uiRoot);
    this.input = new Input(canvas, uiRoot);
    this.audio = new Audio(this.params.mute);
    const s = this.save.settings;
    this.audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx });
    this.ui.sfx = (n) => this.audio.sfx(n);
    this.ui.wipe.capture = () => this.renderer.capture();
    this.seed = this.params.seed ?? (Math.random() * 2 ** 31) >>> 0;
    this.input.events.on('gesture', () => this.audio.unlock());
    this.input.events.on('action', (a) => {
      const m = this.ui.top;
      if (m && m.action?.(a) !== false) this.input.consume(a);
    });
    this.renderer.onResize((width, height, portrait) => this.events.emit('resize', { width, height, portrait }));
    document.addEventListener('visibilitychange', () => this.onVisibility());
    window.addEventListener('pagehide', () => this.keepPlace());
    this.mode = new BootMode(this.ui);
    this.mode.enter?.();
    if (this.params.debug) this.debug = new DebugOverlay(this);
    installTestHandle(this);
    requestAnimationFrame((t) => this.frame(t));
  }

  get hero(): HeroSnapshot {
    return this.run?.hero ?? this.spareHero;
  }
  set hero(v: HeroSnapshot) {
    if (this.run) this.run.hero = v;
    else this.spareHero = v;
  }

  get stage(): Stage | null {
    return this.current;
  }

  show(stage: Stage | null): void {
    this.current = stage;
    for (const s of [...this.dropped])
      if (s !== stage) {
        s.dispose();
        this.dropped.delete(s);
      }
    if (stage) {
      stage.applyLight();
      stage.snap();
    }
    this.debug?.setStage(stage);
  }

  loadStage(id: string): Promise<Stage> {
    let p = this.stages.get(id);
    if (!p) {
      p = Stage.load(id, this.renderer, { half: this.params.half, tiles: this.params.tiles, warp: this.params.warp });
      this.stages.set(id, p);
      p.catch(() => this.stages.delete(id));
    }
    return p;
  }

  dropStage(id: string): void {
    const p = this.stages.get(id);
    if (!p) return;
    this.stages.delete(id);
    void p.then((s) => {
      if (s !== this.current) s.dispose();
      else this.dropped.add(s);
    });
  }

  fieldStageId(): string {
    const ids = stageIds();
    if (this.params.stage && ids.includes(this.params.stage)) return this.params.stage;
    if (this.params.stage) console.warn(`stage ${this.params.stage}: not found; using ${ids.includes('reactor') ? 'reactor' : '_dev'}`);
    return ids.includes('reactor') ? 'reactor' : '_dev';
  }

  nextSeed(): number {
    this.seed = (Math.imul(this.seed ^ (this.seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    return this.seed;
  }

  setSettings(patch: Partial<Settings>): void {
    this.save.setSettings(patch);
    const s = this.save.settings;
    this.audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx });
  }

  setMode(m: Mode): void {
    const from = this.mode.name;
    this.mode.exit?.();
    this.mode = m;
    this.setWake(m.name === 'field' || m.name === 'battle');
    this.events.emit('mode', { from, to: m.name });
    void m.enter?.();
  }

  async boot(): Promise<void> {
    const fonts = Promise.all([
      document.fonts.load('400 20px "Krona One"'),
      document.fonts.load('500 17px "IBM Plex Sans Condensed"'),
      document.fonts.load('600 17px "IBM Plex Sans Condensed"'),
    ]).catch(() => undefined);
    const id = this.fieldStageId();
    const stage = this.loadStage(id);
    await Promise.all([fonts, stage, this.models.preload(['neri', 'glaive', 'trooper', 'drone', 'crawler', 'warden', 'crate'])]);
    if (this.params.nointro) {
      this.run = this.save.loadGame() ?? this.newRun();
      await this.goField({ opening: false });
    } else this.setMode(new TitleMode(this));
    this.ready = true;
  }

  private newRun(): GameSave {
    return freshGame(this.fieldStageId());
  }

  async newGame(): Promise<void> {
    this.run = this.newRun();
    this.save.setGame(this.run);
    await this.goField({ opening: true });
  }

  async continueGame(): Promise<void> {
    const g = this.save.loadGame();
    if (!g) return this.newGame();
    if (g.stage !== this.fieldStageId()) {
      g.stage = this.fieldStageId();
      g.pos = null;
    }
    this.run = g;
    await this.goField({ opening: false });
  }

  async goField(opts: { opening: boolean }): Promise<void> {
    if (!this.run) this.run = this.newRun();
    this.field?.dispose();
    const field = new FieldMode(this, this.fieldStageId());
    this.field = field;
    await field.load();
    this.setMode(field);
    if (opts.opening) void field.opening();
    if (this.params.battle) void field.startBattle(this.params.battle);
  }

  commit(): void {
    if (!this.run) return;
    this.field?.writePosition(this.run);
    this.save.setGame(this.run);
  }

  async toTitle(opts: { save?: boolean } = {}): Promise<void> {
    if (this.switching) return;
    this.switching = true;
    try {
      if (opts.save !== false) this.commit();
      this.audio.music(null, 0.8);
      this.audio.stopLoop('amb_field', 0.8);
      await this.ui.fader.to(1, 420);
      this.field?.dispose();
      this.field = null;
      this.run = null;
      this.show(null);
      clearResults();
      this.setMode(new TitleMode(this));
      await this.ui.fader.to(0, 520);
    } finally {
      this.switching = false;
    }
  }

  private async restoreLastSave(): Promise<void> {
    const keep = this.run ? { totals: this.run.totals, playSeconds: this.run.playSeconds } : null;
    this.run = this.save.loadGame() ?? this.newRun();
    if (keep) {
      this.run.totals = keep.totals;
      this.run.playSeconds = keep.playSeconds;
      this.save.setGame(this.run);
    }
    await this.goField({ opening: false });
  }

  async battle(encounter: string, ambush: Ambush = 'none', onVictory?: () => void): Promise<BattleResult> {
    const back = this.mode;
    const backStage = this.current;
    const setup: BattleSetup = { encounter: encounter as BattleSetup['encounter'], hero: structuredClone(this.hero), seed: this.nextSeed(), ambush, assist: this.save.settings.timingAssist };
    this.input.fieldEnabled = false;
    this.events.emit('battleStart', { encounter });
    this.audio.stopLoop('amb_field', 0.6);
    this.audio.sfx('battle_wipe');
    await this.ui.wipe.cover();
    await this.preloadBattle(setup);
    this.setMode(new BattleMode(setup));
    let result: BattleResult;
    try {
      result = await runBattle(this, setup);
    } catch (e) {
      console.error(e);
      result = { outcome: 'victory', hero: setup.hero };
    }
    if (!this.ui.wipe.covered) await this.ui.wipe.cover();
    const run = this.run;
    if (result.outcome === 'victory') this.hero = { ...result.hero, cores: [...setup.hero.cores] };
    if (run) {
      const t = run.totals;
      t.battles++;
      if (result.outcome === 'victory') t.victories++;
      t.perfectParries += result.stats?.perfectParries ?? 0;
      t.perfectStrikes += result.stats?.perfectStrikes ?? 0;
      t.turns += result.stats?.turns ?? 0;
      t.battleSeconds += result.stats?.seconds ?? 0;
    }
    this.events.emit('battleEnd', { encounter, outcome: result.outcome });
    if (result.outcome === 'victory' || !(back instanceof FieldMode)) {
      this.show(backStage);
      this.setMode(back);
      if (result.outcome === 'victory') {
        onVictory?.();
        this.commit();
      }
    } else await this.restoreLastSave();
    this.input.fieldEnabled = true;
    void this.ui.wipe.reveal();
    return result;
  }

  private async preloadBattle(setup: BattleSetup): Promise<void> {
    const arena = ENCOUNTERS[setup.encounter as EncounterId]?.arena;
    if (!arena) return;
    try {
      const st = await this.loadStage(arena);
      if (!this.battlePreloads.size) return;
      const all = Promise.allSettled([...this.battlePreloads].map((fn) => fn(st, setup)));
      await Promise.race([all, new Promise((r) => setTimeout(r, BATTLE_PRELOAD_MS))]);
    } catch {
    }
  }

  private onVisibility(): void {
    if (document.hidden) {
      this.keepPlace();
      return;
    }
    this.clock.resync();
    if (this.wantWake) this.requestWake();
  }

  private keepPlace(): void {
    if (this.run && this.field && this.mode === this.field && !this.field.busy && !this.switching) this.commit();
  }

  private setWake(on: boolean): void {
    this.wantWake = on;
    if (on) this.requestWake();
    else if (this.wake) {
      const w = this.wake;
      this.wake = null;
      w.release().catch(() => undefined);
    }
  }

  private requestWake(): void {
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } }).wakeLock;
    if (!wl || this.wake || document.hidden) return;
    wl.request('screen')
      .then((s) => {
        if (!this.wantWake) {
          s.release().catch(() => undefined);
          return;
        }
        this.wake = s;
        s.addEventListener('release', () => {
          if (this.wake === s) this.wake = null;
        });
      })
      .catch(() => undefined);
  }

  get wakeLocked(): boolean {
    return !!this.wake;
  }

  readonly frameWork = { ema: 0, max: 0 };
  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const t0 = performance.now();
    const c = this.clock;
    c.tick(now);
    this.renderer.frameTiming(c.rawDt);
    this.input.update();
    const top = this.ui.top;
    if (top) {
      const tap = this.input.consumeTap();
      if (tap) top.tap?.();
    }
    if (this.run && !this.run.finished && (this.mode.name === 'field' || this.mode.name === 'battle')) this.run.playSeconds += c.rawDt;
    try {
      this.mode.update(c.dt);
    } catch (e) {
      console.error(e);
    }
    const s = this.current;
    if (s) {
      s.update(c.dt);
      this.renderer.render(s.scene, s.camera, c.time, s.actors);
    } else this.renderer.clearScreen();
    this.debug?.update(c.rawDt);
    this.input.endFrame();
    const w = performance.now() - t0;
    const fw = this.frameWork;
    fw.ema += (w - fw.ema) * 0.05;
    fw.max = Math.max(fw.max * 0.995, w);
  }
}
