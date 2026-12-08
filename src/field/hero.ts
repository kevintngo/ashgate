import * as THREE from 'three';
import type { Audio } from '../audio/audio';
import { dampAngle } from '../core/math';
import type { Actor } from '../render/actor';
import type { Stage } from '../render/stage';
import type { NavMesh } from './navmesh';

export const RUN_SPEED = 4.2;
const WALK_BELOW = 2.5;
const STRIDE_WALK = 0.72;
const STRIDE_RUN = 1.3;

export interface Blocker {
  p: THREE.Vector3;
  r: number;
}

export class HeroController {
  tri = -1;
  readonly blockers: Blocker[] = [];
  path: THREE.Vector3[] | null = null;
  private pathI = 0;
  private onArrive: (() => void) | null = null;
  private faceAtEnd: number | null = null;
  private stepAcc = 0;
  private stuck = 0;
  speedNow = 0;
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly out = new THREE.Vector3();
  private readonly prev = new THREE.Vector3();

  constructor(
    readonly actor: Actor,
    private readonly nav: NavMesh,
    private readonly stage: Stage,
    private readonly audio: Audio,
    private readonly onStep?: (surface: string) => void,
  ) {
    stage.fullCam.getWorldDirection(this.fwd);
    this.fwd.y = 0;
    if (this.fwd.lengthSq() < 1e-6) this.fwd.set(0, 0, -1);
    this.fwd.normalize();
    this.right.set(-this.fwd.z, 0, this.fwd.x);
  }

  get position(): THREE.Vector3 {
    return this.actor.position;
  }

  get moving(): boolean {
    return this.speedNow > 0.05;
  }

  place(p: THREE.Vector3, yaw?: number): boolean {
    const at = this.nav.closest(p, 8);
    if (!at) return false;
    this.tri = at.tri;
    this.actor.position.copy(at.p);
    if (yaw !== undefined) this.actor.yaw = yaw;
    this.stop();
    return true;
  }

  moveTo(target: THREE.Vector3, onArrive?: () => void, face?: number): boolean {
    const path = this.nav.findPath(this.actor.position, target);
    if (!path || !path.length) return false;
    this.path = path;
    this.pathI = path.length > 1 ? 1 : 0;
    this.onArrive = onArrive ?? null;
    this.faceAtEnd = face ?? null;
    this.stuck = 0;
    this.repaths = 0;
    return true;
  }

  private clearToward(p: THREE.Vector3, reach = 2.5): boolean {
    const a = this.actor.position;
    const gx = p.x - a.x;
    const gz = p.z - a.z;
    const d = Math.hypot(gx, gz);
    if (d < 1e-4) return true;
    const k = Math.min(1, reach / d);
    this.nav.move(this.tri, a, gx * k, gz * k, this.probe);
    return Math.hypot(this.probe.x - (a.x + gx * k), this.probe.z - (a.z + gz * k)) < 0.03;
  }
  private readonly probe = new THREE.Vector3();
  private repaths = 0;

  stop(): void {
    this.path = null;
    this.onArrive = null;
    this.faceAtEnd = null;
  }

