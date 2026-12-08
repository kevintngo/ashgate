const PARTS = (process.env.FLOW_PARTS || 'main').split(',');
const SKIP_ENC4 = !!process.env.FLOW_SKIP_ENC4;

export default async function flow(api) {
  const S = (js) => api.game(`(()=>{const s=__game.state();${js}})()`);
  const check = (ok, what) => {
    if (!ok) throw new Error(`check failed: ${what}`);
    api.log(`  ok: ${what}`);
  };
  const FREE = "(()=>{const s=__game.state();const f=s.field;return s.mode==='field'&&f&&!f.busy&&s.modals.length===0&&!s.wipe})()";
  const FREE_OR_CARD = `(${FREE}||__game.state().modals.includes('card'))`;
  const until = async (what, js, ms = 30000) => {
    try {
      return await api.until(js, ms);
    } catch (e) {
      if (/Timeout \d+ms exceeded/.test(String(e?.message))) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`);
      throw new Error(`stopped while waiting for ${what}: ${String(e?.message).split('\n')[0]}`);
    }
  };
  const settle = (ms = 60000) => until('the field to be free', FREE, ms);
  const settleOrCard = async (ms = 30000) => {
    await until('the field to be free or a prize card', FREE_OR_CARD, ms);
    return !!(await api.game("__game.state().modals.includes('card')"));
  };
  const modal = (kind, ms = 30000) => api.until(`__game.state().modals.includes('${kind}')`, ms);
  const run = () => S('return s.run');
  const markerShown = (id) => api.game(`(()=>{const e=document.querySelector('.marker[data-id="${id}"]');return !!e&&!e.classList.contains('hidden')})()`);

  async function use(id) {
    await api.game('__game.roamer(false)');
    if (await markerShown(id)) await api.click(`.marker[data-id="${id}"]`);
    else check(await api.game(`__game.use('${id}')`), `walk to ${id}`);
    await api.until(`(()=>{const s=__game.state();return s.modals.length>0||(s.field&&s.field.scene!==null)})()`, 40000);
    await api.game('__game.roamer(true)');
  }
  async function closeText() {
    for (let i = 0; i < 10 && (await api.game("__game.state().modals.includes('text')")); i++) {
      await api.tap(api.size.w / 2, api.size.h * 0.4);
      await api.wait(450);
    }
    await settle();
  }

  async function fight(id, shots = null) {
    await api.game('__game.autoplay(true)');
    check(await api.game(`__game.engage('${id}')`), `engage ${id}`);
    await until(`the ${id} battle to start`, "__game.state().mode==='battle'", 30000);
    if (shots) {
      await api.until("(()=>{const s=__game.state();return s.mode==='battle'&&!s.wipe})()", 40000);
      await api.wait(4500);
      await api.shot(shots.mid);
      await api.until("!!document.querySelector('.bt-end.victory')||__game.state().mode!=='battle'", 300000);
      if (await api.game("!!document.querySelector('.bt-end.victory')")) {
        await api.wait(500);
        await api.shot(shots.won);
      }
    }
    await until(`the field after the ${id} battle`, "__game.state().mode==='field'", 300000);
    await settleOrCard();
    const r = await run();
    check(r.beaten.includes(id) || id === 'boss', `${id} beaten and gone (${r.beaten.join(', ')})`);
  }

  async function crate(id, shot, rotate = false) {
    await use(id);
    await modal('card');
    await api.wait(700);
    await api.shot(shot);
    if (rotate) await turn(shot, "__game.state().modals.includes('card')");
    await api.button('Continue');
    await settle();
    check((await run()).opened.includes(id), `${id} opened`);
  }

  async function carry(want) {
    const card = (id) => `.core-card:has(.cc-name:text-is("${id[0].toUpperCase()}${id.slice(1)} Core"))`;
    await api.button('Menu');
    await modal('menu');
    await api.wait(300);
    for (const id of (await run()).sockets.filter((c) => !want.includes(c))) {
      await api.click(card(id));
      await api.wait(200);
    }
    for (const id of want) {
      if ((await run()).sockets.includes(id)) continue;
      await api.click(card(id));
      await api.wait(200);
    }
    const s = (await run()).sockets;
    check(s.length === want.length && want.every((c) => s.includes(c)), `she carries ${s.join(', ')} to the Warden`);
    await api.press('Escape');
    await settle();
  }

  async function turn(name, keeps) {
    const { w, h } = api.size;
    await api.resize(h, w);
    await api.wait(900);
    await api.shot(`${name}_rotated`);
    check(await api.game(keeps), `${name} survives rotation`);
    await api.resize(w, h);
    await api.wait(900);
    check(await api.game(keeps), `${name} survives rotating back`);
  }

  const phone = Math.min(api.size.w, api.size.h) < 500;

  if (PARTS.includes('main')) {
    await api.game('__game.wipeSave()');
    await api.reload();
    await api.until("__game.state().mode==='title'");
    await api.wait(900);
    await api.shot('01_title_new');
    check(JSON.stringify(await S('return s.title')) === '["New game"]', 'no save: only New game');
    await api.button('New game');
    await api.until('__game.state().field&&__game.state().field.openingLine===0', 30000);
    await api.wait(1500);
    await api.shot('02_opening_1');
    if (phone) await turn('02_opening_1', '__game.state().field.openingLine===0&&__game.state().modals.includes("opening")');
    await api.tap(api.size.w / 2, api.size.h / 2);
    await api.until('__game.state().field.openingLine===1');
    await api.wait(1300);
    await api.shot('03_opening_2');
    await api.tap(api.size.w / 2, api.size.h / 2);
    await api.until('__game.state().field.openingLine===2');
    await api.wait(1300);
    await api.shot('04_opening_3');
    await api.tap(api.size.w / 2, api.size.h / 2);
    await settle();
    await api.wait(1200);
    await api.shot('05_field_start');
    check(!!(await api.game('__game.state().saved')), 'the new game is saved');

    await api.game('__game.roamer(false)');
    await api.game("__game.moveTo('sign_1')");
    {
      let worst = 0;
      let running = 0;
      let shot = false;
      for (let i = 0; i < 120; i++) {
        await api.wait(100);
        const { h, pr } = await api.game('(()=>{const h=__game.state().field.hero;return {h,pr:__game.project(h.p,0.9)}})()');
        if (!h.moving) break;
        if (h.clip !== 'run') continue;
        running++;
        const fx = pr.x / api.size.w;
        const fy = pr.y / api.size.h;
        if (running > 5) worst = Math.max(worst, Math.abs(fx - 0.5), Math.abs(fy - 0.5));
        if (!shot && running === 14) {
          await api.shot('05b_running');
          api.log(`  running shot: she is at ${fx.toFixed(2)}, ${fy.toFixed(2)} of the view`);
          shot = true;
        }
      }
      check(shot, 'a mid-run shot');
      check(worst <= 0.2, `while running she stays in the middle 40% (worst ${worst.toFixed(3)} from centre)`);
    }
    await api.until(`(()=>{const e=document.querySelector('.marker[data-id="sign_1"]');return e&&!e.classList.contains('hidden')})()`, 30000);
    await api.wait(500);
    await api.shot('06_notice_marker');
    await use('sign_1');
    await modal('text');
    await api.wait(400);
    await api.tap(api.size.w / 2, api.size.h * 0.4);
    await api.wait(500);
    await api.shot('07_notice_text');
    await closeText();

    await fight('patrol_1', { mid: '08_battle_enc1', won: '09_battle_won' });
    await api.wait(800);
    await api.shot('10_field_after_battle');
    await crate('cache_1', '11_crate_wind', phone);

    await fight('patrol_2');
    await crate('cache_2', '12_crate_mend');
    await use('sign_2');
    await modal('text');
    await closeText();
    const hpBefore = (await run()).hp;
    await use('font');
    await api.until("[...document.querySelectorAll('#ui *')].some(e=>e.childElementCount===0&&/Patched up/.test(e.textContent))", 30000);
    await api.wait(350);
    await api.shot('13_first_aid');
    await settle();
    const after = await run();
    check(after.hp >= hpBefore && !!(await api.game('__game.state().saved')), `first aid: health ${hpBefore} -> ${after.hp}`);

    await fight('patrol_3');
    await crate('cache_3', '14_crate_frost');
    const r3 = await run();
    check(r3.owned.length === 4 && r3.owned.includes('frost') && r3.sockets.length === 3, `four Cores owned (${r3.owned.join(', ')}), three socketed (${r3.sockets.join(', ')})`);

    await api.button('Menu');
    await modal('menu');
    await api.wait(500);
    await api.shot('15_menu_cores');
    if (phone) await turn('15_menu_cores', "__game.state().field.menu==='cores'");
    await api.click('.core-card.on');
    await api.wait(300);
    check((await run()).sockets.length === 2, 'a Core comes out of its socket');
    await api.shot('16_menu_cores_two');
    await api.click('.core-card:not(.on)');
    await api.wait(300);
    check((await run()).sockets.length === 3, 'and goes back in');
    await api.click('.core-card.on');
    await api.wait(200);
    await api.click('.core-card.on');
    await api.wait(200);
    await api.click('.core-card.on');
    await api.wait(200);
    check((await run()).sockets.length === 0, 'all three out');
    for (let i = 0; i < 3; i++) {
      await api.click('.core-card:not(.on)');
      await api.wait(200);
    }
    check((await run()).sockets.length === 3, 'all three in');
    await api.role('tab', 'Status');
    await api.wait(400);
    await api.shot('17_menu_status');
    await api.role('tab', 'Settings');
    await api.wait(400);
    await api.shot('18_menu_settings');
    await api.press('Digit1');
    await api.wait(200);
    check((await S('return s.field.menu')) === 'cores', 'key 1 shows Cores');
    await api.press('Escape');
    await settle();
    check((await S('return s.field.menu')) === null, 'Escape closes the menu');

    await api.game('__game.roamer(false)');
    await api.game("__game.moveTo('sign_2')");
    await api.wait(1500);
    await api.game('__game.teleport(__game.state().field.hero.p)');
    await api.wait(300);
    const before = await S('return {run:s.run, p:s.field.hero.p}');
    await api.reload();
    await api.until("__game.state().mode==='title'");
    await api.wait(900);
    check(JSON.stringify(await S('return s.title')) === '["Continue","New game"]', 'with a save: Continue and New game');
    await api.shot('19_title_continue');
    await api.button('New game');
    await modal('confirm');
    await api.wait(500);
    await api.shot('20_title_confirm');
    await api.button('Keep my save');
    await api.until("__game.state().modals.length===0&&__game.state().mode==='title'");
    await api.button('Continue');
    await settle();
    await api.wait(800);
    await api.shot('21_continued');
    const now = await S('return {run:s.run, p:s.field.hero.p}');
    const d = Math.hypot(now.p[0] - before.p[0], now.p[2] - before.p[2]);
    check(d < 0.05, `position restored (${d.toFixed(3)} m off)`);
    for (const k of ['opened', 'beaten', 'owned', 'sockets', 'level', 'tonic', 'xp', 'hp']) check(JSON.stringify(now.run[k]) === JSON.stringify(before.run[k]), `${k} restored: ${JSON.stringify(now.run[k])}`);
    check((await S('return s.field.roamers.map(r=>r.id).join()')) === 'patrol_4', 'only group 4 is left on the field');

    if (!SKIP_ENC4) {
      await fight('patrol_4');
      await until('the Volt Core card', "__game.state().modals.includes('card')", 30000);
      const title = await api.game("document.querySelector('.dlg-title')?.textContent");
      check(title === 'Volt Core', `the reward card: ${title}`);
      check(!(await S('return s.wipe')), 'the card shows after the slash-wipe has cleared');
      await api.wait(700);
      await api.shot('22a_reward_volt');
      await api.button('Continue');
      await settle();
      const rv = await run();
      check(rv.owned.includes('volt') && rv.savedOwned.includes('volt') && rv.cardsDue.length === 0, `the Volt Core is hers and saved (${rv.owned.join(', ')}; sockets ${rv.sockets.join(', ')})`);
      await api.button('Menu');
      await modal('menu');
      await api.wait(500);
      check(await api.game("[...document.querySelectorAll('.core-card .cc-name')].some(e=>e.textContent==='Volt Core')"), 'the Volt Core is in the menu');
      const lead = await api.game("document.querySelector('.m-lead')?.textContent");
      check(/She has 5 Cores and the glaive has 3 sockets/.test(lead), `the menu counts from the data: "${lead}"`);
      await api.shot('22b_menu_five_cores');
      const fit = await api.game(`(()=>{
        const b=document.querySelector('.m-body');const cards=[...document.querySelectorAll('.core-card')];
        b.scrollTop=b.scrollHeight;
        const br=b.getBoundingClientRect();const last=cards[cards.length-1].getBoundingClientRect();
        const wide=cards.every(c=>{const r=c.getBoundingClientRect();return r.left>=br.left-0.5&&r.right<=br.right+0.5;});
        const text=[...document.querySelectorAll('.core-card .cc-desc,.core-card .cc-name')].every(e=>e.scrollWidth<=e.clientWidth+1);
        return {cards:cards.length, noSideScroll:b.scrollWidth<=b.clientWidth+1, wide, text, lastIn:last.bottom<=br.bottom+0.5&&last.top>=br.top-0.5};
      })()`);
      check(fit.cards === 5 && fit.noSideScroll && fit.wide && fit.text && fit.lastIn, `five Core cards, none clipped (${JSON.stringify(fit)})`);
      await api.wait(300);
      await api.shot('22c_menu_five_cores_end');
      await api.press('Escape');
      await settle();
      await api.reload();
      await api.until("__game.state().mode==='title'");
      await api.button('Continue');
      await settleOrCard();
      await api.wait(2500);
      const again = await S('return {modals:s.modals, run:s.run}');
      check(!again.modals.includes('card') && again.run.owned.includes('volt') && again.run.cardsDue.length === 0, 'after Continue the Volt Core is kept and its card does not show again');
    } else {
      await api.game('__game.roamer(false)');
      check(!(await run()).owned.includes('volt'), 'enc_4 skipped: no Volt Core');
    }
    await carry(SKIP_ENC4 ? ['wind', 'frost', 'mend'] : ['wind', 'mend', 'volt']);

    await api.game("__game.moveTo('boss_stand')");
    await modal('gate', 30000);
    await api.wait(700);
    await api.shot('22_gate_prompt');
    await api.button('Not yet');
    await settle();
    check(!(await S('return s.run.beaten.includes("boss")')), 'Not yet: the Warden waits');
    await api.game("__game.moveTo('boss_stand')");
    await modal('gate', 30000);
    await api.wait(400);
    await api.game('__game.autoplay(false)');
    await api.button('Go on');
    await api.until("__game.state().field&&__game.state().field.scene==='wake'", 15000);
    await api.until("(()=>{const b=__game.state().field.boss;return b&&b.clip==='wake'})()", 20000);
    await api.wait(1500);
    await api.shot('23_warden_wakes');
    await until('the boss battle to start', "__game.state().mode==='battle'", 30000);
    await api.until("(()=>{const s=__game.state();return s.mode==='battle'&&!s.wipe})()", 40000);
    try {
      await api.until("[...document.querySelectorAll('button')].some(b=>/Strike/.test(b.textContent)&&!b.disabled&&b.getAttribute('aria-disabled')!=='true')", 60000);
    } catch {
      api.log('  (no turn of hers seen; shooting anyway)');
    }
    await api.wait(900);
    await api.shot('24_battle_boss');
    await api.game('__game.autoplay(true)');
    await api.until("!!document.querySelector('.bt-end')||__game.state().mode!=='battle'", 600000);
    if (await api.game("!!document.querySelector('.bt-end.victory')")) {
      await api.wait(500);
      await api.shot('25_boss_won');
    }
    await until('the field after the boss battle', "__game.state().mode==='field'", 120000);
    await settle(30000);
    check((await S('return s.run.beaten.includes("boss")&&s.field.boss===null')), 'the Warden is gone');

    await api.game("__game.moveTo('lever')");
    await api.until(`(()=>{const e=document.querySelector('.marker[data-id="lever"]');return e&&!e.classList.contains('hidden')})()`, 20000);
    await api.wait(1500);
    await api.shot('26_lever');
    await use('lever');
    await api.until("__game.state().field&&__game.state().field.scene==='ending'", 30000);
    await api.until('__game.state().dawn>0.45', 30000);
    await api.shot('27_ending_dawn_half');
    await api.until('__game.state().dawn>0.999', 30000);
    await api.wait(400);
    await api.shot('28_ending_dawn');
    await modal('closing', 20000);
    await api.wait(1800);
    await api.shot('29_closing_line');
    await api.tap(api.size.w / 2, api.size.h / 2);
    await modal('results', 20000);
    await api.wait(900);
    await api.shot('30_results');
    check((await S('return s.run.finished')) === true, 'the journey is marked finished');
    await api.button('Back to title');
    await api.until("__game.state().mode==='title'", 20000);
    await api.wait(1200);
    await api.shot('31_title_finished');
    await api.button('Continue');
    await settle();
    await api.wait(1500);
    await api.shot('32_continue_dawn');
    const fin = await S('return {dawn:s.dawn, roamers:s.field.roamers.length, boss:s.field.boss, hp:s.field.hero.p, lever:s.field.usables.find(u=>u.id==="lever")}');
    check(fin.dawn > 0.99 && fin.roamers === 0 && fin.boss === null && !fin.lever.usable, `after the end: dawn ${fin.dawn}, no foes, lever spent`);
    const totals = await S('return s.run.totals');
    api.log(`  totals: ${JSON.stringify(totals)}`);
  }

  if (PARTS.includes('defeat')) {
    await api.game('__game.wipeSave()');
    await api.reload();
    await api.until("__game.state().mode==='title'");
    await api.button('New game');
    await api.until('__game.state().field&&__game.state().field.openingLine===0', 30000);
    for (let i = 0; i < 3; i++) {
      await api.wait(500);
      await api.tap(api.size.w / 2, api.size.h / 2);
    }
    await settle();
    const saved = await S('return {run:s.run, p:s.field.hero.p}');
    await api.game('__game.setHp(1)');
    await api.game('__game.setTonics(0)');
    await api.game('__game.autoplay(true)');
    check(await api.game("__game.engage('patrol_1')"), 'engage patrol_1 with 1 health and no Tonic');
    await api.until("__game.state().mode==='battle'", 30000);
    await api.until("!!document.querySelector('.bt-end')", 300000, 30);
    await api.game('__game.autoplay(false)');
    check(await api.game("!!document.querySelector('.bt-end.defeat')"), 'the defeat panel');
    await api.wait(700);
    await api.shot('40_defeat');
    await api.button('Try again');
    await api.until("!document.querySelector('.bt-end')", 10000);
    await api.wait(1500);
    check((await S('return s.mode')) === 'battle', 'Try again: the battle starts over');
    await api.shot('41_try_again');
    await api.game('__game.autoplay(true)');
    await api.until("__game.state().mode==='field'", 300000);
    await settle(30000);
    const back = await S('return {run:s.run, p:s.field.hero.p}');
    check(back.run.hp === saved.run.hp && back.run.tonic === saved.run.tonic && back.run.beaten.length === 0, `Give up: back to the last save (health ${back.run.hp}, Tonics ${back.run.tonic})`);
    check(Math.hypot(back.p[0] - saved.p[0], back.p[2] - saved.p[2]) < 0.05, 'Give up: where she was saved');
    check(back.run.totals.battles >= 1, `totals kept (${back.run.totals.battles} battles)`);
    await api.wait(600);
    await api.shot('42_after_give_up');
    await api.button('Menu');
    await modal('menu');
    await api.role('tab', 'Settings');
    await api.button('Back to title');
    await api.until("__game.state().mode==='title'", 20000);
    check(JSON.stringify(await S('return s.title')) === '["Continue","New game"]', 'Back to title: Continue offered');
    await api.button('Continue');
    await settle();
    await api.game("Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))");
    await api.wait(400);
    await api.game("Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'))");
    await api.wait(600);
    check(await api.game(FREE), 'hidden and back: the field is still free');
    await api.game('__game.setHp(1)');
    await api.game('__game.setTonics(0)');
    await api.game('__game.autoplay(true)');
    check(await api.game("__game.engage('patrol_4')"), 'engage patrol_4 with 1 health and no Tonic');
    await until('the patrol_4 battle to start', "__game.state().mode==='battle'", 30000);
    await until('the field after the lost patrol_4 battle', "__game.state().mode==='field'", 300000);
    await settleOrCard();
    await api.wait(2500);
    const lost = await S('return {modals:s.modals, run:s.run}');
    check(!lost.modals.includes('card') && !lost.run.owned.includes('volt') && !lost.run.savedOwned.includes('volt') && lost.run.cardsDue.length === 0, `a defeat at enc_4 gives no Core (${lost.run.owned.join(', ')})`);
    await api.game('__game.autoplay(false)');
  }
}
