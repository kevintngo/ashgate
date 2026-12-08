interface NodeProcess {
  argv: string[];
  exitCode?: number;
  stdout: { write(s: string): boolean };
}

export const proc = (globalThis as unknown as { process: NodeProcess }).process;

export function flags(): Record<string, string> {
  const out: Record<string, string> = {};
  const a = proc.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith('--')) continue;
    const k = a[i].slice(2);
    const v = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : 'true';
    out[k] = v;
  }
  return out;
}

type TestFn = (name: string, fn: () => void | Promise<void>) => unknown;

export async function nodeTest(): Promise<{ test: TestFn }> {
  const name = 'node:test';
  return (await import(/* @vite-ignore */ name)) as { test: TestFn };
}
