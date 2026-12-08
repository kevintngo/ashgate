#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
const { chromium } = await import('playwright');

const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const base = opt('--base', 'http://127.0.0.1:5196');
const out = opt('--out', 'shots/battle');
const only = opt('--size', '');
const encOnly = opt('--enc', '');
const what = new Set(argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--'))));
if (!what.size) for (const w of ['shots', 'auto', 'rotate']) what.add(w);
fs.mkdirSync(out, { recursive: true });

const STD = [
  { w: 390, h: 844, touch: true },
  { w: 844, h: 390, touch: true },
  { w: 1440, h: 900, touch: false },
];
const [ow, oh] = only.split('x').map(Number);
const SIZES = !only
  ? STD
  : STD.filter((s) => only === `${s.w}x${s.h}`).concat(
      STD.some((s) => only === `${s.w}x${s.h}`) || !(ow > 0 && oh > 0) ? [] : [{ w: ow, h: oh, touch: Math.min(ow, oh) < 1000 }],
    );
const ENCS = ['enc_1', 'enc_2', 'enc_3', 'enc_4', 'boss'].filter((e) => !encOnly || encOnly === e);

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log('  FAIL ' + msg);
};

async function open(size, query) {
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, hasTouch: size.touch, isMobile: size.touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()}: ${r.url()}`);
  });
  await page.goto(`${base}/battle-dev.html?${query}`);
  await page.waitForFunction(() => window.__battle && window.__battle.ready, null, { timeout: 60000 });
  return { ctx, page, errors };
}
const st = (page) => page.evaluate(() => window.__battle.state());
const until = (page, fn, arg, timeout = 120000) => page.waitForFunction(fn, arg, { timeout, polling: 50 });
async function shot(page, name, size) {
  const f = path.join(out, `${name}_${size.w}x${size.h}.png`);
  const probs = await layout(page);
  await page.screenshot({ path: f });
  console.log('  ' + f);
  for (const p of probs) fail(`${name} ${size.w}x${size.h}: ${p}`);
}

function layout(page) {
  return page.evaluate(() => {
    const W = innerWidth;
    const H = innerHeight;
    const shown = (el) => {
      let o = 1;
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        o *= parseFloat(cs.opacity);
      }
      const r = el.getBoundingClientRect();
      return o >= 0.35 && r.width > 0 && r.height > 0;
    };
    const items = [];
    const add = (sel, group, label, keep = () => true) =>
      document.querySelectorAll(sel).forEach((el) => {
        if (shown(el) && keep(el)) items.push({ group, label: `${label} "${(el.textContent || '').trim().slice(0, 24)}"`, r: el.getBoundingClientRect() });
      });
    add('.bt-status', 'panel', 'status');
    add('.bt-cmds button', 'panel', 'command');
    add('.bt-line-row .bt-slot', 'line', 'turn line portrait');
    add('.bt-line-name', 'line', 'line name', (el) => (el.textContent || '').trim() !== '');
    add('.bt-chip', 'chip', 'chip');
    add('.bt-pop', 'pop', 'call-out');
    add('.bt-hint.on', 'float', 'hint');
    add('.bt-ring .tip', 'float', 'ring tip');
    add('.bt-banner.on', 'float', 'banner');
    add('.bt-end', 'end', 'end panel');
    const probs = [];
    for (const it of items) {
      const r = it.r;
      if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) probs.push(`${it.label} clipped (${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)})`);
    }
    const bad = new Set(['chip|panel', 'chip|line', 'chip|chip', 'chip|float', 'pop|panel', 'pop|line', 'pop|pop', 'pop|chip', 'pop|float', 'float|panel', 'float|line', 'float|float', 'end|chip', 'end|pop', 'end|float', 'end|line']);
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (!bad.has(`${a.group}|${b.group}`) && !bad.has(`${b.group}|${a.group}`)) continue;
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox > 2 && oy > 2) probs.push(`${a.label} overlaps ${b.label}`);
      }
    return probs;
  });
}
async function press(page, size, key) {
  await page.keyboard.press(key);
}
function report(name, errors) {
  if (errors.length) fail(`${name}: ${errors.length} console errors\n    ${errors.slice(0, 6).join('\n    ')}`);
}

async function shots(size) {
  console.log(`shots ${size.w}x${size.h}`);
  {
    const { ctx, page, errors } = await open(size, 'enc=enc_1&seed=1&mute&cores=fire,wind,volt');
    await until(page, () => window.__battle.state().awaiting === 'command');
    await page.waitForTimeout(900);
    await shot(page, '01_opening', size);
    await press(page, size, 'Digit2');
    await page.waitForTimeout(350);
    await shot(page, '02_arts', size);
    await press(page, size, 'Escape');
    await page.waitForTimeout(200);
    await press(page, size, 'Digit1');
    await page.waitForTimeout(450);
    await shot(page, '03_target', size);
    await press(page, size, 'Enter');
    await until(page, () => window.__battle.state().rings > 0, null, 20000);
    await page.waitForTimeout(330);
    await shot(page, '04_ring', size);
    await page.waitForTimeout(200);
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);
    await shot(page, '05_after_strike', size);
    report('hand-played', errors);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open(size, 'enc=enc_4&seed=2&mute&autoplay=skilled&speed=2');
    await page.evaluate(() => window.__battle.pauseAt(['break']));
    try {
      await until(page, () => window.__battle.state().paused === 'break', null, 150000);
      await page.waitForTimeout(140);
      await shot(page, '06_break', size);
    } catch {
      fail('no Break happened');
    }
    report('break', errors);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open(size, 'enc=boss&seed=2&mute&autoplay=sensible-nooverload&speed=3');
    await page.evaluate(() => window.__battle.pauseAt(['overload:tick']));
    try {
      await until(page, () => window.__battle.state().paused === 'overload:tick', null, 200000);
      await page.waitForTimeout(1600);
      const s = await st(page);
      console.log(`    dim ${s.dim}`);
      await shot(page, '07_overload', size);
    } catch {
      fail('no Overload count');
    }
    report('overload', errors);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open(size, 'enc=boss&seed=1&mute');
    await until(page, () => window.__battle.state().awaiting === 'command');
    await page.waitForTimeout(900);
    await shot(page, '10_core_opening', size);
    await press(page, size, 'Digit2');
    await page.waitForTimeout(350);
    await shot(page, '11_core_arts', size);
    report('core opening', errors);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open(size, 'enc=enc_1&seed=1&mute&autoplay=sensible&speed=3');
    await page.evaluate(() => window.__battle.pauseAt(['panel']));
    await until(page, () => window.__battle.state().paused === 'panel', null, 200000);
    await page.waitForTimeout(900);
    await shot(page, '08_victory', size);
    report('victory', errors);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open(size, 'enc=enc_3&seed=1&mute&autoplay=striker&speed=3&level=1&cores=fire&tonic=0');
    await page.evaluate(() => window.__battle.pauseAt(['panel']));
    await until(page, () => window.__battle.state().paused === 'panel', null, 200000);
    await page.waitForTimeout(900);
    const s = await st(page);
    if (s.phase !== 'defeat') fail(`defeat run ended in ${s.phase}`);
    await shot(page, '09_defeat', size);
    report('defeat', errors);
    await ctx.close();
  }
}

function watchPops(page) {
  return page.evaluate(() => {
    window.__popOverlaps = [];
    const ov = (a, b) => Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const loop = () => {
      const pops = [...document.querySelectorAll('.bt-pop')]
        .filter((e) => +getComputedStyle(e).opacity > 0.2)
        .map((e) => {
          const r = e.getBoundingClientRect();
          const t = r.height * 0.14;
          return { text: e.textContent, r: { left: r.left + 2, right: r.right - 2, top: r.top + t, bottom: r.bottom - t } };
        });
      const chips = [...document.querySelectorAll('.bt-chip')]
        .filter((e) => +getComputedStyle(e).opacity > 0.05 && !e.classList.contains('ko'))
        .map((e) => e.getBoundingClientRect());
      const rings = [...document.querySelectorAll('.bt-ring:not(.done)')].map((e) => {
        const r = e.querySelector('svg').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, rad: +(e.querySelector('.closing')?.getAttribute('r') ?? 0) };
      });
      for (let i = 0; i < pops.length; i++) {
        const a = pops[i];
        const hit = (what, o) => o > 3 && window.__popOverlaps.length < 50 && window.__popOverlaps.push(`"${a.text}" on ${what} (${Math.round(o)} px)`);
        for (let j = i + 1; j < pops.length; j++) hit(`"${pops[j].text}"`, ov(a.r, pops[j].r));
        for (const c of chips) hit('a chip', ov(a.r, c));
        for (const g of rings) {
          const d = Math.hypot(Math.max(a.r.left, Math.min(g.x, a.r.right)) - g.x, Math.max(a.r.top, Math.min(g.y, a.r.bottom)) - g.y);
          hit('a timing ring', g.rad - d);
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
}
const popOverlaps = (page) => page.evaluate(() => window.__popOverlaps ?? []);

function watchOwners(page) {
  return page.evaluate(() => {
    const W = (window.__popOwners = { checked: 0, strays: [] });
    const settle = (el, bodies) => {
      const a = el.getAnimations()[0];
      const p = a ? a.effect.getComputedTiming().progress : 1;
      if (el.isConnected && p !== null && p < 0.3) return requestAnimationFrame(() => settle(el, bodies));
      if (!el.isConnected) return;
      const r = el.getBoundingClientRect();
      const x = (r.left + r.right) / 2;
      const y = (r.top + r.bottom) / 2;
      let near = null;
      let best = Infinity;
      for (const [id, [x0, y0, x1, y1]] of Object.entries(bodies)) {
        const d = Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2);
        if (d < best) [best, near] = [d, id];
      }
      W.checked++;
      if (near !== el.dataset.for && W.strays.length < 50) W.strays.push(`"${el.textContent}" for ${el.dataset.for} reads as ${near}'s`);
    };
    new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.addedNodes)
          if (n.nodeType === 1 && n.classList.contains('bt-pop') && n.dataset.for && [...n.classList].some((c) => c.startsWith('dmg')))
            settle(n, window.__battle.state().bodies);
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const popOwners = (page) => page.evaluate(() => window.__popOwners ?? { checked: 0, strays: [] });

