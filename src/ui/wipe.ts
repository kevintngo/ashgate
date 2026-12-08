export class SlashWipe {
  readonly el: HTMLCanvasElement;
  capture: (() => CanvasImageSource | null) | null = null;
  timeScale = 1;
  covered = false;
  private readonly g: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private scale = 1;
  private snap: HTMLCanvasElement | null = null;
  private readonly angle = 0.52;

  constructor() {
    this.el = document.createElement('canvas');
    this.el.className = 'wipe';
    this.el.setAttribute('aria-hidden', 'true');
    this.g = this.el.getContext('2d')!;
  }

  private size(): void {
    this.scale = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    const cw = Math.max(1, Math.round(this.w * this.scale));
    const ch = Math.max(1, Math.round(this.h * this.scale));
    if (this.el.width !== cw || this.el.height !== ch) {
      this.el.width = cw;
      this.el.height = ch;
    }
  }

  private get reduced(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private takeSnapshot(): void {
    this.snap = null;
    const src = this.capture?.();
    if (!src) return;
    const c = document.createElement('canvas');
    c.width = this.el.width;
    c.height = this.el.height;
    const g = c.getContext('2d');
    if (!g) return;
    g.drawImage(src, 0, 0, c.width, c.height);
    this.snap = c;
  }

  private drawCover(cut: number, apart: number, glow: number, flash: number): void {
    const g = this.g;
    const W = this.w;
    const H = this.h;
    const D = Math.hypot(W, H);
    const cx = W / 2;
    const cy = H / 2;
    const dx = Math.cos(this.angle);
    const dy = -Math.sin(this.angle);
    const nx = -dy;
    const ny = dx;
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, W, H);
    if (apart > 0 || !this.snap) {
      g.fillStyle = '#06080d';
      g.globalAlpha = this.snap ? 1 : Math.min(1, apart * 1.4);
      g.fillRect(0, 0, W, H);
      g.globalAlpha = 1;
    }
    const e = apart * apart * (3 - 2 * apart);
    const gap = e * D * 0.62;
    const along = e * D * 0.16;
    if (this.snap) {
      for (const side of [-1, 1]) {
        g.save();
        g.translate(side * (nx * gap - dx * along), side * (ny * gap - dy * along));
        g.beginPath();
        g.moveTo(cx - dx * D, cy - dy * D);
        g.lineTo(cx + dx * D, cy + dy * D);
        g.lineTo(cx + dx * D + side * nx * D * 2, cy + dy * D + side * ny * D * 2);
        g.lineTo(cx - dx * D + side * nx * D * 2, cy - dy * D + side * ny * D * 2);
        g.closePath();
        g.clip();
        g.drawImage(this.snap, 0, 0, W, H);
        if (apart > 0) {
          g.strokeStyle = `rgba(235, 245, 255, ${0.55 * (1 - apart)})`;
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(cx - dx * D, cy - dy * D);
          g.lineTo(cx + dx * D, cy + dy * D);
          g.stroke();
        }
        g.restore();
      }
    }
    if (glow > 0 && cut > 0) {
      const x0 = cx - dx * D * 0.55;
      const y0 = cy - dy * D * 0.55;
      const len = D * 1.1 * cut;
      const x1 = x0 + dx * len;
      const y1 = y0 + dy * len;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      g.shadowColor = `rgba(150, 205, 255, ${0.9 * glow})`;
      g.shadowBlur = 28;
      g.strokeStyle = `rgba(170, 215, 255, ${0.5 * glow})`;
      g.lineWidth = 10;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      g.shadowBlur = 10;
      g.strokeStyle = `rgba(255, 255, 255, ${glow})`;
      g.lineWidth = 3;
      g.stroke();
      g.shadowBlur = 0;
      if (cut < 1) {
        const r = g.createRadialGradient(x1, y1, 0, x1, y1, 46);
        r.addColorStop(0, `rgba(255, 255, 255, ${0.9 * glow})`);
        r.addColorStop(0.3, `rgba(190, 228, 255, ${0.35 * glow})`);
        r.addColorStop(1, 'rgba(190, 228, 255, 0)');
        g.fillStyle = r;
        g.fillRect(x1 - 46, y1 - 46, 92, 92);
      }
      g.globalCompositeOperation = 'source-over';
    }
    if (flash > 0) {
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = `rgba(225, 238, 255, ${flash})`;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawDark(a: number): void {
    const g = this.g;
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, this.w, this.h);
    g.globalAlpha = a;
    g.fillStyle = '#06080d';
    g.fillRect(0, 0, this.w, this.h);
    g.globalAlpha = 1;
  }

  private run(ms: number, frame: (k: number) => void): Promise<void> {
    this.el.classList.add('on');
    return new Promise((resolve) => {
      let last = performance.now();
      let k = 0;
      frame(0);
      const step = (now: number): void => {
        const dt = Math.min(0.05, (now - last) / 1000) * this.timeScale;
        last = now;
        k = Math.min(1, k + (dt * 1000) / ms);
        frame(k);
        if (k < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  async cover(ms = 760): Promise<void> {
    this.size();
    if (this.reduced) {
      await this.run(Math.min(ms, 360), (k) => this.drawDark(k));
    } else {
      this.takeSnapshot();
      await this.run(ms, (k) => {
        const cut = Math.min(1, k / 0.26);
        const ce = 1 - Math.pow(1 - cut, 3);
        const flash = k < 0.26 ? 0 : k < 0.31 ? ((k - 0.26) / 0.05) * 0.28 : Math.max(0, 0.28 * (1 - (k - 0.31) / 0.12));
        const apart = k < 0.36 ? 0 : (k - 0.36) / 0.64;
        const glow = k < 0.36 ? 1 : Math.max(0, 1 - (k - 0.36) / 0.4);
        this.drawCover(ce, Math.pow(apart, 1.35), glow, flash);
      });
    }
    this.drawDark(1);
    this.snap = null;
    this.covered = true;
  }

  async reveal(ms = 520): Promise<void> {
    this.size();
    await this.run(ms, (k) => this.drawDark(1 - k * k * (3 - 2 * k)));
    this.covered = false;
    this.g.setTransform(1, 0, 0, 1, 0, 0);
    this.g.clearRect(0, 0, this.el.width, this.el.height);
    this.el.classList.remove('on');
  }
}
