import * as THREE from 'three';

export interface NavPos {
  tri: number;
  p: THREE.Vector3;
}

const EPS = 1e-6;

export class NavMesh {
  readonly v: Float32Array;
  readonly t: Uint32Array;
  readonly nbr: Int32Array;
  readonly count: number;
  private readonly cell = 2;
  private readonly grid = new Map<string, number[]>();
  readonly bounds = new THREE.Box3();

  constructor(tris: ArrayLike<number>) {
    const keyOf = (x: number, y: number, z: number): string => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    const map = new Map<string, number>();
    const verts: number[] = [];
    const idx: number[] = [];
    const vid = (x: number, y: number, z: number): number => {
      const k = keyOf(x, y, z);
      let i = map.get(k);
      if (i === undefined) {
        i = verts.length / 3;
        verts.push(x, y, z);
        map.set(k, i);
      }
      return i;
    };
    const welded: [number, number, number][] = [];
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const a = vid(tris[i], tris[i + 1], tris[i + 2]);
      const b = vid(tris[i + 3], tris[i + 4], tris[i + 5]);
      const c = vid(tris[i + 6], tris[i + 7], tris[i + 8]);
      if (a === b || b === c || a === c) continue;
      welded.push([a, b, c]);
    }
    const plan = (a: number, b: number, c: number): number => (verts[b * 3] - verts[a * 3]) * (verts[c * 3 + 2] - verts[a * 3 + 2]) - (verts[b * 3 + 2] - verts[a * 3 + 2]) * (verts[c * 3] - verts[a * 3]);
    for (const [a, b, c] of repairSlivers(welded, verts, plan)) {
      const cr = plan(a, b, c);
      if (Math.abs(cr) < 1e-8) continue;
      if (cr > 0) idx.push(a, b, c);
      else idx.push(a, c, b);
    }
    this.v = new Float32Array(verts);
    this.t = new Uint32Array(idx);
    this.count = idx.length / 3;
    this.nbr = new Int32Array(idx.length).fill(-1);
    const edges = new Map<string, number>();
    for (let f = 0; f < this.count; f++) {
      for (let e = 0; e < 3; e++) {
        const a = this.t[f * 3 + e];
        const b = this.t[f * 3 + ((e + 1) % 3)];
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        const other = edges.get(k);
        if (other === undefined) edges.set(k, f * 3 + e);
        else {
          this.nbr[f * 3 + e] = Math.floor(other / 3);
          this.nbr[other] = f;
        }
      }
    }
    for (let i = 0; i < this.v.length; i += 3) this.bounds.expandByPoint(new THREE.Vector3(this.v[i], this.v[i + 1], this.v[i + 2]));
    for (let f = 0; f < this.count; f++) {
      let x0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let z1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const i = this.t[f * 3 + k] * 3;
        x0 = Math.min(x0, this.v[i]);
        x1 = Math.max(x1, this.v[i]);
        z0 = Math.min(z0, this.v[i + 2]);
        z1 = Math.max(z1, this.v[i + 2]);
      }
      for (let gx = Math.floor(x0 / this.cell); gx <= Math.floor(x1 / this.cell); gx++)
        for (let gz = Math.floor(z0 / this.cell); gz <= Math.floor(z1 / this.cell); gz++) {
          const k = `${gx},${gz}`;
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(f);
        }
    }
  }

  private vx(f: number, k: number): number {
    return this.v[this.t[f * 3 + k] * 3];
  }
  private vy(f: number, k: number): number {
    return this.v[this.t[f * 3 + k] * 3 + 1];
  }
  private vz(f: number, k: number): number {
    return this.v[this.t[f * 3 + k] * 3 + 2];
  }

  private side(f: number, e: number, x: number, z: number): number {
    const ax = this.vx(f, e);
    const az = this.vz(f, e);
    const bx = this.vx(f, (e + 1) % 3);
    const bz = this.vz(f, (e + 1) % 3);
    return (bx - ax) * (z - az) - (bz - az) * (x - ax);
  }

  inside(f: number, x: number, z: number, tol = 1e-5): boolean {
    return this.side(f, 0, x, z) >= -tol && this.side(f, 1, x, z) >= -tol && this.side(f, 2, x, z) >= -tol;
  }

  heightAt(f: number, x: number, z: number): number {
    const ax = this.vx(f, 0);
    const az = this.vz(f, 0);
    const bx = this.vx(f, 1);
    const bz = this.vz(f, 1);
    const cx = this.vx(f, 2);
    const cz = this.vz(f, 2);
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < EPS) return this.vy(f, 0);
    const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
    const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    return wa * this.vy(f, 0) + wb * this.vy(f, 1) + (1 - wa - wb) * this.vy(f, 2);
  }

  private cellTris(x: number, z: number): number[] {
    return this.grid.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`) ?? [];
  }

  locate(p: THREE.Vector3, maxDy = 2.5): number {
    let best = -1;
    let bestDy = maxDy;
    for (const f of this.cellTris(p.x, p.z)) {
      if (!this.inside(f, p.x, p.z, 1e-4)) continue;
      const dy = Math.abs(this.heightAt(f, p.x, p.z) - p.y);
      if (dy <= bestDy) {
        bestDy = dy;
        best = f;
      }
    }
    return best;
  }

  closest(p: THREE.Vector3, radius = 6): NavPos | null {
    const tri = this.locate(p, 0.6);
    if (tri >= 0) return { tri, p: new THREE.Vector3(p.x, this.heightAt(tri, p.x, p.z), p.z) };
    const seen = new Set<number>();
    let best: NavPos | null = null;
    let bestD = Infinity;
    const r = Math.ceil(radius / this.cell);
    const gx0 = Math.floor(p.x / this.cell);
    const gz0 = Math.floor(p.z / this.cell);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const tri3 = new THREE.Triangle();
    const q = new THREE.Vector3();
    for (let gx = gx0 - r; gx <= gx0 + r; gx++)
      for (let gz = gz0 - r; gz <= gz0 + r; gz++)
        for (const f of this.grid.get(`${gx},${gz}`) ?? []) {
          if (seen.has(f)) continue;
          seen.add(f);
          a.set(this.vx(f, 0), this.vy(f, 0), this.vz(f, 0));
          b.set(this.vx(f, 1), this.vy(f, 1), this.vz(f, 1));
          c.set(this.vx(f, 2), this.vy(f, 2), this.vz(f, 2));
          tri3.set(a, b, c).closestPointToPoint(p, q);
          const d = q.distanceToSquared(p);
          if (d < bestD) {
            bestD = d;
            best = { tri: f, p: q.clone() };
          }
        }
    if (best) {
      const cx = (this.vx(best.tri, 0) + this.vx(best.tri, 1) + this.vx(best.tri, 2)) / 3;
      const cz = (this.vz(best.tri, 0) + this.vz(best.tri, 1) + this.vz(best.tri, 2)) / 3;
      best.p.x += (cx - best.p.x) * 1e-3;
      best.p.z += (cz - best.p.z) * 1e-3;
      best.p.y = this.heightAt(best.tri, best.p.x, best.p.z);
    }
    return best;
  }

  raycast(ray: THREE.Ray): NavPos | null {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const hit = new THREE.Vector3();
    let best: NavPos | null = null;
    let bestD = Infinity;
    for (let f = 0; f < this.count; f++) {
      a.set(this.vx(f, 0), this.vy(f, 0), this.vz(f, 0));
      b.set(this.vx(f, 1), this.vy(f, 1), this.vz(f, 1));
      c.set(this.vx(f, 2), this.vy(f, 2), this.vz(f, 2));
      if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
      const d = hit.distanceToSquared(ray.origin);
      if (d < bestD) {
        bestD = d;
        best = { tri: f, p: hit.clone() };
      }
    }
    return best;
  }

  move(tri: number, pos: THREE.Vector3, dx: number, dz: number, out: THREE.Vector3): number {
    let f = tri;
    let px = pos.x;
    let pz = pos.z;
    let rx = dx;
    let rz = dz;
    if (f < 0 || !this.inside(f, px, pz, 1e-3)) {
      const c = this.closest(pos);
      if (!c) {
        out.copy(pos);
        return tri;
      }
      f = c.tri;
      px = c.p.x;
      pz = c.p.z;
    }
    let lastEdge = -1;
    for (let iter = 0; iter < 12 && (Math.abs(rx) > 1e-7 || Math.abs(rz) > 1e-7); iter++) {
      const tx = px + rx;
      const tz = pz + rz;
      if (this.inside(f, tx, tz, 1e-7)) {
        px = tx;
        pz = tz;
        break;
      }
      let edge = -1;
      let tMin = Infinity;
      for (let e = 0; e < 3; e++) {
        const s1 = this.side(f, e, px, pz);
        const s2 = this.side(f, e, tx, tz);
        if (s2 >= 0) continue;
        const t = s1 <= 0 ? 0 : s1 / (s1 - s2);
        if (t < tMin) {
          tMin = t;
          edge = e;
        }
      }
      if (edge < 0) {
        px = tx;
        pz = tz;
        break;
      }
      const t = Math.max(0, Math.min(1, tMin));
      px += rx * t;
      pz += rz * t;
      rx *= 1 - t;
      rz *= 1 - t;
      const n = this.nbr[f * 3 + edge];
      if (n >= 0) {
        f = n;
        lastEdge = -1;
        continue;
      }
      const ax = this.vx(f, edge);
      const az = this.vz(f, edge);
      const bx = this.vx(f, (edge + 1) % 3);
      const bz = this.vz(f, (edge + 1) % 3);
      let ex = bx - ax;
      let ez = bz - az;
      const el = Math.hypot(ex, ez) || 1;
      ex /= el;
      ez /= el;
      const along = rx * ex + rz * ez;
      rx = ex * along;
      rz = ez * along;
      px += -ez * 2e-4;
      pz += ex * 2e-4;
      if (edge === lastEdge) break;
      lastEdge = edge;
    }
    if (!this.inside(f, px, pz, 1e-3)) {
      const c = this.closest(new THREE.Vector3(px, this.heightAt(f, px, pz), pz));
      if (c) {
        out.copy(c.p);
        return c.tri;
      }
    }
    out.set(px, this.heightAt(f, px, pz), pz);
    return f;
  }

  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] | null {
    const s = this.closest(from);
    const g = this.closest(to);
    if (!s || !g) return null;
    if (s.tri === g.tri) return [s.p.clone(), g.p.clone()];
    const n = this.count;
    const gScore = new Float64Array(n).fill(Infinity);
    const came = new Int32Array(n).fill(-1);
    const entry: THREE.Vector3[] = new Array(n);
    const closed = new Uint8Array(n);
    const open: { f: number; score: number }[] = [];
    const push = (f: number, score: number): void => {
      open.push({ f, score });
      let i = open.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (open[p].score <= open[i].score) break;
        [open[p], open[i]] = [open[i], open[p]];
        i = p;
      }
    };
    const pop = (): number => {
      const top = open[0].f;
      const last = open.pop()!;
      if (open.length) {
        open[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < open.length && open[l].score < open[m].score) m = l;
          if (r < open.length && open[r].score < open[m].score) m = r;
          if (m === i) break;
          [open[m], open[i]] = [open[i], open[m]];
          i = m;
        }
      }
      return top;
    };
    gScore[s.tri] = 0;
    entry[s.tri] = s.p.clone();
    push(s.tri, s.p.distanceTo(g.p));
    let found = false;
    while (open.length) {
      const f = pop();
      if (closed[f]) continue;
      closed[f] = 1;
      if (f === g.tri) {
        found = true;
        break;
      }
      for (let e = 0; e < 3; e++) {
        const nb = this.nbr[f * 3 + e];
        if (nb < 0 || closed[nb]) continue;
        const mid = new THREE.Vector3(
          (this.vx(f, e) + this.vx(f, (e + 1) % 3)) / 2,
          (this.vy(f, e) + this.vy(f, (e + 1) % 3)) / 2,
          (this.vz(f, e) + this.vz(f, (e + 1) % 3)) / 2,
        );
        const cost = gScore[f] + entry[f].distanceTo(mid);
        if (cost < gScore[nb]) {
          gScore[nb] = cost;
          came[nb] = f;
          entry[nb] = mid;
          push(nb, cost + mid.distanceTo(g.p));
        }
      }
    }
    if (!found) return null;
    const chain: number[] = [];
    for (let f = g.tri; f >= 0; f = came[f]) chain.push(f);
    chain.reverse();
    const L: [number, number][] = [[s.p.x, s.p.z]];
    const R: [number, number][] = [[s.p.x, s.p.z]];
    for (let i = 0; i + 1 < chain.length; i++) {
      const f = chain[i];
      const nb = chain[i + 1];
      let e = 0;
      for (; e < 3; e++) if (this.nbr[f * 3 + e] === nb) break;
      R.push([this.vx(f, e), this.vz(f, e)]);
      L.push([this.vx(f, (e + 1) % 3), this.vz(f, (e + 1) % 3)]);
    }
    L.push([g.p.x, g.p.z]);
    R.push([g.p.x, g.p.z]);
    const pts2 = funnel(L, R);
    const out: THREE.Vector3[] = [];
    let ci = 0;
    for (const [x, z] of pts2) {
      let f = -1;
      for (let k = ci; k < chain.length; k++)
        if (this.inside(chain[k], x, z, 1e-3)) {
          f = chain[k];
          ci = k;
          break;
        }
      if (f < 0) for (let k = 0; k < chain.length; k++) if (this.inside(chain[k], x, z, 1e-3)) f = chain[k];
      const q = new THREE.Vector3(x, f >= 0 ? this.heightAt(f, x, z) : 0, z);
      if (!out.length || out[out.length - 1].distanceToSquared(q) > 1e-8) out.push(q);
    }
    out[0].copy(s.p);
    out[out.length - 1].copy(g.p);
    return out;
  }

  boundaryEdges(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (let f = 0; f < this.count; f++)
      for (let e = 0; e < 3; e++)
        if (this.nbr[f * 3 + e] < 0)
          out.push(new THREE.Vector3(this.vx(f, e), this.vy(f, e), this.vz(f, e)), new THREE.Vector3(this.vx(f, (e + 1) % 3), this.vy(f, (e + 1) % 3), this.vz(f, (e + 1) % 3)));
    return out;
  }
}

const cross = (a: [number, number], b: [number, number], c: [number, number]): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const same = (a: [number, number], b: [number, number]): boolean => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

function repairSlivers(tris: [number, number, number][], v: number[], plan: (a: number, b: number, c: number) => number): [number, number, number][] {
  const list: ([number, number, number] | null)[] = tris.slice();
  const d2 = (x: number, y: number): number => (v[x * 3] - v[y * 3]) ** 2 + (v[x * 3 + 2] - v[y * 3 + 2]) ** 2;
  for (let guard = list.length; guard > 0; guard--) {
    const i = list.findIndex((t) => !!t && Math.abs(plan(t[0], t[1], t[2])) < 1e-8 && d2(t[0], t[1]) > 1e-10 && d2(t[1], t[2]) > 1e-10 && d2(t[0], t[2]) > 1e-10);
    if (i < 0) break;
    const [p, q, r] = list[i]!;
    const [a, c, m] = d2(p, q) >= d2(q, r) && d2(p, q) >= d2(p, r) ? [p, q, r] : d2(q, r) >= d2(p, r) ? [q, r, p] : [p, r, q];
    list[i] = null;
    const j = list.findIndex((t) => !!t && t.includes(a) && t.includes(c));
    if (j < 0) continue;
    const d = list[j]!.find((x) => x !== a && x !== c)!;
    list[j] = null;
    list.push([a, m, d], [m, c, d]);
  }
  return list.filter((t): t is [number, number, number] => !!t);
}

export function funnel(L: [number, number][], R: [number, number][]): [number, number][] {
  const pts: [number, number][] = [L[0]];
  let apex = L[0];
  let left = L[0];
  let right = R[0];
  let apexI = 0;
  let leftI = 0;
  let rightI = 0;
  for (let i = 1; i < L.length; i++) {
    const l = L[i];
    const r = R[i];
    if (cross(apex, right, r) >= 0) {
      if (same(apex, right) || cross(apex, left, r) < 0) {
        right = r;
        rightI = i;
      } else {
        apex = left;
        apexI = leftI;
        pts.push(apex);
        left = right = apex;
        leftI = rightI = apexI;
        i = apexI;
        continue;
      }
    }
    if (cross(apex, left, l) <= 0) {
      if (same(apex, left) || cross(apex, right, l) > 0) {
        left = l;
        leftI = i;
      } else {
        apex = right;
        apexI = rightI;
        pts.push(apex);
        left = right = apex;
        leftI = rightI = apexI;
        i = apexI;
        continue;
      }
    }
  }
  const end = L[L.length - 1];
  if (!same(pts[pts.length - 1], end)) pts.push(end);
  return pts;
}
