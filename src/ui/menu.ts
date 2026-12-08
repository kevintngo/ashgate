import { assetUrl, hasAsset } from '../core/assets';
import { finePointer } from '../core/device';
import { canFullscreen, isFullscreen, setFullscreen } from '../core/fullscreen';
import type { GameSave, Settings } from '../core/save';
import { ARTS, CORE_IDS, CORES, ELEMENTS, HERO, ITEMS, TIMING, growthAt, type CoreId } from '../data/defs';
import type { Action } from '../input/input';
import { button, focusables, healthBar, moveFocus, slider, stepControl, toggle } from './components';
import { clear, h } from './el';
import type { Modal } from './ui';

export type MenuTab = 'cores' | 'status' | 'settings';
const TABS: { id: MenuTab; label: string }[] = [
  { id: 'cores', label: 'Cores' },
  { id: 'status', label: 'Status' },
  { id: 'settings', label: 'Settings' },
];

export interface MenuHost {
  readonly run: GameSave;
  readonly settings: Settings;
  setSettings(patch: Partial<Settings>): void;
  setSockets(cores: CoreId[]): void;
  sfx(name: string): void;
  toTitle(): void;
}

const CONTROLS: readonly (readonly [string, readonly string[]])[] = [
  ['Move', ['W A S D', 'Arrows']],
  ['Use or confirm', ['Enter', 'Space']],
  ['Back', ['Esc']],
  ['Menu', ['M']],
  ['Battle commands', ['1 to 5']],
  ['Timed hits and Parry', ['Space']],
  ['Full screen', ['F']],
];

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const countWord = (n: number): string => WORDS[n] ?? String(n);

export const coreColor = (id: CoreId): string => {
  const el = CORES[id].element;
  return el ? ELEMENTS[el].color : '#ffe9b0';
};

export function coreArt(id: CoreId, cls = 'core-art'): HTMLElement {
  const f = `ui/core_${id}.webp`;
  if (hasAsset(f)) return h(`img.${cls}`, { src: assetUrl(f), alt: '', draggable: 'false' });
  return h(`span.${cls}.disc`, { style: { '--tint': coreColor(id) } as Partial<CSSStyleDeclaration>, 'aria-hidden': 'true' }, CORES[id].name[0]);
}

export class Menu implements Modal {
  readonly kind = 'menu';
  readonly el: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly tabBtns = new Map<MenuTab, HTMLButtonElement>();
  private note: HTMLElement | null = null;
  private fullSet: ((on: boolean) => void) | null = null;
  tab: MenuTab = 'cores';
  private closing = false;
  readonly closed: Promise<void>;
  private resolveClosed!: () => void;

  constructor(
    private readonly host: MenuHost,
    parent: HTMLElement,
    tab: MenuTab = 'cores',
  ) {
    this.closed = new Promise((res) => (this.resolveClosed = res));
    const onFull = (): void => this.fullSet?.(isFullscreen());
    document.addEventListener('fullscreenchange', onFull);
    void this.closed.then(() => document.removeEventListener('fullscreenchange', onFull));
    const tabs = h('div.m-tabs', { role: 'tablist', 'aria-label': 'Menu' });
    for (const t of TABS) {
      const b = h<'button'>('button.m-tab', { type: 'button', role: 'tab', 'aria-selected': 'false' }, t.label);
      b.addEventListener('click', () => {
        if (this.tab !== t.id) this.host.sfx('ui_tap');
        this.show(t.id);
      });
      this.tabBtns.set(t.id, b);
      tabs.appendChild(b);
    }
    const close = h<'button'>('button.m-close', { type: 'button', 'aria-label': 'Close the menu', title: 'Close (Escape)' }, h('i'));
    close.addEventListener('click', () => this.close());
    this.body = h('div.m-body', { role: 'tabpanel' });
    this.el = h('div.menu-wrap', h('div.panel.menu', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Menu' }, h('div.m-head', tabs, close), this.body));
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close();
    });
    parent.appendChild(this.el);
    this.show(tab, true);
  }

