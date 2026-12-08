import { assetUrl, hasAsset } from '../../core/assets';
import { finePointer, uiScale } from '../../core/device';
import { ELEMENTS, MOVES, type Element } from '../../data/defs';
import type { Command, CommandInfo, FoeView, HeroView, Intent, TurnEntry } from '../../sim';
import { flowCells, keyLegend, surgeRing } from '../components';
import { h } from '../el';
import { icon, type IconName } from './icons';
import './battle.css';

export interface Who {
  name: string;
  kind: string;
  letter: string | null;
  boss: boolean;
}

export interface ChoosePorts {
  preview(cmd: Command | null): void;
  pickAt(x: number, y: number): string | null;
  mark(ids: string[] | null, focus: string | null): void;
  tap(kind: 'tap' | 'confirm' | 'back' | 'error'): void;
}

export interface Choice {
  cmd: Command;
  info: CommandInfo;
}

export interface VictoryData {
  title: string;
  encounter: string;
  xp: number | null;
  levels: { level: number; maxHp: number; str: number }[];
  items: { id?: string; name: string; count: number }[];
  cores: { id?: string; name: string }[] | string[];
  lines: string[];
}

export interface ScreenBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface FightRegion extends ScreenBox {
  avoid?: ScreenBox[];
  tallest?: number;
}

type PanelMode = 'none' | 'main' | 'arts' | 'items' | 'target';
type PopKind =
  | 'dmg'
  | 'dmg-weak'
  | 'dmg-crit'
  | 'dmg-small'
  | 'dmg-hero'
  | 'dmg-tick'
  | 'heal'
  | 'grade'
  | 'grade-perfect'
  | 'grade-parry'
  | 'call-weak'
  | 'call-break'
  | 'call-interrupt'
  | 'call'
  | 'note';

interface Footprint {
  up: number;
  down: number;
  half: number;
}
const HINT_LEAD_MS = 420;
const bigScreen = (): boolean => Math.min(window.innerWidth, window.innerHeight) >= 600;

const FP_POP: Footprint = { up: 1.08, down: 0.35, half: 0.58 };
const FP_CALL: Footprint = { up: 0.66, down: 0.59, half: 0.6 };

function boxOverlap(a: ScreenBox, b: ScreenBox): number {
  return (
    Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
  );
}

function discOverlap(b: ScreenBox, d: { x: number; y: number; r: number }): number {
  const nx = Math.max(b.x0, Math.min(d.x, b.x1));
  const ny = Math.max(b.y0, Math.min(d.y, b.y1));
  if ((nx - d.x) ** 2 + (ny - d.y) ** 2 >= d.r * d.r) return 0;
  return Math.max(1, boxOverlap(b, { x0: d.x - d.r, y0: d.y - d.r, x1: d.x + d.r, y1: d.y + d.r }));
}

function outerSide(T: ScreenBox, others: readonly ScreenBox[], reach: number): -1 | 0 | 1 {
  const mid = (T.x0 + T.x1) / 2;
  let lean = 0;
  for (const o of others) {
    const ox = Math.min(T.x1 + reach, o.x1) - Math.max(T.x0 - reach, o.x0);
    const oy = Math.min(T.y1, o.y1) - Math.max(T.y0, o.y0);
    if (ox > 0 && oy > 0) lean += Math.sign(mid - (o.x0 + o.x1) / 2) * ox;
  }
  return lean < 0 ? -1 : lean > 0 ? 1 : 0;
}

function strayed(b: ScreenBox, own: ScreenBox, others: readonly ScreenBox[]): number {
  const SPARE = 8;
  const x = (b.x0 + b.x1) / 2;
  const y = (b.y0 + b.y1) / 2;
  const d = (o: ScreenBox): number => Math.hypot(x - (o.x0 + o.x1) / 2, y - (o.y0 + o.y1) / 2);
  const mine = d(own);
  let worst = 0;
  for (const o of others) worst = Math.max(worst, mine + SPARE - d(o));
  return worst > 0 ? worst + 1 : 0;
}

function popRank(kind: PopKind): number {
  if (kind.startsWith('dmg') || kind === 'heal') return 0;
  if (kind.startsWith('grade')) return 1;
  if (kind === 'call-weak') return 2;
  if (kind === 'call-break' || kind === 'call-interrupt') return 3;
  return 4;
}

interface LivePop {
  el: HTMLElement;
  group: string;
  rank: number;
  born: number;
  w: number;
  h: number;
  fp: Footprint;
  box: ScreenBox;
  placed: boolean;
}

const KIND_TINT: Record<string, string> = {
  hero: '#c98a4a',
  trooper: '#5a6a80',
  drone: '#8a4a48',
  crawler: '#6c7060',
  warden: '#3d4a5e',
};

const ELEMENT_ICON: Record<Element, IconName> = {
  fire: 'fire',
  wind: 'wind',
  frost: 'frost',
  volt: 'volt',
};

const INTENT_ICON: Record<Intent['kind'], IconName> = {
  attack: 'attack',
  heavy: 'heavy',
  ailment: 'ailment',
  guard: 'shell',
  call: 'call',
  channel: 'channel',
  overload: 'overload',
};

class GhostBar {
  readonly el: HTMLDivElement;
  private readonly fill: HTMLElement;
  private readonly ghost: HTMLElement;
  private v = 1;
  private timer = 0;
  constructor(cls: string) {
    this.ghost = h('b.ghost');
    this.fill = h('i.fill');
    this.el = h(`div.bt-bar.${cls}`, { role: 'meter', 'aria-valuemin': '0' }, this.ghost, this.fill);
  }
  set(v: number, max: number, instant = false): void {
    const f = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
    const down = f < this.v;
    this.v = f;
    this.el.setAttribute('aria-valuenow', String(Math.round(v)));
    this.el.setAttribute('aria-valuemax', String(Math.round(max)));
    this.el.classList.toggle('low', f <= 0.25);
    window.clearTimeout(this.timer);
    if (instant) {
      this.el.classList.add('instant');
      this.fill.style.setProperty('--v', f.toFixed(4));
      this.ghost.style.setProperty('--v', f.toFixed(4));
      void this.el.offsetWidth;
      this.el.classList.remove('instant');
      return;
    }
    if (down) {
      this.fill.style.setProperty('--v', f.toFixed(4));
      this.timer = window.setTimeout(() => this.ghost.style.setProperty('--v', f.toFixed(4)), 380);
    } else {
      this.ghost.style.setProperty('--v', f.toFixed(4));
      this.fill.style.setProperty('--v', f.toFixed(4));
    }
  }
}

function art(file: string, fallback: IconName): HTMLElement | SVGSVGElement {
  const rel = `ui/${file}.webp`;
  return hasAsset(rel) ? h('img.bt-art', { src: assetUrl(rel), alt: '', draggable: 'false' }) : icon(fallback);
}
const coreArt = (el: Element | null, fallback: IconName): HTMLElement | SVGSVGElement =>
  art(`core_${el ?? 'mend'}`, fallback);
const itemArt = (id: string | null): HTMLElement | SVGSVGElement => art(`item_${id ?? 'tonic'}`, 'item');

function portrait(who: Who, cls = ''): HTMLElement {
  const key = who.kind === 'hero' ? 'neri' : who.kind;
  const file = `ui/portrait_${key}.webp`;
  const el = h(`div.bt-face${cls ? '.' + cls : ''}`);
  el.style.setProperty('--tint', KIND_TINT[who.kind] ?? '#556070');
  if (hasAsset(file)) el.appendChild(h('img', { src: assetUrl(file), alt: '', draggable: 'false' }));
  else el.appendChild(h('span.initial', who.name.charAt(0)));
  if (who.letter) el.appendChild(h('span.letter', who.letter));
  return el;
}

