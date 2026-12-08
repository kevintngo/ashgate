export class Emitter<E extends Record<string, unknown>> {
  private readonly map = new Map<keyof E, Set<(v: never) => void>>();

  on<K extends keyof E>(type: K, fn: (v: E[K]) => void): () => void {
    let set = this.map.get(type);
    if (!set) this.map.set(type, (set = new Set()));
    set.add(fn as (v: never) => void);
    return () => set!.delete(fn as (v: never) => void);
  }

  once<K extends keyof E>(type: K, fn: (v: E[K]) => void): () => void {
    const off = this.on(type, (v) => {
      off();
      fn(v);
    });
    return off;
  }

  emit<K extends keyof E>(type: K, value: E[K]): void {
    const set = this.map.get(type);
    if (!set) return;
    for (const fn of [...set]) (fn as (v: E[K]) => void)(value);
  }

  clear(): void {
    this.map.clear();
  }
}

export interface GameEvents extends Record<string, unknown> {
  mode: { from: string; to: string };
  resize: { width: number; height: number; portrait: boolean };
  step: { actor: string; surface: string };
  use: { id: string };
  zone: { id: string; inside: boolean };
  battleStart: { encounter: string };
  battleEnd: { encounter: string; outcome: string };
}
