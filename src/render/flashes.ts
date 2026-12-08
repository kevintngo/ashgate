import * as THREE from 'three';

export const MAX_FLASHES = 4;
const ATTACK = 0.03;
export const FLASH_FULL = 9;

export interface FlashSlot {
  readonly p: THREE.Vector3;
  readonly color: THREE.Color;
  strength: number;
  radius: number;
  t: number;
  dur: number;
  live: boolean;
  level: number;
  readonly now: THREE.Color;
}

export class Flashes {
  readonly slots: FlashSlot[] = Array.from({ length: MAX_FLASHES }, () => ({
    p: new THREE.Vector3(),
    color: new THREE.Color(),
    strength: 0,
    radius: 1,
    t: 0,
    dur: 1,
    live: false,
    level: 0,
    now: new THREE.Color(0, 0, 0),
  }));
  live = 0;

  add(p: THREE.Vector3, color: THREE.ColorRepresentation, strength: number, radius: number, seconds: number): number {
    let at = -1;
    let weakest = Infinity;
    for (let i = 0; i < MAX_FLASHES; i++) {
      const s = this.slots[i];
      if (!s.live) {
        at = i;
        break;
      }
      if (s.level < weakest) {
        weakest = s.level;
        at = i;
      }
    }
    if (at < 0 || (this.slots[at].live && weakest > strength)) return -1;
    const s = this.slots[at];
    if (!s.live) this.live++;
    s.p.copy(p);
    s.color.set(color);
    s.strength = Math.max(0, strength);
    s.radius = Math.max(0.1, radius);
    s.t = 0;
    s.dur = Math.max(ATTACK + 0.02, seconds);
    s.live = true;
    s.level = 0;
    s.now.setRGB(0, 0, 0);
    return at;
  }

  update(dt: number): void {
    if (!this.live) return;
    for (const s of this.slots) {
      if (!s.live) continue;
      s.t += dt;
      if (s.t >= s.dur) {
        s.live = false;
        s.level = 0;
        s.now.setRGB(0, 0, 0);
        this.live--;
        continue;
      }
      const k = s.t < ATTACK ? s.t / ATTACK : (1 - (s.t - ATTACK) / (s.dur - ATTACK)) ** 2;
      s.level = s.strength * k;
      s.now.copy(s.color).multiplyScalar(s.level);
    }
  }

  clear(): void {
    for (const s of this.slots) {
      s.live = false;
      s.level = 0;
      s.now.setRGB(0, 0, 0);
    }
    this.live = 0;
  }
}