class Chip {
  readonly el: HTMLButtonElement;
  readonly bar = new GhostBar('foe');
  private readonly weak: HTMLElement;
  private readonly tried: HTMLElement;
  private readonly pips: HTMLElement;
  private readonly intentEl: HTMLElement;
  private readonly tags: HTMLElement;
  x = -999;
  y = -999;
  w = 120;
  hgt = 60;
  head = { x: 0, y: 0, half: 0 };
  visible = false;
  constructor(
    readonly id: string,
    readonly who: Who,
    onPick: (id: string) => void,
  ) {
    this.weak = h('span.weak');
    this.tried = h('span.tried');
    this.pips = h('span.pips');
    this.intentEl = h('span.intent');
    this.tags = h('span.tags');
    this.el = h<'button'>(
      'button.bt-chip',
      { type: 'button', tabindex: '-1', 'aria-label': who.name },
      h('span.row.top', h('span.name.on-picture', who.name), this.weak, this.tried),
      this.bar.el,
      h('span.row.bottom', this.pips, this.tags, this.intentEl),
    );
    if (who.boss) this.el.classList.add('boss');
    this.el.addEventListener('click', () => onPick(id));
  }
  setWeak(el: Element | '?', notWeak: Element[]): void {
    this.weak.replaceChildren();
    if (el === '?') {
      this.weak.className = 'weak unknown';
      this.weak.appendChild(h('span.q', '?'));
      this.weak.title = 'Weakness not yet found';
    } else {
      this.weak.className = `weak el-${el}`;
      this.weak.appendChild(icon(ELEMENT_ICON[el]));
      this.weak.title = `Weak to ${ELEMENTS[el].name.toLowerCase()}`;
    }
    this.tried.replaceChildren(
      ...(el === '?' ? notWeak : []).map((t) =>
        h(`span.no.el-${t}`, { title: `Not ${ELEMENTS[t].name.toLowerCase()}` }, icon(ELEMENT_ICON[t])),
      ),
    );
  }
  setPoise(p: number, max: number, broken: boolean): void {
    const kids: HTMLElement[] = [];
    for (let i = 0; i < max; i++) kids.push(h(`i${i < p ? '.on' : ''}`));
    this.pips.replaceChildren(...kids);
    this.pips.setAttribute('aria-label', `Poise ${p} of ${max}`);
    this.el.classList.toggle('broken', broken);
  }
  setIntent(i: Intent | null, overload: number | null, broken: boolean): void {
    this.intentEl.replaceChildren();
    this.intentEl.className = 'intent';
    if (broken) {
      this.intentEl.classList.add('is-broken');
      this.intentEl.append(icon('broken'), h('span.t.on-picture', 'Broken'));
      return;
    }
    if (!i) return;
    this.intentEl.classList.add(`k-${i.kind}`);
    if (i.windup > 0) this.intentEl.classList.add('winding');
    const gun = MOVES[i.move]?.ranged;
    this.intentEl.appendChild(icon(gun ? (i.kind === 'heavy' ? 'aim' : 'shot') : INTENT_ICON[i.kind]));
    if (i.kind === 'overload' || (i.kind === 'channel' && overload !== null)) {
      this.intentEl.appendChild(
        h('span.t.num.on-picture', overload !== null ? `Overload in ${overload}` : `Overload ${i.num}`),
      );
    } else if (i.num > 0) this.intentEl.appendChild(h('span.t.num.on-picture', String(i.num)));
    else
      this.intentEl.appendChild(
        h('span.t.on-picture', i.kind === 'guard' ? 'Shell up' : i.kind === 'call' ? 'Call' : i.name),
      );
    this.intentEl.title = `${i.name}${i.windup > 0 ? (gun ? ', taking aim' : ', winding up') : ''}`;
  }
  setTag(tag: 'shelled' | 'windup' | 'burn', on: boolean): void {
    const ex = this.tags.querySelector(`.tag-${tag}`);
    if (on && !ex)
      this.tags.appendChild(
        h(`span.tag.tag-${tag}`, icon(tag === 'shelled' ? 'shell' : tag === 'windup' ? 'windup' : 'burn')),
      );
    else if (!on && ex) ex.remove();
  }
}

export class Hud {
  readonly root: HTMLDivElement;
  private readonly tapLayer: HTMLDivElement;
  private readonly world: HTMLDivElement;
  private readonly pops: HTMLDivElement;
  private speed = 1;
  private readonly lineEl: HTMLDivElement;
  private readonly lineRow: HTMLDivElement;
  private readonly lineName: HTMLDivElement;
  private lineLabel = '';
  private captionText: string | null = null;
  private previewing = false;
  private readonly hintEl: HTMLDivElement;
  private readonly bottom: HTMLDivElement;
  private readonly status: HTMLDivElement;
  private readonly heroName: HTMLElement;
  private readonly heroLevel: HTMLElement;
  private readonly heroHpNum: HTMLElement;
  private readonly heroBar = new GhostBar('hero');
  private readonly flowMeter = flowCells(5);
  private readonly surgeMeter = surgeRing();
  private readonly surgeNum: HTMLElement;
  private readonly heroTags: HTMLElement;
  private readonly cmds: HTMLDivElement;
  private readonly surgeSlot: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly sub: HTMLDivElement;
  readonly ringLayer: HTMLDivElement;
  private readonly bannerEl: HTMLDivElement;
  private readonly bloomEl: HTMLDivElement;
  private readonly screen: HTMLDivElement;
  private readonly safeProbe: HTMLDivElement;
  private live: LivePop[] = [];
  private readonly columns = new Map<
    string,
    { box: ScreenBox; point: boolean; pick: number; body: ScreenBox; others: ScreenBox[] }
  >();
  private popSeq = 0;
  private readonly chips = new Map<string, Chip>();
  private readonly faces = new Map<string, HTMLElement>();
  private readonly who = new Map<string, Who>();
  private mode: PanelMode = 'none';
  private lineEntries: TurnEntry[] = [];
  private bannerTimer = 0;
  private hintTimer = 0;
  private chooser: {
    commands: CommandInfo[];
    ports: ChoosePorts;
    resolve: (c: Choice) => void;
    stack: PanelMode[];
    pending: CommandInfo | null;
  } | null = null;
  private panelResolve: ((v: string) => void) | null = null;
  private readonly offs: (() => void)[] = [];

  constructor(parent: HTMLElement) {
    this.tapLayer = h('div.bt-tap');
    this.world = h('div.bt-world');
    this.pops = h('div.bt-pops', { 'aria-hidden': 'true' });
    this.lineRow = h('div.bt-line-row');
    this.lineName = h('div.bt-line-name.on-picture', { 'aria-live': 'polite' });
    this.lineEl = h('div.bt-line', { role: 'list', 'aria-label': 'Turn order' }, this.lineRow, this.lineName);
    this.hintEl = h('div.bt-hint', { role: 'status', 'aria-live': 'polite' });
    this.heroName = h('span.name.display', 'Neri');
    this.heroLevel = h('span.lv.num', '');
    this.heroHpNum = h('span.hpnum.num', '');
    this.surgeNum = h('span.surge-label', 'Surge');
    this.heroTags = h('span.tags');
    this.status = h(
      'div.bt-status',
      h('div.row.a', this.heroName, this.heroLevel, this.heroTags, this.heroHpNum),
      this.heroBar.el,
      h(
        'div.row.b',
        h('span.flow-label', 'Flow'),
        this.flowMeter.el,
        h('span.surge-wrap', this.surgeMeter.el, this.surgeNum),
      ),
    );
    this.surgeSlot = h('div.bt-surge-slot');
    this.grid = h('div.bt-grid');
    this.sub = h('div.bt-sub');
    this.cmds = h('div.bt-cmds', { role: 'group', 'aria-label': 'Commands' }, this.surgeSlot, this.grid, this.sub);
    const keys = finePointer
      ? keyLegend(
          [
            ['Arrows', 'Choose'],
            ['Enter', 'Confirm'],
            ['Esc', 'Back'],
            ['Space', 'Timed hits'],
          ],
          'bt-keys',
        )
      : null;
    this.bottom = h('div.bt-bottom', this.status, this.hintEl, this.cmds, keys);
    this.ringLayer = h('div.bt-ring-layer', { 'aria-hidden': 'true' });
    this.bannerEl = h('div.bt-banner', { 'aria-live': 'polite' });
    this.bloomEl = h('div.bt-bloom');
    this.screen = h('div.bt-screen');
    this.safeProbe = h('div.safe.bt-safe-probe', { 'aria-hidden': 'true' });
    this.root = h(
      'div.bt',
      { 'data-mode': 'none' },
      this.safeProbe,
      this.tapLayer,
      this.world,
      this.lineEl,
      this.bottom,
      this.ringLayer,
      this.pops,
      this.bannerEl,
      this.bloomEl,
      this.screen,
    );
    parent.appendChild(this.root);
    this.tapLayer.addEventListener('pointerdown', (e) => this.onTapLayer(e));
    this.restGrid();
    this.placeHint();
    this.watchLayout();
    this.watchRings();
  }

  destroy(): void {
    window.clearTimeout(this.bannerTimer);
    window.clearTimeout(this.hintTimer);
    window.clearTimeout(this.hintLead);
    for (const o of this.offs) o();
    this.root.remove();
  }

