import type { Action } from '../input/input';
import { h } from './el';

export function focusables(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button:not([disabled]), [role="slider"], [data-nav]')].filter((e) => e.offsetParent !== null || e === document.activeElement);
}

export function moveFocus(list: HTMLElement[], d: number): HTMLElement | null {
  if (!list.length) return null;
  const i = list.indexOf(document.activeElement as HTMLElement);
  const n = i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length;
  list[n].focus({ preventScroll: false });
  return list[n];
}

const STEPPERS = new WeakMap<HTMLElement, (d: number) => void>();
export function stepControl(el: Element | null, d: number): boolean {
  const f = el ? STEPPERS.get(el as HTMLElement) : undefined;
  if (!f) return false;
  f(d);
  return true;
}

export interface DialogOpts {
  kind?: string;
  place?: 'bottom' | 'center';
  speaker?: string;
  title?: string;
  art?: string | null;
  artInitial?: { letter: string; color: string };
  body: (string | Node)[];
  options: (string | { label: string; primary?: boolean; quiet?: boolean })[];
  cancel?: number;
  tapIndex?: number;
}

export class Dialog {
  readonly el: HTMLDivElement;
  readonly result: Promise<number>;
  private readonly buttons: HTMLButtonElement[] = [];
  private resolve!: (i: number) => void;
  private readonly born = performance.now();
  private done = false;

  constructor(
    private readonly opts: DialogOpts,
    private readonly sfx: (name: string) => void,
  ) {
    this.result = new Promise((res) => (this.resolve = res));
    const art = opts.art
      ? h('img.dlg-art', { src: opts.art, alt: '', draggable: 'false' })
      : opts.artInitial
        ? h('div.dlg-art.disc', { style: { '--tint': opts.artInitial.color } as Partial<CSSStyleDeclaration> }, opts.artInitial.letter)
        : null;
    opts.options.forEach((o, i) => {
      const label = typeof o === 'string' ? o : o.label;
      const primary = typeof o === 'string' ? i === 0 : !!o.primary;
      const quiet = typeof o === 'string' ? false : !!o.quiet;
      const b = h<'button'>(`button.btn${primary ? '.primary' : ''}${quiet ? '.quiet' : ''}`, { type: 'button' }, label);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.pick(i);
      });
      this.buttons.push(b);
    });
    this.el = h(
      `div.panel.dlg.dlg-${opts.place ?? 'bottom'}${opts.kind ? '.dlg-' + opts.kind : ''}`,
      { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title ?? opts.speaker ?? 'Message' },
      art,
      h(
        'div.dlg-main',
        opts.speaker ? h('div.speaker', opts.speaker) : null,
        opts.title ? h('h2.dlg-title', opts.title) : null,
        ...opts.body.map((b) => (typeof b === 'string' ? h('p.dlg-text', b) : b)),
        h('div.dlg-btns', ...this.buttons),
      ),
    );
  }

  focusFirst(): void {
    const i = Math.max(0, this.opts.options.findIndex((o) => typeof o !== 'string' && o.primary));
    window.setTimeout(() => this.buttons[i]?.focus({ preventScroll: true }), 30);
  }

  pick(i: number): void {
    if (this.done || performance.now() - this.born < 220) return;
    this.done = true;
    this.sfx(i === this.opts.cancel ? 'ui_back' : 'ui_confirm');
    this.el.classList.add('out');
    this.resolve(i);
  }

  action(a: Action): boolean {
    if (a === 'confirm') {
      const f = document.activeElement;
      const i = this.buttons.indexOf(f as HTMLButtonElement);
      this.pick(i >= 0 ? i : Math.max(0, this.opts.options.findIndex((o) => typeof o !== 'string' && o.primary)));
    } else if (a === 'back') {
      if (this.opts.cancel !== undefined) this.pick(this.opts.cancel);
    } else if (a === 'left' || a === 'up') {
      if (moveFocus(this.buttons, -1)) this.sfx('ui_tap');
    } else if (a === 'right' || a === 'down') {
      if (moveFocus(this.buttons, 1)) this.sfx('ui_tap');
    }
    return true;
  }

  tap(): void {
    if (this.opts.tapIndex !== undefined) this.pick(this.opts.tapIndex);
  }
}

