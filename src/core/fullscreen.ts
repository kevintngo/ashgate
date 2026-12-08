interface KeyboardLock {
  lock?: (keys: string[]) => Promise<void>;
  unlock?: () => void;
}

export const canFullscreen = (): boolean => typeof document !== 'undefined' && !!document.fullscreenEnabled;

export const isFullscreen = (): boolean => !!document.fullscreenElement;

export async function setFullscreen(on: boolean): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
  if (on && !document.fullscreenElement) {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
    if (document.fullscreenElement) await kb?.lock?.(['Escape']).catch(() => undefined);
  } else if (!on && document.fullscreenElement) {
    kb?.unlock?.();
    await document.exitFullscreen().catch(() => undefined);
  }
}

export function bindFullscreenKey(): void {
  if (!canFullscreen()) return;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    void setFullscreen(!document.fullscreenElement);
  });
}
