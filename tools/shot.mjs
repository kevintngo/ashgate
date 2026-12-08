#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
const { chromium } = await import('playwright');

const argv = process.argv.slice(2);
const opt = { size: '390x844', dpr: 2, touch: false, ready: 'window.__game && window.__game.ready', timeout: 90000, allowErrors: false, quiet: false, headed: false, url: '', out: '', outdir: 'art-src/shots/script' };
const steps = [];
const STEP = new Set(['--wait', '--eval', '--click', '--click-eval', '--drag', '--key', '--hold', '--shot', '--script']);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const val = () => {
    if (i + 1 >= argv.length) fail(`${a} needs a value`);
    return argv[++i];
  };
  if (STEP.has(a)) steps.push({ kind: a.slice(2), v: val() });
  else if (a === '--url') opt.url = val();
  else if (a === '--size') opt.size = val();
  else if (a === '--dpr') opt.dpr = Number(val());
  else if (a === '--touch') opt.touch = true;
  else if (a === '--out') opt.out = val();
  else if (a === '--outdir') opt.outdir = val();
  else if (a === '--ready') opt.ready = val();
  else if (a === '--timeout') opt.timeout = Number(val());
  else if (a === '--allow-errors') opt.allowErrors = true;
  else if (a === '--quiet') opt.quiet = true;
  else if (a === '--headed') opt.headed = true;
  else if (a === '-h' || a === '--help') {
    const src = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n');
    console.log(src.slice(1, src.findIndex((l) => l.startsWith('import'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  } else fail(`unknown argument ${a} (try --help)`);
}
if (!opt.url) fail('--url is required');

function fail(msg) {
  console.error('shot: ' + msg);
  process.exit(2);
}
const log = (...a) => {
  if (!opt.quiet) console.log(...a);
};

const sizes = opt.size.split(',').map((s) => {
  const m = /^(\d+)x(\d+)$/.exec(s.trim());
  if (!m) fail(`bad --size ${s}`);
  return { w: Number(m[1]), h: Number(m[2]) };
});
const suffixed = (file, sz) => {
  if (!file || sizes.length < 2) return file;
  const ext = path.extname(file);
  return file.slice(0, file.length - ext.length) + `_${sz.w}x${sz.h}` + ext;
};
const save = async (page, file) => {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const jpeg = /\.jpe?g$/i.test(file);
  await page.screenshot({ path: file, type: jpeg ? 'jpeg' : 'png', quality: jpeg ? 90 : undefined });
  log(`  saved ${file}`);
};
const xy = (s) => s.split(',').map(Number);

function scriptApi(page, ctx, sz) {
  const api = {
    page,
    ctx,
    size: { ...sz },
    touch: opt.touch,
    async shot(name) {
      await save(page, path.join(opt.outdir, `${name}_${api.size.w}x${api.size.h}.png`));
    },
    async game(js) {
      return page.evaluate(async (code) => {
        let v;
        try {
          v = (0, eval)(code);
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
          v = new Function(code)();
        }
        v = await v;
        return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
      }, js);
    },
    async until(js, ms = 30000, every = 100) {
      const h = await page.waitForFunction(js, null, { timeout: ms, polling: every });
      return h.jsonValue();
    },
    async tap(x, y) {
      if (opt.touch) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    },
    async click(selector) {
      await api.tapLocator(page.locator(selector).filter({ visible: true }).first(), selector);
    },
    async role(role, name) {
      await api.tapLocator(page.getByRole(role, { name, exact: true }).filter({ visible: true }).first(), `${role} "${name}"`);
    },
    button: (name) => api.role('button', name),
    async tapLocator(loc, what) {
      await loc.waitFor({ state: 'visible', timeout: 15000 });
      await loc.scrollIntoViewIfNeeded();
      const box = await loc.boundingBox();
      if (!box) throw new Error(`click: ${what} has no box`);
      await api.tap(box.x + box.width / 2, box.y + box.height / 2);
    },
    async press(key) {
      await page.keyboard.press(key);
    },
    wait: (ms) => page.waitForTimeout(ms),
    async resize(w, h) {
      await page.setViewportSize({ width: w, height: h });
      api.size = { w, h };
      await page.waitForTimeout(250);
    },
    async reload() {
      await page.reload({ waitUntil: 'load' });
      if (opt.ready !== 'none') await page.waitForFunction(opt.ready, null, { timeout: 45000, polling: 100 });
    },
    log: (...a) => console.log(...a),
  };
  return api;
}

const browser = await chromium.launch({
  channel: 'chromium',
  headless: !opt.headed,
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
  ],
});

let errors = 0;
let stepFailed = false;
const deadline = Date.now() + opt.timeout;
let gpuShown = false;

try {
  for (const sz of sizes) {
    log(`shot ${sz.w}x${sz.h} @${opt.dpr}x${opt.touch ? ' touch' : ''}  ${opt.url}`);
    const ctx = await browser.newContext({
      viewport: { width: sz.w, height: sz.h },
      deviceScaleFactor: opt.dpr,
      hasTouch: opt.touch,
      isMobile: opt.touch,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(Math.max(1000, deadline - Date.now()));
    page.on('console', (m) => {
      const t = m.type();
      if (t === 'error') {
        errors++;
        console.error(`  console.error: ${m.text()}`);
      } else if (t === 'warning') log(`  console.warn: ${m.text()}`);
      else if (!opt.quiet && process.env.SHOT_LOG) console.log(`  console.${t}: ${m.text()}`);
    });
    page.on('pageerror', (e) => {
      errors++;
      console.error(`  pageerror: ${e.stack || e.message}`);
    });
    page.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? '';
      if (why.includes('ERR_ABORTED')) return;
      errors++;
      console.error(`  request failed: ${r.url()} ${why}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400) {
        errors++;
        console.error(`  HTTP ${r.status()}: ${r.url()}`);
      }
    });

    await page.goto(opt.url, { waitUntil: 'load' });

    if (!gpuShown) {
      gpuShown = true;
      const gpu = await page.evaluate(() => {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2');
        if (!gl) return 'no webgl2';
        const d = gl.getExtension('WEBGL_debug_renderer_info');
        return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      log(`  gpu: ${gpu}`);
      if (/swiftshader|llvmpipe|software|no webgl2/i.test(gpu)) {
        console.error('shot: WebGL is not on the GPU here; screenshots would not match a device');
        process.exitCode = 3;
        break;
      }
    }

    if (opt.ready !== 'none') {
      try {
        await page.waitForFunction(opt.ready, null, { timeout: Math.max(1000, Math.min(45000, deadline - Date.now())), polling: 100 });
      } catch {
        console.error(`  not ready: (${opt.ready}) never became true`);
        stepFailed = true;
      }
    }

    for (const s of stepFailed ? [] : steps) {
      try {
        if (s.kind === 'wait') await page.waitForTimeout(Number(s.v));
        else if (s.kind === 'eval') {
          const r = await page.evaluate(async (code) => {
            let v;
            try {
              v = (0, eval)(code);
            } catch (e) {
              if (!(e instanceof SyntaxError)) throw e;
              v = new Function(code)();
            }
            v = await v;
            return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
          }, s.v);
          if (r !== undefined) console.log(JSON.stringify(r));
        } else if (s.kind === 'click' || s.kind === 'click-eval') {
          let p;
          if (s.kind === 'click') p = xy(s.v);
          else {
            const r = await page.evaluate((code) => (0, eval)(code), s.v);
            p = Array.isArray(r) ? r : [r.x, r.y];
            log(`  click-eval -> ${p.map((n) => Math.round(n)).join(',')}`);
          }
          if (opt.touch) await page.touchscreen.tap(p[0], p[1]);
          else await page.mouse.click(p[0], p[1]);
        } else if (s.kind === 'drag') {
          const [x1, y1, x2, y2, ms = 400] = xy(s.v);
          const n = Math.max(2, Math.round(ms / 16));
          if (opt.touch) {
            const cdp = await ctx.newCDPSession(page);
            const tp = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(x1, y1) });
            for (let k = 1; k <= n; k++) {
              await page.waitForTimeout(ms / n);
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n) });
            }
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await cdp.detach();
          } else {
            await page.mouse.move(x1, y1);
            await page.mouse.down();
            for (let k = 1; k <= n; k++) {
              await page.waitForTimeout(ms / n);
              await page.mouse.move(x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n);
            }
            await page.mouse.up();
          }
        } else if (s.kind === 'script') {
          const mod = await import(new URL(path.resolve(s.v), 'file://').href + `?t=${Date.now()}`);
          await mod.default(scriptApi(page, ctx, sz));
        } else if (s.kind === 'key') await page.keyboard.press(s.v);
        else if (s.kind === 'hold') {
          const [k, ms] = s.v.split(',');
          await page.keyboard.down(k);
          await page.waitForTimeout(Number(ms));
          await page.keyboard.up(k);
        } else if (s.kind === 'shot') await save(page, suffixed(s.v, sz));
      } catch (e) {
        console.error(`  step --${s.kind} ${s.v.slice(0, 80)} failed: ${e.message.split('\n')[0]}`);
        stepFailed = true;
        break;
      }
    }
    if (opt.out) await save(page, suffixed(opt.out, sz));
    await ctx.close();
  }
} finally {
  await browser.close();
}

if (stepFailed) process.exitCode = 2;
else if (errors && !opt.allowErrors) {
  console.error(`shot: ${errors} console/page/network error(s)`);
  process.exitCode = 1;
}