  wish(axis: { x: number; y: number }, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.right.x * axis.x - this.fwd.x * axis.y, 0, this.right.z * axis.x - this.fwd.z * axis.y);
  }

  update(dt: number, axis: { x: number; y: number }, enabled: boolean, follow = enabled): void {
    const a = this.actor;
    if (this.tri < 0) this.tri = this.nav.locate(a.position);
    this.prev.copy(a.position);
    let dx = 0;
    let dz = 0;
    let speed = 0;
    let reach = Infinity;
    const mag = Math.min(1, Math.hypot(axis.x, axis.y));
    if (enabled && mag > 0.08) {
      this.stop();
      const k = mag < 0.55 ? 0.45 : 1;
      speed = RUN_SPEED * k;
      dx = (this.right.x * axis.x - this.fwd.x * axis.y) / mag;
      dz = (this.right.z * axis.x - this.fwd.z * axis.y) / mag;
    } else if (follow && this.path) {
      const goal = this.path[this.pathI];
      const gx = goal.x - a.position.x;
      const gz = goal.z - a.position.z;
      const d = Math.hypot(gx, gz);
      const last = this.pathI >= this.path.length - 1;
      if (!last && d < 0.6 && this.clearToward(this.path[this.pathI + 1])) this.pathI++;
      else if (d < (last ? 0.06 : 0.1)) {
        if (last) {
          const done = this.onArrive;
          const face = this.faceAtEnd;
          this.stop();
          if (face !== null) this.turnTo = face;
          done?.();
        } else this.pathI++;
      } else {
        speed = last && d < 0.6 ? Math.max(1.2, RUN_SPEED * (d / 0.6)) : RUN_SPEED;
        reach = d;
        dx = gx / d;
        dz = gz / d;
        speed = Math.min(speed, d / Math.max(dt, 1e-4));
      }
    }
    if (speed > 0 && this.tri >= 0) {
      [dx, dz] = this.slide(dx, dz);
      const want = speed * dt;
      this.tri = this.nav.move(this.tri, a.position, dx * want, dz * want, this.out);
      if (reach < Infinity) {
        const mx = this.out.x - a.position.x;
        const mz = this.out.z - a.position.z;
        const m = Math.hypot(mx, mz);
        if (m > 1e-6 && m < want * 0.6) {
          const rest = Math.min(want - m, Math.max(0, reach - m));
          this.probe.copy(this.out);
          this.tri = this.nav.move(this.tri, this.probe, (mx / m) * rest, (mz / m) * rest, this.out);
        }
      }
      a.position.copy(this.out);
      this.pushOut();
      if (dx || dz) a.yaw = dampAngle(a.yaw, Math.atan2(dx, dz), 0.055, dt);
    } else if (this.turnTo !== null) {
      a.yaw = dampAngle(a.yaw, this.turnTo, 0.06, dt);
      if (Math.abs(Math.atan2(Math.sin(a.yaw - this.turnTo), Math.cos(a.yaw - this.turnTo))) < 0.02) this.turnTo = null;
    }
    const moved = dt > 0 ? Math.hypot(a.position.x - this.prev.x, a.position.z - this.prev.z) / dt : 0;
    this.speedNow = moved;
    if (this.path && speed > 0.5 && moved < speed * 0.15) {
      this.stuck += dt;
      if (this.stuck > 0.4) {
        const target = this.path[this.path.length - 1];
        const again = this.repaths < 2 ? this.nav.findPath(a.position, target) : null;
        if (again && again.length) {
          this.repaths++;
          this.path = again;
          this.pathI = again.length > 1 ? 1 : 0;
          this.stuck = 0;
        } else this.stop();
      }
    } else this.stuck = 0;
    if (moved > 0.05) {
      const run = moved > WALK_BELOW;
      void a.play(run ? 'run' : 'walk', { loop: true, fade: 0.18, speed: run ? moved / RUN_SPEED : moved / 1.9 });
      this.stepAcc += moved * dt;
      const stride = run ? STRIDE_RUN : STRIDE_WALK;
      if (this.stepAcc >= stride) {
        this.stepAcc -= stride;
        const s = this.stage.stepAt(a.position);
        this.audio.sfx(s, { gain: run ? 0.7 : 0.5, rate: 0.95 + Math.random() * 0.1 });
        this.onStep?.(s);
      }
    } else {
      this.stepAcc = Math.min(this.stepAcc, 0.3);
      if (a.clip === 'walk' || a.clip === 'run') void a.play('idle', { loop: true, fade: 0.22 });
    }
  }

  private turnTo: number | null = null;

  private slide(dx: number, dz: number): [number, number] {
    const p = this.actor.position;
    const me = this.actor.radius * 0.85;
    for (const b of this.blockers) {
      if (Math.abs(b.p.y - p.y) > 1.2) continue;
      const ox = p.x - b.p.x;
      const oz = p.z - b.p.z;
      const d = Math.hypot(ox, oz);
      if (d > b.r + me + 0.12 || d < 1e-4) continue;
      const nx = ox / d;
      const nz = oz / d;
      const into = dx * nx + dz * nz;
      if (into >= 0) continue;
      let tx = dx - into * nx;
      let tz = dz - into * nz;
      const t = Math.hypot(tx, tz);
      if (t < 0.35) {
        const side = t > 1e-3 && tx * -nz + tz * nx < 0 ? -1 : 1;
        tx = -nz * side;
        tz = nx * side;
      } else {
        tx /= t;
        tz /= t;
      }
      return [tx, tz];
    }
    return [dx, dz];
  }

  private pushOut(): void {
    const p = this.actor.position;
    const me = this.actor.radius * 0.85;
    for (const b of this.blockers) {
      if (Math.abs(b.p.y - p.y) > 1.2) continue;
      const ox = p.x - b.p.x;
      const oz = p.z - b.p.z;
      const d = Math.hypot(ox, oz);
      const min = b.r + me;
      if (d >= min) continue;
      const k = d > 1e-4 ? (min - d) / d : 0;
      this.tri = this.nav.move(this.tri, p, d > 1e-4 ? ox * k : min, d > 1e-4 ? oz * k : 0, this.out);
      p.copy(this.out);
    }
  }
}
