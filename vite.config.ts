import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STILL = !!process.env.ASHGATE_STILL;

function assetManifest(): Plugin {
  const ID = 'virtual:assets';
  const RID = '\0' + ID;
  const root = path.resolve(HERE, 'public/assets');
  const list = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string, rel: string): void => {
      let ents: fs.Dirent[] = [];
      try {
        ents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (e.name.startsWith('.')) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r);
        else out.push(r);
      }
    };
    walk(root, '');
    return out.sort();
  };
  return {
    name: 'asset-manifest',
    resolveId(id) {
      return id === ID ? RID : null;
    },
    load(id) {
      return id === RID ? `export default ${JSON.stringify(list())};` : null;
    },
    configureServer(server) {
      const touch = (f: string): void => {
        if (!path.resolve(f).startsWith(root)) return;
        const m = server.moduleGraph.getModuleById(RID);
        if (m) server.moduleGraph.invalidateModule(m);
        if (!STILL) server.ws.send({ type: 'full-reload' });
      };
      server.watcher.add(root);
      server.watcher.on('add', touch);
      server.watcher.on('unlink', touch);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [assetManifest()],
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1600 },
  server: { host: '127.0.0.1', hmr: STILL ? false : undefined },
});
