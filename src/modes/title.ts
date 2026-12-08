import type { App, Mode } from '../app';
import { assetUrl, hasAsset } from '../core/assets';
import { button } from '../ui/components';
import { h } from '../ui/el';

function titleArt(portrait: boolean): string | null {
  const f = portrait ? 'ui/title_tall.webp' : 'ui/title_wide.webp';
  return hasAsset(f) ? assetUrl(f) : null;
}

export class TitleMode implements Mode {
  readonly name = 'title' as const;
  private el: HTMLElement | null = null;
  private artEl: HTMLElement | null = null;
  private buttons: HTMLButtonElement[] = [];
  private focus = 0;
  private leaving = false;
  private asking = false;
  private offResize: (() => void) | null = null;
  private shownArt: string | null = null;

  constructor(private readonly app: App) {}

  enter(): void {
    const a = this.app;
    const save = a.save.game;
    const go = (fresh: boolean): void => {
      if (this.leaving || this.asking) return;
      if (fresh && save) {
        void this.confirmNew();
        return;
      }
      this.leave(fresh);
    };
    this.buttons = [...(save ? [button('Continue', () => go(false), { kind: 'primary' })] : []), button('New game', () => go(true), { kind: save ? undefined : 'primary' })];
    this.artEl = h('div.title-art', { 'aria-hidden': 'true' });
    const sub = save?.finished ? 'Reactor Nine, after the shutdown' : 'Reactor Nine, tonight';
    this.el = h('div.title-screen', this.artEl, h('div.title-grade', { 'aria-hidden': 'true' }), h('div.title-main', h('div.title-name', h('h1', 'Ashgate'), h('div.rule'), h('div.sub', sub)), h('div.title-choices', ...this.buttons)));
    a.ui.screen.appendChild(this.el);
    this.offResize = a.renderer.onResize((_w, _h, portrait) => this.art(portrait));
    this.setFocus(0, false);
    a.audio.music('title');
  }

  private async confirmNew(): Promise<void> {
    this.asking = true;
    this.el?.classList.add('asking');
    const pick = await this.app.ui.ask({
      kind: 'confirm',
      place: 'center',
      title: 'Start a new game?',
      body: ['Your saved journey will be replaced.'],
      options: [{ label: 'Start a new game', primary: true }, { label: 'Keep my save', quiet: true }],
      cancel: 1,
    });
    this.asking = false;
    if (pick === 0) this.leave(true);
    else {
      this.el?.classList.remove('asking');
      this.buttons[this.focus]?.focus({ preventScroll: true });
    }
  }

  private leave(fresh: boolean): void {
    if (this.leaving) return;
    this.leaving = true;
    const a = this.app;
    a.audio.sfx('ui_confirm');
    void (async () => {
      a.audio.music(null, 0.9);
      await a.ui.fader.to(1, 420);
      if (fresh) await a.newGame();
      else await a.continueGame();
      await a.ui.fader.to(0, 620);
    })();
  }

  private art(portrait: boolean): void {
    if (!this.el || !this.artEl) return;
    const url = titleArt(portrait);
    this.el.classList.toggle('art', !!url);
    if (url === this.shownArt) return;
    this.shownArt = url;
    this.artEl.style.backgroundImage = url ? `url("${url}")` : '';
  }

  private setFocus(i: number, sound = true): void {
    if (!this.buttons.length) return;
    this.buttons[this.focus]?.classList.remove('active');
    this.focus = (i + this.buttons.length) % this.buttons.length;
    const b = this.buttons[this.focus];
    b.classList.add('active');
    b.focus({ preventScroll: true });
    if (sound) this.app.audio.sfx('ui_tap');
  }

  update(): void {
    const i = this.app.input;
    if (!this.buttons.length || this.leaving || this.asking || this.app.ui.top) return;
    if (i.pressed('down') || i.pressed('right')) this.setFocus(this.focus + 1);
    if (i.pressed('up') || i.pressed('left')) this.setFocus(this.focus - 1);
    if (i.pressed('confirm')) {
      const f = this.buttons.indexOf(document.activeElement as HTMLButtonElement);
      this.buttons[f >= 0 ? f : this.focus].click();
    }
  }

  get choices(): string[] {
    return this.buttons.map((b) => b.textContent ?? '');
  }

  exit(): void {
    this.offResize?.();
    this.el?.remove();
    this.el = null;
  }
}
