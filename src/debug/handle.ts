import * as THREE from 'three';
import type { App } from '../app';
import { TitleMode } from '../modes/title';
import { lampFalloff } from '../render/materials';
import type { V3 } from '../render/stage';

type Where = string | V3;

export interface TestHandle {
  readonly ready: boolean;
  state(): Record<string, unknown>;
  teleport(where: Where, yaw?: number): boolean;
  startBattle(encounter: string): Promise<string>;
  autoplay(on: boolean): void;
  timeScale(n: number): void;
  pixelRatio(n: number | null): number;
  point(name: string): { p: V3; yaw: number } | null;
  points(): string[];
  project(where: Where, lift?: number): { x: number; y: number; depth: number; onScreen: boolean } | null;
  moveTo(where: Where): boolean;
  tap(x: number, y: number): void;
  wait(seconds: number): Promise<void>;
  setDawn(v: number, painted?: boolean): Promise<boolean>;
  setDim(v: number): void;
  music(): unknown;
  playMusic(name: string | null, fade?: number): void;
  use(name: string): boolean;
  tiles(): unknown[];
  ui(on: boolean): void;
  begin(): Promise<void>;
  continueGame(): Promise<void>;
  engage(id: string): boolean;
  menu(tab: 'cores' | 'status' | 'settings' | false): void;
  run(): unknown;
  wipeSave(): void;
  hiddenSpots(step?: number, all?: boolean): number[][];
  setHp(hp: number): void;
  setTonics(n: number): void;
  light(where: Where): Record<string, unknown> | null;
  roamer(on: boolean): void;
  wires(on: boolean): void;
  view(r: [number, number, number, number] | null): boolean;
  flash(where: Where, opts?: { lift?: number; color?: string; strength?: number; radius?: number; seconds?: number }): boolean;
  kick(strength: number, where?: Where): void;
  vfx(): Record<string, unknown> | null;
  hazeTest(where: Where | null, size?: number): boolean;
  vapour(level: number): boolean;
  frameCost(n?: number, seconds?: number): Promise<Record<string, number>>;
}

let hazeTest: THREE.Group | null = null;

