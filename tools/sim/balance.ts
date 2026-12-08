import { Rng } from '../../src/core/rng';
import { FOES, CORE_IDS, type ArtId, type EncounterId, type CoreId } from '../../src/data/defs';
import type { Ambush, HeroSnapshot } from '../../src/sim';
import { BOTS, type BotOpts } from '../../src/sim/bot';
import { flags } from './node';
import { BEST_TRIO, playBattle, playRun, type Outcome } from './run';

const f = flags();
const RUNS = Number(f.runs ?? 1000);
const SEED = Number(f.seed ?? 1);
const SEC_HERO = 7;
const SEC_FOE = 4;

const pct = (x: number): string => `${(100 * x).toFixed(0)}%`;
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sd = (xs: number[]): number => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

interface Stat {
  n: number;
  win: number;
  hp: number;
  heroTurns: number;
  turns: number;
  secs: number;
}

function stat(outs: Outcome[]): Stat {
  const wins = outs.filter((o) => o.result === 'victory');
  return {
    n: outs.length,
    win: wins.length / Math.max(1, outs.length),
    hp: mean(wins.map((o) => o.hpLeft)),
    heroTurns: mean(outs.map((o) => o.heroTurns)),
    turns: mean(outs.map((o) => o.turns)),
    secs: mean(outs.map((o) => o.heroTurns * SEC_HERO + (o.turns - o.heroTurns) * SEC_FOE)),
  };
}

function row(label: Record<string, string>, outs: Outcome[]): Record<string, string | number> {
  const s = stat(outs);
  const wins = outs.filter((o) => o.result === 'victory');
  return {
    ...label,
    fights: s.n,
    win: pct(s.win),
    'hp left': wins.length ? `${pct(s.hp)} ±${pct(sd(wins.map((o) => o.hpLeft)))}` : '-',
    'hero turns': `${s.heroTurns.toFixed(1)} ±${sd(outs.map((o) => o.heroTurns)).toFixed(1)}`,
    'total turns': s.turns.toFixed(1),
    'est. time': `${Math.floor(s.secs / 60)}:${String(Math.round(s.secs % 60)).padStart(2, '0')}`,
  };
}

interface RouteResult {
  by: Map<string, Partial<Record<EncounterId, Outcome[]>>>;
  clean: Map<string, number>;
  entering: Map<string, Partial<Record<EncounterId, HeroSnapshot[]>>>;
}

function route(bots: BotOpts[], enc4: boolean): RouteResult {
  const res: RouteResult = { by: new Map(), clean: new Map(), entering: new Map() };
  for (const bot of bots) {
    const by: Partial<Record<EncounterId, Outcome[]>> = {};
    const entering: Partial<Record<EncounterId, HeroSnapshot[]>> = {};
    let clean = 0;
    let finished = 0;
    let defeats = 0;
    for (let i = 0; i < RUNS; i++) {
      const r = playRun(bot, SEED * 100003 + i, { enc4, trio: BEST_TRIO });
      for (const o of r.first) (by[o.encounter] ??= []).push(o);
      for (const [k, v] of Object.entries(r.entering)) (entering[k as EncounterId] ??= []).push(v as HeroSnapshot);
      if (r.finished) finished++;
      if (r.finished && r.defeats === 0) clean++;
      defeats += r.defeats;
    }
    res.by.set(bot.name, by);
    res.clean.set(bot.name, clean / RUNS);
    res.entering.set(bot.name, entering);
    void finished;
    void defeats;
  }
  return res;
}

function replay(bot: BotOpts, enc: EncounterId, snaps: HeroSnapshot[], key: string, cores?: CoreId[], ambush: Ambush = 'none'): Outcome[] {
  const rng = new Rng(`replay:${key}:${SEED}`);
  return snaps.map((s) => playBattle(enc, cores ? { ...s, cores } : s, bot, rng.int(2 ** 31), ambush, rng.fork()));
}

const t0 = performance.now();
const main = [BOTS.striker, BOTS.sensible, BOTS.skilled];
console.log(`\nAshgate: balance report (${RUNS} runs per bot and route, seed ${SEED})`);
console.log(`Time column: ${SEC_HERO}s per hero turn + ${SEC_FOE}s per foe turn (a rough guide to the 60-120s / 4-6 min targets).\n`);

