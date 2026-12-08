import * as THREE from 'three';
import { dampAngle } from '../core/math';
import type { EncounterId, FoeKind } from '../data/defs';
import type { Actor } from '../render/actor';
import type { NavMesh } from './navmesh';

const fwdOf = (yaw: number, out = new THREE.Vector3()): THREE.Vector3 => out.set(Math.sin(yaw), 0, Math.cos(yaw));

export const ROAM: Record<FoeKind, { walk: number; chase: number; see: number; leash: number }> = {
  trooper: { walk: 1.4, chase: 2.8, see: 4.5, leash: 9 },
  drone: { walk: 1.7, chase: 3.2, see: 4.8, leash: 9 },
  crawler: { walk: 1.1, chase: 2.4, see: 4.0, leash: 8 },
  warden: { walk: 0, chase: 0, see: 0, leash: 0 },
};

const SAME_FLOOR = 1.0;

export type RoamerState = 'patrol' | 'wait' | 'chase' | 'return';

export class Roamer {
  state: RoamerState = 'patrol';
  tri: number;
  private i: number;
  private dir: 1 | -1 = 1;
  private waitLeft = 0;
  private route: THREE.Vector3[] | null = null;
  private ri = 0;
  private repath = 0;
  noticed = 99;
  private readonly tmp = new THREE.Vector3();
  private readonly out = new THREE.Vector3();
  private readonly f = new THREE.Vector3();
  private readonly speed: (typeof ROAM)[FoeKind];

  constructor(
    readonly id: string,
    readonly encounter: EncounterId,
    readonly kind: FoeKind,
    readonly actor: Actor,
    readonly path: THREE.Vector3[],
    private readonly nav: NavMesh,
  ) {
    this.speed = ROAM[kind];
    this.tri = nav.locate(actor.position);
    this.i = path.length > 1 ? 1 : 0;
    if (path.length > 1) actor.yaw = Math.atan2(path[1].x - path[0].x, path[1].z - path[0].z);
  }

  get chasing(): boolean {
    return this.state === 'chase';
  }

  sees(hero: THREE.Vector3): boolean {
    const a = this.actor.position;
    if (Math.abs(hero.y - a.y) > SAME_FLOOR) return false;
    const dx = hero.x - a.x;
    const dz = hero.z - a.z;
    const d = Math.hypot(dx, dz);
    if (d > this.speed.see) return false;
    if (d < 1.6) return true;
    fwdOf(this.actor.yaw, this.f);
    return (this.f.x * dx + this.f.z * dz) / d > 0.2;
  }

  touches(hero: THREE.Vector3, heroRadius: number): boolean {
    const a = this.actor.position;
    if (Math.abs(hero.y - a.y) > SAME_FLOOR * 0.9) return false;
    return Math.hypot(hero.x - a.x, hero.z - a.z) < this.actor.radius + heroRadius + 0.15;
  }

  update(dt: number, hero: THREE.Vector3, alert: boolean): void {
    const act = this.actor;
    const pos = act.position;
    this.noticed += dt;
    const home = this.path[0];
    const d = Math.hypot(hero.x - pos.x, hero.z - pos.z);
    if (this.state !== 'chase' && alert && this.sees(hero)) {
      this.state = 'chase';
      this.noticed = 0;
      this.repath = 0;
    } else if (this.state === 'chase') {
      const lost = !alert || d > this.speed.see + 2.5 || Math.abs(hero.y - pos.y) > 2 || Math.hypot(pos.x - home.x, pos.z - home.z) > this.speed.leash;
      if (lost) this.goBack();
    }
    let goal: THREE.Vector3 | null = null;
    let speed = 0;
    if (this.state === 'chase') {
      this.repath -= dt;
      if (this.repath <= 0 || !this.route) {
        this.repath = 0.35;
        this.route = this.nav.findPath(pos, hero);
        this.ri = this.route && this.route.length > 1 ? 1 : 0;
      }
      goal = this.next(this.route) ?? hero;
      speed = this.speed.chase;
    } else if (this.state === 'return') {
      goal = this.next(this.route);
      speed = this.speed.walk * 1.2;
      if (!goal) this.state = 'patrol';
    } else if (this.state === 'wait') {
      this.waitLeft -= dt;
      if (this.waitLeft <= 0) this.state = 'patrol';
    } else if (this.path.length > 1) {
      const g = this.path[this.i];
      if (Math.hypot(g.x - pos.x, g.z - pos.z) < 0.12) {
        if (this.i + this.dir < 0 || this.i + this.dir >= this.path.length) {
          this.dir = this.dir === 1 ? -1 : 1;
          this.state = 'wait';
          this.waitLeft = 1.1;
        }
        this.i += this.dir;
      } else {
        goal = g;
        speed = this.speed.walk;
      }
    } else {
      this.waitLeft -= dt;
      if (this.waitLeft <= 0) {
        this.waitLeft = 2.6;
        act.yaw += Math.PI * 0.6 * (Math.random() < 0.5 ? -1 : 1);
      }
    }
    if (goal && speed > 0) {
      const gx = goal.x - pos.x;
      const gz = goal.z - pos.z;
      const gd = Math.hypot(gx, gz);
      if (gd > 1e-4) {
        const step = Math.min(speed * dt, gd);
        this.tri = this.nav.move(this.tri, pos, (gx / gd) * step, (gz / gd) * step, this.out);
        pos.copy(this.out);
        act.yaw = dampAngle(act.yaw, Math.atan2(gx, gz), 0.1, dt);
      }
      const run = speed > 2.2;
      void act.play(run ? 'run' : 'walk', { loop: true, fade: 0.2, speed: speed / (run ? 4.2 : 1.6) });
    } else if (act.clip !== 'idle') void act.play('idle', { loop: true, fade: 0.25 });
  }

  private next(route: THREE.Vector3[] | null): THREE.Vector3 | null {
    if (!route) return null;
    const p = this.actor.position;
    while (this.ri < route.length && Math.hypot(route[this.ri].x - p.x, route[this.ri].z - p.z) < 0.15) this.ri++;
    return this.ri < route.length ? route[this.ri] : null;
  }

  private goBack(): void {
    const p = this.actor.position;
    let best = 0;
    let bd = Infinity;
    this.path.forEach((q, k) => {
      const dd = q.distanceToSquared(p);
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    });
    this.i = best;
    this.route = this.nav.findPath(p, this.path[best]);
    this.ri = this.route && this.route.length > 1 ? 1 : 0;
    this.state = this.route ? 'return' : 'patrol';
  }

  ambush(hero: THREE.Vector3, heroYaw: number): 'none' | 'hero' | 'foes' {
    const toHero = this.tmp.copy(hero).sub(this.actor.position).setY(0);
    if (toHero.lengthSq() < 1e-8) return 'none';
    toHero.normalize();
    if (fwdOf(this.actor.yaw, this.f).dot(toHero) < -0.35 && !this.chasing) return 'hero';
    if (fwdOf(heroYaw, this.f).dot(toHero) > 0.35) return 'foes';
    return 'none';
  }
}
