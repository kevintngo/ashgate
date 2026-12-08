import { TIMING, type Grade } from '../data/defs';
import { h } from '../ui/el';

const SVG = 'http://www.w3.org/2000/svg';

const R_MARK = 30;
const R_START = 104;
export const RING_REACH = R_START;

export function ringSpot(p: { x: number; y: number }): { x: number; y: number } {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const m = R_MARK + 36;
  return {
    x: W > 2 * m ? Math.min(W - m, Math.max(m, p.x)) : p.x,
    y: H > 2 * m ? Math.min(H - m, Math.max(m, p.y)) : p.y,
  };
}

export interface RingOpts {
  side: 'offence' | 'defence';
  at: () => { x: number; y: number };
  closeInMs: number;
  widen: number;
  tip: string | null;
  preset: Grade | null;
  now: () => number;
}

export class TimingRing {
  readonly el: HTMLDivElement;
  readonly result: Promise<Grade>;
  readonly closeAt: number;
  private resolve!: (g: Grade) => void;
  private readonly closing: SVGCircleElement;
  private readonly perfectEdges: SVGCircleElement[];
  private readonly cleanEdges: SVGCircleElement[];
  private readonly bornAt: number;
  private readonly cleanMs: number;
  private readonly perfectMs: number;
  private settled: Grade | null = null;
  settledAt = 0;
  offset: number | null = null;

  constructor(
    layer: HTMLElement,
    private readonly o: RingOpts,
  ) {
    this.bornAt = o.now();
    this.closeAt = this.bornAt + Math.max(120, o.closeInMs);
    this.cleanMs = TIMING.cleanMs * o.widen;
    this.perfectMs = TIMING.perfectMs * o.widen;
    this.result = new Promise((r) => (this.resolve = r));
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '-120 -120 240 240');
    const speed = (R_START - R_MARK) / Math.max(1, this.closeAt - this.bornAt);
    const circ = (r: number, cls: string, w = 0): SVGCircleElement => {
      const c = document.createElementNS(SVG, 'circle');
      c.setAttribute('r', String(r));
      c.setAttribute('class', cls);
      if (w) c.setAttribute('stroke-width', String(w));
      svg.appendChild(c);
      return c;
    };
    const cleanW = Math.min(36, Math.max(6, this.cleanMs * speed * 2));
    const perfW = Math.min(16, Math.max(3, this.perfectMs * speed * 2));
    const edges = (w: number, cls: string): SVGCircleElement[] => [
      circ(Math.max(4, R_MARK - w / 2), cls),
      circ(R_MARK + w / 2, cls),
    ];
    this.cleanEdges = edges(cleanW, 'edge');
    this.perfectEdges = edges(perfW, 'edge perfect');
    circ(R_MARK, 'mark');
    this.closing = circ(R_START, 'closing');
    this.el = h('div', { class: `bt-ring ${o.side}` });
    this.el.appendChild(svg);
    if (o.tip) {
      this.tipEl = h('div.tip.on-picture', o.tip);
      this.el.appendChild(this.tipEl);
    }
    layer.appendChild(this.el);
    this.place();
  }

  private tipEl: HTMLElement | null = null;

  get done(): boolean {
    return this.settled !== null;
  }

  private place(): void {
    const { x, y } = ringSpot(this.o.at());
    const W = window.innerWidth;
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (this.tipEl) {
      const half = this.tipEl.offsetWidth / 2 + 8;
      const shift = W > 2 * half ? Math.min(W - half, Math.max(half, x)) - x : 0;
      this.tipEl.style.marginLeft = `${Math.round(shift)}px`;
    }
  }

  press(t: number): boolean {
    if (this.settled || this.o.preset) return false;
    if (t - this.bornAt < 110) return false;
    const d = t - this.closeAt;
    this.offset = d;
    const ad = Math.abs(d);
    this.settle(ad <= this.perfectMs ? 'perfect' : ad <= this.cleanMs ? 'clean' : 'miss', t);
    return true;
  }

  private settle(g: Grade, t: number): void {
    if (this.settled) return;
    this.settled = g;
    this.settledAt = t;
    this.el.classList.add('done', `g-${g}`);
    window.setTimeout(() => this.el.remove(), 220);
    this.resolve(g);
  }

  update(): void {
    if (this.settled) return;
    const t = this.o.now();
    this.place();
    const k = (t - this.bornAt) / Math.max(1, this.closeAt - this.bornAt);
    const r = R_START + (R_MARK - R_START) * k;
    this.closing.setAttribute('r', String(Math.max(4, r).toFixed(1)));
    this.closing.style.opacity = k <= 1 ? '1' : String(Math.max(0, 1 - (k - 1) * 4));
    const inPerfect = Math.abs(t - this.closeAt) <= this.perfectMs;
    const inClean = Math.abs(t - this.closeAt) <= this.cleanMs;
    for (const e of this.perfectEdges) e.classList.toggle('lit', inPerfect);
    for (const e of this.cleanEdges) e.classList.toggle('lit', inClean);
    if (this.o.preset && t >= this.closeAt) this.settle(this.o.preset, t);
    else if (t > this.closeAt + this.cleanMs) this.settle('miss', t);
  }

  cancel(): void {
    if (!this.settled) this.settle('miss', this.o.now());
  }
}