const routes = { without: route(main, false), with: route(main, true) };
const ORDER: EncounterId[] = ['enc_1', 'enc_2', 'enc_3', 'enc_4', 'boss'];
for (const [name, r] of Object.entries(routes)) {
  console.log(`== Level run ${name} the optional enc_4 (first attempt at each battle) ==`);
  const rows: Record<string, string | number>[] = [];
  for (const bot of main) {
    const by = r.by.get(bot.name)!;
    for (const enc of ORDER) if (by[enc]) rows.push(row({ bot: bot.name, encounter: enc }, by[enc]!));
  }
  console.table(rows);
  console.table(main.map((b) => ({ bot: b.name, 'whole run won without a defeat': pct(r.clean.get(b.name)!) })));
}

const atBoss = (bot: string, which: RouteResult = routes.without): HeroSnapshot[] => which.entering.get(bot)?.boss ?? [];
const FOUR = CORE_IDS.filter((p) => p !== 'volt');
const trios: CoreId[][] = FOUR.map((drop) => FOUR.filter((p) => p !== drop));
const trioName = (t: CoreId[]): string => t.join('+');
console.log('== The boss with each three-of-four core trio (same entry snapshots as the run without enc_4) ==');
const trioRows: Record<string, string | number>[] = [];
const trioStats = new Map<string, Stat>();
for (const name of ['sensible', 'skilled']) {
  for (const [i, t] of trios.entries()) {
    const outs = replay(BOTS[name], 'boss', atBoss('sensible'), `trio:${name}:${i}`, t);
    trioStats.set(`${name}:${trioName(t)}`, stat(outs));
    trioRows.push(row({ bot: name, trio: trioName(t) }, outs));
  }
}
console.table(trioRows);

console.log('== The Overload demands an answer (boss, Wind+Frost+Mend, sensible entry snapshots) ==');
const overloadVariants = ['sensible', 'sensible-nooverload', 'sensible-noguard', 'striker'];
const overloadStats = new Map<string, Stat>();
console.table(
  overloadVariants.map((v, i) => {
    const outs = replay(BOTS[v], 'boss', atBoss('sensible'), `answer:${i}`, BEST_TRIO);
    overloadStats.set(v, stat(outs));
    return row({ bot: v, plays: v === 'sensible' ? 'Breaks or Guards the Overload' : v === 'sensible-nooverload' ? 'ignores the Overload' : v === 'sensible-noguard' ? 'never Guards' : 'only Strikes' }, outs);
  }),
);

console.log("== The Crawler's armour demands an answer (entry snapshots from sensible's run with enc_4) ==");
const crawler = FOES.crawler;
const armourRows: Record<string, string | number>[] = [];
const armourStats = new Map<string, Stat>();
const NO_FROST: CoreId[] = ['fire', 'wind', 'mend'];
const cases: [EncounterId, string, CoreId[] | undefined, string][] = [
  ['enc_3', 'sensible', undefined, 'Arts on the shell (no Frost yet)'],
  ['enc_3', 'striker', undefined, 'only Strikes'],
  ['enc_4', 'sensible', BEST_TRIO, 'Shatter Breaks the shell'],
  ['enc_4', 'sensible', NO_FROST, 'no Frost Core socketed'],
  ['enc_4', 'striker', undefined, 'only Strikes'],
];
for (const shell of [true, false]) {
  const was = crawler.armour;
  if (!shell) crawler.armour = 1;
  for (const [i, [enc, bot, cores, how]] of cases.entries()) {
    const snaps = routes.with.entering.get('sensible')?.[enc] ?? [];
    const outs = replay(BOTS[bot], enc, snaps, `armour:${i}`, cores);
    armourStats.set(`${enc}:${bot}:${how}:${shell}`, stat(outs));
    armourRows.push(row({ encounter: enc, bot, plays: how, crawler: shell ? 'shell (Strikes x0.5)' : 'no shell (what-if)' }, outs));
  }
  crawler.armour = was;
}
console.table(armourRows);

