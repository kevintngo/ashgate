import { clamp } from './math';

export class Clock {
  time = 0;
  dt = 0;
  rawDt = 0;
  realTime = 0;
  timeScale = 1;
  private hitStopLeft = 0;
  private last = -1;
  private readonly waiters: { at: number; resolve: () => void }[] = [];
  private readonly tickers = new Set<(dt: number) => void>();

  tick(nowMs: number): void {
    const now = nowMs / 1000;
    const raw = this.last < 0 ? 1 / 60 : clamp(now - this.last, 0, 0.1);
    this.last = now;
    this.rawDt = raw;
    this.realTime += raw;
    let dt = raw * this.timeScale;
    if (this.hitStopLeft > 0) {
      this.hitStopLeft -= raw;
      dt = 0;
    }
    this.dt = dt;
    this.time += dt;
    for (const fn of [...this.tickers]) fn(dt);
    if (this.waiters.length) {
      for (let i = this.waiters.length - 1; i >= 0; i--) {
        const w = this.waiters[i];
        if (w.at <= this.time) {
          this.waiters.splice(i, 1);
          w.resolve();
        }
      }
    }
  }

  resync(): void {
    this.last = -1;
  }

  hitStop(seconds: number): void {
    this.hitStopLeft = Math.max(this.hitStopLeft, seconds);
  }

  wait(seconds: number): Promise<void> {
    return new Promise((resolve) => {
      if (seconds <= 0) resolve();
      else this.waiters.push({ at: this.time + seconds, resolve });
    });
  }

  every(fn: (dt: number) => void): () => void {
    this.tickers.add(fn);
    return () => this.tickers.delete(fn);
  }
}
