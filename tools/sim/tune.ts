import { Rng } from '../../src/core/rng';
import { ARTS, FOES, MOVES } from '../../src/data/defs';
import type { HeroSnapshot } from '../../src/sim';
import { BOTS } from '../../src/sim/bot';
import { flags } from './node';
import { BEST_TRIO, playBattle, playRun } from './run';

const f = flags();
const RUNS = Number(f.runs ?? 200);
const boss = FOES.warden;
const p2 = boss.phases![1];

function snaps(enc4: boolean): HeroSnapshot[] {
  const out: HeroSnapshot[] = [];
  for (let i = 0; i < RUNS; i++) {
    const r = playRun(BOTS.sensible, 100003 + i, { enc4, trio: BEST_TRIO });
    if (r.atBoss) out.push(r.atBoss);
  }
  return out;
}

function rate(name: string, ss: HeroSnapshot[]): { win: number; hp: number; turns: number } {
  const rng = new Rng(`tune:${name}`);
  let win = 0;
  let hp = 0;
  let turns = 0;
  for (const s of ss) {
    const o = playBattle('boss', s, BOTS[name], rng.int(2 ** 31), 'none', rng.fork());
    if (o.result === 'victory') {
      win++;
      hp += o.hpLeft;
    }
    turns += o.heroTurns;
  }
  return { win: win / ss.length, hp: win ? hp / win : 0, turns: turns / ss.length };
}

const grid = {
  hp: (f.hp ?? '380').split(',').map(Number),
  overload: (f.overload ?? '34,38,44').split(',').map(Number),
  poise2: (f.poise2 ?? '4,5').split(',').map(Number),
  rest: (f.rest ?? '2').split(',').map(Number),
  poise1: (f.poise1 ?? String(boss.phases![0].poise)).split(',').map(Number),
  frost: (f.frost ?? String(ARTS.shatter.power)).split(',').map(Number),
};
const p1 = boss.phases![0];
const s4 = snaps(false);
const s5 = snaps(true);
const pc = (x: number): string => `${Math.round(100 * x)}%`.padStart(4);
for (const hp of grid.hp)
  for (const d of grid.overload)
    for (const p of grid.poise2)
    for (const rl of grid.rest)
    for (const q1 of grid.poise1)
    for (const sp of grid.frost) {
      p1.poise = q1;
      boss.poise = q1;
      ARTS.shatter.power = sp;
      boss.hp = hp;
      MOVES.overload.power = d;
      p2.poise = p;
      p2.overload!.restLand = rl;
      const a = rate('sensible', s4);
      const b = rate('sensible-nooverload', s4);
      const c = rate('skilled', s4);
      const e = rate('sensible', s5);
      const noFrost = rate('sensible', s4.map((x) => ({ ...x, cores: ['fire', 'wind', 'mend'] })));
      console.log(
        `hp ${hp} overload ${d}x3 poise ${q1}/${p} rest ${rl} frost ${sp} | L4 sensible ${pc(a.win)} hp ${pc(a.hp)} t ${a.turns.toFixed(1)} | nooverload ${pc(b.win)} | skilled ${pc(c.win)} hp ${pc(c.hp)} t ${c.turns.toFixed(1)} | L5 sensible ${pc(e.win)} hp ${pc(e.hp)} t ${e.turns.toFixed(1)} | L4 fire+wind+mend ${pc(noFrost.win)} t ${noFrost.turns.toFixed(1)}`,
      );
    }
