(() => {
  if (window.__vt) return;
  const cfg = window.__vtConfig || {};
  const SR = 48000;
  const FRAME = 1000 / 60;
  const realNow = performance.now.bind(performance);
  const realRAF = window.requestAnimationFrame.bind(window);
  const epoch = Date.now();
  const perfBase = Math.round(realNow());
  let frameNo = 0;
  let vnow = 0;
  let nextId = 1;
  const timers = new Map();
  const rafs = new Map();

  performance.now = () => perfBase + vnow;
  Date.now = () => epoch + Math.floor(vnow);

  const addTimer = (fn, ms, args, every) => {
    const id = nextId++;
    const d = Math.max(0, Number(ms) || 0);
    timers.set(id, { id, at: vnow + d, fn, args, every: every ? Math.max(1, d) : null });
    return id;
  };
  window.setTimeout = (fn, ms, ...args) => addTimer(fn, ms, args, false);
  window.setInterval = (fn, ms, ...args) => addTimer(fn, ms, args, true);
  window.clearTimeout = window.clearInterval = (id) => {
    timers.delete(id);
  };
  window.requestAnimationFrame = (fn) => {
    const id = nextId++;
    rafs.set(id, fn);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafs.delete(id);
  };

  let seed = (cfg.seed ?? 1) >>> 0;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const managed = new WeakMap();
  const ended = new WeakSet();
  const adopt = (a) => {
    let m = managed.get(a);
    if (m) return m;
    m = { base: vnow };
    managed.set(a, m);
    try {
      a.pause();
      a.currentTime = 0;
    } catch {}
    return m;
  };
  const sync = () => {
    for (const a of document.getAnimations()) {
      if (ended.has(a)) continue;
      const m = adopt(a);
      const t = vnow - m.base;
      let end = Infinity;
      try {
        if (a.effect) end = a.effect.getComputedTiming().endTime;
      } catch {}
      if (Number.isFinite(end) && t >= end) {
        ended.add(a);
        try {
          a.finish();
        } catch {}
      } else {
        try {
          a.currentTime = t;
        } catch {}
      }
    }
  };
  const catcher = () => {
    try {
      for (const a of document.getAnimations()) if (!managed.has(a)) adopt(a);
    } catch {}
    realRAF(catcher);
  };
  realRAF(catcher);

  let au = null;
  const RealOAC = window.OfflineAudioContext;
  function FakeAudioContext() {
    const seconds = cfg.audioSeconds || 180;
    const o = new RealOAC(2, SR * seconds, SR);
    au = {
      o,
      suspend: o.suspend.bind(o),
      resume: o.resume.bind(o),
      t0: vnow,
      started: false,
      done: null,
      lastFrame: 0,
      limitFrame: SR * (seconds - 1),
      finished: false,
      buffer: null,
    };
    Object.defineProperty(o, 'state', { get: () => 'running' });
    o.suspend = () => Promise.resolve();
    o.resume = () => Promise.resolve();
    o.close = () => Promise.resolve();
    return o;
  }
  window.AudioContext = FakeAudioContext;
  window.webkitAudioContext = FakeAudioContext;

  const advanceAudio = async (target) => {
    if (!au || au.finished) return;
    const frame = Math.ceil((((target - au.t0) / 1000) * SR) / 128) * 128;
    if (frame <= au.lastFrame || frame >= au.limitFrame) return;
    au.lastFrame = frame;
    const p = au.suspend(frame / SR);
    if (!au.started) {
      au.started = true;
      au.done = au.o.startRendering();
    } else au.resume();
    await p;
  };

  const realFrame = () => new Promise((r) => realRAF(() => r()));

  const stepOne = async () => {
    frameNo++;
    const target = frameNo * FRAME;
    await advanceAudio(target);
    for (;;) {
      let best = null;
      for (const t of timers.values()) {
        if (t.at <= target && (!best || t.at < best.at || (t.at === best.at && t.id < best.id))) best = t;
      }
      if (!best) break;
      vnow = Math.max(vnow, best.at);
      if (best.every != null) best.at += best.every;
      else timers.delete(best.id);
      if (typeof best.fn === 'function') {
        try {
          best.fn(...best.args);
        } catch (e) {
          console.error(e);
        }
      }
      await null;
    }
    vnow = target;
    const cbs = [...rafs.values()];
    rafs.clear();
    for (const cb of cbs) {
      try {
        cb(perfBase + vnow);
      } catch (e) {
        console.error(e);
      }
    }
    await null;
    sync();
  };

  let busy = false;
  window.__vt = {
    frame: () => frameNo,
    now: () => vnow,
    audioTime: () => (au ? au.o.currentTime : -1),
    audioOrigin: () => (au ? au.t0 : -1),
    async step(n = 1, present = false) {
      if (busy) throw new Error('step while stepping');
      busy = true;
      try {
        if (present) await realFrame();
        for (let i = 0; i < n; i++) await stepOne();
        if (present) {
          await realFrame();
          await realFrame();
        }
      } finally {
        busy = false;
      }
      return frameNo;
    },
    async finishAudio(ranges) {
      if (!au) return 0;
      if (!au.buffer) {
        au.finished = true;
        if (!au.started) {
          au.started = true;
          au.done = au.o.startRendering();
        } else au.resume();
        au.buffer = await au.done;
      }
      const L = au.buffer.getChannelData(0);
      const R = au.buffer.getChannelData(1);
      let total = 0;
      const spans = [];
      for (const [a, b] of ranges) {
        const s = Math.max(0, Math.round(((a - au.t0) / 1000) * SR));
        const e = Math.min(L.length, Math.round(((b - au.t0) / 1000) * SR));
        const pad = a < au.t0 ? Math.round(((Math.min(b, au.t0) - a) / 1000) * SR) : 0;
        spans.push({ s, e: Math.max(s, e), pad });
        total += pad + Math.max(0, e - s);
      }
      const out = new Float32Array(total * 2);
      let w = 0;
      for (const sp of spans) {
        w += sp.pad * 2;
        for (let i = sp.s; i < sp.e; i++) {
          out[w++] = L[i];
          out[w++] = R[i];
        }
      }
      au.bytes = new Uint8Array(out.buffer);
      return au.bytes.length;
    },
    audioChunk(offset, size) {
      const part = au.bytes.subarray(offset, Math.min(au.bytes.length, offset + size));
      let s = '';
      for (let i = 0; i < part.length; i += 0x8000) s += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
      return btoa(s);
    },
  };
})();