export function slider(label: string, value: number, onInput: (v: number) => void, opts: { step?: number; onCommit?: () => void } = {}): { el: HTMLDivElement; set: (v: number) => void } {
  const step = opts.step ?? 0.05;
  const fill = h('b.fill');
  const knob = h('u.knob');
  const track = h('i.track', fill, knob);
  const num = h('span.num.value', '');
  const ctl = h('div.slider.hit', { role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '100' }, track);
  const el = h('div.set-row.slider-row', h('span.set-label', label), ctl, num);
  let v = value;
  const set = (x: number, fire = false): void => {
    v = Math.max(0, Math.min(1, Math.round(x / 0.01) * 0.01));
    ctl.style.setProperty('--v', v.toFixed(3));
    ctl.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    ctl.setAttribute('aria-valuetext', `${Math.round(v * 100)} percent`);
    num.textContent = `${Math.round(v * 100)}%`;
    if (fire) onInput(v);
  };
  set(value);
  const fromX = (x: number): void => {
    const r = track.getBoundingClientRect();
    set((x - r.left) / Math.max(1, r.width), true);
  };
  let dragging = -1;
  ctl.addEventListener('pointerdown', (e) => {
    dragging = e.pointerId;
    ctl.setPointerCapture(e.pointerId);
    ctl.focus({ preventScroll: true });
    fromX(e.clientX);
  });
  ctl.addEventListener('pointermove', (e) => {
    if (e.pointerId === dragging) fromX(e.clientX);
  });
  const end = (e: PointerEvent): void => {
    if (e.pointerId !== dragging) return;
    dragging = -1;
    opts.onCommit?.();
  };
  ctl.addEventListener('pointerup', end);
  ctl.addEventListener('pointercancel', end);
  STEPPERS.set(ctl, (d) => {
    set(v + d * step, true);
    opts.onCommit?.();
  });
  return { el, set: (x) => set(x) };
}

export function toggle(label: string, on: boolean, onChange: (on: boolean) => void, note?: string): { el: HTMLButtonElement; set: (on: boolean) => void } {
  const state = h('span.state', '');
  const el = h<'button'>('button.set-row.toggle', { type: 'button', role: 'switch' }, h('span.set-text', h('span.set-label', label), note ? h('span.set-note', note) : null), h('span.switch', h('i')), state);
  let v = on;
  const set = (x: boolean): void => {
    v = x;
    el.setAttribute('aria-checked', String(v));
    el.classList.toggle('on', v);
    state.textContent = v ? 'On' : 'Off';
  };
  set(on);
  el.addEventListener('click', () => {
    set(!v);
    onChange(v);
  });
  return { el, set };
}

export function button(label: string | Node, onClick: (e: MouseEvent) => void, opts: { kind?: 'primary' | 'quiet'; disabled?: boolean; title?: string } = {}): HTMLButtonElement {
  const b = h<'button'>(`button.btn${opts.kind ? '.' + opts.kind : ''}`, { type: 'button', title: opts.title, disabled: opts.disabled ?? false }, label);
  b.addEventListener('click', (e) => {
    if (b.disabled) return;
    onClick(e);
  });
  return b;
}

export function keyLegend(items: readonly (readonly [string, string])[], cls = ''): HTMLDivElement {
  return h(
    `div.keys${cls ? '.' + cls : ''}`,
    { role: 'note', 'aria-label': 'Keyboard controls' },
    ...items.map(([key, what]) => h('span.keys-item', h('kbd', key), what)),
  );
}

export function panel(title: string | null, ...kids: (Node | string)[]): HTMLDivElement {
  return h('div.panel', title ? h('h2.panel-title', title) : null, ...kids);
}

export class Toasts {
  readonly el = h('div.toasts', { role: 'status', 'aria-live': 'polite' });
  show(text: string, ms = 2600): void {
    const t = h('div.toast', text);
    this.el.appendChild(t);
    while (this.el.children.length > 3) this.el.firstElementChild?.remove();
    window.setTimeout(() => {
      t.classList.add('out');
      window.setTimeout(() => t.remove(), 320);
    }, ms);
  }
  clear(): void {
    this.el.replaceChildren();
  }
}

export class TextBox {
  private el: HTMLDivElement | null = null;
  private body: HTMLDivElement | null = null;
  private full = '';
  private shown = 0;
  private timer = 0;
  private resolve: (() => void) | null = null;
  speed = 48;

  constructor(private readonly parent: HTMLElement) {}

  get open(): boolean {
    return !!this.el;
  }

