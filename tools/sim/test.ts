import { Rng } from '../../src/core/rng';
import { ARTS, COMMANDS, CORES, ELEMENTS, ENCOUNTERS, ENCOUNTER_IDS, FOES, GAUGES, HERO, HINTS, ITEMS, MOVES, RULES, START_HERO, TIMING, growthAt, type EncounterId, type Grade, type CoreId } from '../../src/data/defs';
import {
  commandsFor,
  commit,
  createBattle,
  delayOf,
  heroOut,
  next,
  resolveFoe,
  setAssist,
  turnLine,
  view,
  type BattleEvent,
  type BattleState,
  type Command,
  type HeroSnapshot,
  type Resolution,
} from '../../src/sim';
import { BOTS, botCommand, botParry } from '../../src/sim/bot';
import { nodeTest } from './node';

const { test } = await nodeTest();

function ok(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq<T>(a: T, b: T, msg: string): void {
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg}\n  got:      ${sa}\n  expected: ${sb}`);
}
function throws(fn: () => unknown, msg: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  ok(threw, msg);
}
const of = <K extends BattleEvent['type']>(evs: BattleEvent[], type: K): Extract<BattleEvent, { type: K }>[] =>
  evs.filter((e): e is Extract<BattleEvent, { type: K }> => e.type === type);

function hero(level = 1, cores: CoreId[] = ['fire', 'wind', 'frost'], extra: Partial<HeroSnapshot> = {}): HeroSnapshot {
  return { level, xp: 0, hp: growthAt(level).hp, surge: 0, items: { tonic: 2 }, cores, ...extra };
}

function start(encounter: EncounterId, h: HeroSnapshot = hero(), seed = 7): Resolution {
  return createBattle({ encounter, hero: h, seed, ambush: 'hero' });
}

function arrange(s: BattleState, fn: (s: BattleState) => void): BattleState {
  const c = JSON.parse(JSON.stringify(s)) as BattleState;
  fn(c);
  return c;
}

function untilHero(s: BattleState, grades: Grade[] = [], log: BattleEvent[] = []): BattleState {
  for (let i = 0; i < 100; i++) {
    const st = next(s);
    if (st.kind !== 'foe_action') return s;
    const r = resolveFoe(s, grades.slice(0, st.hits));
    log.push(...r.events);
    s = r.state;
  }
  throw new Error('foes never yielded');
}

function playOut(encounter: EncounterId, seed: number, botName = 'sensible', h: HeroSnapshot = hero(3)): { events: BattleEvent[]; state: BattleState } {
  const bot = BOTS[botName];
  const rng = new Rng(seed * 31 + 1);
  let r = createBattle({ encounter, hero: h, seed });
  const events = [...r.events];
  for (let i = 0; i < 2000; i++) {
    const st = next(r.state);
    if (st.kind === 'ended') return { events, state: r.state };
    if (st.kind === 'hero_turn') {
      const m = botCommand(bot, r.state, rng);
      r = commit(r.state, m.cmd, m.grades);
    } else r = resolveFoe(r.state, botParry(bot, st, rng));
    events.push(...r.events);
  }
  throw new Error('battle did not end');
}

test('rng: seeded, restorable, in range', () => {
  const a = new Rng(42);
  const b = new Rng(42);
  for (let i = 0; i < 100; i++) eq(a.next(), b.next(), 'same seed, same sequence');
  const saved = a.state;
  const x = [a.next(), a.next(), a.int(10)];
  const c = Rng.from(saved);
  eq([c.next(), c.next(), c.int(10)], x, 'restored generator continues exactly');
  for (let i = 0; i < 1000; i++) {
    const n = a.int(7);
    ok(n >= 0 && n < 7 && Number.isInteger(n), 'int in range');
    const r = a.range(2, 5);
    ok(r >= 2 && r < 5, 'range in range');
  }
  ok(['p', 'q'].includes(a.pick(['p', 'q'])), 'pick from the array');
  ok(new Rng(1).next() !== new Rng(2).next(), 'different seeds differ');
  const f1 = new Rng(9).fork();
  const f2 = new Rng(9).fork();
  eq(f1.next(), f2.next(), 'fork is deterministic too');
  eq(JSON.parse(JSON.stringify({ s: a.state })).s, a.state, 'state is JSON-safe');
});

test('determinism: same seed and inputs give an identical event log', () => {
  for (const enc of ENCOUNTER_IDS) {
    const h = enc === 'boss' ? hero(4, ['wind', 'frost', 'mend'], { surge: 60 }) : hero(3);
    const a = playOut(enc, 11, 'skilled', h);
    const b = playOut(enc, 11, 'skilled', h);
    eq(a.events, b.events, `${enc}: event logs match`);
    eq(a.state, b.state, `${enc}: final states match`);
    ok(a.events.length > 20, `${enc}: something happened`);
  }
  const c = playOut('enc_1', 12, 'skilled');
  ok(JSON.stringify(c.events) !== JSON.stringify(playOut('enc_1', 11, 'skilled').events), 'a different seed plays differently');
});

test('JSON round trip mid-battle continues identically', () => {
  const bot = BOTS.skilled;
  const h = hero(4, ['wind', 'frost', 'mend'], { surge: 80 });
  let r = createBattle({ encounter: 'boss', hero: h, seed: 5 });
  const rngA = new Rng(3);
  for (let i = 0; i < 25 && next(r.state).kind !== 'ended'; i++) {
    const st = next(r.state);
    r = st.kind === 'hero_turn' ? commit(r.state, botCommand(bot, r.state, rngA).cmd) : resolveFoe(r.state, botParry(bot, st as never, rngA));
  }
  const copy = JSON.parse(JSON.stringify(r.state)) as BattleState;
  eq(copy, r.state, 'the state survives JSON unchanged');
  const rngB = Rng.from(rngA.state);
  let a = r.state;
  let b = copy;
  for (let i = 0; i < 400; i++) {
    const sa = next(a);
    const sb = next(b);
    eq(sa, sb, 'same step');
    if (sa.kind === 'ended') break;
    let ra: Resolution;
    let rb: Resolution;
    if (sa.kind === 'hero_turn') {
      const ma = botCommand(bot, a, rngA);
      const mb = botCommand(bot, b, rngB);
      ra = commit(a, ma.cmd, ma.grades);
      rb = commit(b, mb.cmd, mb.grades);
    } else {
      ra = resolveFoe(a, botParry(bot, sa, rngA));
      rb = resolveFoe(b, botParry(bot, sb as typeof sa, rngB));
    }
    eq(ra.events, rb.events, 'same events after the round trip');
    a = ra.state;
    b = rb.state;
  }
  eq(a, b, 'same final state');
});

test('calls never mutate the state they are given', () => {
  const { state } = start('enc_1');
  const before = JSON.stringify(state);
  commit(state, { kind: 'strike', target: 'f0' }, ['perfect']);
  commit(state, { kind: 'guard' });
  commit(state, { kind: 'art', art: 'blaze', target: 'f1' } as Command);
  next(state);
  commandsFor(state);
  turnLine(state, 6, { kind: 'guard' });
  view(state);
  setAssist(state, true);
  eq(JSON.stringify(state), before, 'input state untouched');
});

test('opening: start event, intents for every foe, Flow 1, first turn', () => {
  const r = createBattle({ encounter: 'enc_2', hero: hero(2), seed: 3 });
  eq(r.events[0].type, 'start', 'opens with start');
  const st = of(r.events, 'start')[0];
  eq(st.foes.map((f) => f.kind), ['drone', 'drone'], 'the foes of the encounter');
  eq(st.foes.map((f) => f.name), ['Drone A', 'Drone B'], 'same kinds are lettered');
  eq(of(r.events, 'intent').length, 2, 'each foe declares an intent');
  ok(r.state.foes.every((f) => f.intent !== null), 'every foe has an intent');
  eq(r.state.hero.flow, RULES.flowStart, 'Flow starts at 1');
  ok(of(r.events, 'turn').length === 1 && of(r.events, 'turnline').length >= 1, 'the first turn begins and the line is shown');
  ok(st.foes.every((f) => f.weak === '?'), 'weaknesses start hidden');
});

test('ambush both ways', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const h = createBattle({ encounter: 'enc_2', hero: hero(2), seed, ambush: 'hero' });
    eq(h.state.actor, 'hero', 'caught from behind: Neri acts first');
    eq(h.state.hero.flow, RULES.flowStart + RULES.flowAmbush, 'and has an extra Flow');
    const f = createBattle({ encounter: 'enc_2', hero: hero(2), seed, ambush: 'foes' });
    const line = turnLine(f.state, 6);
    const firstHero = line.findIndex((e) => e.id === 'hero');
    ok(firstHero >= 2, 'caught from behind herself: every foe acts before her');
    eq(f.state.hero.flow, RULES.flowStart, 'no extra Flow');
  }
});

test('turn line: six turns, current first, fast foes act more often', () => {
  const { state } = createBattle({ encounter: 'enc_2', hero: hero(1), seed: 4 });
  const line = turnLine(state, 6);
  eq(line.length, 6, 'six entries');
  ok(line[0].now && line[0].id === state.actor, 'the turn in progress comes first');
  const long = turnLine(state, 40);
  const heroN = long.filter((e) => e.id === 'hero').length;
  const vk = long.filter((e) => e.id === 'f0').length;
  ok(vk > heroN, `Drones (speed ${FOES.drone.spd}) act more often than Neri (speed 10): ${vk} vs ${heroN}`);
  const keys = new Set(long.map((e) => e.key));
  eq(keys.size, long.length, 'entry keys are unique');
});

test('turn line: Guard brings her next turn sooner (preview and fact)', () => {
  const { state } = start('enc_1');
  const strikeLine = turnLine(state, 8, { kind: 'strike', target: 'f0' });
  const guardLine = turnLine(state, 8, { kind: 'guard' });
  const second = (l: typeof strikeLine): number => l.filter((e) => e.id === 'hero')[1].at;
  ok(second(guardLine) < second(strikeLine), 'the preview moves her portrait forward');
  const g = commit(state, { kind: 'guard' });
  const st = commit(state, { kind: 'strike', target: 'f0' });
  ok(g.state.hero.at < st.state.hero.at, 'her next turn really is sooner than after a Strike');
  ok(Math.abs(g.state.hero.at - state.now - COMMANDS.guard.weight * delayOf(state.hero)) < 1e-9, 'by the Guard weight');
});

test('Break: cancels the intent, pushes the foe back, recovers with full poise', () => {
  let { state } = start('enc_1');
  state = arrange(state, (s) => {
    s.hero.flow = 5;
    s.foes[0].poise = 2;
  });
  const before = state.foes[0].at;
  const lineBefore = turnLine(state, 6);
  const r = commit(state, { kind: 'art', art: 'blaze', target: 'f0' });
  const f = r.state.foes[0];
  ok(f.broken, 'Broken at zero poise');
  ok(of(r.events, 'break').length === 1, 'break event');
  const cancel = of(r.events, 'intent').find((e) => e.foe === 'f0');
  ok(cancel && cancel.intent === null && cancel.reason === 'cancel', 'its coming action is cancelled');
  const push = of(r.events, 'push').find((e) => e.target === 'f0');
  ok(push && push.reason === 'break', 'push event');
  ok(Math.abs(f.at - before - RULES.breakPush * delayOf(f)) < 1e-9, 'pushed back by half a turn');
  const after = turnLine(r.state, 8).find((e) => e.id === 'f0')!;
  ok(after.at > lineBefore.find((e) => e.id === 'f0')!.at && after.marker === 'recover', 'its portrait moves back, marked as recovering');
  const ev = of(r.events, 'turnline');
  ok(ev.length >= 2, 'the line is re-sent at the Break and at the end');
  let s2 = arrange(r.state, (s) => {
    s.actor = 'hero';
    s.hero.at = s.now;
  });
  const hit = of(commit(s2, { kind: 'strike', target: 'f0' }).events, 'damage')[0];
  ok(hit.broken, 'damage on a Broken foe is flagged');
  s2 = arrange(r.state, (s) => {
    s.actor = 'f0';
  });
  const st = next(s2);
  ok(st.kind === 'foe_action' && st.action.kind === 'recover' && st.hits === 0, 'its turn is a recovery');
  const rec = resolveFoe(s2);
  ok(!rec.state.foes[0].broken && rec.state.foes[0].poise === rec.state.foes[0].maxPoise, 'back up with full poise');
  ok(of(rec.events, 'recover').length === 1 && rec.state.foes[0].intent !== null, 'recover event and a fresh intent');
});

test('Gale drags every foe back on the turn line', () => {
  let { state } = start('enc_2', hero(2, ['wind']));
  state = arrange(state, (s) => {
    s.hero.flow = 2;
  });
  const ats = state.foes.map((f) => f.at);
  const r = commit(state, { kind: 'art', art: 'gale' });
  const pushes = of(r.events, 'push').filter((e) => e.reason === 'gale');
  eq(pushes.length, 2, 'each foe is dragged');
  r.state.foes.forEach((f, i) => ok(f.at > ats[i], 'later on the line'));
  const preview = turnLine(state, 6, { kind: 'art', art: 'gale' });
  ok(preview.slice(1).findIndex((e) => e.id !== 'hero') >= turnLine(state, 6).slice(1).findIndex((e) => e.id !== 'hero'), 'the panel preview shows the drag');
});

test('intents: declared at the end of each foe turn; a telegraphed blow winds up for a turn', () => {
  let { state } = start('enc_1');
  state = arrange(state, (s) => {
    const e = MOVES.aimed_shot;
    s.foes[0].intent = { move: 'aimed_shot', name: e.name, kind: e.kind, num: e.power, power: e.power, hits: e.hits, windup: e.windup, element: null };
    s.actor = 'f0';
    s.foes[1].at = 999;
    s.hero.at = 998;
  });
  const marks = turnLine(state, 3).filter((e) => e.id === 'f0').map((e) => e.marker);
  eq(marks.slice(0, 2), ['windup', 'heavy'], 'turn line: a winding-up turn, then the heavy blow');
  const s1 = next(state);
  ok(s1.kind === 'foe_action' && s1.action.kind === 'windup' && s1.hits === 0, 'first it winds up (nothing to parry)');
  const r1 = resolveFoe(state);
  ok(r1.state.foes[0].windingUp && r1.state.foes[0].intent?.windup === 0, 'windingUp, lands next');
  ok(of(r1.events, 'status').some((e) => e.status === 'windup' && e.op === 'apply'), 'windup status applied');
  const s2 = arrange(r1.state, (s) => {
    s.actor = 'f0';
  });
  const st = next(s2);
  ok(st.kind === 'foe_action' && st.action.move === 'aimed_shot' && st.hits === 1, 'then the blow, one parry tap');
  const r2 = resolveFoe(s2, ['miss']);
  const dmg = of(r2.events, 'damage')[0];
  eq(dmg.amount, MOVES.aimed_shot.power, 'the intent number is exact');
  ok(dmg.heavy, 'flagged heavy');
  ok(of(r2.events, 'intent').some((e) => e.foe === 'f0' && e.reason === 'declare'), 'a new intent is declared as its turn ends');
});

test('Flow: Strike and Guard gain one, Arts spend, capped at five', () => {
  const { state: s0 } = start('enc_1', hero(1, ['fire']));
  const state = arrange(s0, (s) => {
    s.hero.flow = 1;
  });
  eq(commit(state, { kind: 'strike', target: 'f0' }).state.hero.flow, 2, 'Strike +1');
  eq(commit(state, { kind: 'guard' }).state.hero.flow, 2, 'Guard +1');
  const full = arrange(state, (s) => {
    s.hero.flow = 5;
  });
  eq(commit(full, { kind: 'strike', target: 'f0' }).state.hero.flow, 5, 'capped');
  eq(commit(full, { kind: 'art', art: 'blaze', target: 'f0' }).state.hero.flow, 5 - ARTS.blaze.cost, 'Blaze spends 2');
  const nf = commandsFor(state).find((c) => c.id === 'art:blaze')!;
  ok(!nf.enabled && nf.reason === 'Needs 2 Flow', 'disabled with a reason at 1 Flow');
  throws(() => commit(state, { kind: 'art', art: 'blaze', target: 'f0' }), 'a disabled command throws');
  throws(() => commit(state, { kind: 'strike', target: 'nobody' }), 'an invalid target throws');
  throws(() => commit(state, { kind: 'art', art: 'shatter', target: 'f0' }), 'an unsocketed art throws');
});

test('commandsFor: what the panel shows', () => {
  const { state: s0 } = start('enc_3', hero(3, ['fire', 'wind', 'mend']));
  const state = arrange(s0, (s) => {
    s.hero.flow = 1;
  });
  const cmds = commandsFor(state);
  const ids = cmds.map((c) => c.id);
  eq(ids, ['strike', 'guard', 'art:blaze', 'art:gale', 'art:restore', 'item:tonic', 'surge'], 'every command, art and item');
  const strike = cmds[0];
  eq(strike.targets, ['f0', 'f1'], 'Strike targets the living foes');
  eq(strike.taps, 1, 'Strike: one tap');
  eq(cmds.find((c) => c.id === 'surge')!.taps, 3, 'Steel Storm: three taps');
  ok(!cmds.find((c) => c.id === 'surge')!.enabled, 'Steel Storm needs full Surge');
  eq(cmds.find((c) => c.id === 'item:tonic')!.reason, 'Health is full', 'no healing at full health');
  eq(cmds.find((c) => c.id === 'art:restore')!.reason, 'Needs 2 Flow', 'Restore needs Flow');
  const hurt = arrange(state, (s) => {
    s.hero.flow = 3;
  });
  eq(commandsFor(hurt).find((c) => c.id === 'art:restore')!.reason, 'Health is full', 'and is pointless at full health');
  eq(cmds.find((c) => c.id === 'art:gale')!.command, { kind: 'art', art: 'gale' }, 'all-foe arts come ready-made');
  ok(cmds.find((c) => c.id === 'guard')!.weight < 1, 'Guard is a light action');
  const foeTurn = arrange(state, (s) => {
    s.actor = 'f0';
  });
  ok(commandsFor(foeTurn).every((c) => !c.enabled), 'nothing is enabled on a foe turn');
});

test('weakness: hidden until hit by its element; wrong elements are crossed out', () => {
  let { state } = start('enc_1', hero(2, ['fire', 'wind']));
  state = arrange(state, (s) => {
    s.hero.flow = 5;
  });
  const wrong = commit(state, { kind: 'art', art: 'gale' });
  ok(of(wrong.events, 'notweak').length === 1, 'Wind is not it: one notweak event for the kind');
  eq(view(wrong.state).foes[0].weak, '?', 'still hidden');
  eq(view(wrong.state).foes[0].notWeak, ['wind'], 'wind crossed out');
  const right = commit(state, { kind: 'art', art: 'blaze', target: 'f0' });
  const rev = of(right.events, 'reveal');
  ok(rev.length === 1 && rev[0].element === 'fire', 'Fire revealed');
  eq(rev[0].foes, ['f0', 'f1'], 'on both Troopers');
  eq(view(right.state).foes[1].weak, 'fire', 'shown on the other too');
  const dmg = of(right.events, 'damage')[0];
  ok(dmg.weak, 'flagged WEAK');
  const pz = of(right.events, 'poise')[0];
  eq(pz.delta, -RULES.weakPoise, 'a weak hit knocks off two poise');
  eq(heroOut(right.state).known, { trooper: 'fire' }, 'the knowledge leaves with her');
  const again = createBattle({ encounter: 'enc_1', hero: heroOut(right.state), seed: 1 });
  eq(view(again.state).foes[0].weak, 'fire', 'and is known in the next battle');
});

test('weak hits do half again the damage', () => {
  const mean = (art: 'blaze' | 'gale', enc: EncounterId): number => {
    let sum = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { state } = start(enc, hero(1, ['fire', 'wind']), seed);
      const s = arrange(state, (x) => {
        x.hero.flow = 5;
      });
      const cmd: Command = art === 'blaze' ? { kind: 'art', art, target: 'f0' } : { kind: 'art', art };
      sum += of(commit(s, cmd).events, 'damage').find((e) => e.target === 'f0')!.amount;
    }
    return sum / 200;
  };
  const weakFire = mean('blaze', 'enc_1');
  const plainFire = mean('blaze', 'enc_2');
  ok(Math.abs(weakFire / plainFire - RULES.weakMult) < 0.06, `ratio ${weakFire / plainFire}`);
});

test('armour: the Crawler halves Strikes until Broken; Arts and Steel Storm get through', () => {
  let { state } = start('enc_3', hero(3, ['fire', 'wind', 'frost']));
  state = arrange(state, (s) => {
    s.hero.flow = 5;
    s.hero.surge = 100;
  });
  ok(view(state).foes[0].armoured, 'shown as armoured');
  const st = of(commit(state, { kind: 'strike', target: 'f0' }).events, 'damage')[0];
  ok(st.armour, 'the Strike is turned by the shell');
  const plain = Math.round(state.hero.str);
  ok(st.amount <= Math.ceil(plain * (1 + RULES.variance) * 0.5) + 1, `about half: ${st.amount}`);
  const art = of(commit(state, { kind: 'art', art: 'blaze', target: 'f0' }).events, 'damage')[0];
  ok(!art.armour, 'an Art is not');
  const flood = of(commit(state, { kind: 'surge' }, ['miss', 'miss', 'miss']).events, 'damage').filter((e) => e.target === 'f0');
  ok(flood.length > 0 && flood.every((e) => !e.armour), 'Steel Storm ignores armour');
  const frost = commit(state, { kind: 'art', art: 'shatter', target: 'f0' });
  ok(frost.state.foes[0].broken, 'Shatter on its weakness (3 + 2 poise) Breaks it at once');
  const s2 = arrange(frost.state, (s) => {
    s.actor = 'hero';
  });
  const after = of(commit(s2, { kind: 'strike', target: 'f0' }).events, 'damage')[0];
  ok(!after.armour && after.broken, 'Broken: the shell no longer helps, and it takes half again');
});

test('Burner: a burn that ticks at the start of two of her turns; Restore clears it', () => {
  let { state } = start('enc_2', hero(2, ['mend']));
  state = arrange(state, (s) => {
    const m = MOVES.burner;
    s.foes[0].intent = { move: 'burner', name: m.name, kind: m.kind, num: m.power, power: m.power, hits: 1, windup: 0, element: null };
    s.actor = 'f0';
    s.hero.at = s.now + 1;
    s.foes[1].at = s.now + 50;
    s.foes[0].at = s.now;
  });
  const r = resolveFoe(state, ['miss']);
  const applied = of(r.events, 'status').find((e) => e.status === 'burn' && e.op === 'apply');
  ok(applied && applied.turns === 2, 'burn applied for two turns');
  const tick1 = of(r.events, 'damage').filter((e) => e.tick);
  eq(tick1.length, 1, 'ticks as her turn begins');
  eq(r.state.hero.burn!.turns, 1, 'one turn left');
  const restore = commit(
    arrange(r.state, (s) => {
      s.hero.flow = 2;
    }),
    { kind: 'art', art: 'restore' },
  );
  ok(restore.state.hero.burn === null && of(restore.events, 'status').some((e) => e.status === 'burn' && e.op === 'clear'), 'Restore clears it');
  const perfect = resolveFoe(state, ['perfect']);
  ok(perfect.state.hero.burn === null, 'a Perfect Parry stops the burn');
});

test('Guard halves damage until her next turn and widens the parry window', () => {
  let state = arrange(start('enc_1').state, (s) => {
    s.foes[0].at = s.now + 0.1;
  });
  const g = commit(state, { kind: 'guard' });
  ok(g.state.hero.guarding && g.state.actor === 'f0', 'guarding as the foe comes');
  state = arrange(g.state, (s) => {
    const m = MOVES.burst;
    const f = s.foes[0];
    f.intent = { move: 'burst', name: m.name, kind: m.kind, num: m.power, power: m.power, hits: 1, windup: 0, element: null };
    s.actor = f.id;
  });
  const st = next(state);
  ok(st.kind === 'foe_action' && st.window === 'wide', 'wide parry window');
  const hit = of(resolveFoe(state, ['miss']).events, 'damage')[0];
  eq(hit.amount, Math.round(MOVES.burst.power * RULES.guardMult), 'halved');
  ok(hit.guarded, 'flagged');
  const back = untilHero(state, ['miss']);
  ok(!back.hero.guarding, 'Guard ends as her next turn begins');
});

test('parry grades and timing assist', () => {
  const base = arrange(start('enc_1').state, (s) => {
    const m = MOVES.aimed_shot;
    s.foes[0].intent = { move: 'aimed_shot', name: m.name, kind: m.kind, num: m.power, power: m.power, hits: 1, windup: 0, element: null };
    s.actor = 'f0';
    s.hero.flow = 1;
  });
  const dmg = (g: Grade, s = base): number => of(resolveFoe(s, [g]).events, 'damage')[0].amount;
  eq(dmg('miss'), MOVES.aimed_shot.power, 'unparried: the full number');
  eq(dmg('clean'), Math.round(MOVES.aimed_shot.power * RULES.parry.clean), 'Parry: less');
  eq(dmg('perfect'), Math.round(MOVES.aimed_shot.power * RULES.parry.perfect), 'Perfect Parry: far less');
  eq(resolveFoe(base, ['perfect']).state.hero.flow, 2, 'Perfect Parry: a pip of Flow');
  ok(resolveFoe(base, ['clean']).state.hero.surge > resolveFoe(base, ['miss']).state.hero.surge, 'a Parry fills Surge');
  const assisted = setAssist(base, true);
  const r = resolveFoe(assisted, ['miss']);
  eq(of(r.events, 'damage')[0].amount, dmg('clean'), 'assist: a missed parry counts as a plain Parry');
  ok(of(r.events, 'timing')[0].assisted, 'flagged as assisted');
  const off = setAssist(start('enc_1').state, true);
  const t = of(commit(off, { kind: 'strike', target: 'f0' }, ['miss']).events, 'timing')[0];
  ok(t.grade === 'clean' && t.assisted, 'assist: a missed Strike counts as Clean');
});

test('Strike timing: Perfect does more damage and knocks off a poise', () => {
  const { state } = start('enc_1', hero(1), 3);
  const miss = of(commit(state, { kind: 'strike', target: 'f0' }, ['miss']).events, 'damage')[0];
  const perf = commit(state, { kind: 'strike', target: 'f0' }, ['perfect']);
  const pd = of(perf.events, 'damage')[0];
  ok(pd.amount > miss.amount && pd.crit, 'more damage, flagged');
  eq(of(perf.events, 'poise')[0].delta, -RULES.perfectPoise, 'one poise');
  eq(of(commit(state, { kind: 'strike', target: 'f0' }, ['miss']).events, 'poise').length, 0, 'a plain Strike leaves poise alone');
});

test('Surge: fills on hurt, unlocks Steel Storm, which spends it and hits every foe three times', () => {
  const s0 = arrange(start('enc_2', hero(2)).state, (s) => {
    s.hero.surge = 95;
  });
  const hit = arrange(s0, (s) => {
    s.actor = 'f0';
  });
  const r = resolveFoe(hit, ['miss']);
  ok(r.state.hero.surge > 95, 'being hurt fills Surge');
  const full = arrange(s0, (s) => {
    s.hero.surge = 100;
    for (const f of s.foes) f.hp = f.maxHp = 300;
  });
  const cmd = commandsFor(full).find((c) => c.id === 'surge')!;
  ok(cmd.enabled, 'enabled when full');
  const t = commit(full, { kind: 'surge' }, ['clean', 'perfect', 'miss']);
  eq(t.state.hero.surge, 0, 'spent');
  const dmg = of(t.events, 'damage');
  eq(new Set(dmg.map((d) => d.hit)).size, 3, 'three waves');
  ok(dmg.filter((d) => d.hit === 0).length === 2, 'each wave hits every foe');
  eq(of(t.events, 'timing').map((e) => e.grade), ['clean', 'perfect', 'miss'], 'one graded tap per wave');
  eq(heroOut(r.state).surge, r.state.hero.surge, 'Surge leaves with her');
});

test('Tonic heals half her health; disabled at full health or when none are left', () => {
  const s = arrange(start('enc_1', hero(2)).state, (x) => {
    x.hero.hp = 10;
  });
  const r = commit(s, { kind: 'item', item: 'tonic' });
  eq(r.state.hero.hp, 10 + Math.round(growthAt(2).hp / 2), 'half her bar');
  eq(r.state.hero.items.tonic, 1, 'one used');
  ok(of(r.events, 'item')[0].left === 1, 'item event');
  const none = arrange(s, (x) => {
    x.hero.items.tonic = 0;
  });
  eq(commandsFor(none).find((c) => c.id === 'item:tonic')!.reason, 'None left', 'none left');
});

test('boss: at half health the cooling shutters open; weakness changes, two Drones come, the Overload counts 3-2-1', () => {
  const h = hero(4, ['wind', 'frost', 'mend']);
  let s = start('boss', h).state;
  eq(view(s).foes[0].weak, '?', 'hidden');
  s = arrange(s, (x) => {
    x.foes[0].hp = Math.floor(x.foes[0].maxHp / 2) + 2;
  });
  const r = commit(s, { kind: 'strike', target: 'f0' }, ['miss']);
  const ph = of(r.events, 'phase')[0];
  ok(ph && ph.phase === 2 && ph.weak === '?', 'phase two, weakness hidden again');
  eq(of(r.events, 'summon').map((e) => e.foe.kind), ['drone', 'drone'], 'two Drones');
  ok(of(r.events, 'overload').some((e) => e.op === 'begin' && e.count === 3), 'the count begins at 3');
  ok(of(r.events, 'push').some((e) => e.reason === 'phase'), 'opening the shutters costs it time');
  const line = turnLine(r.state, 30).filter((e) => e.id === 'f0');
  eq(line.slice(0, 3).map((e) => e.count), [3, 2, 1], 'the boss portraits carry the count');
  eq(line[2].marker, 'overload', 'the third is the Overload');
  let st = r.state;
  const log: BattleEvent[] = [];
  for (let i = 0; i < 60 && !log.some((e) => e.type === 'overload' && e.op === 'land'); i++) {
    const n = next(st);
    if (n.kind === 'ended') break;
    if (n.kind === 'hero_turn') {
      st = arrange(st, (x) => {
        x.hero.hp = x.hero.maxHp;
      });
      const c = commit(st, { kind: 'guard' });
      log.push(...c.events);
      st = c.state;
    } else {
      if (n.foe === 'f0' && n.action.move === 'overload') eq(n.hits, 3, 'three blasts to parry');
      if (n.foe === 'f0' && n.action.move === 'charge') ok(n.action.kind === 'channel' && n.hits === 0, 'a Charge turn: nothing to parry');
      const c = resolveFoe(st, Array(n.hits).fill('miss'));
      log.push(...c.events);
      st = c.state;
    }
  }
  eq(
    of(log, 'overload').map((e) => e.op),
    ['tick', 'tick', 'land'],
    'ticks down on its turns (Charge, Charge) and lands',
  );
  const blasts = log.filter((e) => e.type === 'damage' && e.source === 'f0' && e.heavy);
  eq(blasts.length, 3, 'three crushing blasts');
});

test('boss: a Break during the count cancels the Overload', () => {
  let s = start('boss', hero(4, ['wind', 'frost', 'mend'])).state;
  s = arrange(s, (x) => {
    x.foes[0].hp = Math.floor(x.foes[0].maxHp / 2) + 2;
  });
  let r = commit(s, { kind: 'strike', target: 'f0' }, ['miss']);
  r = {
    ...r,
    state: arrange(r.state, (x) => {
      x.actor = 'hero';
      x.hero.flow = 5;
      x.foes[0].poise = 2;
    }),
  };
  const u = commit(r.state, { kind: 'art', art: 'gale' });
  ok(u.state.foes[0].broken, 'Broken by a weak Gale');
  ok(of(u.events, 'overload').some((e) => e.op === 'cancel'), 'the count is cancelled');
  eq(u.state.foes[0].overload, null, 'no count');
  ok(of(u.events, 'reveal').some((e) => e.key === 'warden_2' && e.element === 'wind'), 'its new weakness is Wind');
  ok(u.state.foes.filter((f) => f.kind === 'drone').every((f) => f.broken), 'and the Drones break too');
});

test('boss: its helpers collapse when it falls', () => {
  let s = start('boss', hero(5, ['wind', 'frost', 'mend'])).state;
  s = arrange(s, (x) => {
    x.foes[0].hp = Math.floor(x.foes[0].maxHp / 2) + 2;
  });
  let r = commit(s, { kind: 'strike', target: 'f0' }, ['miss']);
  const st = arrange(r.state, (x) => {
    x.actor = 'hero';
    x.foes[0].hp = 1;
  });
  r = commit(st, { kind: 'strike', target: 'f0' }, ['miss']);
  ok(of(r.events, 'ko').filter((e) => e.reason === 'master').length === 2, 'the Drones go down with it');
  eq(r.state.result, 'victory', 'victory');
});

function intentFor(move: keyof typeof MOVES, windup = MOVES[move].windup) {
  const m = MOVES[move];
  return { move: m.id, name: m.name, kind: m.kind, num: m.power * m.hits, power: m.power, hits: m.hits, windup, element: null };
}

test('Arc: one timed tap on the main target; the fork jumps to every other foe for a little, untimed', () => {
  let { state } = start('enc_4', hero(4, ['volt', 'wind', 'mend']));
  state = arrange(state, (s) => {
    s.hero.flow = 5;
    for (const f of s.foes) f.intent = intentFor(f.kind === 'crawler' ? 'claw' : 'shot');
  });
  const info = commandsFor(state).find((c) => c.id === 'art:arc')!;
  ok(info && info.enabled && info.taps === 1 && info.cost.flow === 3 && info.element === 'volt' && info.target === 'one', 'Arc on the panel: 3 Flow, one tap, one target');
  const r = commit(state, { kind: 'art', art: 'arc', target: 'f1' }, ['perfect']);
  const t = of(r.events, 'timing');
  eq(t.map((e) => [e.side, e.grade]), [['offence', 'perfect']], 'exactly one timed tap');
  const act = of(r.events, 'act')[0];
  eq(act.targets, ['f1', 'f0', 'f2'], 'the act names the main target first, then the forks');
  const dmg = of(r.events, 'damage');
  const main = dmg.filter((d) => !d.fork);
  const forks = dmg.filter((d) => d.fork);
  eq(main.map((d) => d.target), ['f1'], 'one main blow');
  ok(main[0].crit && main[0].element === 'volt', 'the main blow carries the grade');
  eq(forks.map((d) => d.target).sort(), ['f0', 'f2'], 'the fork reaches every other foe');
  ok(forks.every((d) => !d.crit && d.amount < main[0].amount), 'forks are lighter and untimed');
  eq(r.state.hero.flow, 2, 'spends 3 Flow');
  ok(of(r.events, 'surge').some((e) => e.reason === 'timing' && e.delta === RULES.surgeTiming.perfect), 'the tap feeds Surge like a Strike');
  ok(of(r.events, 'notweak').some((e) => e.element === 'volt' && e.key === 'drone'), 'Volt is crossed out on the Drones');
  ok(of(r.events, 'interrupt').length === 0, 'nothing was winding up: no interrupt');
});

test('Arc stops a wind-up (Aimed Shot): the intent clears, that turn is lost, then it picks again', () => {
  for (const wound of [false, true]) {
    let { state } = start('enc_1', hero(1, ['volt', 'fire', 'wind']));
    state = arrange(state, (s) => {
      s.hero.flow = 3;
      s.foes[0].intent = intentFor('aimed_shot', wound ? 0 : 1);
      s.foes[0].windingUp = wound;
      s.foes[0].poise = 3;
      s.foes[1].at = 999;
    });
    const preview = turnLine(state, 4, { kind: 'art', art: 'arc', target: 'f0' }).find((e) => e.id === 'f0')!;
    eq(preview.marker, 'recover', 'the panel preview shows the lost turn');
    const r = commit(state, { kind: 'art', art: 'arc', target: 'f0' }, ['miss']);
    const f = r.state.foes[0];
    ok(!f.broken, 'not Broken (two poise of three)');
    const i = of(r.events, 'interrupt');
    ok(i.length === 1 && i[0].target === 'f0' && i[0].move === 'aimed_shot' && i[0].name === 'Aimed Shot', `interrupt event (${wound ? 'winding' : 'declared'})`);
    const cancel = of(r.events, 'intent').find((e) => e.foe === 'f0');
    ok(cancel && cancel.intent === null && cancel.reason === 'cancel', 'the intent clears');
    ok(r.events.indexOf(i[0]) < r.events.indexOf(cancel!), 'interrupt, then the cancel');
    eq(of(r.events, 'status').some((e) => e.target === 'f0' && e.status === 'windup' && e.op === 'clear'), wound, 'a wound-up foe drops its windup status');
    ok(f.intent === null && !f.windingUp && f.jolted, 'no intent, jolted');
    eq(turnLine(r.state, 6).find((e) => e.id === 'f0')!.marker, 'recover', 'its next portrait shows a recovery');
    eq(r.state.stats.interrupts, 1, 'counted');
    const s2 = arrange(r.state, (s) => {
      s.actor = 'f0';
    });
    const st = next(s2);
    ok(st.kind === 'foe_action' && st.action.kind === 'recover' && st.action.name === 'Jolted' && st.hits === 0, 'its turn is spent shaking off the jolt');
    const rec = resolveFoe(s2);
    ok(of(rec.events, 'damage').length === 0, 'no shot is fired');
    ok(!rec.state.foes[0].jolted && rec.state.foes[0].intent !== null && rec.state.foes[0].intent!.move !== 'aimed_shot', 'then a fresh intent, not the same shot (cooldown)');
  }
});

test("Arc stops the Warden's Ram, but not the Overload (only a Break does)", () => {
  let s = start('boss', hero(4, ['volt', 'wind', 'mend'])).state;
  s = arrange(s, (x) => {
    x.hero.flow = 5;
    x.foes[0].intent = intentFor('ram');
  });
  const r = commit(s, { kind: 'art', art: 'arc', target: 'f0' }, ['clean']);
  ok(of(r.events, 'interrupt').some((e) => e.move === 'ram'), 'the Ram is interrupted');
  ok(r.state.foes[0].intent === null && r.state.foes[0].jolted, 'the Warden loses that action');
  ok(!of(r.events, 'hint').some((e) => e.id === 'arc_overload'), 'no Overload line yet');
  s = arrange(s, (x) => {
    x.foes[0].hp = Math.floor(x.foes[0].maxHp / 2) + 2;
    x.hero.flow = 1;
  });
  let p = commit(s, { kind: 'strike', target: 'f0' }, ['miss']);
  const st = arrange(p.state, (x) => {
    x.actor = 'hero';
    x.hero.flow = 5;
    x.foes[0].poise = 5;
  });
  ok(st.foes[0].overload !== null && st.foes[0].intent?.move === 'charge', 'the Overload count is running');
  p = commit(st, { kind: 'art', art: 'arc', target: 'f0' }, ['clean']);
  ok(of(p.events, 'interrupt').length === 0, 'no interrupt');
  eq(p.state.foes[0].overload, st.foes[0].overload, 'the count goes on');
  eq(p.state.foes[0].intent?.move, 'charge', 'still charging');
  const h = of(p.events, 'hint').find((e) => e.id === 'arc_overload');
  ok(h && h.text === 'Only a Break stops the Overload.', 'the line: only a Break stops the Overload');
  ok(of(p.events, 'damage').some((d) => d.fork && d.target !== 'f0'), 'the fork still reaches the Drones');
});

test('hint: "Arc stops a wind-up" once, when she has Arc, the Flow, and a foe winds up', () => {
  let { state } = start('enc_1', hero(3, ['volt', 'fire', 'wind']));
  state = arrange(state, (s) => {
    s.hero.flow = 3;
    s.actor = 'f0';
    s.now = s.foes[0].at;
    s.foes[0].intent = intentFor('aimed_shot');
    s.hero.at = s.foes[0].at + 1;
    s.foes[1].at = 999;
  });
  const r = resolveFoe(state);
  eq(r.state.actor, 'hero', 'her turn');
  const h = of(r.events, 'hint').filter((e) => e.id === 'arc');
  ok(h.length === 1 && h[0].text === 'Arc stops a wind-up.', 'the line shows');
  const poor = resolveFoe(arrange(state, (s) => void (s.hero.flow = 2)));
  ok(!of(poor.events, 'hint').some((e) => e.id === 'arc'), 'not without 3 Flow');
  const none = resolveFoe(arrange(state, (s) => void (s.hero.cores = ['fire', 'wind'])));
  ok(!of(none.events, 'hint').some((e) => e.id === 'arc'), 'not without the Volt Core');
  ok(ENCOUNTER_IDS.every((e) => ENCOUNTERS[e].hints.includes('arc')), 'every battle may show it');
  ok(ENCOUNTERS.boss.hints.includes('arc_overload'), 'the boss may show the Overload line');
});

test('interrupt rule "repick": a new intent at once and the turn kept (the simulator chose "spent")', () => {
  eq(RULES.interrupt, 'spent', 'the shipped rule');
  const was = RULES.interrupt;
  RULES.interrupt = 'repick';
  try {
    let { state } = start('enc_1', hero(1, ['volt', 'fire', 'wind']));
    state = arrange(state, (s) => {
      s.hero.flow = 3;
      s.foes[0].intent = intentFor('aimed_shot');
      s.foes[0].poise = 3;
    });
    const r = commit(state, { kind: 'art', art: 'arc', target: 'f0' }, ['miss']);
    const ev = of(r.events, 'intent').filter((e) => e.foe === 'f0');
    eq(ev.map((e) => e.reason), ['cancel', 'declare'], 'cancelled, then a new declaration');
    ok(r.state.foes[0].intent!.move !== 'aimed_shot' && !r.state.foes[0].jolted, 'a different move, no lost turn');
  } finally {
    RULES.interrupt = was;
  }
});

test('the Volt Core: data, reward of enc_4, nobody weak to it', () => {
  eq(ELEMENTS.volt.name, 'Volt', 'the element');
  eq([CORES.volt.name, CORES.volt.art, CORES.volt.element], ['Volt Core', 'arc', 'volt'], 'the Core');
  eq([ARTS.arc.cost, ARTS.arc.taps, ARTS.arc.interrupt, ARTS.arc.target], [3, 1, true, 'one'], 'the art');
  ok(ARTS.arc.fork > 0 && ARTS.arc.fork < ARTS.arc.power, 'the fork is lighter than the blow');
  eq(ENCOUNTERS.enc_4.reward, { core: 'volt' }, 'enc_4 gives it');
  ok(ENCOUNTER_IDS.filter((e) => e !== 'enc_4').every((e) => !ENCOUNTERS[e].reward), 'nothing else does');
  for (const f of Object.values(FOES)) {
    ok(f.weak !== 'volt', `${f.name} is not weak to Volt`);
    for (const p of f.phases ?? []) ok(p.weak !== 'volt', `${f.name} ${p.name} is not weak to Volt`);
  }
  ok(Object.values(ARTS).filter((a) => a.id !== 'arc').every((a) => a.taps === 0 && a.fork === 0 && !a.interrupt), 'the other arts are untimed and do not fork or interrupt');
  let s = start('enc_4', hero(4, ['wind', 'frost', 'mend'])).state;
  s = arrange(s, (x) => {
    x.foes.forEach((f, i) => (i === 0 ? (f.hp = 1) : (f.ko = true)));
  });
  const r = commit(s, { kind: 'strike', target: 'f0' }, ['miss']);
  eq(r.state.result, 'victory', 'won');
  eq(heroOut(r.state).cores, ['wind', 'frost', 'mend'], 'the field adds the Core (PIPELINE section 9)');
});

test('Volt: every encounter ends with Arc socketed (sensible, skilled, striker-arc), events well formed', () => {
  let arcs = 0;
  let interrupts = 0;
  for (const enc of ENCOUNTER_IDS) {
    for (const bot of ['sensible', 'skilled', 'striker-arc']) {
      for (let seed = 1; seed <= 8; seed++) {
        const h = enc === 'boss' ? hero(4, ['wind', 'mend', 'volt']) : hero(3, ['volt', 'fire', 'mend']);
        const { events, state } = playOut(enc, seed, bot, h);
        ok(state.result !== null, `${enc}/${bot}/${seed} ended`);
        ok(events.every((e) => e.type !== 'damage' || (e.amount >= 0 && e.hp >= 0)), 'damage never negative');
        arcs += of(events, 'act').filter((e) => e.action === 'arc').length;
        interrupts += of(events, 'interrupt').length;
        for (const e of of(events, 'interrupt')) ok(MOVES[e.move].windup > 0, 'only wind-up moves are interrupted');
        ok(of(events, 'damage').filter((d) => d.fork).every((d) => !d.crit), 'forks are never timed');
      }
    }
  }
  ok(arcs > 50 && interrupts > 10, `Arc gets cast (${arcs}) and interrupts (${interrupts})`);
});

test('victory: XP, level up with a little healing, rewards, snapshot out', () => {
  let s = start('enc_2', hero(1, ['fire'], { xp: 29 })).state;
  s = arrange(s, (x) => {
    x.foes[0].ko = true;
    x.foes[1].hp = 1;
    x.hero.hp = 50;
  });
  const r = commit(s, { kind: 'strike', target: 'f1' }, ['miss']);
  eq(r.state.result, 'victory', 'won');
  const xp = of(r.events, 'xp')[0];
  eq(xp.amount, ENCOUNTERS.enc_2.xp, 'the encounter XP');
  const ups = of(r.events, 'levelup');
  eq(ups.map((u) => u.level), [2], '29 + 50 XP crosses level 2 (30), not 3 (80)');
  ok(ups.every((u) => u.healed > 0), 'each level up heals a little');
  ok(of(r.events, 'reward').some((e) => e.item === 'tonic'), 'found a Tonic');
  eq(r.events[r.events.length - 1].type, 'end', 'end comes last');
  const out = heroOut(r.state);
  eq(out.level, r.state.hero.level, 'snapshot level');
  eq(out.items.tonic, 3, 'snapshot items');
  ok(out.hp > 50 && out.hp <= growthAt(out.level).hp, 'snapshot health');
  eq(next(r.state).kind, 'ended', 'next() says ended');
  throws(() => commit(r.state, { kind: 'guard' }), 'no commands after the end');
});

test('defeat ends the battle', () => {
  const s = arrange(start('enc_1').state, (x) => {
    x.hero.hp = 1;
    x.actor = 'f0';
    const m = MOVES.burst;
    x.foes[0].intent = { move: 'burst', name: m.name, kind: m.kind, num: m.power, power: m.power, hits: 1, windup: 0, element: null };
  });
  const r = resolveFoe(s, ['miss']);
  eq(r.state.result, 'defeat', 'lost');
  eq(heroOut(r.state).hp, 0, 'snapshot at zero health');
});

test('snapshot in: clamps and trims what it is given', () => {
  const r = createBattle({ encounter: 'enc_1', hero: { ...START_HERO, hp: 9999, surge: 500, cores: ['fire', 'fire', 'wind', 'frost', 'mend'], items: { tonic: 9 } }, seed: 1 });
  eq(r.state.hero.hp, growthAt(1).hp, 'health clamped');
  eq(r.state.hero.surge, RULES.surgeMax, 'Surge clamped');
  eq(r.state.hero.cores, ['fire', 'wind', 'frost'], 'three sockets, no repeats');
  eq(r.state.hero.items.tonic, 3, 'items capped');
});

test('every encounter ends for every bot across many seeds, and events are well formed', () => {
  for (const enc of ENCOUNTER_IDS) {
    for (const bot of ['striker', 'sensible', 'skilled']) {
      for (let seed = 1; seed <= 15; seed++) {
        const h = enc === 'boss' ? hero(4, ['wind', 'frost', 'mend'], { surge: 50 }) : hero(enc === 'enc_1' ? 1 : 3, ['fire', 'wind', 'mend']);
        const { events, state } = playOut(enc, seed, bot, h);
        ok(state.result !== null, `${enc}/${bot}/${seed} ended`);
        eq(events.filter((e) => e.type === 'end').length, 1, 'exactly one end event');
        ok(
          events.every((e) => e.type !== 'damage' || (e.amount >= 0 && e.hp >= 0)),
          'damage amounts and health never negative',
        );
        ok(state.hero.flow >= 0 && state.hero.flow <= RULES.flowMax, 'Flow within 0-5');
      }
    }
  }
});

test('display text: sentence case, no all-caps words, no words from earlier themes', () => {
  const texts: string[] = [];
  const walk = (x: unknown, key = ''): void => {
    if (typeof x === 'string') {
      if (['name', 'desc', 'line', 'role', 'text', 'assistNote'].includes(key) || key === 'hint') texts.push(x);
    } else if (Array.isArray(x)) x.forEach((v) => walk(v, key));
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) walk(v, k);
  };
  walk({ ELEMENTS, RULES, TIMING, GAUGES, HERO, COMMANDS, ARTS, CORES, ITEMS, MOVES, FOES, ENCOUNTERS });
  for (const t of Object.values(HINTS)) walk(t, 'hint');
  ok(texts.length > 60, `found the display strings (${texts.length})`);
  const old = /\b(daylight|noon|dusk|dawn|lens|lenses|day-hook|dreg|valve\w*|urn\w*|meridian|tide|pearl\w*|salt|sea|sluice\w*|deluge|blackout)\b/i;
  for (const t of texts) {
    ok(!/\b[A-Z]{2,}\b/.test(t), `no all-caps word: ${t}`);
    ok(!old.test(t), `no earlier-theme word: ${t}`);
    ok(t === '' || /^[A-Z0-9]/.test(t), `starts with a capital: ${t}`);
  }
});
