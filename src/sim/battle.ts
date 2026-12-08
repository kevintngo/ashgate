import { Rng } from '../core/rng';
import {
  ARTS,
  COMMANDS,
  ENCOUNTERS,
  FOES,
  HINTS,
  ITEMS,
  ITEM_IDS,
  MOVES,
  CORES,
  CORE_IDS,
  RULES,
  growthAt,
  levelForXp,
  HERO,
  type ArtId,
  type Element,
  type FoeKind,
  type Grade,
  type HintId,
  type ItemId,
  type MoveDef,
  type MoveId,
  type CoreId,
} from '../data/defs';
import { commandWeight, delayOf, overloadStep, phaseOf, turnLine, type OverloadTurn } from './turnline';
import type {
  BattleEvent,
  BattleSetup,
  BattleState,
  BattleView,
  Command,
  CommandInfo,
  FighterId,
  FoeAction,
  FoeState,
  FoeView,
  HeroSnapshot,
  HeroView,
  Intent,
  Resolution,
  Step,
} from './types';

interface Ctx {
  s: BattleState;
  rng: Rng;
  ev: BattleEvent[];
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

function begin(state: BattleState): Ctx {
  const s = clone(state);
  return { s, rng: Rng.from(s.rng), ev: [] };
}

function finish(c: Ctx): Resolution {
  c.s.rng = c.rng.state;
  return { state: c.s, events: c.ev };
}

function emit(c: Ctx, e: BattleEvent): void {
  c.ev.push(e);
}

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

export function weakKey(f: FoeState): string {
  return f.phase > 1 ? `${f.kind}_${f.phase}` : f.kind;
}

export function weaknessOf(f: FoeState): Element {
  return phaseOf(f)?.weak ?? FOES[f.kind].weak;
}

export function livingFoes(s: BattleState): FoeState[] {
  return s.foes.filter((f) => !f.ko);
}

export function foeById(s: BattleState, id: FighterId): FoeState {
  const f = s.foes.find((x) => x.id === id);
  if (!f) throw new Error(`no foe ${id}`);
  return f;
}

export function movesOf(f: FoeState): readonly MoveId[] {
  return phaseOf(f)?.moves ?? FOES[f.kind].moves;
}

export function heroView(s: BattleState): HeroView {
  const h = s.hero;
  return {
    id: 'hero',
    name: h.name,
    level: h.level,
    hp: h.hp,
    maxHp: h.maxHp,
    flow: h.flow,
    flowMax: RULES.flowMax,
    surge: h.surge,
    surgeMax: RULES.surgeMax,
    guarding: h.guarding,
    burn: h.burn ? { ...h.burn } : null,
    cores: [...h.cores],
    items: { ...h.items },
  };
}

export function foeView(s: BattleState, f: FoeState): FoeView {
  const key = weakKey(f);
  return {
    id: f.id,
    kind: f.kind,
    name: f.name,
    boss: f.boss,
    slot: f.slot,
    hp: f.hp,
    maxHp: f.maxHp,
    poise: f.poise,
    maxPoise: f.maxPoise,
    weak: s.known[key] ?? '?',
    notWeak: [...(s.tried[key] ?? [])],
    armoured: f.armour < 1 && !f.broken,
    intent: f.intent ? { ...f.intent } : null,
    broken: f.broken,
    guarding: f.guarding,
    windingUp: f.windingUp,
    phase: f.phase,
    overload: f.overload,
    ko: f.ko,
  };
}

export function view(s: BattleState): BattleView {
  return {
    encounter: s.encounter,
    turn: s.turn,
    actor: s.actor,
    result: s.result,
    assist: s.assist,
    hero: heroView(s),
    foes: s.foes.map((f) => foeView(s, f)),
    line: turnLine(s, 6),
  };
}

function emitLine(c: Ctx): void {
  emit(c, { type: 'turnline', line: turnLine(c.s, 6) });
}

function hint(c: Ctx, id: HintId): void {
  const s = c.s;
  if (s.hints.includes(id) || !ENCOUNTERS[s.encounter].hints.includes(id)) return;
  s.hints.push(id);
  emit(c, { type: 'hint', id, text: HINTS[id] });
}

function needsLetter(s: BattleState, kind: FoeKind): boolean {
  return ENCOUNTERS[s.encounter].foes.filter((k) => k === kind).length > 1;
}

function makeFoe(c: Ctx, kind: FoeKind, slot: number, summoned: boolean): FoeState {
  const s = c.s;
  const d = FOES[kind];
  const ph = d.phases ? d.phases[0] : null;
  const same = s.foes.filter((f) => f.kind === kind).length;
  const letter = !d.boss && (summoned || needsLetter(s, kind)) ? ` ${'ABCDEFGHIJKLMNOP'[same % 16]}` : '';
  const poise = ph ? ph.poise : d.poise;
  return {
    id: `f${s.nextId++}`,
    kind,
    name: d.name + letter,
    boss: d.boss,
    slot,
    hp: d.hp,
    maxHp: d.hp,
    poise,
    maxPoise: poise,
    spd: d.spd,
    armour: d.armour,
    at: 0,
    turns: 0,
    intent: null,
    broken: false,
    guarding: false,
    windingUp: false,
    jolted: false,
    phase: 1,
    overload: null,
    overloadRest: 0,
    cooldowns: {},
    ko: false,
    summoned,
  };
}

function freeSlot(s: BattleState): number {
  for (let i = 0; i < RULES.maxFoes; i++) if (!s.foes.some((f) => !f.ko && !f.boss && f.slot === i)) return i;
  return 0;
}

export function createBattle(setup: BattleSetup): Resolution {
  const enc = ENCOUNTERS[setup.encounter];
  if (!enc) throw new Error(`unknown encounter ${String(setup.encounter)}`);
  const snap = setup.hero;
  const level = clamp(Math.floor(snap.level || 1), 1, HERO.growth.length);
  const g = growthAt(level);
  const items = {} as Record<ItemId, number>;
  for (const id of ITEM_IDS) items[id] = clamp(Math.floor(snap.items?.[id] ?? 0), 0, ITEMS[id].max);
  const cores: CoreId[] = [];
  for (const p of snap.cores ?? []) if (CORE_IDS.includes(p) && !cores.includes(p) && cores.length < HERO.sockets) cores.push(p);
  const ambush = setup.ambush ?? 'none';
  const known: Partial<Record<string, Element>> = {};
  for (const [k, v] of Object.entries(snap.known ?? {})) if (v) known[k] = v;

  const s: BattleState = {
    v: 1,
    encounter: enc.id,
    seed: setup.seed,
    rng: 0,
    assist: !!setup.assist,
    ambush,
    now: 0,
    turn: 0,
    actor: null,
    hero: {
      id: 'hero',
      name: HERO.name,
      level,
      xp: Math.max(0, Math.floor(snap.xp || 0)),
      hp: clamp(Math.round(snap.hp), 1, g.hp),
      maxHp: g.hp,
      str: g.str,
      spd: g.spd,
      flow: RULES.flowStart + (ambush === 'hero' ? RULES.flowAmbush : 0),
      surge: clamp(Math.round(snap.surge || 0), 0, RULES.surgeMax),
      items,
      cores,
      at: 0,
      turns: 0,
      guarding: false,
      burn: null,
    },
    foes: [],
    nextId: 0,
    known,
    tried: {},
    hints: [],
    stats: { heroTurns: 0, foeTurns: 0, dealt: 0, taken: 0, breaks: 0, perfects: 0, parries: 0, perfectParries: 0, overloadsLanded: 0, overloadsBroken: 0, interrupts: 0 },
    result: null,
  };
  const c: Ctx = { s, rng: new Rng(setup.seed), ev: [] };
  let slot = 0;
  for (const kind of enc.foes) s.foes.push(makeFoe(c, kind, FOES[kind].boss ? 0 : slot++, false));

  const op = RULES.opening[ambush];
  s.hero.at = op.hero * delayOf(s.hero);
  for (const f of s.foes) f.at = c.rng.range(op.foes[0], op.foes[1]) * delayOf(f);

  emit(c, { type: 'start', encounter: enc.id, ambush, hero: heroView(s), foes: s.foes.map((f) => foeView(s, f)) });
  for (const f of s.foes) chooseIntent(c, f);
  advance(c);
  return finish(c);
}

function front(s: BattleState): { id: FighterId; at: number } {
  let best: { id: FighterId; at: number } = { id: 'hero', at: s.hero.at };
  for (const f of s.foes) if (!f.ko && f.at < best.at) best = { id: f.id, at: f.at };
  return best;
}

function checkEnd(c: Ctx): boolean {
  const s = c.s;
  if (s.result) return true;
  if (s.hero.hp <= 0) {
    s.result = 'defeat';
    s.actor = null;
    emit(c, { type: 'end', result: 'defeat' });
    return true;
  }
  if (s.foes.every((f) => f.ko)) {
    victory(c);
    return true;
  }
  return false;
}

function victory(c: Ctx): void {
  const s = c.s;
  const h = s.hero;
  const enc = ENCOUNTERS[s.encounter];
  s.result = 'victory';
  s.actor = null;
  if (h.guarding) h.guarding = false;
  h.burn = null;
  h.xp += enc.xp;
  const nextRow = HERO.growth.find((r) => r.xp > h.xp);
  emit(c, { type: 'xp', amount: enc.xp, xp: h.xp, level: h.level, next: nextRow ? nextRow.xp : null });
  const target = levelForXp(h.xp);
  while (h.level < target) {
    h.level++;
    const g = growthAt(h.level);
    const gain = g.hp - h.maxHp;
    h.maxHp = g.hp;
    h.str = g.str;
    h.spd = g.spd;
    const healed = Math.min(h.maxHp - h.hp, gain + Math.round(RULES.levelUpHeal * g.hp));
    h.hp += healed;
    emit(c, { type: 'levelup', level: h.level, maxHp: h.maxHp, str: h.str, spd: h.spd, healed, hp: h.hp });
  }
  for (const id of ITEM_IDS) {
    const n = enc.items[id] ?? 0;
    if (n <= 0) continue;
    h.items[id] = Math.min(ITEMS[id].max, h.items[id] + n);
    emit(c, { type: 'reward', item: id, count: n, total: h.items[id] });
  }
  emit(c, { type: 'end', result: 'victory' });
}

function advance(c: Ctx): void {
  const s = c.s;
  if (checkEnd(c)) return;
  const a = front(s);
  s.now = a.at;
  s.actor = a.id;
  s.turn++;
  emit(c, { type: 'turn', actor: a.id, turn: s.turn });
  if (a.id === 'hero') heroTurnStart(c);
  else foeTurnStart(c, foeById(s, a.id));
  emitLine(c);
}

function heroTurnStart(c: Ctx): void {
  const s = c.s;
  const h = s.hero;
  if (h.guarding) {
    h.guarding = false;
    emit(c, { type: 'status', target: 'hero', status: 'guard', op: 'clear', turns: null });
  }
  if (h.burn) {
    const amount = Math.min(h.burn.dmg, Math.max(0, h.hp - RULES.burnFloor));
    if (amount > 0) {
      h.hp -= amount;
      s.stats.taken += amount;
      emit(c, {
        type: 'damage',
        target: 'hero',
        source: 'hero',
        amount,
        hp: h.hp,
        maxHp: h.maxHp,
        element: null,
        weak: false,
        crit: false,
        broken: false,
        armour: false,
        guarded: false,
        parry: null,
        heavy: false,
        tick: true,
        fork: false,
        hit: 0,
      });
      gainSurge(c, hurtSurge(s, amount), 'hurt');
    }
    h.burn.turns--;
    if (h.burn.turns <= 0) {
      h.burn = null;
      emit(c, { type: 'status', target: 'hero', status: 'burn', op: 'clear', turns: null });
    } else emit(c, { type: 'status', target: 'hero', status: 'burn', op: 'tick', turns: h.burn.turns });
  }
  if (h.turns === 0) {
    hint(c, 'strike');
    if (livingFoes(s).some((f) => f.armour < 1 && !f.broken)) hint(c, 'armour');
  }
  if (h.flow >= ARTS.blaze.cost && h.cores.includes('fire')) hint(c, 'flow');
  if (h.flow >= ARTS.arc.cost && h.cores.includes('volt') && livingFoes(s).some((f) => !f.broken && !!f.intent && MOVES[f.intent.move].windup > 0)) hint(c, 'arc');
}

function foeTurnStart(c: Ctx, f: FoeState): void {
  if (!f.broken && f.intent && f.intent.windup === 0 && f.intent.hits > 0) hint(c, 'parry');
}

function hurtSurge(s: BattleState, amount: number): number {
  return (amount / s.hero.maxHp) * RULES.surgeHurt;
}

function gainSurge(c: Ctx, amount: number, reason: 'hurt' | 'timing' | 'parry'): void {
  const h = c.s.hero;
  const before = h.surge;
  h.surge = clamp(h.surge + Math.round(amount), 0, RULES.surgeMax);
  const delta = h.surge - before;
  if (delta === 0) return;
  emit(c, { type: 'surge', delta, surge: h.surge, ready: h.surge >= RULES.surgeMax, reason });
  if (before < RULES.surgeMax && h.surge >= RULES.surgeMax) hint(c, 'surge');
}

function gainFlow(c: Ctx, n: number, reason: 'strike' | 'guard' | 'art' | 'parry'): void {
  const h = c.s.hero;
  const before = h.flow;
  h.flow = clamp(h.flow + n, 0, RULES.flowMax);
  if (h.flow !== before) emit(c, { type: 'flow', delta: h.flow - before, flow: h.flow, reason });
}

function heal(c: Ctx, amount: number, source: string): void {
  const h = c.s.hero;
  const got = Math.min(amount, h.maxHp - h.hp);
  h.hp += got;
  emit(c, { type: 'heal', target: 'hero', amount: got, hp: h.hp, maxHp: h.maxHp, source });
}

interface HitSpec {
  power: number;
  element: Element | null;
  poise: number;
  grade: Grade | null;
  physical: boolean;
  pierce: boolean;
  fork: boolean;
  hit: number;
}

function heroHit(c: Ctx, t: FoeState, o: HitSpec): void {
  const s = c.s;
  const h = s.hero;
  const weakEl = weaknessOf(t);
  const weak = o.element !== null && o.element === weakEl;
  let dmg = o.power * h.str * c.rng.range(1 - RULES.variance, 1 + RULES.variance);
  if (o.grade) dmg *= RULES.grade[o.grade];
  if (weak) dmg *= RULES.weakMult;
  const wasBroken = t.broken;
  if (wasBroken) dmg *= RULES.brokenMult;
  let armour = false;
  if (!o.pierce) {
    if (o.physical && t.armour < 1 && !t.broken) {
      dmg *= t.armour;
      armour = true;
    }
    if (t.guarding) {
      dmg *= RULES.foeGuardMult;
      armour = true;
    }
  }
  let amount = Math.max(1, Math.round(dmg));
  const ph = phaseOf(t);
  const floor = ph && ph.floor > 0 ? Math.ceil(ph.floor * t.maxHp) : 0;
  amount = Math.min(amount, Math.max(0, t.hp - floor));
  t.hp -= amount;
  s.stats.dealt += amount;
  if (o.grade === 'perfect') s.stats.perfects++;
  emit(c, {
    type: 'damage',
    target: t.id,
    source: 'hero',
    amount,
    hp: t.hp,
    maxHp: t.maxHp,
    element: o.element,
    weak,
    crit: o.grade === 'perfect',
    broken: wasBroken,
    armour,
    guarded: false,
    parry: null,
    heavy: false,
    tick: false,
    fork: o.fork,
    hit: o.hit,
  });

  if (o.element) {
    const key = weakKey(t);
    const same = s.foes.filter((f) => !f.ko && weakKey(f) === key).map((f) => f.id);
    if (weak && s.known[key] !== o.element) {
      s.known[key] = o.element;
      emit(c, { type: 'reveal', key, element: o.element, foes: same });
      hint(c, 'weak');
    } else if (!weak) {
      const tried = (s.tried[key] ??= []);
      if (!tried.includes(o.element)) {
        tried.push(o.element);
        emit(c, { type: 'notweak', key, element: o.element, foes: same });
      }
    }
  }

  if (t.hp <= 0) {
    koFoe(c, t);
    return;
  }
  if (!t.broken) {
    const pd = o.poise + (weak ? RULES.weakPoise : 0) + (o.grade === 'perfect' ? RULES.perfectPoise : 0);
    if (pd > 0) {
      const before = t.poise;
      t.poise = Math.max(0, t.poise - pd);
      emit(c, { type: 'poise', target: t.id, delta: t.poise - before, poise: t.poise, max: t.maxPoise });
      if (t.poise === 0) breakFoe(c, t);
    }
  }
}

function breakFoe(c: Ctx, t: FoeState): void {
  const s = c.s;
  t.broken = true;
  s.stats.breaks++;
  emit(c, { type: 'break', target: t.id });
  emit(c, { type: 'status', target: t.id, status: 'broken', op: 'apply', turns: null });
  if (t.windingUp) {
    t.windingUp = false;
    emit(c, { type: 'status', target: t.id, status: 'windup', op: 'clear', turns: null });
  }
  if (t.intent) {
    t.intent = null;
    emit(c, { type: 'intent', foe: t.id, intent: null, reason: 'cancel' });
  }
  const ph = phaseOf(t);
  if (ph?.overload && t.overload !== null) {
    t.overload = null;
    t.overloadRest = ph.overload.restBreak;
    s.stats.overloadsBroken++;
    emit(c, { type: 'overload', foe: t.id, op: 'cancel', count: null });
  }
  const by = RULES.breakPush * delayOf(t);
  t.at += by;
  emit(c, { type: 'push', target: t.id, by, reason: 'break' });
  emitLine(c);
  hint(c, 'break');
}

function koFoe(c: Ctx, t: FoeState, reason: 'blow' | 'master' = 'blow'): void {
  t.ko = true;
  t.intent = null;
  t.windingUp = false;
  t.guarding = false;
  t.overload = null;
  emit(c, { type: 'ko', target: t.id, reason });
  if (t.boss) for (const f of c.s.foes) if (!f.ko) koFoe(c, f, 'master');
}

function offenceGrade(c: Ctx, raw: Grade | undefined, hit: number): Grade {
  let g: Grade = raw ?? 'miss';
  const assisted = c.s.assist && g === 'miss';
  if (assisted) g = 'clean';
  emit(c, { type: 'timing', actor: 'hero', side: 'offence', grade: g, hit, assisted });
  return g;
}

function defenceGrade(c: Ctx, raw: Grade | undefined, hit: number): Grade {
  let g: Grade = raw ?? 'miss';
  const assisted = c.s.assist && g === 'miss';
  if (assisted) g = 'clean';
  emit(c, { type: 'timing', actor: 'hero', side: 'defence', grade: g, hit, assisted });
  return g;
}

function itemReason(s: BattleState, id: ItemId): string | null {
  const h = s.hero;
  if (h.items[id] <= 0) return 'None left';
  if (ITEMS[id].heal > 0 && h.hp >= h.maxHp) return 'Health is full';
  return null;
}

export function commandsFor(s: BattleState): CommandInfo[] {
  const h = s.hero;
  const foes = livingFoes(s).map((f) => f.id);
  const live = s.result === null && s.actor === 'hero';
  const out: CommandInfo[] = [];
  const base = {
    art: null,
    item: null,
    element: null,
    count: null,
    reason: null,
    cost: { flow: 0, surge: 0, item: 0 },
    gain: 0,
    taps: 0,
  };
  out.push({
    ...base,
    id: 'strike',
    kind: 'strike',
    group: 'main',
    name: COMMANDS.strike.name,
    desc: COMMANDS.strike.desc,
    enabled: live,
    reason: live ? null : 'Not her turn',
    gain: COMMANDS.strike.flow,
    taps: COMMANDS.strike.taps,
    target: 'one',
    targets: foes,
    command: null,
    weight: COMMANDS.strike.weight,
  });
  out.push({
    ...base,
    id: 'guard',
    kind: 'guard',
    group: 'main',
    name: COMMANDS.guard.name,
    desc: COMMANDS.guard.desc,
    enabled: live,
    reason: live ? null : 'Not her turn',
    gain: COMMANDS.guard.flow,
    target: 'self',
    targets: ['hero'],
    command: { kind: 'guard' },
    weight: COMMANDS.guard.weight,
  });
  for (const p of h.cores) {
    const a = ARTS[CORES[p].art];
    let reason: string | null = null;
    if (!live) reason = 'Not her turn';
    else if (h.flow < a.cost) reason = `Needs ${a.cost} Flow`;
    else if (a.target === 'self' && a.heal > 0 && h.hp >= h.maxHp && !(a.cleanse && h.burn)) reason = 'Health is full';
    out.push({
      ...base,
      id: `art:${a.id}`,
      kind: 'art',
      group: 'arts',
      name: a.name,
      desc: a.desc,
      art: a.id,
      element: a.element,
      enabled: reason === null,
      reason,
      cost: { flow: a.cost, surge: 0, item: 0 },
      taps: a.taps,
      target: a.target,
      targets: a.target === 'self' ? ['hero'] : foes,
      command: a.target === 'one' ? null : { kind: 'art', art: a.id },
      weight: a.weight,
    });
  }
  for (const id of ITEM_IDS) {
    const it = ITEMS[id];
    const reason = live ? itemReason(s, id) : 'Not her turn';
    out.push({
      ...base,
      id: `item:${id}`,
      kind: 'item',
      group: 'items',
      name: it.name,
      desc: it.desc,
      item: id,
      enabled: reason === null,
      reason,
      cost: { flow: 0, surge: 0, item: 1 },
      count: h.items[id],
      target: 'self',
      targets: ['hero'],
      command: { kind: 'item', item: id },
      weight: COMMANDS.item.weight,
    });
  }
  const surgeReason = !live ? 'Not her turn' : h.surge < RULES.surgeMax ? 'Surge is not full' : null;
  out.push({
    ...base,
    id: 'surge',
    kind: 'surge',
    group: 'surge',
    name: COMMANDS.surge.name,
    desc: COMMANDS.surge.desc,
    enabled: surgeReason === null,
    reason: surgeReason,
    cost: { flow: 0, surge: RULES.surgeMax, item: 0 },
    taps: COMMANDS.surge.taps,
    target: 'all',
    targets: foes,
    command: { kind: 'surge' },
    weight: COMMANDS.surge.weight,
  });
  return out;
}

function commandId(cmd: Command): string {
  switch (cmd.kind) {
    case 'art':
      return `art:${cmd.art}`;
    case 'item':
      return `item:${cmd.item}`;
    default:
      return cmd.kind;
  }
}

export function checkCommand(s: BattleState, cmd: Command): CommandInfo {
  const info = commandsFor(s).find((x) => x.id === commandId(cmd));
  if (!info) throw new Error(`command not available: ${commandId(cmd)}`);
  if (!info.enabled) throw new Error(`command disabled: ${info.id} (${info.reason})`);
  if (info.target === 'one') {
    const t = 'target' in cmd ? cmd.target : undefined;
    if (!t || !info.targets.includes(t)) throw new Error(`invalid target for ${info.id}: ${String(t)}`);
  }
  return info;
}

export function commit(state: BattleState, cmd: Command, grades: readonly Grade[] = []): Resolution {
  if (state.result) throw new Error('commit: the battle has ended');
  if (state.actor !== 'hero') throw new Error('commit: it is not her turn');
  checkCommand(state, cmd);
  const c = begin(state);
  const s = c.s;
  const h = s.hero;
  h.turns++;
  s.stats.heroTurns++;
  h.at = s.now + commandWeight(cmd) * delayOf(h);

  switch (cmd.kind) {
    case 'strike': {
      const t = foeById(s, cmd.target);
      emit(c, { type: 'act', actor: 'hero', action: 'strike', kind: 'strike', name: COMMANDS.strike.name, targets: [t.id], element: null });
      const g = offenceGrade(c, grades[0], 0);
      heroHit(c, t, { power: COMMANDS.strike.power, element: null, poise: COMMANDS.strike.poise, grade: g, physical: true, pierce: false, fork: false, hit: 0 });
      gainFlow(c, COMMANDS.strike.flow, 'strike');
      gainSurge(c, RULES.surgeTiming[g], 'timing');
      break;
    }
    case 'guard': {
      emit(c, { type: 'act', actor: 'hero', action: 'guard', kind: 'guard', name: COMMANDS.guard.name, targets: ['hero'], element: null });
      h.guarding = true;
      emit(c, { type: 'status', target: 'hero', status: 'guard', op: 'apply', turns: 1 });
      gainFlow(c, COMMANDS.guard.flow, 'guard');
      break;
    }
    case 'art':
      castArt(c, cmd.art, cmd.target, grades);
      break;
    case 'item': {
      const it = ITEMS[cmd.item];
      h.items[cmd.item]--;
      emit(c, { type: 'act', actor: 'hero', action: cmd.item, kind: 'item', name: it.name, targets: ['hero'], element: null });
      if (it.heal > 0) heal(c, Math.round(h.maxHp * it.heal), cmd.item);
      emit(c, { type: 'item', item: cmd.item, left: h.items[cmd.item] });
      break;
    }
    case 'surge': {
      const before = h.surge;
      h.surge = 0;
      emit(c, { type: 'surge', delta: -before, surge: 0, ready: false, reason: 'spend' });
      emit(c, { type: 'act', actor: 'hero', action: 'steel_storm', kind: 'surge', name: COMMANDS.surge.name, targets: livingFoes(s).map((f) => f.id), element: null });
      for (let w = 0; w < COMMANDS.surge.taps; w++) {
        const targets = livingFoes(s);
        if (targets.length === 0) break;
        const g = offenceGrade(c, grades[w], w);
        for (const t of targets) {
          if (t.ko) continue;
          heroHit(c, t, { power: COMMANDS.surge.power, element: null, poise: COMMANDS.surge.poise, grade: g, physical: false, pierce: true, fork: false, hit: w });
        }
      }
      break;
    }
  }
  afterAction(c);
  advance(c);
  return finish(c);
}

function castArt(c: Ctx, art: ArtId, target: FighterId | undefined, grades: readonly Grade[]): void {
  const s = c.s;
  const h = s.hero;
  const a = ARTS[art];
  h.flow -= a.cost;
  emit(c, { type: 'flow', delta: -a.cost, flow: h.flow, reason: 'art' });
  const targets = a.target === 'one' ? [foeById(s, target as FighterId)] : a.target === 'all' ? livingFoes(s) : [];
  const forks = a.fork > 0 && a.target === 'one' ? livingFoes(s).filter((f) => f !== targets[0]) : [];
  emit(c, {
    type: 'act',
    actor: 'hero',
    action: a.id,
    kind: 'art',
    name: a.name,
    targets: a.target === 'self' ? ['hero'] : [...targets, ...forks].map((t) => t.id),
    element: a.element,
  });
  if (a.heal > 0) heal(c, Math.round(h.maxHp * a.heal), a.id);
  if (a.cleanse && h.burn) {
    h.burn = null;
    emit(c, { type: 'status', target: 'hero', status: 'burn', op: 'clear', turns: null });
  }
  const g = a.taps > 0 ? offenceGrade(c, grades[0], 0) : null;
  for (const t of targets) {
    if (t.ko) continue;
    heroHit(c, t, { power: a.power, element: a.element, poise: a.poise, grade: g, physical: false, pierce: false, fork: false, hit: 0 });
  }
  for (const t of forks) {
    if (t.ko) continue;
    heroHit(c, t, { power: a.fork, element: a.element, poise: 0, grade: null, physical: false, pierce: false, fork: true, hit: 0 });
  }
  if (a.interrupt) for (const t of targets) if (!t.ko) interrupt(c, t);
  if (g) gainSurge(c, RULES.surgeTiming[g], 'timing');
  if (a.drag > 0) {
    let moved = false;
    for (const t of targets) {
      if (t.ko) continue;
      const by = a.drag * delayOf(t);
      t.at += by;
      moved = true;
      emit(c, { type: 'push', target: t.id, by, reason: 'gale' });
    }
    if (moved) emitLine(c);
  }
}

function interrupt(c: Ctx, t: FoeState): void {
  if (t.broken || !t.intent) return;
  const m = MOVES[t.intent.move];
  if (m.windup <= 0) {
    if (t.overload !== null) hint(c, 'arc_overload');
    return;
  }
  c.s.stats.interrupts++;
  emit(c, { type: 'interrupt', target: t.id, move: m.id, name: m.name });
  if (t.windingUp) {
    t.windingUp = false;
    emit(c, { type: 'status', target: t.id, status: 'windup', op: 'clear', turns: null });
  }
  t.intent = null;
  emit(c, { type: 'intent', foe: t.id, intent: null, reason: 'cancel' });
  if (m.cooldown > 0) t.cooldowns[m.id] = Math.max(t.cooldowns[m.id] ?? 0, m.cooldown);
  if (RULES.interrupt === 'repick') chooseIntent(c, t);
  else t.jolted = true;
  emitLine(c);
}

function afterAction(c: Ctx): void {
  const s = c.s;
  for (const f of [...s.foes]) {
    if (f.ko || !f.boss) continue;
    const phases = FOES[f.kind].phases;
    if (!phases) continue;
    while (f.phase < phases.length && f.hp <= phases[f.phase].at * f.maxHp) enterPhase(c, f, f.phase + 1);
  }
}

function enterPhase(c: Ctx, f: FoeState, p: number): void {
  const s = c.s;
  const ph = FOES[f.kind].phases![p - 1];
  f.phase = p;
  f.maxPoise = ph.poise;
  if (!f.broken) f.poise = ph.poise;
  if (f.windingUp) {
    f.windingUp = false;
    emit(c, { type: 'status', target: f.id, status: 'windup', op: 'clear', turns: null });
  }
  if (f.intent) {
    f.intent = null;
    emit(c, { type: 'intent', foe: f.id, intent: null, reason: 'cancel' });
  }
  f.cooldowns = {};
  f.jolted = false;
  emit(c, { type: 'phase', foe: f.id, phase: p, name: ph.name, line: ph.line, weak: s.known[weakKey(f)] ?? '?', poise: f.poise, maxPoise: f.maxPoise });
  if (ph.pause > 0) {
    const by = ph.pause * delayOf(f);
    f.at += by;
    emit(c, { type: 'push', target: f.id, by, reason: 'phase' });
  }
  if (ph.summon) summon(c, f, ph.summon.kind, ph.summon.count);
  if (ph.overload) {
    if (f.broken) {
      f.overload = null;
      f.overloadRest = 0;
    } else {
      f.overload = ph.overload.count;
      f.overloadRest = 0;
      emit(c, { type: 'overload', foe: f.id, op: 'begin', count: f.overload });
    }
    hint(c, 'overload');
  }
  if (!f.broken) chooseIntent(c, f);
  emitLine(c);
}

function summon(c: Ctx, by: FoeState, kind: FoeKind, count: number): void {
  const s = c.s;
  for (let i = 0; i < count; i++) {
    if (livingFoes(s).length >= RULES.maxFoes) break;
    const f = makeFoe(c, kind, freeSlot(s), true);
    f.at = s.now + RULES.summonDelay * delayOf(f);
    s.foes.push(f);
    emit(c, { type: 'summon', by: by.id, foe: foeView(s, f) });
    chooseIntent(c, f);
  }
}

function intentOf(m: MoveDef): Intent {
  return { move: m.id, name: m.name, kind: m.kind, num: m.power * m.hits, power: m.power, hits: m.hits, windup: m.windup, element: null };
}

function chooseIntent(c: Ctx, f: FoeState): void {
  if (f.ko) return;
  const s = c.s;
  const ph = phaseOf(f);
  let m: MoveDef | null = null;
  if (ph?.overload && f.overload !== null) m = MOVES[f.overload <= 1 ? ph.overload.move : ph.overload.charge];
  else {
    const others = livingFoes(s).filter((x) => x.id !== f.id).length;
    const opts = movesOf(f)
      .map((id) => MOVES[id])
      .filter((mv) => {
        if (mv.pick <= 0 || (f.cooldowns[mv.id] ?? 0) > 0) return false;
        if (mv.when === 'poiseLost' && f.poise >= f.maxPoise) return false;
        if (mv.when === 'alone' && others > 0) return false;
        if (mv.windup > 0 && ph?.overload && (f.overload !== null || f.overloadRest <= mv.windup)) return false;
        return true;
      });
    if (opts.length > 0) {
      let total = 0;
      for (const o of opts) total += o.pick;
      let r = c.rng.next() * total;
      for (const o of opts) {
        r -= o.pick;
        if (r < 0) {
          m = o;
          break;
        }
      }
      m ??= opts[opts.length - 1];
    } else {
      const plain = movesOf(f).find((id) => !MOVES[id].when && MOVES[id].windup === 0 && MOVES[id].pick > 0);
      m = MOVES[plain ?? movesOf(f)[0]];
    }
  }
  f.intent = intentOf(m);
  emit(c, { type: 'intent', foe: f.id, intent: { ...f.intent }, reason: 'declare' });
}

function tickCooldowns(f: FoeState, used: MoveDef | null): void {
  for (const k of Object.keys(f.cooldowns) as (keyof typeof f.cooldowns)[]) {
    const v = (f.cooldowns[k] ?? 0) - 1;
    if (v > 0) f.cooldowns[k] = v;
    else delete f.cooldowns[k];
  }
  if (used && used.cooldown > 0) f.cooldowns[used.id] = used.cooldown;
}

function overloadAfter(c: Ctx, f: FoeState, turn: OverloadTurn): void {
  const ph = phaseOf(f);
  if (!ph?.overload || f.ko) return;
  const d = overloadStep(f.overload, f.overloadRest, turn, ph.overload);
  f.overload = d.count;
  f.overloadRest = d.rest;
  if (d.op === 'land') {
    c.s.stats.overloadsLanded++;
    emit(c, { type: 'overload', foe: f.id, op: 'land', count: null });
  } else if (d.op) emit(c, { type: 'overload', foe: f.id, op: d.op, count: d.count });
}

function recoverName(f: FoeState): string {
  return f.jolted && !f.broken ? 'Jolted' : 'Recover';
}

function foeAction(f: FoeState): FoeAction {
  if (f.broken || !f.intent) return { move: 'recover', windingUp: null, kind: 'recover', name: recoverName(f), num: 0, power: 0, hits: 0, element: null };
  const i = f.intent;
  if (i.windup > 0) return { move: 'windup', windingUp: i.move, kind: 'windup', name: i.name, num: i.num, power: i.power, hits: 0, element: i.element };
  return { move: i.move, windingUp: null, kind: i.kind, name: i.name, num: i.num, power: i.power, hits: i.hits, element: i.element };
}

function foeHitsHero(c: Ctx, f: FoeState, m: MoveDef, g: Grade, hit: number): void {
  const s = c.s;
  const h = s.hero;
  let dmg = m.power;
  if (h.guarding) dmg *= RULES.guardMult;
  dmg *= RULES.parry[g];
  const amount = Math.min(h.hp, Math.max(1, Math.round(dmg)));
  h.hp -= amount;
  s.stats.taken += amount;
  if (g !== 'miss') s.stats.parries++;
  if (g === 'perfect') s.stats.perfectParries++;
  emit(c, {
    type: 'damage',
    target: 'hero',
    source: f.id,
    amount,
    hp: h.hp,
    maxHp: h.maxHp,
    element: null,
    weak: false,
    crit: false,
    broken: false,
    armour: false,
    guarded: h.guarding,
    parry: g === 'miss' ? null : g,
    heavy: m.kind === 'heavy' || m.kind === 'overload',
    tick: false,
    fork: false,
    hit,
  });
  if (g === 'perfect') gainFlow(c, 1, 'parry');
  gainSurge(c, hurtSurge(s, amount) + RULES.surgeParry[g], g === 'miss' ? 'hurt' : 'parry');
}

export function resolveFoe(state: BattleState, grades: readonly Grade[] = []): Resolution {
  if (state.result) throw new Error('resolveFoe: the battle has ended');
  if (!state.actor || state.actor === 'hero') throw new Error('resolveFoe: it is not a foe’s turn');
  const c = begin(state);
  const s = c.s;
  const h = s.hero;
  const f = foeById(s, s.actor as FighterId);
  f.turns++;
  s.stats.foeTurns++;
  if (f.guarding) {
    f.guarding = false;
    emit(c, { type: 'status', target: f.id, status: 'shelled', op: 'clear', turns: null });
  }
  const d = delayOf(f);

  if (f.broken || !f.intent) {
    emit(c, { type: 'act', actor: f.id, action: 'recover', kind: 'recover', name: recoverName(f), targets: [], element: null });
    f.jolted = false;
    if (f.broken) {
      f.broken = false;
      f.poise = f.maxPoise;
      emit(c, { type: 'status', target: f.id, status: 'broken', op: 'clear', turns: null });
      emit(c, { type: 'recover', target: f.id, poise: f.poise, max: f.maxPoise });
    }
    f.at = s.now + RULES.recoverWeight * d;
    tickCooldowns(f, null);
    overloadAfter(c, f, 'recover');
    chooseIntent(c, f);
  } else if (f.intent.windup > 0) {
    const i = f.intent;
    emit(c, { type: 'act', actor: f.id, action: 'windup', kind: 'windup', name: i.name, targets: [], element: null });
    i.windup--;
    f.windingUp = true;
    emit(c, { type: 'status', target: f.id, status: 'windup', op: 'apply', turns: i.windup + 1 });
    emit(c, { type: 'intent', foe: f.id, intent: { ...i }, reason: 'windup' });
    f.at = s.now + RULES.windupWeight * d;
    overloadAfter(c, f, 'normal');
  } else {
    const m = MOVES[f.intent.move];
    emit(c, { type: 'act', actor: f.id, action: m.id, kind: m.kind, name: m.name, targets: m.hits > 0 ? ['hero'] : [], element: null });
    if (f.windingUp) {
      f.windingUp = false;
      emit(c, { type: 'status', target: f.id, status: 'windup', op: 'clear', turns: null });
    }
    f.at = s.now + m.weight * d;
    if (m.hits > 0) {
      let perfect = false;
      for (let i = 0; i < m.hits; i++) {
        const g = defenceGrade(c, grades[i], i);
        if (g === 'perfect') perfect = true;
        foeHitsHero(c, f, m, g, i);
        if (h.hp <= 0) break;
      }
      if (m.burn && h.hp > 0 && !perfect) {
        h.burn = { dmg: Math.max(m.burn.dmg, h.burn?.dmg ?? 0), turns: m.burn.turns };
        emit(c, { type: 'status', target: 'hero', status: 'burn', op: 'apply', turns: h.burn.turns });
      }
    }
    if (m.shellUp) {
      f.guarding = true;
      emit(c, { type: 'status', target: f.id, status: 'shelled', op: 'apply', turns: 1 });
      if (f.poise < f.maxPoise) {
        const delta = f.maxPoise - f.poise;
        f.poise = f.maxPoise;
        emit(c, { type: 'poise', target: f.id, delta, poise: f.poise, max: f.maxPoise });
      }
    }
    if (m.summon) {
      summon(c, f, m.summon.kind, m.summon.count);
      emitLine(c);
    }
    if (h.hp > 0) {
      tickCooldowns(f, m);
      overloadAfter(c, f, m.kind === 'overload' ? 'land' : 'normal');
      chooseIntent(c, f);
    }
  }
  advance(c);
  return finish(c);
}

export function next(s: BattleState): Step {
  if (s.result) return { kind: 'ended', result: s.result };
  if (s.actor === 'hero') return { kind: 'hero_turn', commands: commandsFor(s) };
  const f = foeById(s, s.actor as FighterId);
  const action = foeAction(f);
  return { kind: 'foe_action', foe: f.id, action, hits: action.hits, window: s.hero.guarding ? 'wide' : 'normal' };
}

export function heroOut(s: BattleState): HeroSnapshot {
  const h = s.hero;
  return {
    level: h.level,
    xp: h.xp,
    hp: Math.max(0, h.hp),
    surge: h.surge,
    items: { ...h.items },
    cores: [...h.cores],
    known: { ...s.known },
  };
}

export function setAssist(state: BattleState, on: boolean): BattleState {
  const s = clone(state);
  s.assist = on;
  return s;
}

export function summary(s: BattleState): Record<string, unknown> {
  return {
    encounter: s.encounter,
    turn: s.turn,
    actor: s.actor,
    result: s.result,
    hero: { hp: s.hero.hp, maxHp: s.hero.maxHp, flow: s.hero.flow, surge: s.hero.surge, level: s.hero.level },
    foes: s.foes.map((f) => ({ id: f.id, kind: f.kind, hp: f.hp, poise: f.poise, broken: f.broken, ko: f.ko, intent: f.intent?.move ?? null, overload: f.overload })),
    stats: { ...s.stats },
  };
}
