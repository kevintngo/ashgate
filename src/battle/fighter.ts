import * as THREE from 'three';
import type { Clock } from '../core/clock';
import { clamp01, dampAngle, damp, ease } from '../core/math';
import { tween } from '../core/tween';
import type { FoeKind } from '../data/defs';
import type { Actor, AttachDef } from '../render/actor';

export type FighterKind = 'hero' | FoeKind;

const PROC_MARK: Record<string, number> = { attack: 0.8 * 0.42, attack2: 1.0 * 0.5, cast: 1.0 * 0.55 };

export class Fighter {
  readonly home = new THREE.Vector3();
  homeYaw = 0;
  lean = 0;
  private leanNow = 0;
  private yawGoal: number | null = null;
  away = false;
  out = false;
  gun: Actor | null = null;
  private shoved: Promise<void> = Promise.resolve();
  private readonly tmp = new THREE.Vector3();

  constructor(
    readonly id: string,
    readonly kind: FighterKind,
    public name: string,
    readonly actor: Actor,
    readonly boss: boolean,
    public slot: number,
  ) {
    actor.object.rotation.order = 'YXZ';
  }

  get pos(): THREE.Vector3 {
    return this.actor.object.position;
  }
  get height(): number {
    return this.actor.height;
  }
  get radius(): number {
    return this.actor.radius;
  }
  get yaw(): number {
    return this.actor.object.rotation.y;
  }

