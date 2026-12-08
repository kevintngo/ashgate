import * as THREE from 'three';
import type { App } from '../app';
import { assetUrl } from '../core/assets';
import { raycastTriangles, type Stage } from '../render/stage';
import { h } from '../ui/el';

const median = (a: readonly number[]): number => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);

export class DebugOverlay {
  private stage: Stage | null = null;
  private group: THREE.Group | null = null;
  private readonly hud = h('div.debug-hud');
  private readonly map = h('div.debug-map');
  private readonly crop = h('b');
  private readonly labels = h('div', { style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
  private labelPts: { el: HTMLElement; p: THREE.Vector3 }[] = [];
  private tileEls = new Map<string, HTMLElement>();
  private ms = 16.7;
  private t = 0;
  private wires = true;

  constructor(private readonly app: App) {
    this.map.appendChild(this.crop);
    app.ui.root.append(this.labels, this.hud, this.map);
  }

  setStage(stage: Stage | null): void {
    if (stage === this.stage) return;
    if (this.group) this.group.removeFromParent();
    this.group = null;
    this.stage = stage;
    this.labels.textContent = '';
    this.labelPts = [];
    for (const el of this.tileEls.values()) el.remove();
    this.tileEls.clear();
    if (!stage) return;
    this.group = this.build(stage);
    this.group.visible = this.wires;
    stage.debug.add(this.group);
    const half = stage.data.paint.half ?? stage.data.paint.file;
    this.map.style.backgroundImage = `url("${assetUrl(`stages/${stage.id}/${half}`)}")`;
    this.map.style.height = `${(132 * stage.paintH) / stage.paintW}px`;
    for (const [name, pt] of Object.entries(stage.data.points ?? {})) {
      const el = h('div.debug-label', name);
      this.labels.appendChild(el);
      this.labelPts.push({ el, p: new THREE.Vector3(...pt.p) });
    }
  }

  private build(s: Stage): THREE.Group {
    const g = new THREE.Group();
    g.name = 'debug';
    const line = (color: number, opacity: number): THREE.LineBasicMaterial => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
    const wire = (geo: THREE.BufferGeometry, mat: THREE.LineBasicMaterial): THREE.LineSegments => {
      const l = new THREE.LineSegments(new THREE.WireframeGeometry(geo), mat);
      l.frustumCulled = false;
      l.renderOrder = 1000;
      return l;
    };
    if (s.catchGeometry) g.add(wire(s.catchGeometry, line(0x5fd0ff, 0.18)));
    const walk = new THREE.BufferGeometry();
    walk.setAttribute('position', new THREE.BufferAttribute(s.walkTriangles, 3));
    g.add(wire(walk, line(0x6dff8a, 0.75)));
    if (s.occGeometry) g.add(wire(s.occGeometry, line(0xff5ad7, 0.8)));
    const add = (pts: THREE.Vector3[], color: number, loop = false): void => {
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const l = loop ? new THREE.LineLoop(geo, line(color, 0.95)) : new THREE.Line(geo, line(color, 0.95));
      l.frustumCulled = false;
      l.renderOrder = 1001;
      g.add(l);
    };
    const circle = (c: THREE.Vector3, r: number, n = 40): THREE.Vector3[] => Array.from({ length: n }, (_, i) => new THREE.Vector3(c.x + Math.cos((i / n) * Math.PI * 2) * r, c.y, c.z + Math.sin((i / n) * Math.PI * 2) * r));
    for (const path of Object.values(s.data.paths ?? {})) add(path.map((p) => new THREE.Vector3(...p).add(new THREE.Vector3(0, 0.03, 0))), 0xffb45a);
    for (const z of s.data.zones ?? []) add(circle(new THREE.Vector3(...z.p).add(new THREE.Vector3(0, 0.03, 0)), z.r), 0xffe08a, true);
    for (const l of s.lamps) {
      const c = l.color.getHex();
      const d = 0.25;
      add([l.p.clone().add(new THREE.Vector3(-d, 0, 0)), l.p.clone().add(new THREE.Vector3(d, 0, 0))], c);
      add([l.p.clone().add(new THREE.Vector3(0, -d, 0)), l.p.clone().add(new THREE.Vector3(0, d, 0))], c);
      add([l.p.clone().add(new THREE.Vector3(0, 0, -d)), l.p.clone().add(new THREE.Vector3(0, 0, d))], c);
      const tris = (s.catchGeometry?.attributes.position.array as Float32Array | undefined) ?? s.walkTriangles;
      const hit = raycastTriangles(tris, new THREE.Ray(l.p.clone(), new THREE.Vector3(0, -1, 0)));
      const floor = (hit ?? l.p.clone().setY(0)).add(new THREE.Vector3(0, 0.03, 0));
      const dy = Math.max(0, l.p.y - floor.y);
      if (dy < l.radius) add(circle(floor, Math.sqrt(l.radius * l.radius - dy * dy), 48), c, true);
    }
    return g;
  }

  setWires(on: boolean): void {
    this.wires = on;
    if (this.group) this.group.visible = on;
    this.labels.style.display = on ? '' : 'none';
  }

  update(rawDt: number): void {
    const a = this.app;
    this.ms += (rawDt * 1000 - this.ms) * 0.05;
    this.t += rawDt;
    const s = this.stage;
    if (s) {
      for (const lp of this.labelPts) {
        const pr = s.project(lp.p);
        lp.el.style.display = pr.onScreen ? '' : 'none';
        if (pr.onScreen) lp.el.style.transform = `translate(${pr.x.toFixed(0)}px, ${pr.y.toFixed(0)}px) translate(-50%, -130%)`;
      }
      const W = 132 / s.paintW;
      this.crop.style.left = `${s.crop.x * W}px`;
      this.crop.style.top = `${s.crop.y * W}px`;
      this.crop.style.width = `${s.crop.w * W}px`;
      this.crop.style.height = `${s.crop.h * W}px`;
      const spec = s.data.paint.tiles;
      const info = s.tileInfo();
      const seen = new Set<string>();
      if (spec) {
        for (const t of info) {
          const k = `${t.col}_${t.row}`;
          seen.add(k);
          let el = this.tileEls.get(k);
          if (!el) {
            el = h('u');
            el.style.left = `${(t.col / spec.cols) * 132}px`;
            el.style.top = `${((t.row / spec.rows) * 132 * s.paintH) / s.paintW}px`;
            el.style.width = `${132 / spec.cols}px`;
            el.style.height = `${(132 * s.paintH) / s.paintW / spec.rows}px`;
            this.map.insertBefore(el, this.crop);
            this.tileEls.set(k, el);
          }
          el.className = t.state === 'ready' ? 'ready' : 'loading';
        }
      }
      for (const [k, el] of this.tileEls)
        if (!seen.has(k)) {
          el.remove();
          this.tileEls.delete(k);
        }
    }
    if (this.t < 0.2) return;
    this.t = 0;
    const r = a.renderer;
    const f = a.field;
    const hp = f?.hero.position;
    const tiles = s?.tileInfo() ?? [];
    const lines = [
      `${a.mode.name}  ${s?.id ?? '-'}  ${r.fps.toFixed(0)} fps  ${this.ms.toFixed(1)} ms`,
      `${r.width}x${r.height}  dpr ${r.pixelRatio.toFixed(2)}${r.lowMemory ? '  low memory' : ''}`,
      s ? `crop ${s.crop.x.toFixed(0)},${s.crop.y.toFixed(0)} ${s.crop.w.toFixed(0)}x${s.crop.h.toFixed(0)}  x${(r.bufferHeight / s.crop.h).toFixed(2)}` : '',
      s ? `tiles ${s.tiles.enabled ? `${tiles.filter((t) => t.state === 'ready').length} on GPU, ${tiles.filter((t) => t.state !== 'ready').length} loading, upload median ${median(s.tiles.recentMs).toFixed(1)} worst ${s.tiles.uploadMs.toFixed(1)} ms` : 'off'}` : '',
      hp ? `hero ${hp.x.toFixed(2)} ${hp.y.toFixed(2)} ${hp.z.toFixed(2)}  tri ${f!.ctrl.tri}` : '',
      s ? `dawn ${s.dawn.toFixed(2)}  dim ${s.dim.toFixed(2)}` : '',
    ];
    this.hud.textContent = lines.filter(Boolean).join('\n');
  }
}
