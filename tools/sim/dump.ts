import { Rng } from '../../src/core/rng';
import { growthAt, HERO, type EncounterId, type CoreId } from '../../src/data/defs';
import { commit, createBattle, next, resolveFoe, turnLine, type BattleEvent, type BattleState } from '../../src/sim';
import { BOTS, botCommand, botParry } from '../../src/sim/bot';
import { flags } from './node';

const f = flags();
const enc = (f.enc ?? 'boss') as EncounterId;
const bot = BOTS[f.bot ?? 'sensible'];
const level = Number(f.level ?? (enc === 'boss' ? 4 : 1));
const cores = (f.cores ?? (enc === 'boss' ? 'wind,frost,mend' : 'fire,wind,mend')).split(',') as CoreId[];
const seed = Number(f.seed ?? 1);
const raw = f.events === 'true';

const name = (s: BattleState, id: string): string => (id === 'hero' ? 'Neri' : (s.foes.find((x) => x.id === id)?.name ?? id));

function line(s: BattleState): string {
  return turnLine(s, 6)
    .map((e) => `${e.id === 'hero' ? 'N' : name(s, e.id).replace('The ', '').slice(0, 5)}${e.marker ? `[${e.marker}${e.count ? e.count : ''}]` : e.count ? `[${e.count}]` : ''}`)
    .join(' > ');
}

function say(s: BattleState, e: BattleEvent): string | null {
  switch (e.type) {
    case 'turn':
      return `\n#${e.turn} ${name(s, e.actor)}   hp ${s.hero.hp}/${s.hero.maxHp} flow ${s.hero.flow} surge ${s.hero.surge} | ${s.foes.filter((x) => !x.ko).map((x) => `${x.name} ${x.hp}/${x.maxHp} p${x.poise}${x.broken ? ' broken' : ''}${x.intent ? ` ->${x.intent.name}${x.intent.windup ? ' (winding up)' : ''}` : ''}${x.overload ? ` overload in ${x.overload}` : ''}`).join(', ')}`;
    case 'act':
      return `  ${name(s, e.actor)}: ${e.name}${e.targets.length && e.targets[0] !== 'hero' ? ' -> ' + e.targets.map((t) => name(s, t)).join(', ') : ''}`;
    case 'damage':
      return `    ${e.tick ? 'burn ' : ''}${name(s, e.target)} -${e.amount} (${e.hp}/${e.maxHp})${e.weak ? ' WEAK' : ''}${e.crit ? ' PERFECT' : ''}${e.broken ? ' (broken)' : ''}${e.armour ? ' (armour)' : ''}${e.guarded ? ' (guarded)' : ''}${e.parry ? ` (${e.parry} parry)` : ''}`;
    case 'break':
      return `    BREAK ${name(s, e.target)}`;
    case 'reveal':
      return `    weakness found: ${e.element}`;
    case 'phase':
      return `  == Phase ${e.phase}: ${e.name}. ${e.line}`;
    case 'summon':
      return `    ${e.foe.name} answers the call`;
    case 'overload':
      return `    overload ${e.op}${e.count ? ' ' + e.count : ''}`;
    case 'ko':
      return `    ${name(s, e.target)} is down`;
    case 'heal':
      return `    heals ${e.amount} (${e.hp}/${e.maxHp})`;
    case 'levelup':
      return `  LEVEL ${e.level}`;
    case 'end':
      return `\n== ${e.result === 'victory' ? 'Victory' : 'Defeat'} ==`;
    case 'hint':
      return `  (hint: ${e.text})`;
    default:
      return null;
  }
}

const known = { trooper: 'fire', drone: 'wind' } as const;
const hero = { level, xp: HERO.growth[level - 1].xp, hp: growthAt(level).hp, surge: Number(f.surge ?? 0), items: { tonic: 2 }, cores, known: f.fresh ? {} : known };
let r = createBattle({ encounter: enc, hero, seed });
const botRng = new Rng(seed + 7);
let s = r.state;
const print = (evs: BattleEvent[]): void => {
  for (const e of evs) {
    const t = raw ? JSON.stringify(e) : say(s, e);
    if (t) console.log(t);
  }
};
print(r.events);
console.log('  line: ' + line(s));
for (let i = 0; i < 400; i++) {
  const step = next(s);
  if (step.kind === 'ended') break;
  if (step.kind === 'hero_turn') {
    const m = botCommand(bot, s, botRng);
    r = commit(s, m.cmd, m.grades);
  } else r = resolveFoe(s, botParry(bot, step, botRng));
  s = r.state;
  print(r.events);
  if (!s.result) console.log('  line: ' + line(s));
}
console.log(JSON.stringify(s.stats));
