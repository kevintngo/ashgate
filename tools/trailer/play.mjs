import { FPS } from './rig.mjs';

export const BASE = 'http://127.0.0.1:5190/';

export function human(seed = 3) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (a, b) => a + (b - a) * next();
}

export const freshTotals = () => ({ battles: 0, victories: 0, perfectParries: 0, perfectStrikes: 0, turns: 0, battleSeconds: 0 });

export function makeSave(g) {
  return {
    v: 3,
    settings: { master: 0.9, music: 0, sfx: 0.9, timingAssist: false },
    game: {
      stage: 'reactor',
      pos: g.pos ?? null,
      yaw: g.yaw ?? 0,
      hero: { level: g.level ?? 1, xp: g.xp ?? 0, hp: g.hp, surge: g.surge ?? 0, items: { tonic: g.tonic ?? 2 }, cores: g.cores ?? ['fire'] },
      owned: g.owned ?? g.cores ?? ['fire'],
      cardsDue: [],
      opened: g.opened ?? [],
      beaten: g.beaten ?? [],
      finished: false,
      totals: freshTotals(),
      playSeconds: g.playSeconds ?? 0,
      flags: {},
    },
  };
}

export const HIDE = `
.fhud-keys, .bt-keys { display: none !important; }
`;

const FREE = () => {
  const s = window.__game.state();
  const f = s.field;
  return s.mode === 'field' && !!f && !f.busy && s.modals.length === 0 && !s.wipe;
};

export async function boot(take, css = HIDE) {
  await take.until(() => window.__game && window.__game.ready, null, 120, true);
  await take.css(css);
  await take.until(FREE, null, 60, true);
  await take.press('ShiftLeft', 2);
  await take.idle(2500);
  const a = await take.eval(() => window.__vt.audioTime());
  if (a < 0) throw new Error('audio did not start');
}

export async function free(take, max = 60) {
  await take.until(FREE, null, max);
}

export const fieldState = (take) =>
  take.eval(() => {
    const s = window.__game.state();
    const f = s.field;
    return { mode: s.mode, busy: f ? f.busy : null, scene: f ? f.scene : null, hero: f ? f.hero.p : null, moving: f ? f.hero.moving : null, modals: s.modals, wipe: s.wipe, roamers: f ? f.roamers : null };
  });

export async function clickWalk(take, where, lift = 0) {
  const p = await take.eval(([w, l]) => window.__game.project(w, l), [where, lift]);
  const W = 1280;
  const Hh = 720;
  if (p && p.x > 40 && p.x < W - 40 && p.y > 70 && p.y < Hh - 40) {
    await take.click(p.x, p.y, 4);
    return true;
  }
  await take.eval((w) => window.__game.moveTo(w), where);
  return false;
}

const BT = () => {
  const bt = document.querySelector('.bt');
  if (!bt) return null;
  const q = (s, r = bt) => r.querySelector(s);
  const qa = (s, r = bt) => [...r.querySelectorAll(s)];
  const vis = (b) => b.offsetParent !== null;
  const rings = qa('.bt-ring')
    .filter((el) => !el.classList.contains('done'))
    .map((el) => ({ side: el.className.replace('bt-ring', '').trim(), r: +el.querySelector('.closing').getAttribute('r') }));
  const act = document.activeElement;
  const hp = (q('.bt-status .hpnum')?.textContent ?? '').split('/').map((s) => +s.trim());
  const end = q('.bt-end');
  return {
    mode: bt.dataset.mode,
    rings,
    end: end ? (end.classList.contains('victory') ? 'victory' : 'defeat') : null,
    panel: qa('.bt-screen button').filter(vis).length,
    focus: act && bt.contains(act) ? (act.dataset.target ?? act.dataset.id ?? null) : null,
    hp: hp[0],
    hpMax: hp[1],
    flow: qa('.bt-status .flow i.on').length,
    surge: !!q('.bt-surge-slot button:not([disabled])'),
    foes: qa('.bt-world .bt-chip').map((c) => {
      const fill = q('.bt-bar .fill', c);
      return { name: q('.name', c)?.textContent.trim() ?? '', pips: qa('.pips i.on', c).length, bar: fill ? fill.getBoundingClientRect().width / Math.max(1, fill.parentElement.getBoundingClientRect().width) : 0, intent: q('.intent', c)?.className.replace('intent', '').trim() ?? '', weak: q('.weak', c)?.className ?? '' };
    }),
    buttons: qa('.bt-cmds button')
      .filter((b) => vis(b) && !b.disabled)
      .map((b) => ({ id: b.dataset.id ?? null, target: b.dataset.target ?? null, label: (b.querySelector('.lbl')?.textContent ?? b.textContent).trim().slice(0, 24) })),
    hint: q('.bt-hint .t')?.textContent ?? '',
  };
};

export const battleStatus = (take) => take.eval(BT);

const PRESS_R = 31.6;

async function ringsOrStep(take, st) {
  const ring = st && st.rings.length ? st.rings.reduce((a, b) => (a.r < b.r ? a : b)) : null;
  if (ring && ring.r <= PRESS_R) {
    take.mark('press', { r: ring.r, side: ring.side });
    await take.press('Space', 1);
    return true;
  }
  await take.step(1);
  return false;
}

