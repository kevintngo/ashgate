import type { Clock } from './clock';
import { ease as E, type Ease } from './math';

export function tween(clock: Clock, seconds: number, fn: (t: number) => void, ease: Ease = E.inOutQuad): Promise<void> {
  return new Promise((resolve) => {
    if (seconds <= 0) {
      fn(1);
      resolve();
      return;
    }
    let t = 0;
    fn(ease(0));
    const off = clock.every((dt) => {
      t += dt / seconds;
      if (t >= 1) {
        fn(1);
        off();
        resolve();
      } else fn(ease(t));
    });
  });
}

export async function sequence(...steps: (() => Promise<unknown> | unknown)[]): Promise<void> {
  for (const s of steps) await s();
}

export function until(clock: Clock, test: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (test()) {
      resolve();
      return;
    }
    const off = clock.every(() => {
      if (test()) {
        off();
        resolve();
      }
    });
  });
}
