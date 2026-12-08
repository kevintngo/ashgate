import type { Action } from '../input/input';
import { Dialog, Fader, TextBox, Toasts, type DialogOpts } from './components';
import { h } from './el';
import { SlashWipe } from './wipe';

export interface Modal {
  readonly kind: string;
  action?(a: Action): boolean | void;
  tap?(): void;
}

export class UI {
  readonly world = h('div.layer-world', { style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
  readonly hud = h('div.safe.layer-hud');
  readonly screen = h('div.layer-screen', { style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
  readonly layer = h('div.layer-text', { style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
  readonly toasts = new Toasts();
  readonly text: TextBox;
  readonly fader = new Fader();
  readonly wipe = new SlashWipe();
  private readonly stack: Modal[] = [];
  sfx: (name: string) => void = () => undefined;

  constructor(readonly root: HTMLElement) {
    this.text = new TextBox(this.layer);
    root.append(this.world, this.hud, this.screen, this.layer, this.toasts.el, this.fader.el, this.wipe.el);
  }

  open(m: Modal): void {
    if (!this.stack.includes(m)) this.stack.push(m);
    if (m.kind !== 'text') this.toasts.clear();
  }
  close(m: Modal): void {
    const i = this.stack.indexOf(m);
    if (i >= 0) this.stack.splice(i, 1);
  }
  get top(): Modal | null {
    return this.stack[this.stack.length - 1] ?? null;
  }
  get modals(): string[] {
    return this.stack.map((m) => m.kind);
  }

  toast(text: string, ms?: number): void {
    this.toasts.show(text, ms);
  }

  say(text: string, opts?: { speaker?: string; speed?: number }): Promise<void> {
    const m: Modal = {
      kind: 'text',
      action: (a) => {
        if (a === 'confirm' || a === 'back') this.text.advance();
        return true;
      },
      tap: () => this.text.advance(),
    };
    this.open(m);
    return this.text.say(text, opts).finally(() => this.close(m));
  }

  ask(opts: DialogOpts): Promise<number> {
    const d = new Dialog(opts, (name) => this.sfx(name));
    const m: Modal = { kind: opts.kind ?? 'dialog', action: (a) => d.action(a), tap: () => d.tap() };
    this.open(m);
    this.layer.appendChild(d.el);
    d.focusFirst();
    return d.result.finally(() => {
      this.close(m);
      d.el.remove();
    });
  }

  get busy(): boolean {
    return this.stack.length > 0 || this.text.open || this.wipe.covered || this.screen.childElementCount > 0;
  }
}
