import { assetUrl, hasAsset } from '../core/assets';
import soundsJson from '../data/sounds.json';

interface SfxDef {
  files: string[];
  gain?: number;
  loop?: boolean;
  pitch?: number;
  gap?: number;
}
interface MusicDef {
  file: string;
  gain?: number;
  loop?: boolean;
}
const SOUNDS = soundsJson as unknown as { sfx: Record<string, SfxDef>; music: Record<string, MusicDef> };
const AUDIO = 'audio/';
const VOL_KEY = 'ashgate-volume';

export interface Volumes {
  master: number;
  music: number;
  sfx: number;
}

const FADE_IN = new Float32Array(33);
const FADE_OUT = new Float32Array(33);
for (let i = 0; i <= 32; i++) {
  FADE_IN[i] = Math.sin((i / 32) * Math.PI * 0.5);
  FADE_OUT[i] = Math.cos((i / 32) * Math.PI * 0.5);
}

const loopXf = (buffer: AudioBuffer, xf: number): number => Math.min(xf, buffer.duration * 0.3);

class Loop {
  readonly out: GainNode;
  readonly period: number;
  private readonly xfLen: number;
  private timer = 0;
  private stopped = false;
  private readonly srcs = new Set<AudioBufferSourceNode>();
  private readonly passes: { when: number; offset: number }[] = [];

  constructor(
    private readonly ctx: AudioContext,
    private readonly buffer: AudioBuffer,
    dest: AudioNode,
    xf: number,
    private level: number,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(dest);
    this.xfLen = loopXf(buffer, xf);
    this.period = buffer.duration - this.xfLen;
  }

  start(fade: number, offset = 0, at = this.ctx.currentTime): void {
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(0, t);
    this.out.gain.setValueAtTime(0, Math.max(t, at));
    this.out.gain.linearRampToValueAtTime(this.level, Math.max(t, at) + Math.max(0.01, fade));
    let o = ((offset % this.period) + this.period) % this.period;
    if (this.period - o < 1) o = 0;
    this.spawn(at, 0.02, o);
  }

  playhead(t = this.ctx.currentTime): number {
    const p = this.passes.length > 1 && t < this.passes[1].when ? this.passes[0] : this.passes[this.passes.length - 1];
    if (!p) return 0;
    if (t <= p.when) return p.offset;
    const L = this.period;
    return (((p.offset + t - p.when) % L) + L) % L;
  }

  private spawn(at: number, fade: number, offset = 0): void {
    const ctx = this.ctx;
    const when = Math.max(at, ctx.currentTime);
    const len = this.buffer.duration - offset;
    const xf = this.xfLen;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.setValueCurveAtTime(FADE_IN, when, Math.max(0.02, fade));
    g.gain.setValueCurveAtTime(FADE_OUT, when + len - xf, xf);
    src.connect(g).connect(this.out);
    src.start(when, offset);
    src.stop(when + len + 0.1);
    this.srcs.add(src);
    src.onended = () => this.srcs.delete(src);
    this.passes.push({ when, offset });
    if (this.passes.length > 2) this.passes.shift();
    const next = when + len - xf;
    this.timer = window.setTimeout(() => {
      if (!this.stopped) this.spawn(next, xf);
    }, Math.max(0, (next - ctx.currentTime - 1.5) * 1000));
  }

  stop(fade: number): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.setTargetAtTime(0, t, Math.max(0.01, fade / 3));
    window.setTimeout(() => {
      for (const s of this.srcs) {
        try {
          s.stop();
        } catch {
        }
      }
      this.srcs.clear();
      this.out.disconnect();
    }, fade * 1000 + 800);
  }
}

const FROM_TOP: Record<string, 'always' | 'unless-recent'> = { title: 'always', battle: 'unless-recent', boss: 'unless-recent' };
const RETRIGGER_GAP = 5;
const RESUME_BACK = 0.75;
const START_LEAD = 0.05;
const KEEP_PIECES = 2;

interface MusicMark {
  pos: number;
  at: number;
  fade: number;
}

