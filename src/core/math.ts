export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const TAU = Math.PI * 2;

export const damp = (a: number, b: number, halfLife: number, dt: number): number =>
  halfLife <= 0 ? b : b + (a - b) * Math.pow(2, -dt / halfLife);

export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};

export const angleDelta = (a: number, b: number): number => wrapAngle(b - a);

export const dampAngle = (a: number, b: number, halfLife: number, dt: number): number =>
  a + angleDelta(a, b) * (1 - Math.pow(2, -dt / Math.max(1e-4, halfLife)));

export class Spring {
  vel = 0;
  constructor(public value = 0, public smoothTime = 0.3) {}
  update(target: number, dt: number, maxSpeed = Infinity): number {
    const st = Math.max(1e-4, this.smoothTime);
    const omega = 2 / st;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    let change = this.value - target;
    const maxChange = maxSpeed * st;
    change = clamp(change, -maxChange, maxChange);
    const t2 = this.value - change;
    const temp = (this.vel + omega * change) * dt;
    this.vel = (this.vel - omega * temp) * exp;
    let out = t2 + (change + temp) * exp;
    if (target - this.value > 0 === out > target) {
      out = target;
      this.vel = (out - target) / Math.max(dt, 1e-6);
    }
    this.value = out;
    return out;
  }
  snap(v: number): void {
    this.value = v;
    this.vel = 0;
  }
}

export const ease = {
  linear: (t: number): number => t,
  inQuad: (t: number): number => t * t,
  outQuad: (t: number): number => 1 - (1 - t) * (1 - t),
  inOutQuad: (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  outCubic: (t: number): number => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: (t: number): number => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  outSine: (t: number): number => Math.sin((t * Math.PI) / 2),
  inOutSine: (t: number): number => -(Math.cos(Math.PI * t) - 1) / 2,
};
export type Ease = (t: number) => number;

export const hash1 = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export const noise1 = (x: number): number => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash1(i), hash1(i + 1), u) * 2 - 1;
};
