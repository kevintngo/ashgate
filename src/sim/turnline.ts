import { ARTS, COMMANDS, FOES, MOVES, RULES, type PhaseDef } from '../data/defs';
import type { BattleState, Command, FoeState, HeroState, TurnEntry, TurnMarker } from './types';

export function delayOf(f: HeroState | FoeState): number {
  return RULES.timeBase / f.spd;
}

export function phaseOf(f: FoeState): PhaseDef | null {
  const ph = FOES[f.kind].phases;
  return ph ? ph[f.phase - 1] : null;
}

export function commandWeight(cmd: Command): number {
  switch (cmd.kind) {
    case 'strike':
      return COMMANDS.strike.weight;
    case 'guard':
      return COMMANDS.guard.weight;
    case 'art':
      return ARTS[cmd.art].weight;
    case 'item':
      return COMMANDS.item.weight;
    case 'surge':
      return COMMANDS.surge.weight;
  }
}

export type OverloadTurn = 'normal' | 'land' | 'recover';

export function overloadStep(
  count: number | null,
  rest: number,
  turn: OverloadTurn,
  d: NonNullable<PhaseDef['overload']>,
): { count: number | null; rest: number; op: 'land' | 'tick' | 'begin' | null } {
  if (turn === 'land') return { count: null, rest: d.restLand, op: 'land' };
  if (count !== null) {
    const c = count - 1;
    return c <= 0 ? { count: null, rest: d.restLand, op: 'land' } : { count: c, rest, op: 'tick' };
  }
  let r = rest;
  if (r > 0) r--;
  if (r === 0) return { count: d.count, rest: 0, op: 'begin' };
  return { count: null, rest: r, op: null };
}

interface Virtual {
  id: string;
  kind: 'hero' | 'foe';
  foe: FoeState | null;
  at: number;
  delay: number;
  turns: number;
  broken: boolean;
  known: boolean;
  windup: number;
  marker: TurnMarker | null;
  moveWeight: number;
  count: number | null;
  rest: number;
  overload: PhaseDef['overload'] | null;
}

export function turnLine(s: BattleState, n = 6, plan?: Command | null): TurnEntry[] {
  if (s.result) return [];
  const vs: Virtual[] = [];
  const h = s.hero;
  if (h.hp > 0) {
    vs.push({
      id: 'hero',
      kind: 'hero',
      foe: null,
      at: h.at,
      delay: delayOf(h),
      turns: h.turns,
      broken: false,
      known: false,
      windup: 0,
      marker: null,
      moveWeight: 1,
      count: null,
      rest: 0,
      overload: null,
    });
  }
  for (const f of s.foes) {
    if (f.ko) continue;
    const ph = phaseOf(f);
    const i = f.intent;
    const marker: TurnMarker | null = i ? (i.kind === 'overload' ? 'overload' : i.kind === 'heavy' ? 'heavy' : null) : null;
    vs.push({
      id: f.id,
      kind: 'foe',
      foe: f,
      at: f.at,
      delay: delayOf(f),
      turns: f.turns,
      broken: f.broken || f.jolted,
      known: !!i,
      windup: i ? i.windup : 0,
      marker,
      moveWeight: i ? MOVES[i.move].weight : 1,
      count: f.overload,
      rest: f.overloadRest,
      overload: ph?.overload ?? null,
    });
  }
  let heroWeight = COMMANDS.strike.weight;
  if (plan && s.actor === 'hero') {
    heroWeight = commandWeight(plan);
    if (plan.kind === 'art' && ARTS[plan.art].drag > 0) {
      for (const v of vs) if (v.kind === 'foe') v.at += ARTS[plan.art].drag * v.delay;
    }
    if (plan.kind === 'art' && ARTS[plan.art].interrupt && plan.target) {
      const v = vs.find((x) => x.id === plan.target);
      const i = v?.foe?.intent;
      if (v && !v.broken && i && MOVES[i.move].windup > 0) {
        v.known = false;
        v.windup = 0;
        v.marker = null;
        if (RULES.interrupt === 'spent') v.broken = true;
      }
    }
  }

  const out: TurnEntry[] = [];
  for (let i = 0; i < n && vs.length > 0; i++) {
    let v = vs[0];
    for (const w of vs) if (w.at < v.at) v = w;
    const entry: TurnEntry = {
      key: `${v.id}:${v.turns + 1}`,
      id: v.id,
      kind: v.kind,
      foe: v.foe ? v.foe.kind : null,
      boss: v.foe ? v.foe.boss : false,
      at: v.at,
      now: i === 0 && v.id === s.actor,
      marker: null,
      count: null,
    };
    let weight = 1;
    if (v.kind === 'hero') {
      weight = i === 0 && s.actor === 'hero' ? heroWeight : COMMANDS.strike.weight;
    } else {
      let turn: OverloadTurn = 'normal';
      if (v.broken) {
        entry.marker = 'recover';
        weight = RULES.recoverWeight;
        v.broken = false;
        v.known = false;
        turn = 'recover';
      } else if (v.overload && v.count === 1) {
        entry.marker = 'overload';
        weight = MOVES[v.overload.move].weight;
        v.known = false;
        turn = 'land';
      } else if (v.known && v.windup > 0) {
        entry.marker = 'windup';
        weight = RULES.windupWeight;
        v.windup--;
      } else if (v.known) {
        entry.marker = v.marker;
        weight = v.moveWeight;
        v.known = false;
      }
      if (v.overload) {
        if (turn !== 'recover') entry.count = v.count;
        const d = overloadStep(v.count, v.rest, turn, v.overload);
        v.count = d.count;
        v.rest = d.rest;
      }
    }
    v.at += weight * v.delay;
    v.turns++;
    out.push(entry);
  }
  return out;
}