console.log('== Ambush both ways (sensible, entry snapshots from the run with enc_4) ==');
const ambushRows: Record<string, string | number>[] = [];
for (const enc of ['enc_1', 'enc_2', 'enc_3', 'enc_4'] as EncounterId[]) {
  const snaps = routes.with.entering.get('sensible')?.[enc] ?? [];
  for (const a of ['hero', 'none', 'foes'] as Ambush[]) ambushRows.push(row({ encounter: enc, ambush: a }, replay(BOTS.sensible, enc, snaps, `ambush:${enc}:${a}`, undefined, a)));
}
console.table(ambushRows);

const perFight = (outs: Outcome[], f: (o: Outcome) => number): string => mean(outs.map(f)).toFixed(1);
const artCol = (outs: Outcome[]): Record<string, string> => ({
  arc: perFight(outs, (o) => o.arts.arc ?? 0),
  shatter: perFight(outs, (o) => o.arts.shatter ?? 0),
  gale: perFight(outs, (o) => o.arts.gale ?? 0),
  interrupts: perFight(outs, (o) => o.state.stats.interrupts),
});
const VOLT_TRIOS: CoreId[][] = [];
for (let i = 0; i < FOUR.length; i++) for (let j = i + 1; j < FOUR.length; j++) VOLT_TRIOS.push([FOUR[i], FOUR[j], 'volt']);
const VOLT_TRIO: CoreId[] = ['wind', 'mend', 'volt'];
console.log('== The boss with the Volt Core (entry snapshots from sensible\'s run with enc_4; per-fight arts and interrupts) ==');
const voltRows: Record<string, string | number>[] = [];
const voltStats = new Map<string, Stat & { arts: Partial<Record<ArtId, number>> }>();
const bossWith = atBoss('sensible', routes.with);
for (const name of ['sensible', 'skilled']) {
  for (const [i, t] of [BEST_TRIO, ...VOLT_TRIOS].entries()) {
    const outs = replay(BOTS[name], 'boss', bossWith, `volt:${name}:${i}`, t);
    const arts: Partial<Record<ArtId, number>> = {};
    for (const a of ['arc', 'shatter', 'gale'] as ArtId[]) arts[a] = mean(outs.map((o) => o.arts[a] ?? 0));
    voltStats.set(`${name}:${trioName(t)}`, { ...stat(outs), arts });
    voltRows.push({ ...row({ bot: name, trio: trioName(t) }, outs), ...artCol(outs) });
  }
}
for (const [i, [name, t]] of ([['striker-arc', VOLT_TRIO], ['striker', BEST_TRIO]] as [string, CoreId[]][]).entries()) {
  const outs = replay(BOTS[name], 'boss', bossWith, `volt:strike:${i}`, t);
  voltStats.set(`${name}:${trioName(t)}`, { ...stat(outs), arts: {} });
  voltRows.push({ ...row({ bot: name, trio: trioName(t) }, outs), ...artCol(outs) });
}
console.table(voltRows);

console.log(`== Level run with enc_4, socketing ${trioName(VOLT_TRIO)} at the boss (first attempt at each battle) ==`);
const voltRun = new Map<string, { boss: Outcome[]; clean: number }>();
const voltRunRows: Record<string, string | number>[] = [];
for (const bot of [BOTS.sensible, BOTS.skilled]) {
  const boss: Outcome[] = [];
  let clean = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = playRun(bot, SEED * 100003 + i, { enc4: true, trio: VOLT_TRIO });
    const b = r.first.find((o) => o.encounter === 'boss');
    if (b) boss.push(b);
    if (r.finished && r.defeats === 0) clean++;
  }
  voltRun.set(bot.name, { boss, clean: clean / RUNS });
  voltRunRows.push({ ...row({ bot: bot.name, encounter: 'boss' }, boss), ...artCol(boss), 'whole run won without a defeat': pct(clean / RUNS) });
}
console.table(voltRunRows);

