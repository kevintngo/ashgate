const touchFirst =
  typeof matchMedia === 'function' && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;

export const finePointer = typeof matchMedia === 'function' && !touchFirst;

let scale = 1;

export const uiScale = (): number => scale;

export function bindUiScale(): void {
  const apply = (): void => {
    const fit = Math.min(window.innerWidth / 1440, window.innerHeight / 840);
    const next = Math.round(Math.min(1.75, Math.max(1, fit)) * 100) / 100;
    if (next === scale) return;
    scale = next;
    document.documentElement.style.setProperty('--u', String(next));
  };
  apply();
  window.addEventListener('resize', apply);
}
