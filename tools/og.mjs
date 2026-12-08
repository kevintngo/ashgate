import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
const { chromium } = await import('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const b64 = (p) => fs.readFileSync(path.join(ROOT, p)).toString('base64');
const art = b64('public/assets/ui/title_wide.webp');
const font = b64('node_modules/@fontsource/krona-one/files/krona-one-latin-400-normal.woff2');

const W = 1200;
const H = 630;
const VIEW = { x: 0.2, y: 0.085, w: 0.8 };
const scale = W / (3840 * VIEW.w);

const html = `<!doctype html>
<style>
  @font-face { font-family: 'Krona One'; src: url(data:font/woff2;base64,${font}) format('woff2'); }
  html, body { margin: 0; background: #06080d; }
  #card { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; }
  img { position: absolute; width: ${3840 * scale}px; left: ${-3840 * VIEW.x * scale}px; top: ${-1920 * VIEW.y * scale}px; }
  h1 { position: absolute; left: 76px; top: 218px; margin: 0; font: 400 88px/1 'Krona One', sans-serif; color: #f1ece4; text-shadow: 0 2px 20px rgba(4, 6, 10, 0.6); }
  i { position: absolute; left: 80px; top: 334px; width: 0; height: 2px; background: #ffb45a; }
</style>
<div id="card"><img src="data:image/webp;base64,${art}" alt="" /><h1>Ashgate</h1><i></i></div>`;

const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.evaluate(async () => {
  await Promise.all([document.fonts.ready, document.querySelector('img').decode()]);
  const range = document.createRange();
  range.selectNodeContents(document.querySelector('h1'));
  document.querySelector('i').style.width = `${Math.round(range.getBoundingClientRect().width) - 8}px`;
});
const out = path.join(ROOT, 'public/og.jpg');
await page.screenshot({ path: out, type: 'jpeg', quality: 88, clip: { x: 0, y: 0, width: W, height: H } });
await browser.close();
console.log(out, fs.statSync(out).size);