async function auto(size) {
  console.log(`auto ${size.w}x${size.h}`);
  const cases = ENCS.map((enc) => ({ enc, label: enc, q: `enc=${enc}&seed=7&mute&autoplay=sensible&speed=6` }));
  const volt = [
    { enc: 'boss', label: 'boss with Volt', q: 'enc=boss&seed=7&mute&autoplay=sensible&speed=6&cores=wind,mend,volt' },
    { enc: 'enc_1', label: 'enc_1 with Volt', q: 'enc=enc_1&seed=11&mute&autoplay=skilled&speed=6&level=3&cores=volt,fire,mend' },
  ];
  for (const c of volt) if (!encOnly || encOnly === c.enc) cases.push(c);
  for (const { label: enc, q } of cases) {
    const { ctx, page, errors } = await open(size, q);
    await watchPops(page);
    await watchOwners(page);
    const t0 = Date.now();
    try {
      await until(page, () => window.__battle.done || window.__battle.error, null, 400000);
    } catch {
      fail(`${enc}: did not finish`);
    }
    const r = await page.evaluate(() => {
      const b = window.__battle;
      const h = b.headless();
      const s = b.state();
      return { done: b.done, error: b.error, head: { outcome: h.outcome, turns: h.turns, hp: h.hero.hp, xp: h.hero.xp }, mismatches: s.mismatches };
    });
    const got = r.done ? { outcome: r.done.outcome, turns: r.done.stats.turns, hp: r.done.hero.hp, xp: r.done.hero.xp } : null;
    const agree = got && got.outcome === r.head.outcome && got.turns === r.head.turns && got.hp === r.head.hp && got.xp === r.head.xp;
    console.log(`  ${enc}: screen ${JSON.stringify(got)} headless ${JSON.stringify(r.head)} ${agree ? 'agree' : 'DISAGREE'} (${((Date.now() - t0) / 1000).toFixed(0)} s, shown-vs-final mismatches ${r.mismatches})`);
    if (!agree) fail(`${enc}: screen and headless disagree`);
    if (r.mismatches) fail(`${enc}: ${r.mismatches} shown events disagreed with the final answer`);
    if (r.error) fail(`${enc}: ${r.error}`);
    const ovs = await popOverlaps(page);
    if (ovs.length) fail(`${enc}: a number or call-out overlapped something (${ovs.length}${ovs.length >= 50 ? '+' : ''} times, counted per frame)\n    ${ovs.slice(0, 6).join('\n    ')}`);
    const own = await popOwners(page);
    console.log(`    numbers read as their own fighter's: ${own.checked - own.strays.length} of ${own.checked}`);
    if (!own.checked) fail(`${enc}: no damage numbers were checked`);
    if (own.strays.length) fail(`${enc}: ${own.strays.length} number(s) nearer another fighter\n    ${own.strays.slice(0, 6).join('\n    ')}`);
    report(enc, errors);
    await ctx.close();
  }
}

