import '@fontsource/krona-one/400.css';
import '@fontsource/ibm-plex-sans-condensed/400.css';
import '@fontsource/ibm-plex-sans-condensed/500.css';
import '@fontsource/ibm-plex-sans-condensed/600.css';
import '../ui/theme.css';
import { Audio } from '../audio/audio';
import { bindUiScale } from '../core/device';
import { CORE_IDS, ENCOUNTER_IDS, HERO, START_HERO, type CoreId, type EncounterId } from '../data/defs';
import { ModelLibrary } from '../render/actor';
import { Renderer } from '../render/renderer';
import { Stage } from '../render/stage';
import type { BattleSetup, HeroSnapshot } from '../sim';
import { h } from '../ui/el';
import { playHeadless, type HeadlessResult } from './headless';
import { Arena } from './arena';
import { createBattleMode, type BattleRequest, type BattleResult } from './index';

bindUiScale();
const q = new URLSearchParams(location.search);
const flag = (k: string): boolean => q.has(k) && q.get(k) !== '0' && q.get(k) !== 'false';
const num = (k: string): number | null => {
  const v = q.get(k);
  return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
};

const enc = (ENCOUNTER_IDS as readonly string[]).includes(q.get('enc') ?? '') ? (q.get('enc') as EncounterId) : 'enc_1';
const KIT: Record<EncounterId, { level: number; cores: CoreId[] }> = {
  enc_1: { level: 1, cores: ['fire'] },
  enc_2: { level: 2, cores: ['fire'] },
  enc_3: { level: 3, cores: ['fire', 'wind'] },
  enc_4: { level: 3, cores: ['fire', 'wind', 'frost'] },
  boss: { level: 4, cores: ['fire', 'wind', 'frost'] },
};
const level = Math.max(1, Math.min(HERO.growth.length, num('level') ?? KIT[enc].level));
const row = HERO.growth[level - 1];
const coresParam = q.get('cores');
const hero: HeroSnapshot = {
  level,
  xp: num('xp') ?? row.xp,
  hp: num('hp') ?? row.hp,
  surge: num('surge') ?? 0,
  items: { tonic: num('tonic') ?? START_HERO.items.tonic ?? 2 },
  cores: coresParam !== null ? (coresParam.split(',').filter((c) => (CORE_IDS as readonly string[]).includes(c)) as CoreId[]) : KIT[enc].cores,
};
const advRaw = q.get('adv');
const advantage: BattleRequest['advantage'] = advRaw === 'hero' || advRaw === 'foe' ? advRaw : 'none';
const seed = num('seed') ?? 1;
const assist = flag('assist');
const autoRaw = q.get('autoplay');
const bot = autoRaw === null || autoRaw === '0' || autoRaw === 'false' ? null : autoRaw === '' || autoRaw === '1' || autoRaw === 'true' ? 'sensible' : autoRaw;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;
const renderer = new Renderer(canvas);
const audio = new Audio(flag('mute'));
const models = new ModelLibrary();
const stages = new Map<string, Promise<Stage>>();
const calm = flag('calm');
Arena.calm = calm;
const mode = createBattleMode({
  renderer,
  uiRoot,
  audio,
  loadStage: (id) => {
    let p = stages.get(id);
    if (!p) {
      p = Stage.load(id, renderer, { tiles: !flag('notiles') });
      if (calm) {
        p = p.then((s) => Object.assign(s, { shake: () => undefined, kick: () => undefined }));
      }
      if (flag('trace')) p = p.then((s) => Object.assign(window, { __stage: s }) && s);
      stages.set(id, p);
      p.catch(() => stages.delete(id));
    }
    return p;
  },
  spawnActor: (id) => models.spawn(id),
});
if (bot) mode.autoplay(true, bot);
const speed = num('speed');
if (speed) mode.setTimeScale(speed);
renderer.onResize(() => mode.resize());

let last = -1;
const frame = (t: number): void => {
  requestAnimationFrame(frame);
  const dt = last < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, (t - last) / 1000));
  last = t;
  renderer.frameTiming(dt);
  mode.update(dt);
};
requestAnimationFrame(frame);

const setup: BattleSetup = { encounter: enc, hero, seed, ambush: advantage === 'foe' ? 'foes' : advantage, assist };
const req: BattleRequest = { encounterId: enc, hero, advantage, seed, assist };

interface Handle {
  ready: boolean;
  done: BattleResult | null;
  error: string | null;
  setup: BattleSetup;
  bot: string | null;
  result: Promise<BattleResult>;
  state(): Record<string, unknown>;
  autoplay(on: boolean, bot?: string): void;
  headless(botName?: string): HeadlessResult;
  speed(n: number): void;
  pauseAt(types: string[]): void;
  resume(): void;
}

const fonts = Promise.all([
  document.fonts.load('400 20px "Krona One"'),
  document.fonts.load('500 17px "IBM Plex Sans Condensed"'),
  document.fonts.load('600 17px "IBM Plex Sans Condensed"'),
]).catch(() => undefined);

const result = fonts.then(() => mode.run(req));
const handle: Handle = {
  ready: false,
  done: null,
  error: null,
  setup,
  bot,
  result,
  state: () => mode.state(),
  autoplay: (on, b) => mode.autoplay(on, b ?? bot ?? 'sensible'),
  headless: (b) => playHeadless(structuredClone(setup), b ?? bot ?? 'sensible'),
  speed: (n) => mode.setTimeScale(n),
  pauseAt: (t) => mode.pauseAt(t),
  resume: () => mode.resume(),
};
(window as unknown as { __battle: Handle }).__battle = handle;
void fonts.then(() => (handle.ready = true));
result.then(
  (r) => {
    handle.done = r;
    uiRoot.appendChild(
      h(
        'div.on-picture',
        { style: { position: 'absolute', left: '0', right: '0', top: '45%', textAlign: 'center', color: 'var(--ink)', fontSize: '17px' } },
        `Battle over: ${r.outcome === 'victory' ? 'victory' : 'defeat'}. Reload to play it again.`,
      ),
    );
  },
  (e: unknown) => {
    handle.error = String(e);
    console.error(e);
  },
);