  show(tab: MenuTab, focus = true): void {
    this.tab = tab;
    for (const [id, b] of this.tabBtns) {
      b.classList.toggle('on', id === tab);
      b.setAttribute('aria-selected', String(id === tab));
    }
    clear(this.body);
    this.body.scrollTop = 0;
    this.body.appendChild(tab === 'cores' ? this.cores() : tab === 'status' ? this.status() : this.settingsTab());
    if (focus) window.setTimeout(() => focusables(this.body)[0]?.focus({ preventScroll: true }), 20);
  }

  private redraw(): void {
    const list = focusables(this.body);
    const i = list.indexOf(document.activeElement as HTMLElement);
    this.show(this.tab, false);
    const next = focusables(this.body);
    if (i >= 0 && next.length) next[Math.min(i, next.length - 1)].focus({ preventScroll: true });
  }

  private cores(): HTMLElement {
    const run = this.host.run;
    const sock = run.hero.cores;
    const owned = CORE_IDS.filter((c) => run.owned.includes(c));
    const sockets = h('div.sockets', { role: 'img', 'aria-label': `Sockets: ${sock.length ? sock.map((c) => CORES[c].name).join(', ') : 'empty'}` });
    for (let i = 0; i < HERO.sockets; i++) {
      const c = sock[i];
      sockets.appendChild(h(`div.socket${c ? '.filled' : ''}`, c ? coreArt(c, 'socket-art') : h('i')));
    }
    const list = h('div.core-list');
    for (const id of owned) {
      const core = CORES[id];
      const art = ARTS[core.art];
      const on = sock.includes(id);
      const b = h<'button'>(
        `button.core-card${on ? '.on' : ''}`,
        { type: 'button', 'aria-pressed': String(on), style: { '--tint': coreColor(id) } as Partial<CSSStyleDeclaration> },
        coreArt(id),
        h('span.cc-main', h('span.cc-name', core.name), h('span.cc-art', h('b', art.name), ` · ${art.cost} Flow`), h('span.cc-desc', art.desc)),
        h('span.cc-state', on ? 'In a socket' : 'Not socketed'),
      );
      b.addEventListener('click', () => this.toggleCore(id));
      list.appendChild(b);
    }
    this.note = h('p.m-note', { 'aria-live': 'polite' });
    const lead =
      owned.length > HERO.sockets
        ? `She has ${owned.length} Cores and the glaive has ${HERO.sockets} sockets. Choose a Core to take it out or put it in.`
        : `Choose a Core to take it out of its socket or put it back. Cores found: ${owned.length} of ${CORE_IDS.length}.`;
    return h('section.m-cores', h('p.m-lead', lead), sockets, list, this.note);
  }

  private toggleCore(id: CoreId): void {
    const cur = [...this.host.run.hero.cores];
    const i = cur.indexOf(id);
    if (i >= 0) {
      cur.splice(i, 1);
      this.host.sfx('ui_back');
    } else if (cur.length >= HERO.sockets) {
      this.host.sfx('ui_error');
      if (this.note) this.note.textContent = `All ${countWord(HERO.sockets)} sockets are full. Take a Core out first.`;
      return;
    } else {
      cur.push(id);
      this.host.sfx('ui_confirm');
    }
    this.host.setSockets(CORE_IDS.filter((c) => cur.includes(c)));
    this.redraw();
  }

