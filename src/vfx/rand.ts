import * as THREE from 'three';

export class Rand {
  private s: number;
  constructor(seed = 1) {
    this.s = seed >>> 0 || 1;
  }
  seed(n: number): void {
    this.s = n >>> 0 || 1;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }
  pick<T>(a: readonly T[]): T {
    return a[Math.floor(this.next() * a.length) % a.length];
  }
  dir(out: THREE.Vector3): THREE.Vector3 {
    const z = this.range(-1, 1);
    const a = this.range(0, Math.PI * 2);
    const r = Math.sqrt(1 - z * z);
    return out.set(r * Math.cos(a), z, r * Math.sin(a));
  }
  cone(axis: THREE.Vector3, spread: number, out: THREE.Vector3): THREE.Vector3 {
    this.dir(out).multiplyScalar(spread);
    out.add(axis);
    if (out.lengthSq() < 1e-8) out.copy(axis);
    return out.normalize();
  }
  disc(r: number, out: THREE.Vector3): THREE.Vector3 {
    const a = this.range(0, Math.PI * 2);
    const d = Math.sqrt(this.next()) * r;
    out.x += Math.cos(a) * d;
    out.z += Math.sin(a) * d;
    return out;
  }
}
