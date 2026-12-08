import fs from 'node:fs';
process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
const { chromium } = await import('playwright');
const out = process.argv[2];
const port = process.argv[3] || '5187';
const want = process.argv.slice(4);
const reduced = process.env.REDUCED === '1';
fs.mkdirSync(out, { recursive: true });
const MARKS = process.env.MARKS ? process.env.MARKS.split(',').map(Number) : [0.01, 0.05, 0.09, 0.13, 0.17, 0.21, 0.26, 0.35, 0.5, 0.8, 1.3];
const FROM = process.env.FROM || 'hit';
const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
const cases = [
  { name: 'boss', w: 844, h: 390, q: 'enc=boss&seed=7&mute&autoplay=skilled&speed=1&level=3&cores=wind,mend,volt' },
  { name: 'enc1', w: 390, h: 844, q: 'enc=enc_1&seed=11&mute&autoplay=skilled&speed=1&level=3&cores=volt,fire,mend' },
].filter((c) => !want.length || want.includes(c.name));
for (const c of cases) {
  const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/battle-dev.html?${c.q}`);
  await page.waitForFunction(() => window.__battle && window.__stage && window.__stage.vfx, null, { timeout: 60000 });
  await page.evaluate(() => {
    window.__arc = null;
    const v = window.__stage.vfx;
    const orig = v.arc;
    v.arc = function (...a) {
      const r = orig.apply(this, a);
      if (!window.__arc) {
        window.__battle.speed(0.05);
        window.__arc = { t0: v.time, hit: r.hit, forks: r.forks, size: a[3], others: a[2].length };
      }
      return r;
    };
  });
  const t0 = Date.now();
  let info = null;
  while (Date.now() - t0 < 180000) {
    info = await page.evaluate(() => window.__arc);
    if (info) break;
    if (await page.evaluate(() => window.__battle.done)) break;
    await page.waitForTimeout(20);
  }
  if (!info) {
    console.log(c.name, 'no arc', errors.slice(0, 3).join(' | '));
    await ctx.close();
    continue;
  }
  const times = [];
  for (let i = 0; i < MARKS.length; i++) {
    const base = FROM === 'fork' ? info.forks[0] : info.hit;
    const target = info.t0 + base + MARKS[i];
    let now = 0;
    for (;;) {
      now = await page.evaluate(() => window.__stage.vfx.time);
      if (now >= target) break;
      const wall = ((target - now) / 0.05) * 1000;
      await page.waitForTimeout(Math.max(1, Math.min(200, wall - 15)));
    }
    await page.screenshot({ path: `${out}/${c.name}_${i}.jpg`, type: 'jpeg', quality: 88 });
    const late = await page.evaluate(() => window.__stage.vfx.time);
    times.push(+(late - info.t0 - (FROM === "fork" ? info.forks[0] : info.hit)).toFixed(4));
    times.push(+(now - info.t0 - base).toFixed(4));
  }
  console.log(c.name, JSON.stringify({ ...info, at: times }), 'errors', errors.length, errors.slice(0, 3).join(' | '));
  await ctx.close();
}
await browser.close();
