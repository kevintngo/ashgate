import { CORE_IDS, HERO, START_HERO, type CoreId } from '../data/defs';
import type { HeroSnapshot } from '../sim';

const KEY = 'ashgate';
const VERSION = 3;

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  timingAssist: boolean;
}

export interface Totals {
  battles: number;
  victories: number;
  perfectParries: number;
  perfectStrikes: number;
  turns: number;
  battleSeconds: number;
}

export interface GameSave {
  stage: string;
  pos: [number, number, number] | null;
  yaw: number;
  hero: HeroSnapshot;
  owned: CoreId[];
  cardsDue: CoreId[];
  opened: string[];
  beaten: string[];
  finished: boolean;
  totals: Totals;
  playSeconds: number;
  flags: Record<string, unknown>;
}

interface SaveFile {
  v: number;
  settings: Settings;
  game: GameSave | null;
}

const freshSettings = (): Settings => ({ master: 0.9, music: 0.8, sfx: 0.9, timingAssist: false });

export const freshTotals = (): Totals => ({ battles: 0, victories: 0, perfectParries: 0, perfectStrikes: 0, turns: 0, battleSeconds: 0 });

export const freshGame = (stage: string): GameSave => ({
  stage,
  pos: null,
  yaw: 0,
  hero: structuredClone({ ...START_HERO, known: {} }),
  owned: [...START_HERO.cores],
  cardsDue: [],
  opened: [],
  beaten: [],
  finished: false,
  totals: freshTotals(),
  playSeconds: 0,
  flags: {},
});

export function normalizeGame(g: Partial<GameSave> & { stage?: string }): GameSave {
  const base = freshGame(g.stage ?? '_dev');
  const out: GameSave = { ...base, ...g, totals: { ...base.totals, ...(g.totals ?? {}) }, flags: { ...(g.flags ?? {}) } } as GameSave;
  out.hero = { ...base.hero, ...(g.hero ?? {}) };
  out.hero.items = { ...base.hero.items, ...(g.hero?.items ?? {}) };
  const owned = (Array.isArray(g.owned) ? g.owned : [...base.owned, ...out.hero.cores]).filter((c): c is CoreId => CORE_IDS.includes(c));
  out.owned = [...new Set([...owned, ...out.hero.cores.filter((c) => CORE_IDS.includes(c))])];
  out.hero.cores = out.hero.cores.filter((c, i, a) => out.owned.includes(c) && a.indexOf(c) === i).slice(0, HERO.sockets);
  out.cardsDue = [...new Set(Array.isArray(g.cardsDue) ? g.cardsDue : [])].filter((c) => out.owned.includes(c));
  out.opened = [...new Set(out.opened ?? [])];
  out.beaten = [...new Set(out.beaten ?? [])];
  return out;
}

const MIGRATE: Record<number, (f: Record<string, unknown>) => Record<string, unknown>> = {
  1: (f) => {
    const g = f.game as (Record<string, unknown> & { flags?: Record<string, unknown> }) | null;
    if (g) {
      const flags = g.flags ?? {};
      const hero = flags.hero as HeroSnapshot | undefined;
      const opened = Object.keys(flags)
        .filter((k) => k.startsWith('used_cache_') && flags[k] === true)
        .map((k) => k.slice(5));
      f.game = normalizeGame({ ...(g as Partial<GameSave>), hero, opened, flags: {} });
    }
    return { ...f, v: 2 };
  },
  2: (f) => {
    const s = f.settings as { music?: number } | undefined;
    if (s && s.music === 0.6) s.music = 0.8;
    return { ...f, v: 3 };
  },
};

export class Save {
  private file: SaveFile = { v: VERSION, settings: freshSettings(), game: null };

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      let f = JSON.parse(raw) as Record<string, unknown>;
      let v = typeof f.v === 'number' ? f.v : 0;
      while (v < VERSION && MIGRATE[v]) f = MIGRATE[v++](f);
      if (v !== VERSION) return;
      const s = f as unknown as SaveFile;
      this.file = { v: VERSION, settings: { ...freshSettings(), ...s.settings }, game: s.game ? normalizeGame(s.game) : null };
    } catch {
    }
  }

  get settings(): Settings {
    return this.file.settings;
  }

  get game(): GameSave | null {
    return this.file.game;
  }

  loadGame(): GameSave | null {
    return this.file.game ? structuredClone(this.file.game) : null;
  }

  setSettings(patch: Partial<Settings>): void {
    Object.assign(this.file.settings, patch);
    this.write();
  }

  setGame(g: GameSave | null): void {
    this.file.game = g ? structuredClone(g) : null;
    this.write();
  }

  write(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.file));
    } catch {
    }
  }
}
