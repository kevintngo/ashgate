import { Rng } from '../core/rng';
import { ARTS, COMMANDS, ITEMS, CORES, MOVES, RULES, type ArtId, type Grade } from '../data/defs';
import { commandsFor, livingFoes, movesOf, weakKey } from './battle';
import { turnLine } from './turnline';
import type { BattleState, Command, FoeState, Step } from './types';

export interface BotOpts {
  name: string;
  style: 'striker' | 'sensible';
  timing: { perfect: number; clean: number } | null;
  overload: boolean;
  armour: boolean;
  guard: boolean;
  arc?: boolean;
}

export const BOTS: Record<string, BotOpts> = {
  striker: { name: 'striker', style: 'striker', timing: null, overload: false, armour: false, guard: false },
  'striker-arc': { name: 'striker-arc', style: 'striker', timing: null, overload: false, armour: false, guard: false, arc: true },
  sensible: { name: 'sensible', style: 'sensible', timing: null, overload: true, armour: true, guard: true },
  skilled: { name: 'skilled', style: 'sensible', timing: { perfect: 0.2, clean: 0.7 }, overload: true, armour: true, guard: true },
  'sensible-nooverload': { name: 'sensible-nooverload', style: 'sensible', timing: null, overload: false, armour: true, guard: true },
  'sensible-noguard': { name: 'sensible-noguard', style: 'sensible', timing: null, overload: false, armour: true, guard: false },
};

function grade(o: BotOpts, rng: Rng): Grade {
  if (!o.timing) return 'miss';
  const r = rng.next();
  if (r < o.timing.perfect) return 'perfect';
  if (r < o.timing.perfect + o.timing.clean) return 'clean';
  return 'miss';
}

export function botParry(o: BotOpts, step: Extract<Step, { kind: 'foe_action' }>, rng: Rng): Grade[] {
  const out: Grade[] = [];
  for (let i = 0; i < step.hits; i++) out.push(grade(o, rng));
  return out;
}

export function botCommand(o: BotOpts, s: BattleState, rng: Rng): { cmd: Command; grades: Grade[] } {
  const cmd = o.style === 'striker' ? strikerMove(o, s) : sensibleMove(o, s);
  const taps = cmd.kind === 'strike' ? COMMANDS.strike.taps : cmd.kind === 'surge' ? COMMANDS.surge.taps : cmd.kind === 'art' ? ARTS[cmd.art].taps : 0;
  const grades: Grade[] = [];
  for (let i = 0; i < taps; i++) grades.push(grade(o, rng));
  return { cmd, grades };
}

function windingUp(f: FoeState): boolean {
  return !f.broken && !!f.intent && MOVES[f.intent.move].windup > 0;
}

function strikerMove(o: BotOpts, s: BattleState): Command {
  const foes = livingFoes(s).sort((a, b) => a.hp - b.hp);
  if (o.arc && enabled(s).has('art:arc')) return cast('arc', foes.find(windingUp) ?? foes[0]);
  return { kind: 'strike', target: foes[0].id };
}

function knownWeak(s: BattleState, f: FoeState): string | null {
  return s.known[weakKey(f)] ?? null;
}

function poiseFrom(s: BattleState, art: ArtId, f: FoeState): number {
  const a = ARTS[art];
  return a.poise + (a.element && knownWeak(s, f) === a.element ? RULES.weakPoise : 0);
}

function enabled(s: BattleState): Set<string> {
  return new Set(commandsFor(s).filter((c) => c.enabled).map((c) => c.id));
}

function damageArts(s: BattleState, can: Set<string>): ArtId[] {
  return s.hero.cores.map((p) => CORES[p].art).filter((a) => ARTS[a].power > 0 && can.has(`art:${a}`));
}

function cast(art: ArtId, target?: FoeState): Command {
  return ARTS[art].target === 'one' ? { kind: 'art', art, target: target!.id } : { kind: 'art', art };
}

function breakNow(s: BattleState, f: FoeState, can: Set<string>): Command | null {
  let best: { cmd: Command; cost: number } | null = null;
  for (const a of damageArts(s, can)) {
    if (poiseFrom(s, a, f) >= f.poise && (!best || ARTS[a].cost < best.cost)) best = { cmd: cast(a, f), cost: ARTS[a].cost };
  }
  if (!best && can.has('surge') && COMMANDS.surge.poise * COMMANDS.surge.taps >= f.poise) best = { cmd: { kind: 'surge' }, cost: 99 };
  return best ? best.cmd : null;
}

function strikeTarget(s: BattleState): FoeState {
  let foes = livingFoes(s);
  const soft = foes.filter((f) => f.armour >= 1 || f.broken);
  if (soft.length > 0) foes = soft;
  return foes.sort((a, b) => Number(b.broken) - Number(a.broken) || a.hp - b.hp)[0];
}

function threatsIf(o: BotOpts, s: BattleState, plan: Command): FoeState[] {
  const foes = livingFoes(s);
  const out: FoeState[] = [];
  for (const e of turnLine(s, 12, plan).slice(1)) {
    if (e.id === 'hero') break;
    const f = foes.find((x) => x.id === e.id);
    if (!f) continue;
    const telegraphed = e.marker === 'heavy' && !!f.intent && MOVES[f.intent.move].windup > 0;
    if ((telegraphed || (e.marker === 'overload' && o.overload)) && !out.includes(f)) out.push(f);
  }
  return out;
}

