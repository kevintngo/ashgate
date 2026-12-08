#!/usr/bin/env node
process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
const { chromium } = await import('playwright');
import fs from 'node:fs';
import path from 'node:path';

const a = process.argv.slice(2);
const get = (k, d) => {
  const i = a.indexOf(k);
  return i >= 0 ? a[i + 1] : d;
};
const url = get('--url');
const [w, h] = get('--size', '390x844').split('x').map(Number);
const every = Number(get('--every', '2000'));
const count = Number(get('--count', '3'));
const out = get('--out', 'shots');
const until = get('--until', '');
const timeout = Number(get('--timeout', '120000'));
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(url);
await page.waitForFunction(() => window.__battle && window.__battle.ready, null, { timeout: 30000 });
for (let i = 0; i < count; i++) {
  await page.waitForTimeout(every);
  const f = path.join(out, `s${i}_${w}x${h}.png`);
  await page.screenshot({ path: f });
  console.log(f, JSON.stringify(await page.evaluate(() => {
    const s = window.__battle.state();
    return { phase: s.phase, awaiting: s.awaiting, turn: s.turn, actor: s.actor, framing: s.framing, dim: s.dim };
  })));
}
if (until) {
  await page.waitForFunction(() => window.__battle.done || window.__battle.error, null, { timeout });
  console.log('done', JSON.stringify(await page.evaluate(() => ({ done: window.__battle.done, error: window.__battle.error, state: window.__battle.state() }))));
}
for (const e of errors) console.log(e);
await browser.close();
