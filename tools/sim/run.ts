import { Rng } from '../../src/core/rng';
import { growthAt, START_HERO, type ArtId, type EncounterId, type CoreId } from '../../src/data/defs';
import { commit, createBattle, heroOut, next, resolveFoe, type Ambush, type BattleEvent, type BattleState, type HeroSnapshot, type Resolution, type Result } from '../../src/sim';
import { botCommand, botParry, type BotOpts } from '../../src/sim/bot';

export interface Outcome {
  encounter: EncounterId;
  result: Result;
  heroTurns: number;
  turns: number;
  hpLeft: number;
  out: HeroSnapshot;
  state: BattleState;
  arts: Partial<Record<ArtId, number>>;
}

export function playBattle(encounter: EncounterId, hero: HeroSnapshot, bot: BotOpts, seed: number, ambush: Ambush, botRng: Rng): Outcome {
  let state = createBattle({ encounter, hero, seed, ambush }).state;
  let events: BattleEvent[] = [];
  const arts: Partial<Record<ArtId, number>> = {};
  for (let guard = 0; ; guard++) {
    if (guard > 3000) throw new Error(`${encounter}: battle did not end (seed ${seed})`);
    const step = next(state);
    if (step.kind === 'ended') break;
    let r: Resolution;
    if (step.kind === 'hero_turn') {
      const { cmd, grades } = botCommand(bot, state, botRng);
      if (cmd.kind === 'art') arts[cmd.art] = (arts[cmd.art] ?? 0) + 1;
      r = commit(state, cmd, grades);
    } else {
      r = resolveFoe(state, botParry(bot, step, botRng));
    }
    state = r.state;
    events = r.events;
  }
  let hp = Math.max(0, state.hero.hp);
  let maxHp = state.hero.maxHp;
  const ups = events.filter((e) => e.type === 'levelup');
  if (ups.length > 0) {
    for (const e of ups) if (e.type === 'levelup') hp -= e.healed;
    maxHp = growthAt(state.hero.level - ups.length).hp;
  }
  return {
    encounter,
    result: state.result as Result,
    heroTurns: state.stats.heroTurns,
    turns: state.stats.heroTurns + state.stats.foeTurns,
    hpLeft: hp / maxHp,
    out: heroOut(state),
    state,
    arts,
  };
}

export interface RunOpts {
  enc4: boolean;
  trio: CoreId[];
  trio4?: CoreId[];
  ambushHero?: number;
  ambushFoes?: number;
}

export interface RunResult {
  first: Outcome[];
  defeats: number;
  finished: boolean;
  atBoss: HeroSnapshot | null;
  entering: Partial<Record<EncounterId, HeroSnapshot>>;
}

export const BEST_TRIO: CoreId[] = ['wind', 'frost', 'mend'];

export function playRun(bot: BotOpts, seed: number, o: RunOpts): RunResult {
  const rng = new Rng(`run:${seed}`);
  const botRng = rng.fork();
  let hero: HeroSnapshot = { ...START_HERO, items: { ...START_HERO.items }, cores: [...START_HERO.cores] };
  const owned: CoreId[] = ['fire'];
  const found: Partial<Record<EncounterId, CoreId>> = { enc_1: 'wind', enc_2: 'mend', enc_3: 'frost', enc_4: 'volt' };
  const route: EncounterId[] = ['enc_1', 'enc_2', 'enc_3', ...(o.enc4 ? (['enc_4'] as EncounterId[]) : []), 'boss'];
  const res: RunResult = { first: [], defeats: 0, finished: false, atBoss: null, entering: {} };
  for (const enc of route) {
    if (enc === 'enc_4') hero = { ...hero, cores: o.trio4 ?? BEST_TRIO };
    if (enc === 'boss') {
      const trio = o.trio.filter((p) => owned.includes(p));
      hero = { ...hero, hp: growthAt(hero.level).hp, cores: trio.length === o.trio.length ? [...o.trio] : [...BEST_TRIO] };
      res.atBoss = JSON.parse(JSON.stringify(hero)) as HeroSnapshot;
    }
    res.entering[enc] = JSON.parse(JSON.stringify(hero)) as HeroSnapshot;
    const r = rng.next();
    const ambush: Ambush = enc === 'boss' ? 'none' : r < (o.ambushHero ?? 0.25) ? 'hero' : r < (o.ambushHero ?? 0.25) + (o.ambushFoes ?? 0.15) ? 'foes' : 'none';
    let won = false;
    for (let attempt = 0; attempt < 12 && !won; attempt++) {
      const out = playBattle(enc, hero, bot, rng.int(2 ** 31), ambush, botRng);
      if (attempt === 0) res.first.push(out);
      if (out.result === 'victory') {
        won = true;
        hero = out.out;
      } else res.defeats++;
    }
    if (!won) return res;
    const p = found[enc];
    if (p && !owned.includes(p)) {
      owned.push(p);
      if (owned.length <= 3) hero = { ...hero, cores: [...owned] };
    }
  }
  res.finished = true;
  return res;
}