  private status(): HTMLElement {
    const hero = this.host.run.hero;
    const g = growthAt(hero.level);
    const next = HERO.growth.find((r) => r.level === hero.level + 1);
    const pf = 'ui/portrait_neri.webp';
    const face = hasAsset(pf) ? h('img.st-face', { src: assetUrl(pf), alt: '' }) : h('span.st-face.disc', { 'aria-hidden': 'true' }, 'N');
    const hp = healthBar();
    hp.set(hero.hp, g.hp);
    const tonic = hero.items.tonic ?? 0;
    const row = (k: string, v: string): HTMLElement[] => [h('dt', k), h('dd.num', v)];
    return h(
      'section.m-status',
      h('div.st-head', face, h('div', h('div.st-name.display', HERO.name), h('div.st-sub', `Level ${hero.level}`))),
      h('div.st-hp', h('span.set-label', 'Health'), hp.el),
      h(
        'dl.st-grid',
        ...row('Experience', next ? `${hero.xp} (${next.xp - hero.xp} to level ${next.level})` : `${hero.xp} (highest level)`),
        ...row('Strength', String(g.str)),
        ...row('Speed', String(g.spd)),
        ...row('Tonics', `${tonic} of ${ITEMS.tonic.max}`),
        ...row('Cores', `${this.host.run.owned.length} of ${CORE_IDS.length} found`),
      ),
    );
  }

  private settingsTab(): HTMLElement {
    const s = this.host.settings;
    let tick = 0;
    const music = slider('Music volume', s.music, (v) => this.host.setSettings({ music: v }));
    const sound = slider(
      'Sound volume',
      s.sfx,
      (v) => this.host.setSettings({ sfx: v }),
      {
        onCommit: () => {
          const now = performance.now();
          if (now - tick > 120) this.host.sfx('ui_tap');
          tick = now;
        },
      },
    );
    const assist = toggle('Timing assist', s.timingAssist, (on) => {
      this.host.sfx('ui_tap');
      this.host.setSettings({ timingAssist: on });
    }, TIMING.assistNote);
    const title = button('Back to title', () => this.host.toTitle(), { kind: 'quiet' });
    title.classList.add('m-title-btn');
    let full: HTMLElement | null = null;
    if (canFullscreen()) {
      const t = toggle(
        'Full screen',
        isFullscreen(),
        (on) => {
          this.host.sfx('ui_tap');
          void setFullscreen(on);
        },
        finePointer ? 'Press F at any time.' : undefined,
      );
      this.fullSet = t.set;
      full = t.el;
    }
    const controls = finePointer
      ? h(
          'div.m-controls',
          h('h3.m-sub', 'Controls'),
          h(
            'dl.m-keys',
            ...CONTROLS.flatMap(([what, keys]) => [h('dt', what), h('dd', ...keys.flatMap((k, i) => (i ? [' or ', h('kbd', k)] : [h('kbd', k)])))]),
          ),
          h('p.m-small', 'The mouse works everywhere, and so does a gamepad.'),
        )
      : null;
    return h('section.m-settings', music.el, sound.el, assist.el, full, controls, h('div.m-leave', title, h('p.m-small', 'Your progress is saved first.')));
  }

  action(a: Action): boolean {
    const act = document.activeElement as HTMLElement | null;
    if (a === 'back' || a === 'menu') this.close();
    else if (a === 'num1' || a === 'num2' || a === 'num3') {
      this.host.sfx('ui_tap');
      this.show(TABS[Number(a.slice(3)) - 1].id);
    } else if (a === 'left' || a === 'right') {
      const d = a === 'left' ? -1 : 1;
      if (!stepControl(act && this.body.contains(act) ? act : null, d)) {
        const i = TABS.findIndex((t) => t.id === this.tab);
        this.host.sfx('ui_tap');
        this.show(TABS[(i + d + TABS.length) % TABS.length].id);
      }
    } else if (a === 'up' || a === 'down') {
      if (moveFocus(focusables(this.body), a === 'up' ? -1 : 1)) this.host.sfx('ui_tap');
    } else if (a === 'confirm') {
      if (act && this.el.contains(act) && act instanceof HTMLButtonElement) act.click();
    }
    return true;
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.host.sfx('ui_back');
    this.el.classList.add('out');
    window.setTimeout(() => this.el.remove(), 160);
    this.resolveClosed();
  }
}