export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private readonly buffers = new Map<string, AudioBuffer | null>();
  private readonly pending = new Map<string, Promise<AudioBuffer | null>>();
  private readonly nextVariant = new Map<string, number>();
  private readonly lastPlay = new Map<string, number>();
  private readonly loops = new Map<string, Loop>();
  private wantLoops = new Set<string>();
  private wantMusic: string | null = null;
  private curMusic: { name: string; file: string; loop: Loop | null; stop(fade: number): void; started: number } | null = null;
  private readonly marks = new Map<string, MusicMark>();
  private readonly recentPieces: string[] = [];
  private voices = 0;
  readonly volumes: Volumes = { master: 0.9, music: 0.8, sfx: 0.9 };

  constructor(readonly muted = false) {
    try {
      const v = JSON.parse(localStorage.getItem(VOL_KEY) ?? 'null') as Partial<Volumes> | null;
      if (v) Object.assign(this.volumes, v);
    } catch {
    }
  }

  get unlocked(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.connect(comp);
      this.musicBus = ctx.createGain();
      this.sfxBus = ctx.createGain();
      this.musicBus.connect(this.master);
      this.sfxBus.connect(this.master);
      this.applyVolumes(0);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) void ctx.suspend();
        else void ctx.resume();
      });
      this.preload();
      if (this.wantMusic) {
        const m = this.wantMusic;
        this.wantMusic = null;
        this.music(m);
      }
      for (const l of this.wantLoops) this.loop(l);
    }
    if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
  }

  setVolumes(v: Partial<Volumes>): void {
    Object.assign(this.volumes, v);
    try {
      localStorage.setItem(VOL_KEY, JSON.stringify(this.volumes));
    } catch {
    }
    this.applyVolumes(0.15);
  }

  private applyVolumes(over: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const tc = Math.max(0.001, over / 3);
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volumes.master, t, tc);
    this.musicBus.gain.setTargetAtTime(this.volumes.music, t, tc);
    this.sfxBus.gain.setTargetAtTime(this.volumes.sfx, t, tc);
  }

  has(name: string): boolean {
    const d = SOUNDS.sfx[name];
    return !!d && d.files.some((f) => hasAsset(AUDIO + f));
  }

  private load(file: string): Promise<AudioBuffer | null> {
    const have = this.pending.get(file);
    if (have) return have;
    const p = (async (): Promise<AudioBuffer | null> => {
      if (!this.ctx || !hasAsset(AUDIO + file)) return null;
      try {
        const res = await fetch(assetUrl(AUDIO + file));
        if (!res.ok) return null;
        return await this.ctx.decodeAudioData(await res.arrayBuffer());
      } catch {
        return null;
      }
    })();
    this.pending.set(file, p);
    void p.then((b) => this.buffers.set(file, b));
    return p;
  }

  private preload(): void {
    const all: string[] = [];
    for (const d of Object.values(SOUNDS.sfx)) for (const f of d.files) if (hasAsset(AUDIO + f)) all.push(f);
    let i = 0;
    const next = (): void => {
      if (i >= all.length) return;
      void this.load(all[i++]).then(next);
    };
    for (let k = 0; k < 4; k++) next();
  }

  sfx(name: string, opts: { gain?: number; pan?: number; rate?: number } = {}): void {
    const ctx = this.ctx;
    const d = SOUNDS.sfx[name];
    if (!ctx || !d || ctx.state !== 'running' || !d.files.length) return;
    const now = ctx.currentTime;
    if (now - (this.lastPlay.get(name) ?? -9) < (d.gap ?? 0.04)) return;
    if (this.voices > 24) return;
    const files = d.files.filter((f) => hasAsset(AUDIO + f));
    if (!files.length) return;
    const i = (this.nextVariant.get(name) ?? Math.floor(Math.random() * files.length)) % files.length;
    this.nextVariant.set(name, i + 1);
    const buf = this.buffers.get(files[i]);
    if (!buf) {
      void this.load(files[i]);
      return;
    }
    this.lastPlay.set(name, now);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const scatter = d.pitch ?? 0.04;
    src.playbackRate.value = (opts.rate ?? 1) * (1 + (Math.random() * 2 - 1) * scatter);
    const g = ctx.createGain();
    g.gain.value = (d.gain ?? 1) * (opts.gain ?? 1);
    let node: AudioNode = src.connect(g);
    if (opts.pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.8, Math.min(0.8, opts.pan * 0.8));
      node = node.connect(p);
    }
    node.connect(this.sfxBus);
    this.voices++;
    src.onended = () => this.voices--;
    src.start();
  }

  loop(name: string, fade = 1.5): void {
    this.wantLoops.add(name);
    const ctx = this.ctx;
    const sd = SOUNDS.sfx[name];
    const md = SOUNDS.music[name];
    if (!ctx || (!sd && !md) || this.loops.has(name)) return;
    const f = sd ? sd.files.find((x) => hasAsset(AUDIO + x)) : md && hasAsset(AUDIO + md.file) ? md.file : undefined;
    if (!f) return;
    const gain = (sd ?? md)?.gain ?? 1;
    void this.load(f).then((buf) => {
      if (!buf || !this.wantLoops.has(name) || this.loops.has(name)) return;
      const l = new Loop(ctx, buf, this.sfxBus, 2.0, gain);
      l.start(fade);
      this.loops.set(name, l);
    });
  }

  stopLoop(name: string, fade = 1.2): void {
    this.wantLoops.delete(name);
    this.loops.get(name)?.stop(fade);
    this.loops.delete(name);
  }

  music(name: string | null, fade = 1.6): void {
    this.wantMusic = name;
    if (name && this.curMusic?.name === name) return;
    const ctx = this.ctx;
    if (!ctx) return;
    const d = name ? SOUNDS.music[name] : null;
    if (!name || !d || !hasAsset(AUDIO + d.file)) {
      this.fadeOutMusic(fade);
      return;
    }
    const ready = this.buffers.get(d.file);
    if (ready) {
      this.startMusic(name, d, ready, fade);
      return;
    }
    void this.load(d.file).then((buf) => {
      if (this.wantMusic !== name || this.curMusic?.name === name) return;
      if (!buf) this.fadeOutMusic(fade);
      else this.startMusic(name, d, buf, fade);
    });
  }

  musicState(): { name: string | null; pos: number | null; period: number | null; marks: Record<string, number> } {
    const c = this.curMusic;
    const marks: Record<string, number> = {};
    for (const [k, m] of this.marks) marks[k] = +m.pos.toFixed(2);
    return {
      name: c?.name ?? null,
      pos: c?.loop ? +c.loop.playhead().toFixed(2) : c ? +(this.ctx!.currentTime - c.started).toFixed(2) : null,
      period: c?.loop ? +c.loop.period.toFixed(2) : null,
      marks,
    };
  }

  private fadeOutMusic(fade: number): void {
    const c = this.curMusic;
    if (!c || !this.ctx) return;
    if (c.loop) this.marks.set(c.name, { pos: c.loop.playhead(), at: this.ctx.currentTime, fade });
    c.stop(fade);
    this.curMusic = null;
  }

  private resumeAt(name: string, period: number, when: number): number {
    const m = this.marks.get(name);
    if (!m) return 0;
    const since = when - m.at;
    if (since < m.fade + 0.8) return m.pos + since;
    const rule = FROM_TOP[name];
    if (rule === 'always' || (rule === 'unless-recent' && since > RETRIGGER_GAP)) return 0;
    return Math.max(0, m.pos - RESUME_BACK) % period;
  }

  private startMusic(name: string, d: MusicDef, buf: AudioBuffer, fade: number): void {
    const ctx = this.ctx!;
    this.fadeOutMusic(fade);
    if (d.loop === false) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = d.gain ?? 0.6;
      src.connect(g).connect(this.musicBus);
      src.start();
      const stop = (f: number): void => {
        g.gain.setTargetAtTime(0, ctx.currentTime, Math.max(0.01, f / 3));
        try {
          src.stop(ctx.currentTime + f + 0.2);
        } catch {
        }
      };
      const cur = { name, file: d.file, loop: null, stop, started: ctx.currentTime };
      this.curMusic = cur;
      src.onended = () => {
        if (this.curMusic === cur) this.curMusic = null;
      };
      return;
    }
    const loop = new Loop(ctx, buf, this.musicBus, 3.0, d.gain ?? 0.6);
    const when = ctx.currentTime + START_LEAD;
    loop.start(fade * 0.75, this.resumeAt(name, loop.period, when), when);
    this.curMusic = { name, file: d.file, loop, stop: (f) => loop.stop(f), started: when };
    const r = this.recentPieces;
    if (r[0] !== d.file) {
      const i = r.indexOf(d.file);
      if (i >= 0) r.splice(i, 1);
      r.unshift(d.file);
    }
    r.length = Math.min(r.length, KEEP_PIECES);
    const flourish = new Set(Object.values(SOUNDS.music).filter((m) => m.loop === false).map((m) => m.file));
    for (const k of [...this.buffers.keys()]) {
      if (k.startsWith('music/') && !r.includes(k) && !flourish.has(k)) {
        this.buffers.delete(k);
        this.pending.delete(k);
      }
    }
  }
}