  at(frac: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + this.height * frac, this.pos.z);
  }
  chest(out = new THREE.Vector3()): THREE.Vector3 {
    const d = this.actor.def;
    const s = this.actor.object.scale.y;
    return out.set(this.pos.x, this.pos.y + ((d.hover ?? 0) + d.height * 0.58) * s, this.pos.z);
  }
  point(name: string, out = new THREE.Vector3()): THREE.Vector3 | null {
    for (const owner of this.gun ? [this.gun, this.actor] : [this.actor]) {
      const a = owner.def.attach?.[name];
      if (!a || owner.dummy) continue;
      const node = (a.bone && owner.bone(a.bone)) || owner.body;
      node.updateWorldMatrix(true, false);
      return out.fromArray(a.p ?? [0, 0, 0]).applyMatrix4(node.matrixWorld);
    }
    return null;
  }

  pointDir(name: string, out = new THREE.Vector3()): THREE.Vector3 | null {
    for (const owner of this.gun ? [this.gun, this.actor] : [this.actor]) {
      const a = owner.def.attach?.[name] as (AttachDef & { dir?: [number, number, number] }) | undefined;
      if (!a || owner.dummy) continue;
      const node = (a.bone && owner.bone(a.bone)) || owner.body;
      node.updateWorldMatrix(true, false);
      return out
        .fromArray(a.dir ?? [0, 0, 1])
        .transformDirection(node.matrixWorld)
        .normalize();
    }
    return null;
  }

  muzzle(out = new THREE.Vector3()): THREE.Vector3 {
    if (this.point('muzzle', out)) return out;
    const fwd = this.tmp.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    return this.chest(out).addScaledVector(fwd, this.radius * 0.9);
  }

  homeAt(frac: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.home.x, this.home.y + this.height * frac, this.home.z);
  }

  box(atHome = true, out = new THREE.Box3()): THREE.Box3 {
    return this.boxAt(atHome ? this.home : this.pos, out);
  }

  boxAt(p: THREE.Vector3, out = new THREE.Box3()): THREE.Box3 {
    const r = this.down ? Math.max(0.3, this.height * 0.8) : Math.max(0.25, this.radius);
    const h = this.down ? Math.max(0.6, this.radius * 2.4) : this.height;
    out.min.set(p.x - r, p.y, p.z - r);
    out.max.set(p.x + r, p.y + h, p.z + r);
    return out;
  }

  poseBox(out = new THREE.Box3()): THREE.Box3 {
    out.makeEmpty();
    this.eachDrawnPoint((p) => out.expandByPoint(p));
    if (out.isEmpty()) this.box(false, out);
    return out;
  }

  footprint(skip?: THREE.Object3D): { x: number; z: number; angle: number; len: number; wid: number } {
    const xs: number[] = [];
    const zs: number[] = [];
    this.eachDrawnPoint((p) => {
      xs.push(p.x);
      zs.push(p.z);
    }, skip);
    if (!xs.length) return { x: this.pos.x, z: this.pos.z, angle: 0, len: this.radius * 2, wid: this.radius * 2 };
    const n = xs.length;
    let mx = 0;
    let mz = 0;
    for (let i = 0; i < n; i++) {
      mx += xs[i];
      mz += zs[i];
    }
    mx /= n;
    mz /= n;
    let cxx = 0;
    let czz = 0;
    let cxz = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx;
      const dz = zs[i] - mz;
      cxx += dx * dx;
      czz += dz * dz;
      cxz += dx * dz;
    }
    const angle = 0.5 * Math.atan2(2 * cxz, cxx - czz);
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx;
      const dz = zs[i] - mz;
      const a = dx * ux + dz * uz;
      const b = -dx * uz + dz * ux;
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    const am = (a0 + a1) / 2;
    const bm = (b0 + b1) / 2;
    return { x: mx + ux * am - uz * bm, z: mz + uz * am + ux * bm, angle, len: a1 - a0, wid: b1 - b0 };
  }

  private eachDrawnPoint(fn: (p: THREE.Vector3) => void, skip?: THREE.Object3D): void {
    const o = this.actor.object;
    o.updateWorldMatrix(true, true);
    o.traverse((n) => {
      const m = n as THREE.Mesh;
      if (!m.isMesh || !m.visible || m.name === 'reflection' || m.name === 'silhouette') return;
      for (let p: THREE.Object3D | null = m; p && p !== o; p = p.parent) if (!p.visible || p === skip) return;
      const pos = m.geometry.getAttribute('position');
      if (!pos) return;
      if ((m as THREE.SkinnedMesh).isSkinnedMesh) (m as THREE.SkinnedMesh).skeleton.update();
      const step = Math.max(1, Math.ceil(pos.count / 3000));
      for (let i = 0; i < pos.count; i += step) {
        m.getVertexPosition(i, this.tmp);
        fn(this.tmp.applyMatrix4(m.matrixWorld));
      }
    });
  }

  down = false;

  yawTo(p: THREE.Vector3): number {
    return Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
  }

  face(p: THREE.Vector3): void {
    this.yawGoal = this.yawTo(p);
  }
  faceYaw(yaw: number): void {
    this.yawGoal = yaw;
  }

  place(p: THREE.Vector3, yaw: number): void {
    this.home.copy(p);
    this.homeYaw = yaw;
    if (!this.away) {
      this.pos.copy(p);
      this.actor.object.rotation.y = yaw;
      this.yawGoal = null;
    }
  }

  markOf(clip: string): number {
    const m = this.actor.def.marks?.[clip];
    if (m !== undefined) return m;
    if (clip === 'attack2' && !this.actor.hasClip('attack2')) return PROC_MARK.attack;
    return PROC_MARK[clip] ?? 0.3;
  }

  play(clip: string, opts?: { loop?: boolean; fade?: number; speed?: number }): Promise<void> {
    if (this.out && clip !== 'ko') return Promise.resolve();
    return this.actor.play(clip, opts);
  }

  async moveTo(
    clock: Clock,
    to: THREE.Vector3,
    seconds: number,
    clip: 'run' | 'walk' | null = 'run',
    faceMove = true,
  ): Promise<void> {
    if (this.out) return;
    const from = this.pos.clone();
    if (from.distanceTo(to) < 0.02) return;
    if (faceMove) this.face(to);
    if (clip) void this.actor.play(clip, { loop: true, fade: 0.12 });
    this.away = true;
    await tween(clock, seconds, (t) => this.pos.lerpVectors(from, to, t), ease.inOutQuad);
    if (clip) void this.actor.play('idle', { loop: true, fade: 0.2 });
  }

  async goHome(clock: Clock, seconds = 0.45): Promise<void> {
    if (this.out) return;
    for (let i = 0; i < 3 && this.pos.distanceTo(this.home) > 0.05; i++) {
      await this.moveTo(clock, this.home.clone(), i ? Math.max(0.25, seconds * 0.6) : seconds, 'run', true);
    }
    this.away = false;
    this.yawGoal = this.homeYaw;
  }

  async lunge(clock: Clock, toward: THREE.Vector3, dist: number, seconds: number): Promise<void> {
    if (this.out) return;
    const from = this.pos.clone();
    const dir = this.tmp.copy(toward).sub(from).setY(0);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize().multiplyScalar(dist);
    const to = from.clone().add(dir);
    const wasAway = this.away;
    const home0 = this.home.clone();
    this.away = true;
    await tween(clock, seconds, (t) => this.pos.lerpVectors(from, to, Math.sin(t * Math.PI)), ease.linear);
    this.away = wasAway;
    this.pos.copy(!wasAway && this.home.distanceTo(home0) > 0.05 ? this.home : from);
  }

  async knock(clock: Clock, from: THREE.Vector3, dist: number, seconds = 0.32): Promise<void> {
    if (this.out) return;
    const start = this.pos.clone();
    const dir = this.tmp.copy(start).sub(from).setY(0);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize().multiplyScalar(dist);
    const home0 = this.home.clone();
    const shove = tween(
      clock,
      seconds,
      (t) =>
        this.pos
          .copy(start)
          .addScaledVector(
            dir,
            Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5) * (1 - clamp01((t - 0.55) / 0.45) * 0.55),
          ),
      ease.linear,
    );
    this.shoved = shove;
    await shove;
    if (!this.away && this.home.distanceTo(home0) > 0.05) this.pos.copy(this.home);
  }

  async settle(clock: Clock, seconds = 0.3): Promise<void> {
    await this.shoved;
    if (this.out || this.away || this.down || this.pos.distanceTo(this.home) <= 0.05) return;
    await this.moveTo(clock, this.home.clone(), seconds, this.actor.hasModelClip('walk') ? 'walk' : null, false);
    this.away = false;
  }

  async hop(clock: Clock, height = 0.18, seconds = 0.36): Promise<void> {
    if (this.out) return;
    const y0 = this.home.y;
    await tween(clock, seconds, (t) => (this.pos.y = y0 + height * Math.sin(t * Math.PI)), ease.linear);
    this.pos.y = y0;
  }

  update(dt: number): void {
    const o = this.actor.object;
    if (this.yawGoal !== null) {
      o.rotation.y = dampAngle(o.rotation.y, this.yawGoal, 0.08, dt);
      if (Math.abs(o.rotation.y - this.yawGoal) < 1e-3) this.yawGoal = null;
    }
    this.leanNow = damp(this.leanNow, this.lean, 0.12, dt);
    o.rotation.x = this.leanNow;
  }

  resetPose(): void {
    this.lean = this.leanNow = 0;
    this.actor.object.rotation.x = 0;
    this.actor.setDissolve(0);
    this.actor.setTint('#ffffff', 0);
  }
}
