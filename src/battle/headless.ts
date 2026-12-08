import { Rng } from '../core/rng';
import { BOTS, botCommand, botParry, commit, createBattle, heroOut, next, resolveFoe, type BattleSetup, type HeroSnapshot, type Result } from '../sim';

export interface HeadlessResult {
  outcome: Result;
  turns: number;
  hero: HeroSnapshot;
  stats: Record<string, number>;
}

export function playHeadless(setup: BattleSetup, botName = 'sensible'): HeadlessResult {
  const bot = BOTS[botName] ?? BOTS.sensible;
  const rng = new Rng(`bot:${setup.seed}`);
  let { state } = createBattle(setup);
  for (let i = 0; i < 5000; i++) {
    const step = next(state);
    if (step.kind === 'ended') break;
    if (step.kind === 'hero_turn') {
      const { cmd, grades } = botCommand(bot, state, rng);
      state = commit(state, cmd, grades).state;
    } else state = resolveFoe(state, botParry(bot, step, rng)).state;
  }
  if (!state.result) throw new Error('headless battle did not end');
  return { outcome: state.result, turns: state.stats.heroTurns + state.stats.foeTurns, hero: heroOut(state), stats: { ...state.stats } };
}