  setVisible(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  fightRegion(): FightRegion {
    const c = this.clearRect();
    const chipRoom = this.ending ? 12 : c.compact ? 6 : 60;
    return {
      x0: c.x0,
      y0: Math.min(c.y1 - 80, c.y0 + chipRoom),
      x1: c.x1,
      y1: c.y1,
      tallest: this.ending ? undefined : Math.min((c.y1 - c.y0) * 0.7, bigScreen() ? window.innerHeight * 0.36 : Infinity),
    };
  }

  clearRect(): ScreenBox & { compact: boolean } {
    const c = this.measureClear();
    if (this.ending) return c;
    for (const r of this.holds.values()) {
      c.x0 = Math.max(c.x0, r.x0);
      c.y0 = Math.max(c.y0, r.y0);
      c.x1 = Math.min(c.x1, r.x1);
      c.y1 = Math.min(c.y1, r.y1);
    }
    return c;
  }

  clearNow(): ScreenBox & { compact: boolean } {
    return this.measureClear();
  }

  private readonly holds = new Map<'room' | 'hint', ScreenBox>();
  private kit: CommandInfo[] | null = null;

  holdPanelRoom(on: boolean, commands?: CommandInfo[]): void {
    if (commands) this.kit = commands;
    const portrait = window.innerHeight >= window.innerWidth;
    if (!on || !portrait || this.ending || !this.kit) {
      if (this.holds.delete('room')) this.layoutNow();
      return;
    }
    const kit = this.kit;
    const mode = this.mode;
    const sub = [...this.sub.childNodes];
    const surge = [...this.surgeSlot.childNodes];
    let room = this.measureClear();
    const take = (): void => {
      const c = this.measureClear();
      room = { ...room, y1: Math.min(room.y1, c.y1) };
    };
    const plate = kit.find((x) => x.group === 'surge' && x.enabled);
    if (plate && !surge.length) {
      this.surgeSlot.replaceChildren(this.surgePlate(plate));
      this.root.dataset.mode = 'main';
      take();
    }
    for (const which of ['arts', 'items'] as const) {
      const list = kit.filter((x) => x.group === which);
      if (!list.length) continue;
      this.sub.replaceChildren(...this.listNodes(which, list));
      this.root.dataset.mode = which;
      take();
    }
    this.sub.replaceChildren(...sub);
    this.surgeSlot.replaceChildren(...surge);
    this.root.dataset.mode = mode;
    this.holds.set('room', room);
    this.layoutNow();
  }

  private layoutNow(): void {
    const c = this.clearRect();
    const l = this.lastClear;
    const moved = Math.max(Math.abs(c.x0 - l.x0), Math.abs(c.y0 - l.y0), Math.abs(c.x1 - l.x1), Math.abs(c.y1 - l.y1));
    if (moved < 6) return;
    this.lastClear = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
    this.onLayout?.();
  }

  private measureClear(): ScreenBox & { compact: boolean } {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const portrait = H >= W;
    const compact = !portrait && H <= 430;
    const sa = this.safeProbe.getBoundingClientRect();
    const sl = sa.width > 0 ? sa.left : 0;
    const sr = sa.width > 0 ? W - sa.right : 0;
    const st0 = sa.height > 0 ? sa.top : 0;
    const sb = sa.height > 0 ? H - sa.bottom : 0;
    const name = this.lineName.getBoundingClientRect();
    const row = this.lineRow.getBoundingClientRect();
    const hint = this.hintEl.parentElement === this.lineEl ? this.hintEl.getBoundingClientRect() : null;
    const lineBottom = Math.max(
      row.bottom,
      name.height > 0 ? name.bottom : 0,
      hint && hint.height > 0 ? hint.bottom : 0,
      st0 + 40,
    );
    if (this.ending) {
      if (portrait) {
        const b = this.bottom.getBoundingClientRect();
        const card = this.screen.querySelector('.bt-end')?.getBoundingClientRect();
        const top = Math.min(b.height > 0 ? b.top : H * 0.58, card && card.height > 0 ? card.top : H);
        return {
          x0: sl + 12,
          y0: st0 + 16,
          x1: W - sr - 12,
          y1: top - 14,
          compact,
        };
      }
      const panel = Math.min(W * 0.46, 420) + 40;
      return {
        x0: sl + 12,
        y0: st0 + 16,
        x1: Math.max(sl + 172, W - sr - panel),
        y1: H - sb - 12,
        compact,
      };
    }
    const top = lineBottom + 6;
    if (portrait) {
      const b = this.bottom.getBoundingClientRect();
      const bottomEdge = b.height > 0 ? b.top : H * 0.58;
      return {
        x0: sl + 12,
        y0: top,
        x1: W - sr - 12,
        y1: Math.max(top + 180, bottomEdge - 14),
        compact,
      };
    }
    const st = this.status.getBoundingClientRect();
    const cm = this.cmds.getBoundingClientRect();
    if (compact) {
      const x1 = cm.width > 0 ? cm.left - 10 : W * 0.78;
      const y1 = st.height > 0 ? st.top - 6 : H - sb - 60;
      return { x0: sl + 10, y0: top, x1, y1: Math.max(top + 140, y1), compact };
    }
    const restCmds = cm.width > 0 ? cm.bottom - 124 : H * 0.8;
    const y1 = (st.height > 0 ? Math.min(st.top, restCmds) : H * 0.8) - 8;
    return {
      x0: Math.max(sl + 12, W * 0.03),
      y0: top,
      x1: Math.min(W - sr - 12, W * 0.97),
      y1: Math.max(top + 160, y1),
      compact,
    };
  }

  private ending = false;
  setEnding(on: boolean): void {
    this.ending = on;
    this.root.classList.toggle('ending', on);
  }

  resize(): void {
    if (this.lineEntries.length) this.setLine(this.lineEntries);
    this.placeHint();
  }

  onLayout: (() => void) | null = null;
  private lastClear = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private layoutRaf = 0;
  private watchLayout(): void {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(this.layoutRaf);
      this.layoutRaf = requestAnimationFrame(() => {
        const c = this.clearRect();
        const l = this.lastClear;
        const moved = Math.max(
          Math.abs(c.x0 - l.x0),
          Math.abs(c.y0 - l.y0),
          Math.abs(c.x1 - l.x1),
          Math.abs(c.y1 - l.y1),
        );
        if (moved < 6) return;
        this.lastClear = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
        this.onLayout?.();
      });
    });
    ro.observe(this.bottom);
    ro.observe(this.lineEl);
    ro.observe(this.cmds);
    this.offs.push(() => {
      ro.disconnect();
      cancelAnimationFrame(this.layoutRaf);
    });
  }

  private ringing = false;
  setRinging(on: boolean): void {
    if (on === this.ringing) return;
    this.ringing = on;
    this.root.classList.toggle('ringing', on);
  }

  setActing(on: boolean): void {
    this.root.classList.toggle('acting', on);
  }

  setWho(id: string, who: Who): void {
    this.who.set(id, who);
  }

  setHero(v: HeroView): void {
    this.heroName.textContent = v.name;
    this.heroLevel.textContent = `Level ${v.level}`;
    this.heroHp(v.hp, v.maxHp, true);
    this.setFlow(v.flow);
    this.setSurge(v.surge, v.surgeMax);
    this.heroStatus('guard', v.guarding);
    this.heroStatus('burn', !!v.burn);
  }
  heroHp(hp: number, max: number, instant = false): void {
    this.heroBar.set(hp, max, instant);
    this.heroHpNum.textContent = `${Math.max(0, Math.round(hp))} / ${Math.round(max)}`;
    this.heroBar.el.setAttribute('aria-label', 'Neri’s health');
  }
  setLevel(level: number): void {
    this.heroLevel.textContent = `Level ${level}`;
  }
  setFlow(n: number): void {
    const before = this.flowMeter.el.querySelectorAll('.on').length;
    this.flowMeter.set(n);
    if (n > before) {
      this.flowMeter.el.classList.remove('gain');
      void this.flowMeter.el.getBoundingClientRect();
      this.flowMeter.el.classList.add('gain');
    }
  }
  setSurge(v: number, max: number): void {
    this.surgeMeter.set(max > 0 ? v / max : 0);
    this.surgeNum.textContent = v >= max ? 'Surge ready' : 'Surge';
    this.surgeNum.classList.toggle('ready', v >= max);
  }
  heroStatus(s: 'guard' | 'burn', on: boolean): void {
    const ex = this.heroTags.querySelector(`.tag-${s}`);
    if (on && !ex)
      this.heroTags.appendChild(
        h(`span.tag.tag-${s}`, icon(s === 'guard' ? 'guard' : 'burn'), h('span', s === 'guard' ? 'Guard' : 'Burn')),
      );
    else if (!on && ex) ex.remove();
  }

  foeAdd(v: FoeView, who: Who, onPick?: (id: string) => void): void {
    this.who.set(v.id, who);
    if (this.chips.has(v.id)) this.chips.get(v.id)!.el.remove();
    const c = new Chip(v.id, who, (id) => {
      if (onPick) onPick(id);
      else this.pickTarget(id);
    });
    this.chips.set(v.id, c);
    this.world.appendChild(c.el);
    this.foeUpdate(v, true);
    c.el.classList.add('enter');
  }
  foeUpdate(v: FoeView, instant = false): void {
    const c = this.chips.get(v.id);
    if (!c) return;
    c.bar.set(v.hp, v.maxHp, instant);
    c.setWeak(v.weak, v.notWeak);
    c.setPoise(v.poise, v.maxPoise, v.broken);
    c.setIntent(v.intent, v.overload, v.broken);
    c.setTag('shelled', v.guarding);
    c.el.classList.toggle('armoured', v.armoured);
    if (v.ko) this.foeKo(v.id);
  }
  foeHp(id: string, hp: number, max: number): void {
    this.chips.get(id)?.bar.set(hp, max);
  }
  foePoise(id: string, p: number, max: number, broken: boolean): void {
    this.chips.get(id)?.setPoise(p, max, broken);
  }
  foeWeak(id: string, el: Element | '?', notWeak: Element[], flash = false): void {
    const c = this.chips.get(id);
    if (!c) return;
    c.setWeak(el, notWeak);
    if (flash) {
      c.el.classList.remove('reveal');
      void c.el.offsetWidth;
      c.el.classList.add('reveal');
    }
  }
  foeIntent(id: string, i: Intent | null, overload: number | null, broken: boolean): void {
    this.chips.get(id)?.setIntent(i, overload, broken);
  }
  foeTag(id: string, tag: 'shelled' | 'windup' | 'burn', on: boolean): void {
    this.chips.get(id)?.setTag(tag, on);
  }
  foeKo(id: string): void {
    const c = this.chips.get(id);
    if (!c) return;
    c.el.classList.add('ko');
    window.setTimeout(() => {
      c.el.remove();
      this.chips.delete(id);
    }, 700);
  }
  foeClear(): void {
    for (const c of this.chips.values()) c.el.remove();
    this.chips.clear();
  }

  private besideHead(c: Chip, minX: number, maxX: number, ok: (x: number) => number | null): number | null {
    const { x, half } = c.head;
    for (const bx of [x + half + 10 + c.w / 2, x - half - 10 - c.w / 2])
      if (bx - c.w / 2 >= minX && bx + c.w / 2 <= maxX && ok(bx) !== null) return bx;
    return null;
  }

  placeChips(at: (id: string) => { x: number; y: number; ok: boolean; half?: number } | null): void {
    const cr = this.clearRect();
    const minX = cr.x0;
    const maxX = cr.x1;
    const minY = cr.y0;
    const list: Chip[] = [];
    for (const c of this.chips.values()) {
      const p = at(c.id);
      if (!p || !p.ok) {
        c.visible = false;
        c.el.style.opacity = '0';
        continue;
      }
      c.visible = true;
      c.w = c.el.offsetWidth || 120;
      c.hgt = c.el.offsetHeight || 56;
      c.x = Math.max(minX + c.w / 2, Math.min(maxX - c.w / 2, p.x));
      c.y = Math.min(cr.y1 - c.hgt, Math.max(minY, p.y - c.hgt - 6));
      c.head = { x: p.x, y: p.y, half: p.half ?? 0 };
      if (p.y - c.hgt - 6 < minY && p.half !== undefined) {
        const bx = this.besideHead(c, minX, maxX, (x) => x);
        if (bx !== null) {
          c.x = bx;
          c.y = Math.min(cr.y1 - c.hgt, Math.max(minY, p.y + 4));
        }
      }
      list.push(c);
    }
    const roomL = (c: Chip): number => Math.max(0, c.x - c.w / 2 - minX);
    const roomR = (c: Chip): number => Math.max(0, maxX - c.w / 2 - c.x);
    const hits = (c: Chip, x: number, y: number): boolean =>
      list.some(
        (o) =>
          o !== c && Math.abs(o.x - x) < (o.w + c.w) / 2 + 4 && Math.min(o.y + o.hgt, y + c.hgt) + 2 > Math.max(o.y, y),
      );
    list.sort((a, b) => a.x - b.x);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          const ox = (a.w + b.w) / 2 + 4 - Math.abs(a.x - b.x);
          const oy = Math.min(a.y + a.hgt, b.y + b.hgt) + 2 - Math.max(a.y, b.y);
          if (ox <= 0 || oy <= 0) continue;
          const [hi, lo] = a.y <= b.y ? [a, b] : [b, a];
          const [l, r] = a.x <= b.x ? [a, b] : [b, a];
          const aside = roomL(l) + roomR(r) >= ox;
          const sideways = (): void => {
            const dr = Math.min(roomR(r), Math.max(ox / 2, ox - roomL(l)));
            l.x -= Math.min(roomL(l), ox - dr);
            r.x += dr;
          };
          if (ox < 40 && aside) {
            sideways();
            continue;
          }
          if (hi.y - oy >= minY) {
            hi.y -= oy;
            continue;
          }
          const by = Math.min(cr.y1 - lo.hgt, Math.max(minY, lo.head.y + 4));
          const bx = this.besideHead(lo, minX, maxX, (x) => (hits(lo, x, by) ? null : x));
          if (bx !== null) {
            lo.x = bx;
            lo.y = by;
          } else if (lo.y + oy + lo.hgt <= cr.y1) lo.y += oy;
          else if (aside) sideways();
          else lo.y += oy;
        }
    }
    const live = this.live.filter((p) => p.el.isConnected).map((p) => p.box);
    if (live.length) {
      const boxOf = (c: Chip, x = c.x, y = c.y): ScreenBox => ({
        x0: x - c.w / 2,
        y0: y,
        x1: x + c.w / 2,
        y1: y + c.hgt,
      });
      const area = (a: ScreenBox, b: ScreenBox): number =>
        Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) *
        Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
      for (const c of list) {
        const others = [...live, ...list.filter((o) => o !== c).map((o) => boxOf(o))];
        const cost = (x: number, y: number): number => others.reduce((s, b) => s + area(boxOf(c, x, y), b), 0);
        if (cost(c.x, c.y) <= 4) continue;
        const fits = (x: number, y: number): boolean =>
          x - c.w / 2 >= minX && x + c.w / 2 <= maxX && y >= minY && y + c.hgt <= cr.y1;
        let best: [number, number] = [c.x, c.y];
        let bestCost = cost(c.x, c.y);
        let bestMove = 0;
        let from: [number, number][] = [[c.x, c.y]];
        for (let step = 0; step < 3 && bestCost > 4; step++) {
          const next: [number, number][] = [];
          for (const [fx, fy] of from)
            for (const b of others) {
              if (area(boxOf(c, fx, fy), b) <= 0) continue;
              next.push([fx, b.y0 - c.hgt - 2], [fx, b.y1 + 2], [b.x0 - c.w / 2 - 2, fy], [b.x1 + c.w / 2 + 2, fy]);
            }
          for (const [x, y] of next) {
            if (!fits(x, y)) continue;
            const k = cost(x, y);
            const m = Math.abs(x - c.x) * 1.2 + Math.abs(y - c.y);
            if (k < bestCost - 4 || (k <= bestCost + 4 && m < bestMove)) {
              best = [x, y];
              bestCost = k;
              bestMove = m;
            }
          }
          from = next.filter(([x, y]) => fits(x, y)).slice(0, 24);
        }
        [c.x, c.y] = best;
      }
    }
    for (const c of list) {
      c.x = Math.max(minX + c.w / 2, Math.min(maxX - c.w / 2, c.x));
      c.y = Math.min(cr.y1 - c.hgt, c.y);
      c.el.style.opacity = '';
      c.el.style.transform = `translate(${Math.round(c.x - c.w / 2)}px, ${Math.round(c.y)}px)`;
    }
  }

  setLine(entries: TurnEntry[], opts: { preview?: boolean; pushed?: string[]; gust?: boolean } = {}): void {
    if (!opts.preview) this.lineEntries = entries;
    const seen = new Set<string>();
    const portraitMode = window.innerHeight >= window.innerWidth;
    const compact = !portraitMode && window.innerHeight <= 430;
    const u = uiScale();
    const big = Math.round((compact ? 40 : portraitMode ? 50 : 52) * u);
    const small = Math.round((compact ? 34 : portraitMode ? 40 : 42) * u);
    const gap = Math.round((compact ? 6 : portraitMode ? 6 : 8) * u);
    let x = 0;
    this.lineEl.classList.toggle('preview', !!opts.preview);
    entries.forEach((e, i) => {
      seen.add(e.key);
      let el = this.faces.get(e.key);
      const who = this.who.get(e.id) ?? {
        name: e.id,
        kind: e.foe ?? 'hero',
        letter: null,
        boss: e.boss,
      };
      const size = i === 0 ? big : small;
      if (!el) {
        el = h('div.bt-slot', { role: 'listitem' }, portrait(who), h('span.badges'));
        el.dataset.key = e.key;
        el.style.transform = `translate(${x + Math.round(40 * u)}px, 0)`;
        el.style.opacity = '0';
        this.lineRow.appendChild(el);
        this.faces.set(e.key, el);
        void el.offsetWidth;
      }
      el.classList.toggle('now', i === 0);
      el.classList.toggle('hero', e.kind === 'hero');
      el.classList.toggle('boss', e.boss);
      el.classList.toggle('gust', !!opts.gust && !!opts.pushed?.includes(e.id));
      el.classList.toggle('pushed', !opts.gust && !!opts.pushed?.includes(e.id));
      el.classList.toggle('next-hero', !!opts.preview && e.kind === 'hero' && i > 0);
      el.style.setProperty('--size', `${size}px`);
      el.style.transform = `translate(${x}px, ${i === 0 ? 0 : (big - small) / 2}px)`;
      el.style.opacity = '';
      el.setAttribute(
        'aria-label',
        `${who.name}${i === 0 ? ', acting now' : ''}${e.marker ? `, ${MARKER_TEXT[e.marker]}` : ''}${e.count ? `, overload in ${e.count}` : ''}`,
      );
      const badges = el.querySelector('.badges') as HTMLElement;
      badges.replaceChildren();
      if (e.marker)
        badges.appendChild(
          h(`span.badge.m-${e.marker}`, { title: MARKER_TEXT[e.marker] }, icon(MARKER_ICON[e.marker])),
        );
      if (e.count !== null) badges.appendChild(h('span.count.num', String(e.count)));
      x += size + gap;
    });
    this.lineRow.style.width = `${Math.max(0, x - gap)}px`;
    for (const [k, el] of this.faces) {
      if (seen.has(k)) continue;
      this.faces.delete(k);
      el.classList.add('leave');
      window.setTimeout(() => el.remove(), 360);
    }
    const first = entries[0];
    const who = first ? this.who.get(first.id) : null;
    this.previewing = !!opts.preview;
    if (!opts.preview) this.lineLabel = who ? (first.kind === 'hero' ? `${who.name}’s turn` : who.name) : '';
    this.renderLineName();
  }
  clearPreview(): void {
    if (this.lineEl.classList.contains('preview')) this.setLine(this.lineEntries);
  }

  caption(text: string | null): void {
    this.captionText = text;
    this.renderLineName();
  }
  private renderLineName(): void {
    const t = this.previewing ? 'After this command' : (this.captionText ?? this.lineLabel);
    if (this.lineName.textContent !== t) this.lineName.textContent = t;
    this.lineName.classList.toggle('act', !this.previewing && !!this.captionText);
  }
  hint(text: string | null, ms = 0): void {
    window.clearTimeout(this.hintTimer);
    window.clearTimeout(this.hintLead);
    this.holds.delete('hint');
    if (!text) {
      this.hintEl.classList.remove('on');
      return;
    }
    const show = (): void => {
      this.holds.delete('hint');
      this.hintEl.classList.add('on');
      this.placeHint();
      if (ms > 0) this.hintTimer = window.setTimeout(() => this.hint(null), ms);
    };
    const was = this.hintEl.classList.contains('on');
    const before = this.clearRect();
    this.hintEl.replaceChildren(h('span.t', text));
    this.hintEl.classList.add('on');
    this.placeHint();
    const after = this.measureClear();
    if (!was) {
      this.hintEl.classList.remove('on');
      this.placeHint();
    }
    this.holds.set('hint', after);
    const held = this.clearRect();
    const takes =
      held.y1 < before.y1 - 6 || held.y0 > before.y0 + 6 || held.x0 > before.x0 + 6 || held.x1 < before.x1 - 6;
    if (was || this.ending || !takes) {
      show();
      return;
    }
    this.layoutNow();
    this.hintLead = window.setTimeout(show, HINT_LEAD_MS / this.speed);
  }
  private hintLead = 0;

  private placeHint(): void {
    const landscape = window.innerWidth > window.innerHeight;
    if (landscape) {
      if (this.hintEl.parentElement !== this.lineEl) this.lineEl.appendChild(this.hintEl);
    } else if (this.hintEl.parentElement !== this.bottom) this.bottom.insertBefore(this.hintEl, this.cmds);
    this.hintEl.style.fontSize = '';
    if (!landscape || !this.hintEl.classList.contains('on')) return;
    const base = parseFloat(getComputedStyle(this.hintEl).fontSize) || 15;
    for (let px = base; px >= 13 * uiScale(); px -= 0.5) {
      this.hintEl.style.fontSize = `${px}px`;
      if (this.hintEl.scrollWidth <= this.hintEl.clientWidth + 1) break;
    }
  }
  banner(title: string, sub: string | null, ms = 2200, kind = ''): void {
    window.clearTimeout(this.bannerTimer);
    this.bannerEl.className = `bt-banner on${kind ? ' ' + kind : ''}`;
    this.bannerEl.replaceChildren(h('div.title.display.on-picture', title));
    if (sub) this.bannerEl.append(h('div.sub.on-picture', sub));
    this.root.classList.add('bannering');
    this.bannerTimer = window.setTimeout(() => {
      this.bannerEl.classList.remove('on');
      this.root.classList.remove('bannering');
    }, ms);
  }

  setSpeed(v: number): void {
    this.speed = Math.max(0.05, v);
    this.root.style.setProperty('--bt-speed', String(this.speed));
  }

  pop(
    x: number,
    y: number,
    text: string,
    kind: PopKind,
    color?: string,
    near?: { id: string; box: ScreenBox; body?: ScreenBox; others?: ScreenBox[] },
  ): void {
    const el = h(`div.bt-pop.${kind}.on-picture`, text);
    if (near) el.dataset.for = near.id;
    if (color) el.style.setProperty('--c', color);
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    this.pops.appendChild(el);
    const life = (kind.startsWith('call') ? 1300 : kind.startsWith('grade') ? 900 : 1250) / this.speed;
    window.setTimeout(() => el.remove(), life);
    const w = el.offsetWidth;
    const ht = el.offsetHeight;
    if (!w || !ht) return;
    const now = performance.now();
    this.live = this.live.filter((p) => p.el.isConnected);
    for (const id of [...this.columns.keys()]) if (!this.live.some((p) => p.group === id)) this.columns.delete(id);
    const calls = near && kind.startsWith('call') ? `${near.id}~calls` : null;
    const group = calls && this.live.some((p) => p.group === calls) ? calls : (near?.id ?? `@${this.popSeq++}`);
    const col = this.columns.get(group);
    if (near)
      this.columns.set(group, {
        box: near.box,
        point: false,
        pick: col?.pick ?? -1,
        body: near.body ?? near.box,
        others: near.others ?? [],
      });
    else {
      const at = { x0: x, y0: y, x1: x, y1: y };
      this.columns.set(group, { box: at, point: true, pick: -1, body: at, others: [] });
    }
    const item: LivePop = {
      el,
      group,
      rank: popRank(kind),
      born: now,
      w,
      h: ht,
      fp: kind.startsWith('call') ? FP_CALL : FP_POP,
      box: { x0: x, y0: y, x1: x, y1: y },
      placed: false,
    };
    this.live.push(item);
    this.layoutColumn(group, item);
  }

  private layoutColumn(group: string, joining?: LivePop): void {
    const col = this.columns.get(group);
    const items = this.live
      .filter((p) => p.group === group && p.el.isConnected)
      .sort((a, b) => a.rank - b.rank || a.born - b.born);
    if (!col || !items.length) return;
    const cr = this.clearRect();
    const { boxes, discs } = this.popObstacles(group);
    const GAP = 2;
    const hts = items.map((p) => (p.fp.up + p.fp.down) * p.h + 6);
    const colH = hts.reduce((s, v) => s + v, 0) + GAP * (items.length - 1);
    const colW = Math.max(...items.map((p) => 2 * p.fp.half * p.w + 6));
    const T = col.box;
    const Tw = T.x1 - T.x0;
    const Th = T.y1 - T.y0;
    const mid = (T.x0 + T.x1) / 2;
    const cands: [number, number][] = [];
    if (col.point) {
      const first = items[0];
      const base = T.y0 + first.fp.down * first.h + 3;
      const step = hts[0] + GAP;
      for (const [dx, dy] of [
        [0, 0],
        [0, -1],
        [0, 1],
        [-0.6, 0],
        [0.6, 0],
        [0, -2],
        [-1.1, 0],
        [1.1, 0],
        [0, 2],
      ])
        cands.push([mid + dx * colW, base + dy * step]);
    } else {
      const right = T.x1 + colW / 2 + 4;
      const left = T.x0 - colW / 2 - 4;
      const side = outerSide(T, col.others, colW);
      if (!side)
        cands.push(
          [mid, T.y0 + 0.06 * Th],
          [right, T.y0 + 0.42 * Th],
          [left, T.y0 + 0.42 * Th],
          [mid, T.y0 + 0.32 * Th],
          [right, T.y0 + 0.75 * Th],
          [left, T.y0 + 0.75 * Th],
          [mid + Tw * 0.5, T.y0 - 0.1 * Th],
          [mid - Tw * 0.5, T.y0 - 0.1 * Th],
          [mid, T.y0 + 0.62 * Th],
        );
      else {
        const outer = side < 0 ? left : right;
        const inner = side < 0 ? right : left;
        cands.push(
          [mid + side * Tw * 0.5, T.y0 - 0.1 * Th],
          [outer, T.y0 + 0.42 * Th],
          [mid, T.y0 + 0.06 * Th],
          [mid, T.y0 - 0.2 * Th],
          [outer, T.y0 + 0.75 * Th],
          [mid, T.y0 + 0.32 * Th],
          [mid, T.y0 + 0.62 * Th],
          [mid - side * Tw * 0.5, T.y0 - 0.1 * Th],
          [inner, T.y0 + 0.42 * Th],
          [inner, T.y0 + 0.75 * Th],
        );
      }
    }
    const area = boxOverlap;
    const onDisc = discOverlap;
    const stack = (cx: number, bottom: number): { cx: number; boxes: ScreenBox[] } => {
      const x = Math.max(cr.x0 + colW / 2, Math.min(cr.x1 - colW / 2, cx));
      let b = Math.min(cr.y1, bottom);
      if (b - colH < cr.y0) b = Math.min(cr.y1, cr.y0 + colH);
      const out: ScreenBox[] = [];
      let y1 = b;
      for (let i = 0; i < items.length; i++) {
        const p = items[i];
        const hw = p.fp.half * p.w + 3;
        out.push({ x0: x - hw, y0: y1 - hts[i], x1: x + hw, y1 });
        y1 -= hts[i] + GAP;
      }
      return { cx: x, boxes: out };
    };
    const judge = (s: { boxes: ScreenBox[] }): number => {
      let hard = 0;
      let soft = 0;
      for (const b of s.boxes) {
        for (const o of boxes) hard += area(b, o);
        for (const d of discs) hard += onDisc(b, d);
        if (col.point) continue;
        soft += area(b, T) * 0.25;
        for (const o of col.others) soft += area(b, o) * 4;
        hard += strayed(b, col.body, col.others);
      }
      return (hard > 0 ? 1e7 + hard : 0) + soft;
    };
    let best: { cx: number; boxes: ScreenBox[] } | null = null;
    let bestScore = Infinity;
    let bestPick = -1;
    cands.forEach(([cx, bottom], i) => {
      const s = stack(cx, bottom);
      const score = judge(s) + i * 30 - (i === col.pick ? 120 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = s;
        bestPick = i;
      }
    });
    if (bestScore >= 1e7) {
      const [ax, ay] = cands[0];
      const STEP = Math.max(10, Math.sqrt(((cr.x1 - cr.x0) * (cr.y1 - cr.y0)) / 1500));
      for (let cx = cr.x0 + colW / 2; cx <= cr.x1 - colW / 2; cx += STEP)
        for (let bottom = cr.y0 + colH; bottom <= cr.y1; bottom += STEP) {
          const s = stack(cx, bottom);
          const score = judge(s) + 300 + Math.hypot(cx - ax, (bottom - ay) * 1.2);
          if (score < bestScore) {
            bestScore = score;
            best = s;
            bestPick = -1;
          }
        }
    }
    if (!best) return;
    const chosen: { cx: number; boxes: ScreenBox[] } = best;
    if (joining && joining.rank >= 2 && !group.endsWith('~calls')) {
      const drags = items.some(
        (p, i) =>
          p !== joining &&
          p.placed &&
          p.rank < 2 &&
          Math.hypot(chosen.boxes[i].x0 - p.box.x0, chosen.boxes[i].y1 - p.box.y1) > 24,
      );
      if (drags) {
        const calls = `${group}~calls`;
        joining.group = calls;
        this.columns.set(calls, { ...col, pick: this.columns.get(calls)?.pick ?? -1 });
        this.layoutColumn(calls);
        return;
      }
    }
    col.pick = bestPick;
    const lerp = (a: ScreenBox, b: ScreenBox, t: number): ScreenBox => ({
      x0: a.x0 + (b.x0 - a.x0) * t,
      y0: a.y0 + (b.y0 - a.y0) * t,
      x1: a.x1 + (b.x1 - a.x1) * t,
      y1: a.y1 + (b.y1 - a.y1) * t,
    });
    const blocked = (b: ScreenBox): boolean => boxes.some((o) => area(b, o) > 0) || discs.some((d) => onDisc(b, d) > 0);
    const ways = items.map((p, i) => ({ from: p.placed ? p.box : chosen.boxes[i], to: chosen.boxes[i] }));
    const glide = [0, 0.25, 0.5, 0.75].every((t) => {
      const bs = ways.map((w) => lerp(w.from, w.to, t));
      return bs.every((b, i) => !blocked(b) && bs.every((c, j) => j <= i || area(b, c) <= 0));
    });
    items.forEach((p, i) => {
      const b = chosen.boxes[i];
      const py = b.y1 - 3 - p.fp.down * p.h;
      const glides = p.placed && glide;
      p.box = b;
      if (p.placed && !glides) p.el.classList.remove('placed');
      p.el.style.left = `${Math.round(chosen.cx)}px`;
      p.el.style.top = `${Math.round(py)}px`;
      if (!glides) {
        void p.el.offsetWidth;
        p.el.classList.add('placed');
        p.placed = true;
      }
    });
  }

  private popObstacles(except: string): { boxes: ScreenBox[]; discs: { x: number; y: number; r: number }[] } {
    const now = performance.now();
    const boxes: ScreenBox[] = this.live.filter((p) => p.group !== except && p.el.isConnected).map((p) => p.box);
    for (const c of this.chips.values())
      if (c.visible) boxes.push({ x0: c.x - c.w / 2, y0: c.y, x1: c.x + c.w / 2, y1: c.y + c.hgt });
    for (const el of [this.hintEl, this.bannerEl])
      if (el.classList.contains('on')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0) boxes.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
      }
    const discs: { x: number; y: number; r: number }[] = [];
    if (this.expected && this.expected.until > now) discs.push({ ...this.expected, r: this.expected.r + 8 });
    for (const ring of this.ringLayer.children) {
      if (ring.classList.contains('done')) continue;
      const svg = ring.querySelector('svg')?.getBoundingClientRect();
      if (!svg || svg.width <= 0) continue;
      const r = Number(ring.querySelector('.closing')?.getAttribute('r') ?? 104);
      discs.push({ x: svg.left + svg.width / 2, y: svg.top + svg.height / 2, r: Math.max(r, 34) + 8 });
      const tip = ring.querySelector('.tip')?.getBoundingClientRect();
      if (tip && tip.width > 0) boxes.push({ x0: tip.left, y0: tip.top, x1: tip.right, y1: tip.bottom });
    }
    return { boxes, discs };
  }

  expectRing(at: { x: number; y: number; r: number } | null): void {
    this.expected = at && { ...at, until: performance.now() + 1600 / this.speed };
  }
  private expected: { x: number; y: number; r: number; until: number } | null = null;

  private watchRings(): void {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver((records) => {
      if (!records.some((r) => r.addedNodes.length)) return;
      this.expected = null;
      for (const id of new Set(this.live.filter((p) => p.el.isConnected).map((p) => p.group))) {
        const { boxes, discs } = this.popObstacles(id);
        const mine = this.live.filter((p) => p.group === id && p.el.isConnected).map((p) => p.box);
        if (mine.some((b) => boxes.some((o) => boxOverlap(b, o) > 0) || discs.some((d) => discOverlap(b, d) > 0)))
          this.layoutColumn(id);
      }
    });
    mo.observe(this.ringLayer, { childList: true });
    this.offs.push(() => mo.disconnect());
  }

  bloom(on: boolean): void {
    this.bloomEl.classList.toggle('on', on);
  }

  private setMode(m: PanelMode): void {
    this.mode = m;
    this.root.dataset.mode = m;
  }

  choose(commands: CommandInfo[], ports: ChoosePorts): Promise<Choice> {
    return new Promise((resolve) => {
      this.chooser = { commands, ports, resolve, stack: [], pending: null };
      this.openMain(true);
    });
  }

  async autoChoose(
    commands: CommandInfo[],
    choice: Choice,
    ports: ChoosePorts,
    wait: (s: number) => Promise<void>,
  ): Promise<void> {
    this.chooser = {
      commands,
      ports,
      resolve: () => undefined,
      stack: [],
      pending: null,
    };
    this.openMain(false);
    await wait(0.4);
    const info = choice.info;
    const mainId = info.group === 'arts' ? 'arts' : info.group === 'items' ? 'item' : info.id;
    const b = this.cmds.querySelector<HTMLElement>(`[data-id="${mainId}"]`);
    b?.classList.add('pressed');
    ports.tap('tap');
    await wait(0.22);
    b?.classList.remove('pressed');
    if (info.group === 'arts' || info.group === 'items') {
      this.openList(info.group === 'arts' ? 'arts' : 'items', false);
      await wait(0.35);
      const s = this.cmds.querySelector<HTMLElement>(`[data-id="${info.id}"]`);
      s?.classList.add('pressed');
      ports.tap('tap');
      await wait(0.22);
    }
    if (info.target === 'one') {
      const target = 'target' in choice.cmd ? (choice.cmd.target ?? null) : null;
      this.chooser.pending = info;
      this.openTarget(info, false);
      ports.mark(info.targets, target);
      await wait(0.25);
      if (target) this.cmds.querySelector<HTMLElement>(`[data-target="${target}"]`)?.classList.add('pressed');
      ports.tap('confirm');
      await wait(0.3);
    } else ports.tap('confirm');
    this.closeCommands();
  }

  closeCommands(): void {
    const c = this.chooser;
    this.chooser = null;
    if (this.holds.delete('room')) this.layoutNow();
    c?.ports.preview(null);
    c?.ports.mark(null, null);
    this.restGrid();
    this.sub.replaceChildren();
    this.surgeSlot.replaceChildren();
    this.setMode('none');
    this.tapLayer.classList.remove('live');
    for (const ch of this.chips.values()) ch.el.tabIndex = -1;
    this.root.classList.remove('targeting');
  }

  restGrid(): void {
    const mk = (id: string, ic: IconName | Node, label: string): HTMLButtonElement => {
      const b = this.cmdButton(id, ic, label, null, {
        disabled: true,
        primary: id === 'strike',
      });
      b.tabIndex = -1;
      b.classList.add('rest');
      return b;
    };
    this.grid.replaceChildren(
      mk('strike', 'strike', 'Strike'),
      mk('arts', 'arts', 'Arts'),
      mk('guard', 'guard', 'Guard'),
      mk('item', itemArt('tonic'), 'Item'),
    );
  }

  private finish(cmd: Command, info: CommandInfo): void {
    const c = this.chooser;
    if (!c) return;
    c.ports.tap('confirm');
    const r = c.resolve;
    this.closeCommands();
    r({ cmd, info });
  }

  private cmdButton(
    id: string,
    ic: IconName | Node,
    label: string,
    sub: string | null,
    opts: {
      disabled?: boolean;
      reason?: string | null;
      primary?: boolean;
      key?: string;
    } = {},
  ): HTMLButtonElement {
    const b = h<'button'>(
      `button.btn.bt-cmd${opts.primary ? '.primary-cmd' : ''}`,
      {
        type: 'button',
        'data-id': id,
        disabled: !!opts.disabled,
        'aria-keyshortcuts': opts.key,
      },
      typeof ic === 'string' ? icon(ic) : ic,
      h(
        'span.txt',
        h('span.lbl', label),
        sub || opts.reason ? h('span.sub', opts.disabled && opts.reason ? opts.reason : (sub ?? '')) : null,
      ),
      opts.key ? h('span.key.num', { 'aria-hidden': 'true' }, opts.key) : null,
    );
    return b;
  }

  private previewOf(info: CommandInfo): Command | null {
    if (info.command) return info.command;
    if (info.target === 'one' && info.targets.length) {
      if (info.kind === 'strike') return { kind: 'strike', target: info.targets[0] };
      if (info.kind === 'art' && info.art) return { kind: 'art', art: info.art, target: info.targets[0] };
    }
    return null;
  }

  private hookPreview(b: HTMLElement, info: CommandInfo | null): void {
    const show = (): void => {
      const c = this.chooser;
      if (!c) return;
      const cmd = info ? this.previewOf(info) : null;
      if (cmd) c.ports.preview(cmd);
    };
    const hide = (): void => this.chooser?.ports.preview(null);
    b.addEventListener('pointerenter', show);
    b.addEventListener('focus', show);
    b.addEventListener('pointerleave', hide);
    b.addEventListener('blur', hide);
  }

  private openMain(interactive: boolean): void {
    const c = this.chooser;
    if (!c) return;
    c.stack = [];
    c.pending = null;
    this.setMode('main');
    this.sub.replaceChildren();
    this.tapLayer.classList.remove('live');
    this.root.classList.remove('targeting');
    c.ports.mark(null, null);
    c.ports.preview(null);
    const byId = new Map(c.commands.map((x) => [x.id, x]));
    const strike = byId.get('strike');
    const guard = byId.get('guard');
    const arts = c.commands.filter((x) => x.group === 'arts');
    const items = c.commands.filter((x) => x.group === 'items');
    const surge = c.commands.find((x) => x.group === 'surge');
    const buttons: HTMLButtonElement[] = [];
    if (strike) {
      const b = this.cmdButton('strike', 'strike', strike.name, `+${strike.gain} Flow`, {
        disabled: !strike.enabled,
        reason: strike.reason,
        primary: true,
        key: '1',
      });
      b.addEventListener('click', () => this.pickCommand(strike));
      this.hookPreview(b, strike);
      buttons.push(b);
    }
    {
      const any = arts.some((a) => a.enabled);
      const minCost = arts.length ? Math.min(...arts.map((a) => a.cost.flow)) : 0;
      const b = this.cmdButton(
        'arts',
        'arts',
        'Arts',
        arts.length ? (any ? 'Spend Flow' : `Needs ${minCost} Flow`) : 'No Cores',
        { disabled: arts.length === 0, key: '2' },
      );
      if (!any && arts.length) b.classList.add('short');
      b.addEventListener('click', () => {
        c.ports.tap('tap');
        this.openList('arts', true);
      });
      buttons.push(b);
    }
    if (guard) {
      const b = this.cmdButton('guard', 'guard', guard.name, `+${guard.gain} Flow`, {
        disabled: !guard.enabled,
        reason: guard.reason,
        key: '3',
      });
      b.addEventListener('click', () => this.pickCommand(guard));
      this.hookPreview(b, guard);
      buttons.push(b);
    }
    {
      const any = items.some((a) => a.enabled);
      const left = items.reduce((n, x) => n + (x.count ?? 0), 0);
      const b = this.cmdButton(
        'item',
        itemArt(items[0]?.item ?? 'tonic'),
        'Item',
        left > 0 ? `${items.map((x) => `${x.name} ${x.count}`).join(', ')}` : 'None left',
        { disabled: left === 0, key: '4' },
      );
      if (!any && left > 0) b.classList.add('short');
      b.addEventListener('click', () => {
        c.ports.tap('tap');
        this.openList('items', true);
      });
      buttons.push(b);
    }
    this.grid.replaceChildren(...buttons);
    this.surgeSlot.replaceChildren();
    if (surge && surge.enabled) this.surgeSlot.appendChild(this.surgePlate(surge));
    if (interactive) this.focusFirst();
  }

  private surgePlate(surge: CommandInfo): HTMLButtonElement {
    const b = this.cmdButton('surge', 'storm', surge.name, 'Surge is full: three cuts, all foes', { key: '5' });
    b.classList.add('bt-surge');
    b.addEventListener('click', () => this.pickCommand(surge));
    this.hookPreview(b, surge);
    return b;
  }

  private openList(which: 'arts' | 'items', interactive: boolean): void {
    const c = this.chooser;
    if (!c) return;
    c.stack.push(this.mode);
    this.setMode(which);
    this.sub.replaceChildren(
      ...this.listNodes(
        which,
        c.commands.filter((x) => x.group === which),
      ),
    );
    if (interactive) this.focusFirst();
  }

  private listNodes(which: 'arts' | 'items', list: CommandInfo[]): HTMLElement[] {
    const rows: HTMLElement[] = [];
    for (const info of list) {
      const el = info.element;
      const ic: IconName = info.kind === 'item' ? 'item' : el ? ELEMENT_ICON[el] : 'mend';
      const pic = info.kind === 'item' ? itemArt(info.item) : coreArt(el, ic);
      const b = h<'button'>(
        `button.btn.bt-row${el ? '.el-' + el : info.art === 'restore' ? '.el-mend' : ''}`,
        { type: 'button', 'data-id': info.id, disabled: !info.enabled },
        pic,
      );
      const cost = h('span.cost');
      if (info.kind === 'art') {
        for (let i = 0; i < info.cost.flow; i++) cost.appendChild(h('i'));
        cost.setAttribute('aria-label', `${info.cost.flow} Flow`);
      } else if (info.count !== null) cost.appendChild(h('span.num', `${info.count} left`));
      b.append(
        h('span.txt', h('span.lbl', info.name), h('span.sub', info.enabled ? info.desc : (info.reason ?? info.desc))),
        cost,
      );
      if (!info.enabled) b.classList.add('short');
      b.addEventListener('click', () => this.pickCommand(info));
      this.hookPreview(b, info);
      rows.push(b);
    }
    const back = h<'button'>(
      'button.btn.quiet.bt-back',
      { type: 'button', 'data-id': 'back' },
      icon('back'),
      h('span', 'Back'),
    );
    back.addEventListener('click', () => this.back());
    return [h('div.bt-sub-head', h('div.bt-sub-title.display', which === 'arts' ? 'Arts' : 'Items'), back), ...rows];
  }

  private openTarget(info: CommandInfo, interactive: boolean): void {
    const c = this.chooser;
    if (!c) return;
    c.stack.push(this.mode);
    c.pending = info;
    this.setMode('target');
    this.root.classList.add('targeting');
    this.tapLayer.classList.add('live');
    const rows: HTMLElement[] = [];
    for (const id of info.targets) {
      const who = this.who.get(id);
      const b = h<'button'>(
        'button.btn.bt-target',
        { type: 'button', 'data-target': id },
        h('span.lbl', who?.name ?? id),
      );
      b.addEventListener('click', () => this.pickTarget(id));
      b.addEventListener('pointerenter', () => this.focusTarget(id, false));
      b.addEventListener('focus', () => this.focusTarget(id, false));
      rows.push(b);
      const chip = this.chips.get(id);
      if (chip) chip.el.tabIndex = 0;
    }
    const back = h<'button'>(
      'button.btn.quiet.bt-back',
      { type: 'button', 'data-id': 'back' },
      icon('back'),
      h('span', 'Back'),
    );
    back.addEventListener('click', () => this.back());
    this.sub.replaceChildren(
      h('div.bt-sub-head', h('div.bt-sub-title.display', `${info.name}: choose a target`), back),
      h('div.bt-targets', ...rows),
    );
    c.ports.mark(info.targets, info.targets[0] ?? null);
    const cmd = this.previewOf(info);
    if (cmd) c.ports.preview(cmd);
    if (interactive) this.focusFirst();
  }

  private focusTarget(id: string, move: boolean): void {
    const c = this.chooser;
    if (!c || !c.pending) return;
    c.ports.mark(c.pending.targets, id);
    const info = c.pending;
    if (info.kind === 'strike') c.ports.preview({ kind: 'strike', target: id });
    else if (info.kind === 'art' && info.art) c.ports.preview({ kind: 'art', art: info.art, target: id });
    if (move) this.cmds.querySelector<HTMLElement>(`[data-target="${id}"]`)?.focus();
  }

  private pickCommand(info: CommandInfo): void {
    const c = this.chooser;
    if (!c) return;
    if (!info.enabled) {
      c.ports.tap('error');
      return;
    }
    if (info.target === 'one') {
      c.ports.tap('tap');
      this.openTarget(info, true);
      return;
    }
    if (info.command) this.finish(info.command, info);
  }

  private pickTarget(id: string): void {
    const c = this.chooser;
    if (!c || this.mode !== 'target' || !c.pending) return;
    const info = c.pending;
    if (!info.targets.includes(id)) {
      c.ports.tap('error');
      return;
    }
    if (info.kind === 'strike') this.finish({ kind: 'strike', target: id }, info);
    else if (info.kind === 'art' && info.art) this.finish({ kind: 'art', art: info.art, target: id }, info);
  }

  private back(): void {
    const c = this.chooser;
    if (!c) return;
    const prev = c.stack.pop();
    c.ports.tap('back');
    c.ports.preview(null);
    c.ports.mark(null, null);
    this.tapLayer.classList.remove('live');
    this.root.classList.remove('targeting');
    if (!prev || prev === 'main') this.openMain(true);
    else {
      this.openList(prev === 'items' ? 'items' : 'arts', true);
      c.stack.pop();
    }
  }

  private onTapLayer(e: PointerEvent): void {
    const c = this.chooser;
    if (!c || this.mode !== 'target') return;
    const id = c.ports.pickAt(e.clientX, e.clientY);
    if (id) {
      e.preventDefault();
      this.pickTarget(id);
    }
  }

  private buttonsInPanel(): HTMLElement[] {
    return [...this.cmds.querySelectorAll<HTMLElement>('button:not([disabled])')].filter(
      (b) => b.offsetParent !== null,
    );
  }

  private focusFirst(): void {
    const bs = this.buttonsInPanel();
    (bs.find((b) => !b.classList.contains('bt-back')) ?? bs[0])?.focus({
      preventScroll: true,
    });
  }

  key(e: KeyboardEvent): boolean {
    if (this.panelResolve) {
      const bs = [...this.screen.querySelectorAll<HTMLElement>('button')];
      if (this.moveFocus(bs, e.code)) return true;
      if ((e.code === 'Enter' || e.code === 'Space') && !(document.activeElement instanceof HTMLButtonElement)) {
        bs[0]?.click();
        return true;
      }
      return false;
    }
    const c = this.chooser;
    if (!c || this.mode === 'none') return false;
    const code = e.code;
    if (code === 'Escape' || code === 'Backspace') {
      if (this.mode !== 'main') this.back();
      return true;
    }
    if (this.mode === 'main') {
      const map: Record<string, string> = {
        Digit1: 'strike',
        Digit2: 'arts',
        Digit3: 'guard',
        Digit4: 'item',
        Digit5: 'surge',
        Numpad1: 'strike',
        Numpad2: 'arts',
        Numpad3: 'guard',
        Numpad4: 'item',
        Numpad5: 'surge',
      };
      const id = map[code];
      if (id) {
        const b = this.cmds.querySelector<HTMLButtonElement>(`[data-id="${id}"]`);
        if (b && !b.disabled) b.click();
        else c.ports.tap('error');
        return true;
      }
    } else if (this.mode === 'arts' || this.mode === 'items') {
      const n = Number(code.replace(/^(Digit|Numpad)/, ''));
      if (code.match(/^(Digit|Numpad)[1-9]$/)) {
        const rows = [...this.sub.querySelectorAll<HTMLButtonElement>('.bt-row')];
        const b = rows[n - 1];
        if (b && !b.disabled) b.click();
        else c.ports.tap('error');
        return true;
      }
    }
    const bs = this.buttonsInPanel();
    if (this.mode === 'target') {
      const ts = [...this.cmds.querySelectorAll<HTMLElement>('.bt-target')];
      if (this.moveFocus(ts.concat(bs.filter((b) => !ts.includes(b))), code)) return true;
    } else if (this.moveFocus(bs, code)) return true;
    if ((code === 'Enter' || code === 'Space') && !this.cmds.contains(document.activeElement)) {
      bs[0]?.focus();
      return true;
    }
    return false;
  }

  private moveFocus(list: HTMLElement[], code: string): boolean {
    const dir =
      code === 'ArrowRight' || code === 'KeyD'
        ? 1
        : code === 'ArrowLeft' || code === 'KeyA'
          ? -1
          : code === 'ArrowDown' || code === 'KeyS'
            ? 2
            : code === 'ArrowUp' || code === 'KeyW'
              ? -2
              : 0;
    if (!dir || !list.length) return false;
    const cur = list.indexOf(document.activeElement as HTMLElement);
    let step = dir;
    if (this.mode !== 'main' && Math.abs(dir) === 2) step = Math.sign(dir);
    if (this.mode === 'main' && Math.abs(dir) === 2) {
      const surge = this.surgeSlot.querySelector('button');
      if (surge && cur <= 1 && dir < 0) {
        surge.focus();
        return true;
      }
      if (surge && document.activeElement === surge && dir > 0) {
        list.find((b) => b !== surge)?.focus();
        return true;
      }
    }
    let next = cur < 0 ? 0 : cur + step;
    if (next < 0) next = (next + list.length) % list.length;
    if (next >= list.length) next = next % list.length;
    list[next]?.focus();
    return true;
  }

  victory(d: VictoryData): Promise<void> {
    const rows: HTMLElement[] = [];
    if (d.xp !== null) rows.push(h('div.rw', h('span.k', 'Experience'), h('span.v.num', `+${d.xp}`)));
    for (const l of d.levels)
      rows.push(
        h('div.rw.lvl', h('span.k', `Level ${l.level}`), h('span.v.num', `Health ${l.maxHp}, strength ${l.str}`)),
      );
    for (const it of d.items)
      rows.push(
        h(
          'div.rw',
          h('span.k', 'Found'),
          h('span.v.with-art', itemArt(it.id ?? null), h('span', it.count > 1 ? `${it.name} ×${it.count}` : it.name)),
        ),
      );
    for (const c of d.cores) {
      const core = typeof c === 'string' ? { name: c } : c;
      const el = core.id && core.id !== 'mend' ? (core.id as Element) : null;
      rows.push(
        h(
          'div.rw.core',
          h('span.k', 'Core found'),
          h('span.v.with-art', core.id ? coreArt(el, el ? ELEMENT_ICON[el] : 'mend') : null, h('span', core.name)),
        ),
      );
    }
    const go = h<'button'>('button.btn.primary', { type: 'button' }, 'Continue');
    const panel = h(
      'div.panel.bt-end.victory',
      { role: 'dialog', 'aria-label': d.title },
      h('h2.display.title', d.title),
      h('div.enc', d.encounter),
      h('div.rows', ...rows),
      d.lines.length ? h('div.small', d.lines.join(' · ')) : null,
      h('div.btns', go),
    );
    this.screen.replaceChildren(panel);
    this.screen.classList.add('on');
    return new Promise((resolve) => {
      const done = (): void => {
        this.panelResolve = null;
        this.screen.classList.remove('on');
        this.screen.replaceChildren();
        resolve();
      };
      this.panelResolve = () => done();
      go.addEventListener('click', done);
      window.setTimeout(() => go.focus({ preventScroll: true }), 60);
    });
  }

  defeat(title: string, text: string): Promise<'retry' | 'giveup'> {
    const retry = h<'button'>('button.btn.primary', { type: 'button' }, 'Try again');
    const give = h<'button'>('button.btn.quiet', { type: 'button' }, 'Give up');
    const panel = h(
      'div.panel.bt-end.defeat',
      { role: 'dialog', 'aria-label': title },
      h('h2.display.title', title),
      h('p.text', text),
      h('div.btns', retry, give),
    );
    this.screen.replaceChildren(panel);
    this.screen.classList.add('on');
    return new Promise((resolve) => {
      const done = (v: 'retry' | 'giveup'): void => {
        this.panelResolve = null;
        this.screen.classList.remove('on');
        this.screen.replaceChildren();
        resolve(v);
      };
      this.panelResolve = (v) => done(v === 'giveup' ? 'giveup' : 'retry');
      retry.addEventListener('click', () => done('retry'));
      give.addEventListener('click', () => done('giveup'));
      window.setTimeout(() => retry.focus({ preventScroll: true }), 60);
    });
  }

  dismiss(v = 'first'): boolean {
    if (!this.panelResolve) return false;
    this.panelResolve(v);
    return true;
  }

  get panelOpen(): boolean {
    return !!this.panelResolve;
  }
  get panelMode(): PanelMode {
    return this.mode;
  }
}

const MARKER_TEXT: Record<NonNullable<TurnEntry['marker']>, string> = {
  heavy: 'heavy blow',
  windup: 'winding up',
  overload: 'Overload',
  recover: 'getting up',
};
const MARKER_ICON: Record<NonNullable<TurnEntry['marker']>, IconName> = {
  heavy: 'heavy',
  windup: 'windup',
  overload: 'overload',
  recover: 'recover',
};
