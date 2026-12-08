import { openTake } from './rig.mjs';
import { BASE, makeSave, boot, free, fieldState, clickWalk, fight, human } from './play.mjs';

const which = process.argv[2];
const dry = process.argv.includes('--dry');
const sheet = dry ? 30 : 0;

const DPR = Number(process.env.DPR ?? 2);
const FRAC = Number(process.env.FRAC ?? 0.2);

async function walk(take, goal, H, near = 1.2, max = 40) {
  for (let i = 0; i < max; i++) {
    const s = await fieldState(take);
    if (s.mode !== 'field' || !s.hero) return false;
    const d = Math.hypot(s.hero[0] - goal[0], s.hero[2] - goal[2]);
    if (d < near && Math.abs(s.hero[1] - goal[1]) < 1.5) return true;
    if (i === 0 || !s.moving) {
      const clicked = await clickWalk(take, goal, 0);
      take.mark(`walk ${clicked ? 'click' : 'far'} hero ${s.hero.map((n) => n.toFixed(1))} goal ${goal.map((n) => n.toFixed(1))}`);
    }
    await take.secs(0.25);
  }
  return false;
}

async function chase(take, id, H) {
  for (let i = 0; i < 60; i++) {
    const s = await fieldState(take);
    if (s.mode !== 'field' || s.scene === 'battle') return;
    const r = s.roamers && s.roamers.find((x) => x.id === id);
    if (!r) return;
    const clicked = await clickWalk(take, r.p, 0);
    take.mark(`chase ${clicked ? 'click' : 'far'} hero ${s.hero.map((n) => n.toFixed(1))} goal ${r.p.map((n) => n.toFixed(1))}`);
    await take.secs(H(0.9, 1.3));
  }
}

const lowest = (st) => st.foes.filter((f) => f.bar > 0.001).sort((a, b) => a.bar - b.bar)[0];

async function victoryOut(take, H) {
  await take.secs(H(2.6, 3.0));
  await take.press('Enter', 4);
  await take.secs(0.4);
  const st = await take.eval(() => document.querySelector('.bt-end') !== null);
  if (st) await take.press('Enter', 4);
  await free(take, 30);
}