async function rotate() {
  console.log('rotate');
  const size = { w: 390, h: 844, touch: true };
  const { ctx, page, errors } = await open(size, 'enc=enc_3&seed=4&mute&autoplay=sensible&speed=1.5');
  await page.waitForTimeout(5000);
  await shot(page, '12_rotate_a', size);
  const onSpots = async (when) => {
    try {
      await until(page, () => window.__battle.state().offSpot.length === 0, null, 4000);
    } catch {
      fail(`rotate ${when}: off their spots ${JSON.stringify((await st(page)).offSpot)}`);
    }
  };
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(2500);
  await onSpots('to landscape');
  await shot(page, '12_rotate_b', { w: 844, h: 390 });
  await page.waitForTimeout(2500);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(2500);
  await onSpots('back to portrait');
  await shot(page, '12_rotate_c', size);
  await page.evaluate(() => window.__battle.speed(6));
  await until(page, () => window.__battle.done || window.__battle.error, null, 400000);
  const r = await page.evaluate(() => {
    const b = window.__battle;
    const h = b.headless();
    return { done: b.done?.outcome, turns: b.done?.stats?.turns, head: h.outcome, headTurns: h.turns };
  });
  console.log(`  rotate: ${JSON.stringify(r)}`);
  if (r.done !== r.head || r.turns !== r.headTurns) fail('rotate: result changed');
  report('rotate', errors);
  await ctx.close();
}

if (what.has('shots')) for (const s of SIZES) await shots(s);
if (what.has('auto')) await Promise.all(SIZES.map((s) => auto(s)));
if (what.has('rotate')) await rotate();
await browser.close();
console.log(failures ? `${failures} failures` : 'all good');
process.exit(failures ? 1 : 0);
