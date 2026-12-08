import { finePointer } from '../core/device';
import { growthAt } from '../data/defs';
import type { HeroSnapshot } from '../sim';
import { keyLegend } from './components';
import { h } from './el';

const SVG = 'http://www.w3.org/2000/svg';

function menuIcon(): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.classList.add('ico');
  for (const [y, cls] of [
    [6.5, 'a'],
    [12, ''],
    [17.5, ''],
  ] as const) {
    const l = document.createElementNS(SVG, 'path');
    l.setAttribute('d', `M4 ${y}H20`);
    if (cls) l.setAttribute('class', cls);
    s.appendChild(l);
  }
  return s;
}

export class FieldHud {
  readonly el: HTMLDivElement;
  private readonly lv = h('span.lv', '');
  private readonly fill = h('i');
  private readonly bar = h('span.hp-bar', { role: 'meter', 'aria-label': 'Health', 'aria-valuemin': '0' }, this.fill);
  private readonly num = h('span.num', '');
  readonly chip: HTMLButtonElement;
  readonly menuBtn: HTMLButtonElement;
  private readonly keys = finePointer
    ? keyLegend(
        [
          ['WASD', 'Move'],
          ['Click', 'Walk there'],
          ['Enter', 'Use'],
          ['M', 'Menu'],
          ['F', 'Full screen'],
        ],
        'fhud-keys',
      )
    : null;
  private last = '';

  constructor(parent: HTMLElement, onMenu: (tab?: 'cores' | 'status' | 'settings') => void) {
    this.chip = h<'button'>('button.fhud-chip.hit', { type: 'button', title: 'Status' }, this.lv, h('span.fhud-hp', this.bar, this.num));
    this.chip.addEventListener('click', (e) => {
      e.stopPropagation();
      onMenu('status');
    });
    this.menuBtn = h<'button'>('button.btn.fhud-menu', { type: 'button', 'aria-label': 'Menu', title: 'Menu (M)' }, menuIcon());
    this.menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onMenu();
    });
    this.el = h('div.fhud.hidden', this.chip, this.menuBtn, this.keys);
    parent.appendChild(this.el);
  }

  set(hero: HeroSnapshot): void {
    const max = growthAt(hero.level).hp;
    const key = `${hero.level}:${hero.hp}:${max}`;
    if (key === this.last) return;
    this.last = key;
    const f = max > 0 ? Math.max(0, Math.min(1, hero.hp / max)) : 0;
    this.lv.textContent = `Level ${hero.level}`;
    this.bar.style.setProperty('--v', f.toFixed(4));
    this.bar.classList.toggle('low', f <= 0.25);
    this.bar.setAttribute('aria-valuenow', String(Math.round(hero.hp)));
    this.bar.setAttribute('aria-valuemax', String(max));
    this.num.textContent = `${Math.round(hero.hp)}/${max}`;
    this.chip.setAttribute('aria-label', `Status: level ${hero.level}, health ${Math.round(hero.hp)} of ${max}`);
  }

  show(on: boolean): void {
    this.el.classList.toggle('hidden', !on);
  }

  legend(on: boolean): void {
    if (this.keys && this.keys.classList.contains('off') === on) this.keys.classList.toggle('off', !on);
  }

  cover(on: boolean): void {
    if (this.el.classList.contains('covered') !== on) this.el.classList.toggle('covered', on);
  }

  dispose(): void {
    this.el.remove();
  }
}