async function waitSecs(take, s) {
  const n = Math.round(s * FPS);
  for (let i = 0; i < n; i++) await ringsOrStep(take, await take.eval(BT));
}

const keyOf = (b) => b.target ?? b.id;

async function focusAndConfirm(take, want, H) {
  for (let i = 0; i < 14; i++) {
    const st = await take.eval(BT);
    if (!st) return false;
    const list = st.buttons;
    const wi = list.findIndex((b) => keyOf(b) === want || b.label === want);
    if (wi < 0) return false;
    const ci = list.findIndex((b) => keyOf(b) === st.focus);
    if (ci === wi) {
      await waitSecs(take, H(0.1, 0.2));
      await take.press('Enter', 4);
      return true;
    }
    let key;
    if (st.mode === 'main') {
      const hasSurge = list[0].id === 'surge';
      if (ci < 0) key = 'ArrowRight';
      else if (want === 'surge') key = 'ArrowUp';
      else if (list[ci].id === 'surge') key = 'ArrowDown';
      else {
        const off = hasSurge ? 1 : 0;
        const c = ci - off;
        const w = wi - off;
        if (c >> 1 !== w >> 1) key = w > c ? 'ArrowDown' : 'ArrowUp';
        else key = w > c ? 'ArrowRight' : 'ArrowLeft';
      }
    } else if (ci < 0) key = 'ArrowDown';
    else key = wi > ci ? 'ArrowDown' : 'ArrowUp';
    await take.press(key, 4);
    await waitSecs(take, H(0.1, 0.19));
  }
  return false;
}

async function waitMode(take, mode, max = 3) {
  const n = Math.round(max * FPS);
  for (let i = 0; i < n; i++) {
    const st = await take.eval(BT);
    if (st && st.mode === mode) return true;
    await take.step(1);
  }
  return false;
}

export async function command(take, c, H) {
  const targetOf = async () => {
    if (c.target == null) return;
    if (!(await waitMode(take, 'target', 2))) return;
    await waitSecs(take, H(0.22, 0.4));
    const st = await take.eval(BT);
    const t = st.buttons.find((b) => b.target && (b.label === c.target || b.target === c.target)) ?? st.buttons.find((b) => b.target);
    if (t) await focusAndConfirm(take, keyOf(t), H);
  };
  if (c.cmd === 'strike' || c.cmd === 'guard' || c.cmd === 'surge') {
    if (!(await focusAndConfirm(take, c.cmd, H))) return false;
    if (c.cmd === 'strike') await targetOf();
    return true;
  }
  if (c.cmd === 'art') {
    if (!(await focusAndConfirm(take, 'arts', H))) return false;
    if (!(await waitMode(take, 'arts', 2))) return false;
    await waitSecs(take, H(0.25, 0.45));
    const st = await take.eval(BT);
    const row = st.buttons.find((b) => b.id === c.art || b.label.toLowerCase().startsWith(c.art));
    if (!row) return false;
    if (!(await focusAndConfirm(take, keyOf(row), H))) return false;
    await targetOf();
    return true;
  }
  if (c.cmd === 'item') {
    if (!(await focusAndConfirm(take, 'item', H))) return false;
    if (!(await waitMode(take, 'items', 2))) return false;
    await waitSecs(take, H(0.25, 0.45));
    const st = await take.eval(BT);
    const row = st.buttons.find((b) => b.id && b.id !== 'back');
    if (!row) return false;
    return focusAndConfirm(take, row.id, H);
  }
  return false;
}

export async function fight(take, chooser, o = {}) {
  const H = o.human ?? human(5);
  const maxFrames = Math.round((o.max ?? 400) * FPS);
  let turn = 0;
  let last = null;
  for (let f = 0; f < maxFrames; f++) {
    const st = await take.eval(BT);
    if (!st) {
      const mode = await take.eval(() => window.__game.state().mode);
      if (mode !== 'battle' && turn > 0) return last ?? 'left';
      await take.step(1);
      continue;
    }
    if (st.end) {
      take.mark(`end ${st.end}`);
      return st.end;
    }
    if (st.rings.length) {
      await ringsOrStep(take, st);
      continue;
    }
    if (st.panel && !st.end) {
      await waitSecs(take, H(0.9, 1.4));
      await take.press('Enter', 4);
      await waitSecs(take, 0.3);
      continue;
    }
    if (st.mode === 'main') {
      turn++;
      const c = chooser(st, turn);
      take.mark(`turn ${turn} ${JSON.stringify(c)} hp ${st.hp} flow ${st.flow} surge ${st.surge} foes ${st.foes.map((x) => `${x.name}:${x.bar.toFixed(2)}/${x.pips}`).join(' ')}`);
      await waitSecs(take, turn === 1 ? H(o.firstThink ?? 0.9, (o.firstThink ?? 0.9) + 0.4) : H(0.45, 0.85));
      const ok = await command(take, c, H);
      if (!ok) {
        take.mark(`fallback strike (${JSON.stringify(c)})`);
        await take.press('Escape', 3);
        await waitSecs(take, 0.3);
        await command(take, { cmd: 'strike', target: null }, H);
        const st2 = await take.eval(BT);
        if (st2 && st2.mode === 'target') await take.press('Enter', 4);
      }
      await waitSecs(take, 0.25);
      continue;
    }
    await take.step(1);
  }
  throw new Error('fight ran too long');
}