const SCENES = {
  async a() {
    const H = human(11);
    const take = await openTake({ name: 'a', url: BASE + '?stage=reactor&nointro&seed=21', save: makeSave({ hp: 110 }), audioSeconds: 260, dry, sheet, dpr: DPR, heroFrac: FRAC });
    await boot(take);
    console.log(JSON.stringify(await fieldState(take)));
    await take.rec(true);
    await take.secs(0.7);
    await chase(take, 'patrol_1', H);
    take.mark('battle starts');
    const result = await fight(take, (st) => {
      const t = lowest(st);
      if (st.surge) return { cmd: 'surge' };
      if (st.flow >= 2) return { cmd: 'art', art: 'blaze', target: (st.foes.filter((f) => f.bar > 0.001).sort((a, b) => b.bar - a.bar)[0] ?? t).name };
      return { cmd: 'strike', target: t.name };
    }, { human: H });
    if (result === 'victory') await victoryOut(take, H);
    await take.secs(1.5);
    await take.finish();
  },
  async b() {
    const H = human(23);
    const save = makeSave({ level: 4, xp: 150, hp: 164, cores: ['fire', 'wind'], beaten: ['patrol_1', 'patrol_2', 'patrol_3'], opened: ['cache_1', 'cache_2'], pos: [3.2, 3.6, -14.8], yaw: 1.2, tonic: 2, playSeconds: 600 });
    const take = await openTake({ name: 'b', url: BASE + '?stage=reactor&nointro&seed=34', save, audioSeconds: 400, dry, sheet, dpr: DPR, heroFrac: FRAC });
    await boot(take);
    console.log(JSON.stringify(await fieldState(take)));
    await take.rec(true);
    await take.secs(0.6);
    await walk(take, [5.2, 6.0, -20.4], H, 1.6);
    take.mark('crate');
    await take.eval(() => window.__game.use('cache_3'));
    for (let i = 0; i < 600; i++) {
      const s = await fieldState(take);
      if (s.modals.length) break;
      await take.step(1);
    }
    take.mark('card up');
    await take.secs(H(1.5, 1.8));
    await take.press('Enter', 4);
    await free(take, 20);
    await take.secs(0.3);
    take.mark('to patrol 4');
    await chase(take, 'patrol_4', H);
    take.mark('battle starts');
    let shattered = 0;
    const result = await fight(take, (st) => {
      const alive = st.foes.filter((f) => f.bar > 0.001);
      const drones = alive.filter((f) => f.name.startsWith('Drone')).sort((a, b) => a.bar - b.bar);
      const crawler = alive.find((f) => f.name.startsWith('Crawler'));
      if (st.surge) return { cmd: 'surge' };
      if (st.flow >= 3 && crawler && (!drones.length || shattered === 0)) {
        shattered++;
        return { cmd: 'art', art: 'shatter', target: crawler.name };
      }
      if (st.flow >= 2 && drones.length) return { cmd: 'art', art: 'gale' };
      return { cmd: 'strike', target: (drones[0] ?? crawler ?? alive[0]).name };
    }, { human: H });
    if (result === 'victory') await victoryOut(take, H);
    await take.secs(1.5);
    await take.finish();
  },
  async e() {
    const H = human(41);
    const save = makeSave({ level: 4, xp: 150, hp: 164, cores: ['fire', 'wind'], beaten: ['patrol_1', 'patrol_2', 'patrol_3'], opened: ['cache_1', 'cache_2'], tonic: 2, playSeconds: 600 });
    const take = await openTake({ name: 'e', url: BASE + '?stage=reactor&nointro&seed=21', save, audioSeconds: 260, dry, sheet, dpr: DPR, heroFrac: FRAC });
    await boot(take);
    console.log(JSON.stringify(await fieldState(take)));
    await take.rec(true);
    await take.secs(0.7);
    for (const goal of [[8.6, 2.4, -5.5], [15.0, 2.4, -4.2], [11.2, 3.6, -15.3], [3.2, 3.6, -14.8]]) {
      take.mark(`leg ${goal.join(' ')}`);
      await walk(take, goal, H, 1.4, 80);
    }
    await take.secs(1.0);
    await take.finish();
  },
  async b2() {
    const H = human(23);
    const save = makeSave({ level: 4, xp: 150, hp: 164, cores: ['volt', 'fire'], owned: ['fire', 'wind', 'volt'], beaten: ['patrol_1', 'patrol_2', 'patrol_3'], opened: ['cache_1', 'cache_2'], pos: [3.2, 3.6, -14.8], yaw: 1.2, tonic: 2, playSeconds: 600 });
    const take = await openTake({ name: 'b2', url: BASE + '?stage=reactor&nointro&seed=34', save, audioSeconds: 400, dry, sheet, dpr: DPR, heroFrac: FRAC });
    await boot(take);
    console.log(JSON.stringify(await fieldState(take)));
    await take.rec(true);
    await take.secs(0.6);
    await walk(take, [5.2, 6.0, -20.4], H, 1.6);
    take.mark('crate');
    await take.eval(() => window.__game.use('cache_3'));
    for (let i = 0; i < 600; i++) {
      const s = await fieldState(take);
      if (s.modals.length) break;
      await take.step(1);
    }
    take.mark('card up');
    await take.secs(H(1.5, 1.8));
    await take.press('Enter', 4);
    await free(take, 20);
    await take.secs(0.3);
    take.mark('to patrol 4');
    await chase(take, 'patrol_4', H);
    take.mark('battle starts');
    let shattered = 0;
    const result = await fight(take, (st) => {
      const alive = st.foes.filter((f) => f.bar > 0.001);
      const drones = alive.filter((f) => f.name.startsWith('Drone')).sort((a, b) => b.bar - a.bar);
      const crawler = alive.find((f) => f.name.startsWith('Crawler'));
      if (st.surge) return { cmd: 'surge' };
      if (st.flow >= 3 && drones.length) return { cmd: 'art', art: 'arc', target: drones[0].name };
      if (st.flow >= 3 && crawler && shattered === 0) {
        shattered++;
        return { cmd: 'art', art: 'shatter', target: crawler.name };
      }
      return { cmd: 'strike', target: (drones[drones.length - 1] ?? crawler ?? alive[0]).name };
    }, { human: H });
    if (result === 'victory') await victoryOut(take, H);
    await take.secs(1.5);
    await take.finish();
  },
  async c() {
    const H = human(37);
    const save = makeSave({ level: 5, xp: 250, hp: 182, surge: 70, cores: ['volt', 'frost', 'wind'], owned: ['fire', 'wind', 'frost', 'mend', 'volt'], beaten: ['patrol_1', 'patrol_2', 'patrol_3', 'patrol_4'], opened: ['cache_1', 'cache_2', 'cache_3'], pos: [15.2, 6.0, -20.3], yaw: 1.5, tonic: 3, playSeconds: 900 });
    const take = await openTake({ name: 'c', url: BASE + '?stage=reactor&nointro&seed=55', save, audioSeconds: 560, dry, sheet, dpr: DPR, heroFrac: FRAC });
    await boot(take);
    console.log(JSON.stringify(await fieldState(take)));
    await take.rec(true);
    await take.secs(0.6);
    for (let i = 0; i < 30; i++) {
      const s = await fieldState(take);
      if (s.modals.length || s.scene === 'gate') break;
      if (i % 2 === 0) await clickWalk(take, [22.6, 7.8, -20.4], 0);
      await take.secs(0.5);
    }
    take.mark('gate asked');
    for (let i = 0; i < 300; i++) {
      const s = await fieldState(take);
      if (s.modals.length) break;
      await take.step(1);
    }
    await take.secs(H(1.2, 1.5));
    await take.press('Enter', 4);
    take.mark('go on');
    await take.until(() => window.__game.state().mode === 'battle', null, 40);
    take.mark('battle starts');
    let tonics = 3;
    let arcs = 0;
    const result = await fight(take, (st) => {
      const alive = st.foes.filter((f) => f.bar > 0.001);
      const boss = alive.find((f) => f.name.includes('Warden')) ?? alive[0];
      const drones = alive.filter((f) => f.name.startsWith('Drone')).sort((a, b) => a.bar - b.bar);
      if (st.hp / st.hpMax < 0.38 && tonics > 0) {
        tonics--;
        return { cmd: 'item' };
      }
      if (st.surge && boss.bar <= 0.25) return { cmd: 'surge' };
      if (st.flow >= 3 && (arcs === 0 || boss.bar <= 0.5 || /wind|charg|channel/.test(boss.intent))) {
        arcs++;
        return { cmd: 'art', art: 'arc', target: boss.name };
      }
      if (st.flow >= 3 && boss.bar > 0.5) return { cmd: 'art', art: 'shatter', target: boss.name };
      if (st.flow >= 2 && drones.length >= 2) return { cmd: 'art', art: 'gale' };
      return { cmd: 'strike', target: boss.name };
    }, { human: H, max: 600 });
    if (result === 'victory') await victoryOut(take, H);
    await take.secs(2.5);
    await take.finish();
  },
  async t() {
    const take = await openTake({ name: 't', url: BASE + '?stage=reactor&seed=5', audioSeconds: 60, dry, sheet, dpr: DPR });
    await take.until(() => window.__game && window.__game.ready && window.__game.state().mode === 'title', null, 120, true);
    await take.css('.title-choices { visibility: hidden !important; } .title-name .sub { display: none !important; } .keys { display: none !important; }');
    await take.idle(2500);
    await take.rec(true);
    await take.secs(6);
    await take.finish();
  },
};

if (!SCENES[which]) throw new Error('scene? ' + Object.keys(SCENES).join(' '));
await SCENES[which]();