export function installTestHandle(app: App): void {
  const pos = (w: Where): THREE.Vector3 | null => {
    if (Array.isArray(w)) return new THREE.Vector3(w[0], w[1], w[2]);
    const p = app.stage?.data.points?.[w];
    return p ? new THREE.Vector3(...p.p) : null;
  };
  const handle: TestHandle = {
    get ready() {
      return app.ready;
    },
    state() {
      const s = app.stage;
      return {
        mode: app.mode.name,
        stage: s?.id ?? null,
        field: app.field && app.mode.name === 'field' ? app.field.state() : null,
        battle: app.mode.name === 'battle' ? (app.mode.state?.() ?? null) : null,
        dawn: s ? +s.dawn.toFixed(3) : 0,
        dim: s ? +s.dim.toFixed(3) : 0,
        crop: s ? { x: +s.crop.x.toFixed(1), y: +s.crop.y.toFixed(1), w: +s.crop.w.toFixed(1), h: +s.crop.h.toFixed(1) } : null,
        tiles: s?.tileInfo() ?? [],
        fps: +app.renderer.fps.toFixed(1),
        pixelRatio: app.renderer.pixelRatio,
        hero: app.hero,
        wipe: app.ui.wipe.covered,
        modals: app.ui.modals,
        title: app.mode instanceof TitleMode ? app.mode.choices : null,
        run: app.run
          ? { opened: app.run.opened, beaten: app.run.beaten, owned: app.run.owned, cardsDue: app.run.cardsDue, savedOwned: app.save.game?.owned ?? [], sockets: app.run.hero.cores, level: app.run.hero.level, xp: app.run.hero.xp, hp: app.run.hero.hp, tonic: app.run.hero.items.tonic ?? 0, finished: app.run.finished, totals: app.run.totals, playSeconds: Math.round(app.run.playSeconds) }
          : null,
        saved: !!app.save.game,
        wakeLock: app.wakeLocked,
      };
    },
    teleport(where, yaw) {
      const f = app.field;
      const p = pos(where);
      if (!f || !p) return false;
      const pt = typeof where === 'string' ? f.point(where) : null;
      return f.teleport(p, yaw ?? pt?.yaw);
    },
    async startBattle(encounter) {
      const f = app.field;
      if (!f) {
        const r = await app.battle(encounter);
        return r.outcome;
      }
      await f.startBattle(encounter);
      return 'done';
    },
    autoplay(on) {
      app.autoplay = on;
    },
    timeScale(n) {
      app.clock.timeScale = n;
      app.ui.wipe.timeScale = n;
    },
    pixelRatio(n) {
      app.renderer.pinPixelRatio(n);
      return app.renderer.pixelRatio;
    },
    point(name) {
      const p = app.stage?.data.points?.[name];
      return p ? { p: p.p, yaw: p.yaw ?? 0 } : null;
    },
    points() {
      return Object.keys(app.stage?.data.points ?? {});
    },
    project(where, lift = 0) {
      const s = app.stage;
      const p = pos(where);
      if (!s || !p) return null;
      const r = s.project(p.add(new THREE.Vector3(0, lift, 0)));
      return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), depth: +r.depth.toFixed(5), onScreen: r.onScreen };
    },
    moveTo(where) {
      const f = app.field;
      const p = pos(where);
      return !!f && !!p && f.ctrl.moveTo(p);
    },
    tap(x, y) {
      app.input.injectTap(x, y);
    },
    wait(seconds) {
      return app.clock.wait(seconds);
    },
    async setDawn(v, painted = true) {
      const s = app.stage;
      if (!s) return false;
      const has = painted ? await s.loadDawn() : false;
      s.setDawn(v);
      return has;
    },
    music() {
      return app.audio.musicState();
    },
    playMusic(name, fade) {
      app.audio.music(name, fade);
    },
    setDim(v) {
      app.stage?.setDim(v, 0.0001);
    },
    use(name) {
      const f = app.field;
      const u = f?.usables.find((x) => x.id === name);
      if (!f || !u) return false;
      f.goUse(u);
      return true;
    },
    tiles() {
      return app.stage?.tileInfo() ?? [];
    },
    ui(on) {
      app.ui.root.style.visibility = on ? '' : 'hidden';
    },
    roamer(on) {
      if (app.field) app.field.roamerOn = on;
    },
    wires(on) {
      app.debug?.setWires(on);
    },
    flash(where, o = {}) {
      const s = app.stage;
      const p = pos(where);
      if (!s || !p) return false;
      p.y += o.lift ?? 1;
      s.flash(p, o.color ?? '#ffb468', o.strength ?? 9, o.radius ?? 5, o.seconds ?? 0.7);
      return true;
    },
    kick(strength, where) {
      const p = where === undefined ? undefined : (pos(where) ?? undefined);
      app.stage?.kick(strength, p);
    },
    vfx() {
      const s = app.stage;
      if (!s) return null;
      const v = s.vfx as (typeof s.vfx & { stats?: () => Record<string, number> }) | null;
      return { running: !!v, stats: v?.stats?.() ?? null, flashes: s.flashes.live, haze: app.renderer.haze.enabled, vapour: s.data.vapour?.length ?? 0 };
    },
    hazeTest(where, size = 2.5) {
      const r = app.renderer;
      if (hazeTest) {
        r.haze.detach(hazeTest);
        hazeTest.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
        hazeTest = null;
      }
      const s = app.stage;
      const p = where === null ? null : pos(where);
      if (!s || !p) return false;
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: { uTime: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform float uTime; varying vec2 vUv;
void main() {
  vec2 d = vUv - 0.5; float r = length(d) * 2.0; if (r > 1.0) discard;
  vec2 o = normalize(d + 1e-4) * sin(r * 18.0 - uTime * 6.0) * (1.0 - r) * 0.5;
  gl_FragColor = vec4(0.5 + o * 0.5, 0.0, 1.0 - r);
}`,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
      mesh.position.copy(p).add(new THREE.Vector3(0, 1, 0));
      mesh.quaternion.copy(s.camera.quaternion);
      mesh.onBeforeRender = () => (mat.uniforms.uTime.value = performance.now() / 1000);
      const g = new THREE.Group();
      g.add(mesh);
      g.updateMatrixWorld(true);
      hazeTest = g;
      r.haze.attach(g);
      return true;
    },
    vapour(level) {
      const v = app.stage?.vfx;
      if (!v?.vapourLevel) return false;
      v.vapourLevel('all', level, 0);
      return true;
    },
    async frameCost(n = 30, seconds = 4) {
      const ivs: number[] = [];
      await new Promise<void>((done) => {
        let last = performance.now();
        const end = last + seconds * 1000;
        const tick = (t: number): void => {
          ivs.push(t - last);
          last = t;
          if (t < end) requestAnimationFrame(tick);
          else done();
        };
        requestAnimationFrame(tick);
      });
      ivs.shift();
      ivs.sort((a, b) => a - b);
      const s = app.stage;
      const r = app.renderer;
      const gl = r.gl.getContext();
      let sum = 0;
      let worst = 0;
      if (s) {
        gl.finish();
        for (let i = 0; i < n; i++) {
          const t0 = performance.now();
          r.render(s.scene, s.camera, app.clock.time, s.actors);
          gl.finish();
          const d = performance.now() - t0;
          sum += d;
          worst = Math.max(worst, d);
        }
      }
      const r2 = (x: number): number => +x.toFixed(2);
      return {
        rafMean: r2(ivs.reduce((a, b) => a + b, 0) / Math.max(1, ivs.length)),
        rafP95: r2(ivs[Math.floor(ivs.length * 0.95)] ?? 0),
        rafWorst: r2(ivs[ivs.length - 1] ?? 0),
        workEma: r2(app.frameWork.ema),
        workMax: r2(app.frameWork.max),
        drawMean: r2(n ? sum / n : 0),
        drawWorst: r2(worst),
        pixelRatio: r.pixelRatio,
      };
    },
    view(r) {
      if (!app.field || app.mode.name !== 'field') return false;
      app.field.holdView(r);
      return true;
    },
    async begin() {
      if (app.mode.name !== 'title') return;
      await app.newGame();
    },
    async continueGame() {
      if (app.mode.name !== 'title') return;
      await app.continueGame();
    },
    engage(id) {
      return !!app.field && app.mode.name === 'field' && app.field.engage(id);
    },
    menu(tab) {
      const f = app.field;
      if (!f) return;
      if (tab === false) f.menu?.close();
      else if (f.menu) f.menu.show(tab);
      else void f.openMenu(tab);
    },
    run() {
      return app.run ?? app.save.game;
    },
    light(where) {
      const s = app.stage;
      const p = pos(where);
      if (!s || !p) return null;
      const l = s.sampleLight(p);
      const lamps = s.lampsNear(p.clone().add(new THREE.Vector3(0, 1, 0)));
      const r3 = (c: THREE.Color): number[] => [c.r, c.g, c.b].map((v) => +v.toFixed(3));
      const sum = new THREE.Color();
      for (const lp of lamps) sum.add(lp.color.clone().multiplyScalar(lampFalloff(lp.p.distanceTo(p.clone().add(new THREE.Vector3(0, 1, 0))), lp.radius)));
      return { ambient: r3(l.ambient), picture: r3(l.color), key: +l.sun.toFixed(3), wet: +s.wetAt(p).toFixed(3), lamps: r3(sum), lampCount: lamps.length };
    },
    hiddenSpots(step = 0.5, all = false) {
      const s = app.stage;
      const f = app.field;
      if (!s || !f) return [];
      const t = s.walkTriangles;
      const out: number[][] = [];
      const seen = new Set<string>();
      const probe = { object: new THREE.Object3D(), height: f.hero.height, radius: f.hero.radius };
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      for (let i = 0; i < t.length; i += 9) {
        a.set(t[i], t[i + 1], t[i + 2]);
        b.set(t[i + 3], t[i + 4], t[i + 5]);
        c.set(t[i + 6], t[i + 7], t[i + 8]);
        const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / step));
        for (let u = 0; u <= n; u++) {
          for (let v = 0; v <= n - u; v++) {
            const w = n - u - v;
            const x = (a.x * u + b.x * v + c.x * w) / n;
            const y = (a.y * u + b.y * v + c.y * w) / n;
            const z = (a.z * u + b.z * v + c.z * w) / n;
            const key = `${Math.round(x / step)},${Math.round(y / step)},${Math.round(z / step)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            probe.object.position.set(x, y, z);
            const hidden = s.bodyHidden(probe);
            if (all) out.push([+x.toFixed(2), +y.toFixed(2), +z.toFixed(2), hidden ? 1 : 0]);
            else if (hidden) out.push([+x.toFixed(2), +y.toFixed(2), +z.toFixed(2)]);
          }
        }
      }
      return out;
    },
    setHp(hp) {
      if (app.run) app.run.hero = { ...app.run.hero, hp: Math.max(1, Math.round(hp)) };
    },
    setTonics(n) {
      if (app.run) app.run.hero = { ...app.run.hero, items: { ...app.run.hero.items, tonic: Math.max(0, Math.round(n)) } };
    },
    wipeSave() {
      try {
        localStorage.removeItem('ashgate');
        localStorage.removeItem('ashgate-volume');
      } catch {
      }
    },
  };
  (window as unknown as { __game: TestHandle }).__game = handle;
}
