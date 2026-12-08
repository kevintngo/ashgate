import type { Totals } from '../core/save';
import type { Action } from '../input/input';
import { button } from './components';
import { h } from './el';
import type { Modal, UI } from './ui';

export const OPENING = [
  'Ashgate. Corvane Power keeps the lights on, and the Lows pay for it.',
  'Reactor Nine has been leaking into the district below for a year.',
  'Neri used to keep it running. Tonight she is turning it off.',
];

export const CLOSING = 'For the first time in years, morning reaches the Lows.';

export function storyLines(ui: UI, lines: string[], opts: { kind?: string; onLine?: (i: number) => void } = {}): Promise<void> {
  return new Promise((resolve) => {
    const text = h('p.story-line.on-picture', { 'aria-live': 'polite' });
    const more = h('i.story-more', { 'aria-hidden': 'true' });
    const count = h('span.story-count', { 'aria-hidden': 'true' });
    const el = h(`div.story.hit${opts.kind ? '.story-' + opts.kind : ''}`, { role: 'dialog', 'aria-label': 'Story' }, h('div.story-inner', text, h('div.story-foot', count, more)));
    let i = -1;
    let shownAt = 0;
    let done = false;
    const show = (): void => {
      i++;
      if (i >= lines.length) {
        finish();
        return;
      }
      text.classList.remove('in');
      void text.offsetWidth;
      text.textContent = lines[i];
      text.classList.add('in');
      count.textContent = lines.length > 1 ? `${i + 1} of ${lines.length}` : '';
      shownAt = performance.now();
      opts.onLine?.(i);
    };
    const next = (): void => {
      if (done) return;
      if (performance.now() - shownAt < 350) return;
      ui.sfx('ui_tap');
      show();
    };
    const finish = (): void => {
      done = true;
      ui.close(m);
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 600);
      resolve();
    };
    const m: Modal = {
      kind: opts.kind ?? 'story',
      action: (a: Action) => {
        if (a === 'confirm' || a === 'back') next();
        return true;
      },
      tap: next,
    };
    el.addEventListener('click', next);
    ui.open(m);
    ui.layer.appendChild(el);
    show();
  });
}

export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return hh ? `${hh}:${two(mm)}:${two(ss)}` : `${mm}:${two(ss)}`;
}

export function resultsCard(ui: UI, r: { seconds: number; level: number; totals: Totals; cores?: { found: number; of: number } }): Promise<void> {
  return new Promise((resolve) => {
    const row = (k: string, v: string): HTMLElement[] => [h('dt', k), h('dd.num', v)];
    let done = false;
    const go = (): void => {
      if (done) return;
      done = true;
      ui.close(m);
      resolve();
    };
    const back = button('Back to title', () => {
      ui.sfx('ui_confirm');
      go();
    }, { kind: 'primary' });
    const el = h(
      'div.results-wrap',
      h(
        'div.panel.results',
        { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Results' },
        h('h2.panel-title', 'Reactor Nine is shut down'),
        h(
          'dl.results-grid',
          ...row('Time played', clockText(r.seconds)),
          ...row('Level', String(r.level)),
          ...(r.cores ? row('Cores found', `${r.cores.found} of ${r.cores.of}`) : []),
          ...row('Perfect parries', String(r.totals.perfectParries)),
          ...row('Battles fought', String(r.totals.battles)),
        ),
        back,
      ),
    );
    const m: Modal = {
      kind: 'results',
      action: (a) => {
        if (a === 'confirm') back.click();
        return true;
      },
    };
    ui.open(m);
    ui.layer.appendChild(el);
    window.setTimeout(() => back.focus({ preventScroll: true }), 60);
    resultsEls.add(el);
  });
}

const resultsEls = new Set<HTMLElement>();
export function clearResults(): void {
  for (const e of resultsEls) e.remove();
  resultsEls.clear();
}
