import * as THREE from 'three';
import type { App, Mode } from '../app';
import { assetUrl, hasAsset } from '../core/assets';
import { finePointer } from '../core/device';
import { clamp01 } from '../core/math';
import type { GameSave } from '../core/save';
import { tween } from '../core/tween';
import { ARTS, CORE_IDS, CORES, ENCOUNTERS, HERO, ITEMS, growthAt, type CoreId, type EncounterId, type FoeKind } from '../data/defs';
import type { Actor } from '../render/actor';
import type { LampPick, LightSample, Stage, StagePoint, V3, ZoneDef } from '../render/stage';
import type { Ambush } from '../sim';
import { h } from '../ui/el';
import { FieldHud } from '../ui/fieldhud';
import { Menu, coreColor, countWord, type MenuHost, type MenuTab } from '../ui/menu';
import { CLOSING, OPENING, resultsCard, storyLines } from '../ui/screens';
import { HeroController, type Blocker } from './hero';
import { NavMesh } from './navmesh';
import { Roamer } from './roamer';

const v3 = (a: V3): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);
const fwdOf = (yaw: number): THREE.Vector3 => new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
const FINE_POINTER = finePointer;
const MARKER_RANGE = 14;
const USE_RANGE = 1.4;
const smooth = (t: number): number => t * t * (3 - 2 * t);
const ENDING_DAWN = 8;
const ENDING_PAN = 6;
const ZERO = { x: 0, y: 0 };
const CRATE_CRYSTAL = 'crate_crystal';
const emptyCrate = (act: Actor): void => {
  const c = act.bone(CRATE_CRYSTAL);
  if (c) c.visible = false;
};
const THREAT_INSET = 26;

export const NOTICES: Record<string, string> = {
  sign_1: 'Corvane Power. Reactor Nine, coolant deck. Keep clear of the pools. Report leaks to your supervisor.',
  sign_2: 'Notice to staff: complaints about runoff from the Lows go to head office. Do not discuss output figures.',
  sign_3: 'Core access beyond this point. Authorised mechanics only. The Warden is active outside shift hours.',
};

export const CRATES: Record<string, { core: CoreId; tonic: number }> = {
  cache_1: { core: 'wind', tonic: 1 },
  cache_2: { core: 'mend', tonic: 1 },
  cache_3: { core: 'frost', tonic: 1 },
};

export function rewardCore(id: EncounterId): CoreId | null {
  return ENCOUNTERS[id]?.reward?.core ?? null;
}

export const GROUPS: { id: string; encounter: EncounterId }[] = [
  { id: 'patrol_1', encounter: 'enc_1' },
  { id: 'patrol_2', encounter: 'enc_2' },
  { id: 'patrol_3', encounter: 'enc_3' },
  { id: 'patrol_4', encounter: 'enc_4' },
];

const GATE_TEXT = 'Something is kneeling in front of the core door. The first-aid station is back down the stairs.';

type UseKind = 'notice' | 'crate' | 'aid' | 'lever';
function useKind(name: string): UseKind | null {
  if (/^sign_\d+$/.test(name)) return 'notice';
  if (/^cache_\d+$/.test(name)) return 'crate';
  if (name === 'font') return 'aid';
  if (name === 'lever') return 'lever';
  return null;
}
const USE_LABEL: Record<UseKind, string> = { notice: 'Read the notice', crate: 'Open the crate', aid: 'First-aid station', lever: 'Pull the lever' };

interface Usable {
  id: string;
  kind: UseKind;
  stand: THREE.Vector3;
  face: number;
  anchor: THREE.Vector3;
  actor: Actor | null;
  marker: HTMLElement;
  done: boolean;
}

type Scene = 'opening' | 'gate' | 'wake' | 'battle' | 'ending' | 'crate' | 'reward' | 'notice' | 'aid' | null;

export class FieldMode implements Mode {
  readonly name = 'field' as const;
  stage!: Stage;
  nav!: NavMesh;
  hero!: Actor;
  ctrl!: HeroController;
  hud!: FieldHud;
  roamers: Roamer[] = [];
  usables: Usable[] = [];
  boss: { actor: Actor; blocker: Blocker } | null = null;
  menu: Menu | null = null;
  roamerOn = true;
  readonly inside = new Set<string>();
  scene: Scene = null;
  openingLine = -1;
  private glaive: Actor | null = null;
  private readonly lit: Actor[] = [];
  private markerLayer: HTMLElement | null = null;
  private readonly labelW = new Map<Usable, number>();
  private readonly alerts = new Map<Roamer, HTMLElement>();
  private readonly threats = new Map<Roamer, HTMLElement>();
  private readonly tmpThreat = new THREE.Vector3();
  private ring: THREE.Mesh | null = null;
  private ringT = 1;
  private scripted = false;
  private arrive: ((ok: boolean) => void) | null = null;
  private arriveT = 0;
  private cameraHold = false;
  private endingCam: { t: number; dawn: number } | null = null;
  private grace = 1.2;
  private leanOn: Usable | null = null;
  private leanT = 0;
  private crateTip = false;
  private disposed = false;
  private readonly sample: LightSample = { tint: new THREE.Color(), sun: 1, color: new THREE.Color(), ambient: new THREE.Color() };
  private readonly lamps: LampPick[] = [];

  constructor(
    private readonly app: App,
    readonly stageId: string,
  ) {}