const get = (r: RouteResult, bot: string, enc: EncounterId): Stat => stat(r.by.get(bot)?.[enc] ?? []);
const checks: [string, boolean, string][] = [];
const check = (what: string, ok: boolean, got: string): void => {
  checks.push([what, ok, got]);
};
const W = routes.without;
const WI = routes.with;
check('striker can win enc_1 and enc_2', get(W, 'striker', 'enc_1').win >= 0.75 && get(W, 'striker', 'enc_2').win >= 0.75, `${pct(get(W, 'striker', 'enc_1').win)}, ${pct(get(W, 'striker', 'enc_2').win)}`);
check('striker loses the boss nearly always', overloadStats.get('striker')!.win <= 0.05, pct(overloadStats.get('striker')!.win));
check('sensible wins the whole run >= 90% (without enc_4)', W.clean.get('sensible')! >= 0.9, pct(W.clean.get('sensible')!));
check('sensible wins the whole run >= 90% (with enc_4)', WI.clean.get('sensible')! >= 0.9, pct(WI.clean.get('sensible')!));
const bossHp = get(W, 'sensible', 'boss').hp;
check('sensible beats the boss with 30-60% health left (without enc_4)', bossHp >= 0.3 && bossHp <= 0.6, pct(bossHp));
const bossHp5 = get(WI, 'sensible', 'boss').hp;
check('sensible beats the boss with 30-60% health left (with enc_4)', bossHp5 >= 0.3 && bossHp5 <= 0.6, pct(bossHp5));
check('skilled is comfortable (every battle >= 98%, boss health left above sensible)', ORDER.every((e) => (get(WI, 'skilled', e).n === 0 || get(WI, 'skilled', e).win >= 0.98) && (get(W, 'skilled', e).n === 0 || get(W, 'skilled', e).win >= 0.98)) && get(W, 'skilled', 'boss').hp > bossHp, `boss ${pct(get(W, 'skilled', 'boss').win)}, ${pct(get(W, 'skilled', 'boss').hp)} left`);
for (const enc of ['enc_1', 'enc_2', 'enc_3', 'enc_4'] as EncounterId[]) {
  const t = get(WI, 'sensible', enc).heroTurns;
  check(`${enc}: sensible takes 4-7 hero turns`, t >= 4 && t <= 7, t.toFixed(1));
}
for (const [r, label] of [[W, 'without enc_4'], [WI, 'with enc_4']] as [RouteResult, string][]) {
  const t = get(r, 'sensible', 'boss').heroTurns;
  check(`boss: sensible takes 16-24 hero turns (${label})`, t >= 16 && t <= 24, t.toFixed(1));
}
const flips: string[] = [];
for (const [r] of [[W], [WI]] as [RouteResult][])
  for (const bot of ['sensible', 'skilled', 'striker'])
    for (const enc of ORDER) {
      const s = get(r, bot, enc);
      if (s.n >= 50 && s.win > 0.3 && s.win < 0.7) flips.push(`${bot} ${enc} ${pct(s.win)}`);
    }
check('no encounter is a coin flip (no first-attempt win rate between 30% and 70%)', flips.length === 0, flips.length ? flips.join('; ') : 'none');
check('ignoring the Overload loses (<= 20%)', overloadStats.get('sensible-nooverload')!.win <= 0.2, pct(overloadStats.get('sensible-nooverload')!.win));
const A = (k: string): Stat => armourStats.get(k)!;
const strShell = A('enc_3:striker:only Strikes:true');
const strBare = A('enc_3:striker:only Strikes:false');
const senShell = A('enc_3:sensible:Arts on the shell (no Frost yet):true');
const senBare = A('enc_3:sensible:Arts on the shell (no Frost yet):false');
check('armour: the shell beats a Strike-only answer (enc_3 striker loses wins it would have without it)', strShell.win <= strBare.win - 0.2, `striker ${pct(strShell.win)} with the shell, ${pct(strBare.win)} without; sensible ${senShell.heroTurns.toFixed(1)} vs ${senBare.heroTurns.toFixed(1)} turns`);
const frost = A('enc_4:sensible:Shatter Breaks the shell:true');
const noFrost = A('enc_4:sensible:no Frost Core socketed:true');
const info = `enc_4 with Frost ${frost.heroTurns.toFixed(1)} turns / ${pct(frost.hp)} left, without ${noFrost.heroTurns.toFixed(1)} / ${pct(noFrost.hp)}`;
const best = trioStats.get('sensible:wind+frost+mend')!;
const others = trios.filter((t) => trioName(t) !== 'wind+frost+mend').map((t) => trioStats.get(`sensible:${trioName(t)}`)!);
check('the core trio matters at the boss (best trio wins most and every other trio loses something)', others.every((o) => o.win < best.win || o.heroTurns > best.heroTurns + 2), trios.map((t) => `${trioName(t)} ${pct(trioStats.get(`sensible:${trioName(t)}`)!.win)}`).join(', '));

