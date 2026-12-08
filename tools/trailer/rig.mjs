import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
const { chromium } = await import('playwright');

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../..');
export const OUT = path.join(ROOT, 'trailer');
export const FPS = 60;
const SR = 48000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function wavHeader(bytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + bytes, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 8, 28);
  h.writeUInt16LE(8, 32);
  h.writeUInt16LE(32, 34);
  h.write('data', 36);
  h.writeUInt32LE(bytes, 40);
  return h;
}

export async function openTake(o) {
  const name = o.name;
  const dir = o.dir ?? path.join(OUT, 'takes');
  fs.mkdirSync(dir, { recursive: true });
  const width = o.width ?? 1280;
  const height = o.height ?? 720;
  const dpr = o.dpr ?? 1.5;
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: [
      '--use-angle=metal',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
      '--hide-scrollbars',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      `--force-device-scale-factor=${dpr}`,
      `--window-size=${width},${height}`,
    ],
  });
  const ctx = await browser.newContext({ viewport: null });
  await ctx.addInitScript(`window.__vtConfig = ${JSON.stringify({ seed: o.seed ?? 7, audioSeconds: o.audioSeconds ?? 180 })};`);
  await ctx.addInitScript({ path: path.join(HERE, 'vclock.js') });
  if (o.save) {
    await ctx.addInitScript(
      `if (!sessionStorage.getItem('__trailer')) { localStorage.setItem('ashgate', ${JSON.stringify(JSON.stringify(o.save))}); sessionStorage.setItem('__trailer', '1'); }`,
    );
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  if (o.heroFrac) {
    await page.route('**/stages/reactor/stage.json*', async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.views.desktop.heroFrac = o.heroFrac;
      await route.fulfill({ response: res, json });
    });
  }
  let errors = 0;
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors++;
      console.error(`  [${name}] console.error: ${m.text()}`);
    }
  });
  page.on('pageerror', (e) => {
    errors++;
    console.error(`  [${name}] pageerror: ${e.stack || e.message}`);
  });
  const cdp = await ctx.newCDPSession(page);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  for (let i = 0; i < 4; i++) {
    const inner = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
    if (inner[0] === width && inner[1] === height) break;
    const { bounds } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + width - inner[0], height: bounds.height + height - inner[1] } });
    await sleep(150);
  }
  const inner = await page.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]);
  if (inner[0] !== width || inner[1] !== height || inner[2] !== dpr) throw new Error(`view is ${inner.join('x')}, wanted ${width}x${height}x${dpr}`);
  await page.goto(o.url, { waitUntil: 'load' });

  let ff = null;
  let ffDone = null;
  let recording = false;
  let frames = 0;
  let loose = 0;
  let virt = 0;
  const ranges = [];
  const marks = [];
  const videoFile = path.join(dir, `${name}.mp4`);
  const wavFile = path.join(dir, `${name}.wav`);

  const startFfmpeg = () => {
    ff = spawn(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-vf', 'scale=in_range=full:out_range=tv', '-r', String(FPS), videoFile],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    ffDone = new Promise((res) => ff.on('close', res));
  };

  const vnow = () => page.evaluate(() => window.__vt.now());

  const capture = async () => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true });
    const buf = Buffer.from(data, 'base64');
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    frames++;
  };

  const take = {
    page,
    name,
    get frames() {
      return frames;
    },
    get errors() {
      return errors;
    },
    async eval(fn, arg) {
      return page.evaluate(fn, arg);
    },
    async step(n = 1) {
      for (let i = 0; i < n; i++) {
        if (o.dry && take.dryRec) {
          frames++;
          if (o.sheet && frames % o.sheet === 0) {
            await page.evaluate(() => window.__vt.step(1, true));
            const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
            fs.mkdirSync(path.join(dir, name + '_sheet'), { recursive: true });
            fs.writeFileSync(path.join(dir, name + '_sheet', `f${String(frames).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
            continue;
          }
        }
        if (recording) {
          await page.evaluate(() => window.__vt.step(1, true));
          await capture();
        } else {
          await page.evaluate(() => window.__vt.step(1, false));
          if (++loose % 3 === 0) await sleep(4);
        }
      }
    },
    async secs(s) {
      await take.step(Math.round(s * FPS));
    },
    async idle(realMs) {
      const end = Date.now() + realMs;
      while (Date.now() < end) {
        await page.evaluate(() => window.__vt.step(1, true));
      }
    },
    async until(fn, arg, max = 30, paced = false) {
      const limit = Math.round(max * FPS);
      for (let i = 0; i < limit; i++) {
        const v = await page.evaluate(fn, arg);
        if (v) return v;
        if (recording || take.dryRec) await take.step(1);
        else if (paced) await page.evaluate(() => window.__vt.step(1, true));
        else {
          await page.evaluate(() => window.__vt.step(1, false));
          if (i % 6 === 0) await sleep(8);
        }
      }
      throw new Error(`[${name}] until: gave up after ${max}s: ${String(fn).slice(0, 120)}`);
    },
    async rec(on) {
      if (o.dry) {
        if (on && !take.dryRec) take.dryRec = true;
        return;
      }
      if (on === recording) return;
      const t = await vnow();
      if (on) {
        if (!ff) startFfmpeg();
        ranges.push([t, t]);
      } else ranges[ranges.length - 1][1] = t;
      recording = on;
    },
    mark(label, extra) {
      marks.push({ label, frame: frames, t: frames / FPS, ...extra });
      console.log(`  [${name}] ${(frames / FPS).toFixed(2)}s ${label}${extra ? ' ' + JSON.stringify(extra) : ''}`);
    },
    async down(key) {
      await page.keyboard.down(key);
    },
    async up(key) {
      await page.keyboard.up(key);
    },
    async press(key, hold = 5) {
      await page.keyboard.down(key);
      await take.step(hold);
      await page.keyboard.up(key);
    },
    async click(x, y, hold = 4) {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await take.step(hold);
      await page.mouse.up();
    },
    async shot(file) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    async css(text) {
      await page.addStyleTag({ content: text });
    },
    async finish() {
      if (recording) await take.rec(false);
      if (ff) {
        ff.stdin.end();
        await ffDone;
      }
      let audioBytes = 0;
      if (ranges.length) {
        audioBytes = await page.evaluate((r) => window.__vt.finishAudio(r), ranges);
        if (audioBytes > 0) {
          const fd = fs.openSync(wavFile, 'w');
          fs.writeSync(fd, wavHeader(audioBytes));
          const CH = 3 * 1024 * 1024;
          for (let off = 0; off < audioBytes; off += CH) {
            const b64 = await page.evaluate(([a, b]) => window.__vt.audioChunk(a, b), [off, CH]);
            fs.writeSync(fd, Buffer.from(b64, 'base64'));
          }
          fs.closeSync(fd);
        }
      }
      fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ name, frames, seconds: frames / FPS, audioBytes, marks, errors }, null, 1));
      await browser.close();
      console.log(`[${name}] ${frames} frames (${(frames / FPS).toFixed(2)}s), audio ${(audioBytes / (SR * 8)).toFixed(2)}s, errors ${errors}`);
      return { frames, marks, errors };
    },
    async abort() {
      try {
        if (ff) {
          ff.stdin.end();
          await ffDone;
        }
      } catch {}
      await browser.close();
    },
  };
  return take;
}