function sensibleMove(o: BotOpts, s: BattleState): Command {
  const h = s.hero;
  const can = enabled(s);
  const foes = livingFoes(s);

  const heals: { cmd: Command; amount: number }[] = [];
  if (can.has('item:tonic')) heals.push({ cmd: { kind: 'item', item: 'tonic' }, amount: Math.round(h.maxHp * ITEMS.tonic.heal) });
  if (can.has('art:restore')) heals.push({ cmd: { kind: 'art', art: 'restore' }, amount: Math.round(h.maxHp * ARTS.restore.heal) });

  const threats = threatsIf(o, s, { kind: 'strike', target: foes[0].id });
  if (threats.length > 0) {
    for (const t of threats) {
      const b = breakNow(s, t, can);
      if (b) return b;
    }
    if (can.has('art:arc')) {
      for (const t of threats) {
        if (!windingUp(t)) continue;
        const cmd = cast('arc', t);
        if (threatsIf(o, s, cmd).length === 0) return cmd;
      }
    }
    const full = threats.reduce((a, t) => a + (t.intent?.num ?? 0), 0);
    if (h.hp / h.maxHp < 0.4 || h.hp <= full * RULES.guardMult * 1.2) {
      for (const x of heals) if (threatsIf(o, s, x.cmd).length === 0) return x.cmd;
    }
    if (o.guard) {
      const afterGuard = h.hp - full * RULES.guardMult;
      const bestHeal = heals.reduce<{ cmd: Command; amount: number } | null>((a, x) => (!a || x.amount > a.amount ? x : a), null);
      if (bestHeal && Math.min(h.maxHp, h.hp + bestHeal.amount) - full > afterGuard) return bestHeal.cmd;
      return { kind: 'guard' };
    }
  }

  if (h.hp / h.maxHp < 0.4 && heals.length > 0) return heals[0].cmd;

  if (can.has('surge')) {
    const late = threatsIf(o, s, { kind: 'surge' });
    if (late.every((t) => COMMANDS.surge.poise * COMMANDS.surge.taps >= t.poise)) return { kind: 'surge' };
  }

  if (o.overload) {
    const boss = foes.find((f) => f.overload !== null);
    if (boss) {
      let best: { art: ArtId; p: number } | null = null;
      const hidden = !knownWeak(s, boss);
      const tried = s.tried[weakKey(boss)] ?? [];
      for (const a of damageArts(s, can)) {
        const el = ARTS[a].element;
        const p = poiseFrom(s, a, boss) + (hidden && el && !tried.includes(el) ? 1 : 0);
        if (p > 0 && (!best || p > best.p)) best = { art: a, p };
      }
      if (best) return cast(best.art, boss);
    }
  }

  const reserve = h.cores.includes('volt') && foes.some((f) => movesOf(f).some((m) => MOVES[m].windup > 0)) ? ARTS.arc.cost : 0;
  let pick: { cmd: Command; score: number } | null = null;
  const consider = (cmd: Command, score: number): void => {
    if (cmd.kind === 'art' && !ARTS[cmd.art].interrupt && score < 3 && h.flow - ARTS[cmd.art].cost < reserve) return;
    if (!pick || score > pick.score) pick = { cmd, score };
  };
  for (const a of damageArts(s, can)) {
    const art = ARTS[a];
    if (art.interrupt) {
      for (const f of foes) {
        let score = 0;
        if (windingUp(f)) score = 2.6;
        else if (h.flow >= RULES.flowMax - (reserve ? 0 : 1)) score = 1.1 + (f.broken ? 0.4 : 0) + (f.boss ? 0.2 : 0);
        else if (art.fork > 0 && foes.length >= 3) score = 1.3;
        if (score > 0) consider(cast(a, f), score + (f.armour < 1 && !f.broken ? 0.1 : 0));
      }
      continue;
    }
    if (art.target === 'all') {
      let score = 0;
      for (const f of foes) {
        const w = knownWeak(s, f);
        if (w === art.element) score += 1.5;
        else if (!w && !(s.tried[weakKey(f)] ?? []).includes(art.element!)) score += 0.6;
      }
      if (score >= 1.5 || (foes.length > 1 && score >= 1.2)) consider(cast(a), score + 0.2);
    } else {
      for (const f of foes) {
        const w = knownWeak(s, f);
        let score = 0;
        if (w === art.element) score = 2 + (poiseFrom(s, a, f) >= f.poise ? 1 : 0);
        else if (!w && !(s.tried[weakKey(f)] ?? []).includes(art.element!)) score = 0.8;
        else if (o.armour && f.armour < 1 && !f.broken && foes.every((x) => x.armour < 1 && !x.broken)) score = 0.7;
        if (score > 0) consider(cast(a, f), score);
      }
    }
  }
  if (pick) return (pick as { cmd: Command }).cmd;

  return { kind: 'strike', target: strikeTarget(s).id };
}