const V = (k: string) => voltStats.get(k)!;
const baseVolt = V(`sensible:${trioName(BEST_TRIO)}`);
const voltBest = VOLT_TRIOS.map((t) => ({ t, s: V(`sensible:${trioName(t)}`) })).sort((a, b) => b.s.win - a.s.win || b.s.hp - a.s.hp)[0];
check(
  'volt: the boss is no harder with it (best Volt trio for sensible: win and health at least Wind+Frost+Mend\'s)',
  voltBest.s.win >= baseVolt.win - 0.01 && voltBest.s.hp >= baseVolt.hp - 0.005,
  `${trioName(voltBest.t)} ${pct(voltBest.s.win)} / ${pct(voltBest.s.hp)} / ${voltBest.s.heroTurns.toFixed(1)} turns vs ${pct(baseVolt.win)} / ${pct(baseVolt.hp)} / ${baseVolt.heroTurns.toFixed(1)}`,
);
const skBase = V(`skilled:${trioName(BEST_TRIO)}`);
const skFast = VOLT_TRIOS.map((t) => ({ t, s: V(`skilled:${trioName(t)}`) })).sort((a, b) => a.s.heroTurns - b.s.heroTurns)[0];
check(
  'volt: quicker for a player who times well (skilled, fastest Volt trio vs Wind+Frost+Mend, no win lost)',
  skFast.s.heroTurns < skBase.heroTurns - 1 && skFast.s.win >= skBase.win - 0.01,
  `${trioName(skFast.t)} ${skFast.s.heroTurns.toFixed(1)} hero turns / ${pct(skFast.s.hp)} vs ${skBase.heroTurns.toFixed(1)} / ${pct(skBase.hp)}`,
);
const voltTop = Math.max(...VOLT_TRIOS.map((t) => V(`sensible:${trioName(t)}`).hp));
check('volt: not trivial (sensible never finishes the boss above ~75% health with it)', voltTop <= 0.75, `highest ${pct(voltTop)}`);
const vr = voltRun.get('sensible')!;
check('volt: the whole run with it socketed is still won (sensible >= 90%, boss 30-75% health left)', vr.clean >= 0.9 && stat(vr.boss).hp >= 0.3 && stat(vr.boss).hp <= 0.75, `${pct(vr.clean)}, boss ${pct(stat(vr.boss).hp)} left`);
const sa = V(`striker-arc:${trioName(VOLT_TRIO)}`);
check('volt: a Strike-only player with Arc still loses the boss (<= 5%)', sa.win <= 0.05, pct(sa.win));
const both = ['wind+frost+volt', 'frost+mend+volt'].map((k) => V(`sensible:${k}`));
const noVoltBest = trioStats.get('sensible:wind+frost+mend')!;
check(
  'volt: Arc is a real choice (with Shatter beside it both get cast; the best trio with and without Volt are close)',
  both.every((b) => (b.arts.arc ?? 0) >= 0.5 && (b.arts.shatter ?? 0) >= 0.5) && Math.abs(voltBest.s.win - baseVolt.win) <= 0.05 && Math.abs(voltBest.s.hp - baseVolt.hp) <= 0.1,
  `arc/shatter per fight ${both.map((b) => `${(b.arts.arc ?? 0).toFixed(1)}/${(b.arts.shatter ?? 0).toFixed(1)}`).join(', ')}; best with ${pct(voltBest.s.win)} / ${pct(voltBest.s.hp)}, without ${pct(baseVolt.win)} / ${pct(baseVolt.hp)} (run without enc_4: ${pct(noVoltBest.win)})`,
);

console.log('== Targets from the brief ==');
for (const [what, ok, got] of checks) console.log(`${ok ? 'PASS' : 'MISS'}  ${what}: ${got}`);
console.log(`info  the Frost Core is not decisive in enc_4 (sensible never Strikes an unbroken shell): ${info}`);
console.log(`\n(${((performance.now() - t0) / 1000).toFixed(1)} s)`);