  private get run(): GameSave {
    return this.app.run!;
  }

  get busy(): boolean {
    return this.scene !== null;
  }

  get bossBeaten(): boolean {
    return this.run.beaten.includes('boss') || !this.stage.data.points?.boss_stand;
  }

  async load(): Promise<void> {
    const a = this.app;
    const run = this.run;
    this.stage = await a.loadStage(this.stageId);
    const s = this.stage;
    this.nav = new NavMesh(s.walkTriangles);
    const [hero, glaive] = await Promise.all([a.models.spawn('neri'), a.models.spawn('glaive')]);
    this.hero = hero;
    this.glaive = glaive;
    hero.attach('weapon', glaive);
    this.ctrl = new HeroController(hero, this.nav, s, a.audio, (surface) => a.events.emit('step', { actor: 'neri', surface }));
    s.add(hero);
    this.lit.push(hero);
    const pts = s.data.points ?? {};
    const start = run.pos ? { p: run.pos, yaw: run.yaw } : (pts.spawn_start ?? { p: [0, 0, 0] as V3, yaw: 0 });
    this.ctrl.place(v3(start.p), start.yaw ?? 0);
    s.setDim(0, 0.0001);
    if (run.finished) await s.loadDawn();
    s.setDawn(run.finished ? 1 : 0);
    await this.makeUsables();
    if (!run.finished) await Promise.all([this.makeRoamers(), this.makeBoss()]);
    this.makeRing();
    this.hud = new FieldHud(a.ui.hud, (tab) => void this.openMenu(tab));
    this.hud.set(run.hero);
    this.markerLayer = h('div.field-markers', { style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
    for (const u of this.usables) this.markerLayer.appendChild(u.marker);
  }

  enter(): void {
    const a = this.app;
    a.show(this.stage);
    this.stage.follow(this.hero.position);
    this.stage.snap();
    if (this.markerLayer) a.ui.world.appendChild(this.markerLayer);
    this.hud.show(!this.busy);
    if (this.bossBeaten) void this.stage.loadDawn();
    void this.showDueCards();
    if (this.run.finished) {
      a.audio.music('title');
      a.audio.stopLoop('amb_field');
    } else {
      a.audio.music('field');
      a.audio.loop('amb_field');
    }
  }

  exit(): void {
    this.markerLayer?.remove();
    this.hud?.show(false);
    this.ctrl.stop();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    document.documentElement.classList.remove('ending-tall');
    this.exit();
    this.menu?.close();
    const actors = [...this.lit];
    if (this.glaive) actors.push(this.glaive);
    for (const act of actors) {
      this.stage.remove(act);
      act.dispose();
    }
    this.lit.length = 0;
    this.roamers = [];
    this.boss = null;
    if (this.ring) {
      this.ring.removeFromParent();
      this.ring.geometry.dispose();
      (this.ring.material as THREE.Material).dispose();
    }
    this.hud?.dispose();
    this.markerLayer?.remove();
    const resolve = this.arrive;
    this.arrive = null;
    resolve?.(false);
  }

  private async makeUsables(): Promise<void> {
    const a = this.app;
    const run = this.run;
    const pts = this.stage.data.points ?? {};
    for (const [id, pt] of Object.entries(pts)) {
      const kind = useKind(id);
      if (!kind) continue;
      const p = v3(pt.p);
      const yaw = pt.yaw ?? 0;
      let actor: Actor | null = null;
      let stand = p.clone();
      let face = yaw;
      let anchor = p.clone().add(new THREE.Vector3(0, 2.0, 0));
      const opened = kind === 'crate' && run.opened.includes(id);
      if (kind === 'crate') {
        if (opened && a.models.has('crate_open')) actor = await a.models.spawn('crate_open');
        else {
          actor = await a.models.spawn('crate');
          if (opened) void actor.play('open', { fade: 0, speed: 50 });
        }
        if (opened) emptyCrate(actor);
        actor.position.copy(p);
        actor.yaw = yaw;
        this.stage.add(actor);
        this.lit.push(actor);
        this.ctrl.blockers.push({ p: p.clone(), r: actor.radius });
        stand = this.nav.closest(p.clone().addScaledVector(fwdOf(yaw), actor.radius + 0.55))?.p ?? p.clone();
        face = Math.atan2(p.x - stand.x, p.z - stand.z);
        anchor = p.clone().add(new THREE.Vector3(0, actor.height + 0.55, 0));
      } else {
        anchor = p.clone().addScaledVector(fwdOf(yaw), 0.7).add(new THREE.Vector3(0, 2.0, 0));
      }
      const marker = h('div.marker.hit.hidden', { role: 'button', 'aria-label': USE_LABEL[kind], tabindex: '-1', 'data-id': id }, h('span', USE_LABEL[kind], h('kbd', { 'aria-hidden': 'true' }, 'Enter')), h('i'));
      const done = opened || (kind === 'lever' && run.finished);
      const u: Usable = { id, kind, stand, face, anchor, actor, marker, done };
      marker.addEventListener('click', (e) => {
        e.stopPropagation();
        this.goUse(u);
      });
      this.usables.push(u);
    }
  }

  private async makeRoamers(): Promise<void> {
    const a = this.app;
    const run = this.run;
    const pts = this.stage.data.points ?? {};
    const paths = this.stage.data.paths ?? {};
    await Promise.all(
      GROUPS.map(async (g) => {
        if (run.beaten.includes(g.id)) return;
        const route = paths[g.id];
        const startAt = pts[g.encounter]?.p ?? route?.[0];
        if (!startAt) return;
        const enc = ENCOUNTERS[g.encounter];
        const lead: FoeKind = enc.foes[0];
        const actor = await a.models.spawn(lead);
        if (this.disposed) return;
        const start = this.nav.closest(v3(startAt), 4)?.p ?? v3(startAt);
        const beat = (route ?? [startAt]).map((p) => this.nav.closest(v3(p), 4)?.p ?? v3(p));
        if (beat[0].distanceTo(start) > 0.2) beat.unshift(start);
        actor.position.copy(start);
        actor.yaw = pts[g.encounter]?.yaw ?? 0;
        this.stage.add(actor);
        this.lit.push(actor);
        const r = new Roamer(g.id, g.encounter, lead, actor, beat, this.nav);
        this.roamers.push(r);
      }),
    );
    this.roamers.sort((x, y) => x.id.localeCompare(y.id));
  }

  private async makeBoss(): Promise<void> {
    const pt = this.stage.data.points?.boss_stand;
    if (!pt || this.run.beaten.includes('boss')) return;
    const actor = await this.app.models.spawn('warden');
    if (this.disposed) return;
    actor.position.copy(v3(pt.p));
    actor.yaw = pt.yaw ?? 0;
    void actor.play('dormant', { loop: true, fade: 0 });
    this.stage.add(actor);
    this.lit.push(actor);
    const blocker = { p: actor.position.clone(), r: actor.radius };
    this.ctrl.blockers.push(blocker);
    this.boss = { actor, blocker };
  }

  private makeRing(): void {
    const g = new THREE.RingGeometry(0.22, 0.3, 40);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.38), transparent: true, opacity: 0, depthWrite: false, depthTest: false });
    this.ring = new THREE.Mesh(g, m);
    this.ring.renderOrder = 610;
    this.ring.visible = false;
    this.stage.fx.add(this.ring);
  }

  private removeActor(act: Actor): void {
    this.stage.remove(act);
    const i = this.lit.indexOf(act);
    if (i >= 0) this.lit.splice(i, 1);
    act.dispose();
  }

  private removeBlocker(b: Blocker): void {
    const i = this.ctrl.blockers.indexOf(b);
    if (i >= 0) this.ctrl.blockers.splice(i, 1);
  }

  update(dt: number): void {
    if (this.disposed) return;
    const a = this.app;
    const s = this.stage;
    const paused = a.ui.busy;
    const free = !this.busy && !paused && a.input.fieldEnabled;
    if (free && (a.input.pressed('menu') || a.input.pressed('back'))) void this.openMenu();
    const tap = free ? a.input.consumeTap() : null;
    if (tap) {
      const hit = this.usableAt(tap.x, tap.y);
      if (hit) this.goUse(hit);
      else this.tapTo(tap.x, tap.y);
    }
    if (free && a.input.pressed('confirm')) {
      const near = this.nearestUsable(USE_RANGE);
      if (near) void this.use(near);
    }
    this.updateLean(dt, free);
    if (FINE_POINTER) {
      const hv = a.input.hover;
      a.input.setCursor(free && hv && this.usableAt(hv.x, hv.y) ? 'pointer' : '');
    }
    this.ctrl.update(dt, free ? a.input.axis : ZERO, free, free || this.scripted);
    if (this.endingCam) this.endingFrame(dt);
    else if (!this.cameraHold) s.follow(this.hero.position);
    if (!paused) {
      if (free && this.grace > 0) this.grace -= dt;
      this.updateRoamers(dt, free);
    }
    this.updateZones(free);
    for (const act of this.lit) {
      act.setLight(s.sampleLight(act.position, this.sample), s.lampsNear(act.position, this.lamps), dt);
      act.update(dt);
    }
    this.updateMarkers(free);
    this.updateRing(dt);
    this.hud.set(this.run.hero);
    this.hud.cover(a.ui.top?.kind === 'card' || !!this.menu);
    this.hud.legend(free && !a.ui.top);
    if (this.arrive) {
      this.arriveT += dt;
      if (!this.ctrl.path || this.arriveT > 10) {
        const done = this.arrive;
        this.arrive = null;
        this.scripted = false;
        done(!this.ctrl.path);
      }
    }
  }

  tapTo(x: number, y: number): boolean {
    const s = this.stage;
    let p = s.pickGround(x, y);
    if (!p) {
      const hit = s.pickSurface(x, y);
      p = hit ? (this.nav.closest(hit, 2.5)?.p ?? null) : null;
    }
    if (!p) return false;
    const ok = this.ctrl.moveTo(p);
    if (ok && this.ring) {
      this.ring.position.copy(p).add(new THREE.Vector3(0, 0.02, 0));
      this.ring.visible = true;
      this.ringT = 0;
    }
    return ok;
  }

  private updateRing(dt: number): void {
    const r = this.ring;
    if (!r || !r.visible) return;
    this.ringT += dt / 0.55;
    const m = r.material as THREE.MeshBasicMaterial;
    m.opacity = 0.9 * (1 - clamp01(this.ringT));
    r.scale.setScalar(0.7 + 0.5 * clamp01(this.ringT));
    if (this.ringT >= 1) r.visible = false;
  }

  private usable(u: Usable): boolean {
    return !u.done && (u.kind !== 'lever' || (this.bossBeaten && !this.run.finished));
  }

  private usableAt(x: number, y: number): Usable | null {
    let best: Usable | null = null;
    let bd = Infinity;
    for (const u of this.usables) {
      if (!this.usable(u)) continue;
      const mid = u.actor ? u.actor.position.clone().add(new THREE.Vector3(0, u.actor.height * 0.5, 0)) : u.anchor.clone().add(new THREE.Vector3(0, -0.5, 0));
      const c = this.stage.project(mid);
      if (!c.onScreen) continue;
      const top = this.stage.project(u.anchor);
      const r = Math.max(30, Math.hypot(top.x - c.x, top.y - c.y) * 0.75);
      const d = Math.hypot(x - c.x, y - c.y);
      if (d < r && d < bd) {
        bd = d;
        best = u;
      }
    }
    return best;
  }

  private updateLean(dt: number, free: boolean): void {
    const ax = this.app.input.axis;
    let on: Usable | null = null;
    if (free && Math.hypot(ax.x, ax.y) > 0.5) {
      const hp = this.hero.position;
      const f = this.ctrl.wish(ax, new THREE.Vector3()).normalize();
      for (const u of this.usables) {
        if (u.kind !== 'crate' || !u.actor || !this.usable(u)) continue;
        const to = u.actor.position.clone().sub(hp);
        if (Math.abs(to.y) > 1) continue;
        to.y = 0;
        const d = to.length();
        if (d < u.actor.radius + this.hero.radius + 0.25 && to.dot(f) / Math.max(d, 1e-3) > 0.55) on = u;
      }
    }
    if (on && on === this.leanOn) {
      this.leanT += dt;
      if (this.leanT > 0.3) {
        this.leanT = 0;
        this.leanOn = null;
        void this.use(on);
      }
    } else {
      this.leanOn = on;
      this.leanT = 0;
    }
  }

  private updateMarkers(free: boolean): void {
    const hp = this.hero.position;
    const reach = free ? this.nearestUsable(USE_RANGE) : null;
    const safe = this.app.ui.hud;
    const left = safe.offsetLeft + 10;
    const right = safe.offsetLeft + safe.offsetWidth - 10;
    for (const u of this.usables) {
      const pr = this.stage.project(u.anchor);
      const near = u.stand.distanceTo(hp) < MARKER_RANGE;
      const show = free && this.usable(u) && near && pr.onScreen;
      u.marker.classList.toggle('hidden', !show);
      const ready = show && FINE_POINTER && u === reach;
      if (ready !== u.marker.classList.contains('ready')) {
        u.marker.classList.toggle('ready', ready);
        this.labelW.delete(u);
      }
      if (show && u.kind === 'crate' && !this.crateTip && this.run.opened.length === 0) {
        this.crateTip = true;
        this.app.ui.toast(FINE_POINTER ? 'Click a crate to open it, or walk up to it and press Enter.' : 'Tap a crate to open it.', 5200);
      }
      if (!pr.onScreen) continue;
      u.marker.style.transform = `translate(${pr.x.toFixed(1)}px, ${pr.y.toFixed(1)}px)`;
      if (!show) continue;
      const label = u.marker.firstElementChild as HTMLElement;
      let w = this.labelW.get(u);
      if (w === undefined) this.labelW.set(u, (w = label.offsetWidth));
      const shift = Math.min(0, right - (pr.x + w / 2)) + Math.max(0, left - (pr.x - w / 2));
      label.style.translate = shift ? `${shift.toFixed(1)}px 0` : '';
    }
    for (const r of this.roamers) {
      let el = this.alerts.get(r);
      const on = r.noticed < 1.1 && this.roamerOn;
      if (!on) {
        el?.classList.add('hidden');
        continue;
      }
      if (!el) {
        el = h('div.alert', { 'aria-hidden': 'true' }, h('i'));
        this.alerts.set(r, el);
        this.markerLayer?.appendChild(el);
      }
      const pr = this.stage.project(r.actor.position.clone().add(new THREE.Vector3(0, r.actor.height + 0.45, 0)));
      el.classList.toggle('hidden', !pr.onScreen);
      el.style.transform = `translate(${pr.x.toFixed(1)}px, ${pr.y.toFixed(1)}px)`;
    }
    this.updateThreats(free);
  }

  private updateThreats(free: boolean): void {
    const safe = this.app.ui.hud;
    const inset = THREAT_INSET;
    const x0 = safe.offsetLeft + inset;
    const y0 = safe.offsetTop + inset;
    const hx = Math.max(1, safe.offsetWidth / 2 - inset);
    const hy = Math.max(1, safe.offsetHeight / 2 - inset);
    const cx = x0 - inset + safe.offsetWidth / 2;
    const cy = y0 - inset + safe.offsetHeight / 2;
    for (const r of this.roamers) {
      let el = this.threats.get(r);
      const pr = r.chasing ? this.stage.project(this.tmpThreat.copy(r.actor.position).setY(r.actor.position.y + r.actor.height * 0.5)) : null;
      const on = free && this.roamerOn && !!pr && !pr.onScreen;
      if (!on || !pr) {
        el?.classList.add('hidden');
        continue;
      }
      if (!el) {
        el = h('div.threat.hidden', { 'aria-hidden': 'true' }, h('i'));
        this.threats.set(r, el);
        this.markerLayer?.appendChild(el);
      }
      const dx = pr.x - cx;
      const dy = pr.y - cy;
      const t = Math.min(hx / Math.max(Math.abs(dx), 1e-3), hy / Math.max(Math.abs(dy), 1e-3));
      const x = cx + dx * Math.min(1, t);
      const y = cy + dy * Math.min(1, t);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
      el.classList.remove('hidden');
    }
  }

  private nearestUsable(maxD: number): Usable | null {
    let best: Usable | null = null;
    let bd = maxD;
    for (const u of this.usables) {
      if (!this.usable(u)) continue;
      const d = u.stand.distanceTo(this.hero.position);
      if (d < bd) {
        bd = d;
        best = u;
      }
    }
    return best;
  }

  goUse(u: Usable): void {
    if (this.busy || !this.usable(u) || this.app.ui.busy) return;
    this.app.audio.sfx('ui_tap');
    if (u.stand.distanceTo(this.hero.position) < 0.3) {
      void this.use(u);
      return;
    }
    if (!this.ctrl.moveTo(u.stand, () => void this.use(u), u.face)) this.app.ui.toast('There is no way through to it from here.');
  }

  async use(u: Usable): Promise<void> {
    if (this.busy || !this.usable(u) || this.disposed) return;
    const a = this.app;
    this.ctrl.stop();
    const away = u.kind === 'crate' && u.actor ? u.actor.position.clone().sub(this.hero.position) : null;
    this.hero.yaw = away && u.stand.distanceTo(this.hero.position) > 0.3 && Math.hypot(away.x, away.z) > 1e-3 ? Math.atan2(away.x, away.z) : u.face;
    a.events.emit('use', { id: u.id });
    if (u.kind === 'notice') {
      this.scene = 'notice';
      a.audio.sfx('sign_read');
      await a.ui.say(NOTICES[u.id] ?? 'A Corvane Power notice, too stained to read.', { speaker: 'Notice' });
    } else if (u.kind === 'crate') {
      this.scene = 'crate';
      await this.openCrate(u);
    } else if (u.kind === 'aid') {
      this.scene = 'aid';
      a.audio.sfx('aid_heal');
      this.run.hero = { ...this.run.hero, hp: growthAt(this.run.hero.level).hp };
      a.commit();
      a.ui.toast('Patched up. Progress saved.');
      await a.clock.wait(0.4);
    } else if (u.kind === 'lever') {
      await this.ending(u);
      return;
    }
    if (this.disposed) return;
    this.scene = null;
    this.grace = Math.max(this.grace, 0.6);
  }

  private async openCrate(u: Usable): Promise<void> {
    const a = this.app;
    const run = this.run;
    const what = CRATES[u.id];
    a.audio.sfx('cache_open');
    const act = u.actor;
    if (act) {
      if (!act.hasModelClip('open') && a.models.has('crate_open')) {
        const open = await a.models.spawn('crate_open');
        open.position.copy(act.position);
        open.yaw = act.yaw;
        this.removeActor(act);
        this.stage.add(open);
        this.lit.push(open);
        u.actor = open;
      } else void act.play('open');
    }
    await a.clock.wait(0.5);
    u.done = true;
    run.opened.push(u.id);
    if (u.actor) emptyCrate(u.actor);
    if (!what) {
      a.commit();
      a.ui.toast('The crate is empty.');
      return;
    }
    const socketed = this.gainCore(what.core);
    const have = run.hero.items.tonic ?? 0;
    const room = Math.max(0, ITEMS.tonic.max - have);
    const took = Math.min(room, what.tonic);
    if (took > 0) run.hero.items = { ...run.hero.items, tonic: have + took };
    a.commit();
    a.audio.sfx('core_get');
    if (took > 0) window.setTimeout(() => a.audio.sfx('item_get'), 380);
    const tonic = h(
      'p.dlg-text.dlg-tonic',
      took > 0 ? `And a Tonic: she has ${have + took} of ${ITEMS.tonic.max}.` : `There is a Tonic too, but her belt is full (${ITEMS.tonic.max} of ${ITEMS.tonic.max}).`,
    );
    await this.coreCard(what.core, socketed, [tonic]);
  }

  private gainCore(id: CoreId): boolean {
    const run = this.run;
    if (run.owned.includes(id)) return false;
    run.owned.push(id);
    if (run.hero.cores.length >= HERO.sockets) return false;
    run.hero = { ...run.hero, cores: [...run.hero.cores, id] };
    return true;
  }

  private async coreCard(id: CoreId, socketed: boolean, extra: Node[] = []): Promise<void> {
    const run = this.run;
    const core = CORES[id];
    const art = ARTS[core.art];
    const body: (string | Node)[] = [h('p.dlg-art-line', h('b', art.name), ` · ${art.cost} Flow`), h('p.dlg-text', art.desc), ...extra];
    if (run.owned.length > HERO.sockets)
      body.push(
        h(
          'p.dlg-note',
          `She now has ${run.owned.length} Cores and the glaive has ${HERO.sockets} sockets. The menu lets her choose which ${countWord(HERO.sockets)} to carry.`,
        ),
      );
    else if (socketed || run.hero.cores.includes(id)) body.push(h('p.dlg-note', 'It is in a free socket of the glaive.'));
    const f = `ui/core_${id}.webp`;
    await this.app.ui.ask({
      kind: 'card',
      place: 'center',
      title: core.name,
      art: hasAsset(f) ? assetUrl(f) : null,
      artInitial: { letter: core.name[0], color: coreColor(id) },
      body,
      options: [{ label: 'Continue', primary: true }],
      cancel: 0,
      tapIndex: 0,
    });
  }

  private async showDueCards(): Promise<void> {
    const a = this.app;
    if (this.dueCards || !this.run.cardsDue.length) return;
    this.dueCards = true;
    try {
      while (!this.disposed && (a.mode !== this || a.ui.wipe.covered || this.busy || a.ui.busy || this.menu)) await a.clock.wait(0.1);
      while (!this.disposed && a.mode === this && this.run.cardsDue.length) {
        const id = this.run.cardsDue[0];
        this.scene = 'reward';
        this.ctrl.stop();
        this.hud.show(false);
        a.audio.sfx('core_get');
        await this.coreCard(id, false);
        if (this.disposed) return;
        this.run.cardsDue = this.run.cardsDue.filter((c) => c !== id);
        a.commit();
        this.scene = null;
        this.hud.show(a.mode === this);
        this.grace = Math.max(this.grace, 0.6);
      }
    } finally {
      this.dueCards = false;
    }
  }
  private dueCards = false;

  async openMenu(tab?: MenuTab): Promise<void> {
    const a = this.app;
    if (this.menu || this.busy || a.ui.busy || this.disposed || a.mode !== this) return;
    this.ctrl.stop();
    a.audio.sfx('ui_confirm');
    const host: MenuHost = {
      run: this.run,
      settings: a.save.settings,
      setSettings: (p) => a.setSettings(p),
      setSockets: (cores) => {
        this.run.hero = { ...this.run.hero, cores: cores.slice(0, HERO.sockets) };
        a.commit();
      },
      sfx: (n) => a.audio.sfx(n),
      toTitle: () => {
        m.close();
        void a.toTitle();
      },
    };
    const m = new Menu(host, a.ui.layer, tab);
    this.menu = m;
    a.ui.open(m);
    await m.closed;
    a.ui.close(m);
    if (this.menu === m) this.menu = null;
  }

  walkTo(p: THREE.Vector3, face?: number): Promise<boolean> {
    if (!this.ctrl.moveTo(p, undefined, face)) return Promise.resolve(false);
    this.scripted = true;
    this.arriveT = 0;
    return new Promise((res) => (this.arrive = res));
  }

  async opening(): Promise<void> {
    const a = this.app;
    const s = this.stage;
    this.scene = 'opening';
    this.cameraHold = true;
    this.hud.show(false);
    const hp = s.projectPaint(this.hero.position.clone().add(new THREE.Vector3(0, 0.9, 0)));
    const w = s.followWidth() * 2.1;
    s.setCrop({ x: hp.x - w / 2, y: hp.y, w, h: 0 }, { smooth: false });
    s.snap();
    await storyLines(a.ui, OPENING, { kind: 'opening', onLine: (i) => (this.openingLine = i) });
    if (this.disposed) return;
    this.openingLine = -1;
    this.cameraHold = false;
    this.scene = null;
    this.hud.show(true);
    this.grace = 1.0;
    a.commit();
  }

  private async gate(zone: ZoneDef): Promise<void> {
    const a = this.app;
    const boss = this.boss;
    if (!boss || this.bossBeaten) return;
    this.scene = 'gate';
    this.ctrl.stop();
    const pick = await a.ui.ask({ kind: 'gate', body: [GATE_TEXT], options: [{ label: 'Go on', primary: true }, { label: 'Not yet' }], cancel: 1 });
    if (this.disposed) return;
    if (pick === 1) {
      const c = v3(zone.p);
      const away = this.hero.position.clone().sub(c).setY(0);
      if (away.lengthSq() < 1e-4) away.copy(fwdOf(this.hero.yaw)).negate();
      away.normalize();
      const out = this.nav.closest(c.clone().addScaledVector(away, zone.r + 0.9), 3)?.p;
      if (out) await this.walkTo(out, Math.atan2(c.x - out.x, c.z - out.z));
      this.scene = null;
      this.grace = Math.max(this.grace, 0.8);
      return;
    }
    this.scene = 'wake';
    const bp = boss.actor.position;
    const dir = this.hero.position.clone().sub(bp).setY(0);
    if (dir.lengthSq() < 1e-4) dir.copy(fwdOf(boss.actor.yaw));
    dir.normalize();
    const spot = this.nav.closest(bp.clone().addScaledVector(dir, boss.actor.radius + this.hero.radius + 0.8), 3)?.p;
    if (spot) await this.walkTo(spot, Math.atan2(bp.x - spot.x, bp.z - spot.z));
    if (this.disposed) return;
    this.cameraHold = true;
    this.hud.show(false);
    this.frameWith(boss.actor);
    a.audio.sfx('boss_wake');
    this.stage.shake(0.35);
    await Promise.race([boss.actor.play('wake'), a.clock.wait(3.5)]);
    void boss.actor.play('idle', { loop: true, fade: 0.3 });
    await a.clock.wait(0.25);
    this.cameraHold = false;
    this.scene = null;
    await this.startBattle('boss', 'none');
  }

  private frameWith(other: Actor): void {
    const s = this.stage;
    const up = (o: THREE.Vector3, y: number): THREE.Vector2 => s.projectPaint(o.clone().add(new THREE.Vector3(0, y, 0)));
    const pts = [up(this.hero.position, 0), up(this.hero.position, this.hero.height), up(other.position, 0), up(other.position, other.height)];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    const tall = y1 - y0;
    const w = Math.max(s.followWidth(), x1 - x0 + tall * 0.9);
    const h = tall * 1.6;
    s.setCrop({ x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h });
  }

  private async ending(u: Usable): Promise<void> {
    const a = this.app;
    const s = this.stage;
    const run = this.run;
    this.scene = 'ending';
    this.hud.show(false);
    u.done = true;
    this.hero.yaw = u.face;
    void this.hero.play('cast', { fade: 0.15 });
    await Promise.race([this.hero.waitMark(), a.clock.wait(1.2)]);
    if (this.disposed) return;
    a.audio.sfx('core_shutdown');
    s.shake(0.25);
    a.audio.music(null, 4);
    a.audio.stopLoop('amb_field', 7);
    this.cameraHold = true;
    await s.loadDawn();
    if (this.disposed) return;
    this.endingCam = { t: 0, dawn: ENDING_DAWN };
    await tween(a.clock, ENDING_DAWN, (t) => s.setDawn(t), smooth);
    if (this.disposed) return;
    run.finished = true;
    a.commit();
    if (this.endingTall()) await a.clock.wait(this.endingView().pan);
    if (this.disposed) return;
    await storyLines(a.ui, [CLOSING], { kind: 'closing' });
    if (this.disposed) return;
    await resultsCard(a.ui, { seconds: run.playSeconds, level: run.hero.level, totals: run.totals, cores: { found: run.owned.length, of: CORE_IDS.length } });
    void a.toTitle({ save: false });
  }

  private endingView(): { tallBelow: number; pan: number; tall: number[] | null; wide: number[] | null } {
    const v = this.stage.data.views?.ending;
    return { tallBelow: v?.tallBelow ?? 1, pan: v?.pan ?? ENDING_PAN, tall: v?.tall ?? null, wide: v?.wide ?? null };
  }

  private endingTall(): boolean {
    return this.stage.aspect() < this.endingView().tallBelow;
  }

  private endingFrame(dt: number): void {
    const cam = this.endingCam!;
    const s = this.stage;
    const v = this.endingView();
    cam.t += dt;
    const tall = this.endingTall();
    document.documentElement.classList.toggle('ending-tall', tall);
    const her = s.projectPaint(this.tmpEnd.copy(this.hero.position).setY(this.hero.position.y + 0.9), this.tmpEnd2);
    if (!tall) {
      const r = v.wide;
      if (r) s.setCrop({ x: r[0], y: r[1], w: r[2], h: r[3] });
      else s.setCrop({ x: her.x - s.paintW / 2, y: her.y, w: s.paintW, h: 0 });
      return;
    }
    const k = smooth(clamp01((cam.t - cam.dawn) / Math.max(0.01, v.pan)));
    const A = s.aspect();
    const maxW = s.maxWidth();
    const r = v.tall ?? [0, 0, 0, s.paintH];
    const w1 = Math.min(maxW, Math.max(r[2], r[3] * A));
    const x1 = Math.min(Math.max(r[0] + r[2] / 2, w1 / 2), s.paintW - w1 / 2);
    const y1 = Math.min(Math.max(r[1] + r[3] / 2, w1 / A / 2), s.paintH - w1 / A / 2);
    const w0 = Math.min(maxW, s.followWidth());
    const x0 = Math.min(Math.max(her.x, w0 / 2), s.paintW - w0 / 2);
    const y0 = Math.min(Math.max(her.y, w0 / A / 2), s.paintH - w0 / A / 2);
    const w = w0 + (w1 - w0) * k;
    const x = x0 + (x1 - x0) * k;
    const y = y0 + (y1 - y0) * k;
    s.setCrop({ x: x - w / 2, y, w, h: 0 });
  }
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpEnd2 = new THREE.Vector2();

  private updateRoamers(dt: number, free: boolean): void {
    const hp = this.hero.position;
    const alert = free && this.grace <= 0;
    for (const r of this.roamers) {
      r.actor.object.visible = this.roamerOn;
      if (!this.roamerOn) continue;
      r.update(dt, hp, alert);
      if (alert && r.touches(hp, this.hero.radius)) {
        void this.startBattle(r.encounter, r.ambush(hp, this.hero.yaw), r);
        return;
      }
    }
  }

  async startBattle(encounter: string, ambush: Ambush = 'none', roamer?: Roamer): Promise<void> {
    if (this.busy || this.disposed) return;
    const enc = encounter as EncounterId;
    const r = roamer ?? this.roamers.find((x) => x.encounter === enc) ?? null;
    this.scene = 'battle';
    this.ctrl.stop();
    this.hud.show(false);
    try {
      await this.app.battle(encounter, ambush, () => this.afterVictory(enc, r));
    } finally {
      if (!this.disposed) {
        this.scene = null;
        this.grace = 1.5;
        this.hud.show(this.app.mode === this);
      }
    }
  }

  private afterVictory(enc: EncounterId, r: Roamer | null): void {
    const run = this.run;
    const prize = rewardCore(enc);
    if (prize && !run.owned.includes(prize)) {
      this.gainCore(prize);
      run.cardsDue = [...run.cardsDue.filter((c) => c !== prize), prize];
      void this.showDueCards();
    }
    if (r) {
      this.removeActor(r.actor);
      this.alerts.get(r)?.remove();
      this.alerts.delete(r);
      this.roamers.splice(this.roamers.indexOf(r), 1);
      if (!run.beaten.includes(r.id)) run.beaten.push(r.id);
    }
    if (enc === 'boss' && this.boss) {
      this.removeActor(this.boss.actor);
      this.removeBlocker(this.boss.blocker);
      this.boss = null;
      if (!run.beaten.includes('boss')) run.beaten.push('boss');
    }
  }

  engage(id: string): boolean {
    const r = this.roamers.find((x) => x.id === id || x.encounter === id);
    if (!r || this.busy) return false;
    const p = this.nav.closest(r.actor.position.clone().addScaledVector(fwdOf(r.actor.yaw), r.actor.radius + this.hero.radius + 0.5), 3)?.p;
    if (!p) return false;
    this.teleport(p, Math.atan2(r.actor.position.x - p.x, r.actor.position.z - p.z));
    this.grace = 0;
    return true;
  }

  private updateZones(free: boolean): void {
    const p = this.hero.position;
    for (const z of this.zones()) {
      const inZ = Math.hypot(p.x - z.p[0], p.z - z.p[2]) < z.r && Math.abs(p.y - z.p[1]) < 2.5;
      if (inZ !== this.inside.has(z.id)) {
        if (inZ) this.inside.add(z.id);
        else this.inside.delete(z.id);
        if (z.id === 'gate' && !inZ) this.gateAsked = false;
        this.app.events.emit('zone', { id: z.id, inside: inZ });
      }
      if (z.id === 'gate' && inZ && free && !this.gateAsked && !this.bossBeaten && this.boss) {
        this.gateAsked = true;
        void this.gate(z);
      }
    }
  }
  private gateAsked = false;

  private zones(): ZoneDef[] {
    const zs = this.stage.data.zones ?? [];
    const b = this.stage.data.points?.boss_stand;
    if (b && !zs.some((z) => z.id === 'gate')) return [...zs, { id: 'gate', p: b.p, r: 3.2 }];
    return zs;
  }

  writePosition(run: GameSave): void {
    if (this.disposed) return;
    run.stage = this.stageId;
    run.pos = this.hero.position.toArray().map((v) => +v.toFixed(3)) as V3;
    run.yaw = +this.hero.yaw.toFixed(4);
  }

  point(name: string): StagePoint | null {
    return this.stage.data.points?.[name] ?? null;
  }

  teleport(p: THREE.Vector3, yaw?: number): boolean {
    const ok = this.ctrl.place(p, yaw);
    this.stage.follow(this.hero.position);
    this.stage.snap();
    return ok;
  }

  holdView(r: [number, number, number, number] | null): void {
    this.cameraHold = !!r;
    if (r) this.stage.setCrop({ x: r[0], y: r[1], w: r[2], h: r[3] }, { smooth: false });
  }

  private lookOf(act: Actor): Record<string, unknown> {
    const u = act.u;
    const r2 = (n: number): number => +n.toFixed(2);
    return {
      visible: act.object.visible,
      dissolve: r2(u.uDissolve.value),
      flash: r2(u.uFlash.value),
      tint: r2(u.uTint.value.w),
      xray: r2(u.uXray.value.w),
      onStage: this.stage.actors.children.filter((o) => o.name === act.object.name).length,
      shown: this.stage.actors.children.filter((o) => o.visible).map((o) => o.name),
    };
  }

  state(): Record<string, unknown> {
    const p = this.hero.position;
    const r3 = (v: THREE.Vector3): number[] => [v.x, v.y, v.z].map((n) => +n.toFixed(2));
    return {
      stage: this.stageId,
      hero: { p: [p.x, p.y, p.z].map((v) => +v.toFixed(3)), yaw: +this.hero.yaw.toFixed(3), silhouette: +this.stage.silhouette(this.hero).toFixed(2), tri: this.ctrl.tri, moving: this.ctrl.moving, speed: +this.ctrl.speedNow.toFixed(2), clip: this.hero.clip, path: this.ctrl.path?.map((q) => r3(q)) ?? null, look: this.lookOf(this.hero) },
      roamers: this.roamers.map((r) => ({ id: r.id, encounter: r.encounter, kind: r.kind, p: r3(r.actor.position), state: r.state, silhouette: +this.stage.silhouette(r.actor).toFixed(2) })),
      threats: this.roamers.filter((r) => this.threats.get(r)?.classList.contains('hidden') === false).map((r) => r.id),
      roamer: this.roamers[0] ? { id: this.roamers[0].id, p: r3(this.roamers[0].actor.position), chasing: this.roamers[0].chasing } : null,
      boss: this.boss ? { p: r3(this.boss.actor.position), clip: this.boss.actor.clip } : null,
      zones: [...this.inside],
      usables: this.usables.map((u) => ({ id: u.id, kind: u.kind, done: u.done, usable: this.usable(u), marker: !u.marker.classList.contains('hidden') })),
      scene: this.scene,
      openingLine: this.openingLine,
      menu: this.menu ? this.menu.tab : null,
      busy: this.busy,
    };
  }
}