  say(text: string, opts: { speaker?: string; speed?: number } = {}): Promise<void> {
    this.close();
    this.full = text;
    this.shown = 0;
    this.body = h('div.text');
    this.el = h('div.panel.textbox', { role: 'dialog', 'aria-live': 'polite', 'aria-label': opts.speaker ?? 'Message' }, opts.speaker ? h('div.speaker', opts.speaker) : null, this.body, h('i.more'));
    this.el.addEventListener('click', (e) => {
      e.stopPropagation();
      this.advance();
    });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) opts = { ...opts, speed: 1e6 };
    this.parent.appendChild(this.el);
    const cps = opts.speed ?? this.speed;
    const t0 = performance.now();
    const tick = (): void => {
      if (!this.el || !this.body) return;
      const n = Math.min(this.full.length, Math.floor(((performance.now() - t0) / 1000) * cps));
      if (n !== this.shown) {
        this.shown = n;
        this.body.textContent = this.full.slice(0, n);
      }
      if (n < this.full.length) this.timer = requestAnimationFrame(tick);
      else this.el.classList.add('done');
    };
    this.timer = requestAnimationFrame(tick);
    return new Promise((res) => (this.resolve = res));
  }

  advance(): void {
    if (!this.el || !this.body) return;
    if (this.shown < this.full.length) {
      cancelAnimationFrame(this.timer);
      this.shown = this.full.length;
      this.body.textContent = this.full;
      this.el.classList.add('done');
      return;
    }
    this.close();
  }

  close(): void {
    cancelAnimationFrame(this.timer);
    this.el?.remove();
    this.el = this.body = null;
    const r = this.resolve;
    this.resolve = null;
    r?.();
  }
}

export class Fader {
  readonly el = h('div.fade');
  private anim: Animation | null = null;
  async to(to: number, ms = 400): Promise<void> {
    const from = Number(getComputedStyle(this.el).opacity) || 0;
    this.anim?.cancel();
    this.el.classList.toggle('block', to > 0);
    this.anim = this.el.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease-in-out', fill: 'forwards' });
    try {
      await this.anim.finished;
    } catch {
    }
    this.el.style.opacity = String(to);
  }
}

const SVG = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

export function healthBar(opts: { label?: string } = {}): { el: HTMLDivElement; set: (v: number, max: number) => void } {
  const fill = h('i');
  const bar = h('div.hp-bar', { role: 'meter', 'aria-label': opts.label ?? 'Health', 'aria-valuemin': '0' }, fill);
  const num = h('span.num', '');
  const el = h('div.hp', opts.label ? h('div.label.on-picture', opts.label) : null, h('div.hp-row', bar, num));
  return {
    el,
    set(v: number, max: number): void {
      const f = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
      bar.style.setProperty('--v', f.toFixed(4));
      bar.classList.toggle('low', f <= 0.25);
      bar.setAttribute('aria-valuenow', String(Math.round(v)));
      bar.setAttribute('aria-valuemax', String(Math.round(max)));
      num.textContent = `${Math.round(v)} / ${Math.round(max)}`;
    },
  };
}

export function flowCells(count = 5): { el: HTMLDivElement; set: (n: number) => void } {
  const el = h('div.flow', { role: 'img', 'aria-label': 'Flow' });
  const cells: HTMLElement[] = [];
  for (let i = 0; i < count; i++) {
    const c = h('i');
    el.appendChild(c);
    cells.push(c);
  }
  return {
    el,
    set(n: number): void {
      cells.forEach((c, i) => c.classList.toggle('on', i < n));
      el.setAttribute('aria-label', `Flow ${n} of ${count}`);
    },
  };
}

export function surgeRing(): { el: SVGSVGElement; set: (f: number) => void } {
  const s = svg('svg', { class: 'surge', viewBox: '-30 -30 60 60', role: 'img', 'aria-label': 'Surge' });
  const r = 23;
  const len = 2 * Math.PI * r;
  s.appendChild(svg('circle', { class: 'track', r }));
  const fill = svg('circle', { class: 'fill', r, transform: 'rotate(-90)', 'stroke-dasharray': len.toFixed(2), 'stroke-dashoffset': len.toFixed(2) });
  s.appendChild(fill);
  return {
    el: s,
    set(f: number): void {
      const k = Math.max(0, Math.min(1, f));
      fill.setAttribute('stroke-dashoffset', (len * (1 - k)).toFixed(2));
      s.classList.toggle('ready', k >= 1);
      s.setAttribute('aria-label', k >= 1 ? 'Surge ready' : `Surge ${Math.round(k * 100)} percent`);
    },
  };
}
