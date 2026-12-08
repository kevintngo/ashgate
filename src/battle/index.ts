import type { GameContext } from '../app';
import type { BattleSetup } from '../sim';
import { Director } from './director';
import type { BattleHost, BattleMode, BattleRequest, BattleResult, BattleStats } from './types';

export type { BattleHost, BattleMode, BattleRequest, BattleResult, BattleStats } from './types';

export function createBattleMode(host: BattleHost): Omit<BattleMode, 'run'> & { run(req: BattleRequest): Promise<BattleResult & { stats: BattleStats }>; setTimeScale(v: number): void; pauseAt(types: string[]): void; resume(): void } {
  const d = new Director(host);
  return {
    run: (req) => d.run(req),
    update: (dt) => d.update(dt),
    resize: () => d.resize(),
    autoplay: (on, bot) => d.autoplay(on, bot),
    state: () => d.state(),
    dispose: () => d.dispose(),
    setTimeScale: (v) => d.setTimeScale(v),
    pauseAt: (t) => d.pauseAt(t),
    resume: () => d.resume(),
  };
}

export async function runBattle(ctx: GameContext, setup: BattleSetup): Promise<BattleResult & { stats: BattleStats }> {
  const field = ctx.stage;
  let shown: string | null = null;
  const host: BattleHost = {
    renderer: ctx.renderer,
    uiRoot: ctx.ui.root,
    audio: ctx.audio,
    loadStage: async (id) => {
      const s = await ctx.loadStage(id);
      shown = s === field ? null : id;
      return s;
    },
    spawnActor: (id) => ctx.models.spawn(id),
    show: (s) => ctx.show(s),
    wipe: ctx.ui.wipe,
  };
  const mode = createBattleMode(host);
  const bot = (): string => new URLSearchParams(location.search).get('bot') || 'sensible';
  let auto = ctx.autoplay;
  mode.autoplay(auto, bot());
  const offFrame = ctx.clock.every((dt) => {
    if (ctx.autoplay !== auto) {
      auto = ctx.autoplay;
      mode.autoplay(auto, bot());
    }
    mode.update(dt);
  });
  const offResize = ctx.renderer.onResize(() => mode.resize());
  const req: BattleRequest = { encounterId: setup.encounter, hero: setup.hero, advantage: setup.ambush === 'foes' ? 'foe' : (setup.ambush ?? 'none'), seed: setup.seed, assist: setup.assist };
  try {
    return await mode.run(req);
  } finally {
    offFrame();
    offResize();
    mode.dispose();
    ctx.stage?.setDim(0, 0.01);
    if (shown) ctx.dropStage(shown);
  }
}
