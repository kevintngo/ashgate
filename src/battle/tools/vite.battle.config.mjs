import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = process.env.BATTLE_OUT || path.join(ROOT, 'dist-battle');

export default mergeConfig(
  base,
  defineConfig({
    root: ROOT,
    build: {
      outDir: OUT,
      emptyOutDir: true,
      rollupOptions: { input: { main: path.join(ROOT, 'index.html'), battle: path.join(ROOT, 'battle-dev.html') } },
    },
    preview: { host: '127.0.0.1' },
  }),
);
