import * as THREE from 'three';
import { PREMUL_BLEND, SHARED_PARS, type Shared } from './glsl';

const SEG = 36;

const VERT = `
attribute float aAlong;
attribute float aSide;
varying float vAlong;
varying float vSide;
void main() {
  vAlong = aAlong;
  vSide = aSide;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const FRAG = `
${SHARED_PARS}
uniform vec3 uColor;
uniform float uAlpha;
uniform float uStyle;
uniform float uCore;
uniform float uFlow;
uniform float uLen;
varying float vAlong;
varying float vSide;
void main() {
  float s = abs(vSide);
  if (uStyle > 1.5) {
    float edge = smoothstep(1.0, 0.5, s);
    float core = exp(-s * s * 16.0);
    float a = (0.35 + 0.65 * vAlong) * edge * uAlpha;
    vec3 c = mix(uColor, vec3(1.0), core * uCore * (0.4 + 0.6 * vAlong)) * (1.0 + core * uCore);
    gl_FragColor = vec4(c * a, 0.0);
  } else if (uStyle < 0.5) {
    float edge = 1.0 - s * s;
    float core = exp(-s * s * 12.0);
    float a = pow(vAlong, 1.3) * edge * uAlpha;
    vec3 c = mix(uColor, vec3(1.0), core * uCore * vAlong) * (1.0 + core * uCore);
    gl_FragColor = vec4(c * a, 0.0);
  } else {
    float x = vAlong * uLen;
    float n1 = texture(uNoise, vec2(x * 0.35 - uTime * uFlow, vSide * 0.35 + 0.3)).r;
    float n2 = texture(uNoise, vec2(x * 0.9 - uTime * uFlow * 1.7, vSide * 0.6 + 0.7)).g;
    float n = n1 * 0.6 + n2 * 0.4;
    float body = exp(-s * s * (2.2 + 2.5 * n));
    float core = exp(-s * s * 26.0) * (0.85 + 0.3 * n);
    float ends = smoothstep(0.0, 0.04, vAlong) * smoothstep(1.0, 0.97, vAlong);
    vec3 c = uColor * body * (0.55 + 0.9 * n) + vec3(1.0) * core * uCore;
    gl_FragColor = vec4(c * ends * uAlpha, 0.0);
  }
}`;

export interface RibbonOpts {
  path: (u: number, out: THREE.Vector3) => THREE.Vector3;
  color: THREE.ColorRepresentation;
  intensity?: number;
  width: number;
  travel: number;
  tail: number;
  fade: number;
  alpha?: number;
  style?: 'trail' | 'beam' | 'slash';
  hold?: number;
  core?: number;
  flow?: number;
}

interface Slot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  pos: Float32Array;
  attr: THREE.BufferAttribute;
  pts: THREE.Vector3[];
  o: RibbonOpts | null;
  t: number;
  born: number;
}

export class RibbonSystem {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private born = 0;
  private readonly tan = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();

  constructor(count: number, shared: Shared, order: number) {
    this.group.name = 'vfx:ribbons';
    const along = new Float32Array((SEG + 1) * 2);
    const side = new Float32Array((SEG + 1) * 2);
    const idx: number[] = [];
    for (let i = 0; i <= SEG; i++) {
      along[i * 2] = along[i * 2 + 1] = i / SEG;
      side[i * 2] = -1;
      side[i * 2 + 1] = 1;
      if (i < SEG) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    for (let k = 0; k < count; k++) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array((SEG + 1) * 2 * 3);
      const attr = new THREE.BufferAttribute(pos, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);
      geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
      geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
      geo.setIndex(idx);
      const mat = new THREE.ShaderMaterial({
        name: 'vfx-ribbon',
        uniforms: {
          ...shared,
          uColor: { value: new THREE.Color() },
          uAlpha: { value: 0 },
          uStyle: { value: 0 },
          uCore: { value: 0.6 },
          uFlow: { value: 1 },
          uLen: { value: 1 },
        },
        vertexShader: VERT,
        fragmentShader: FRAG,
        ...PREMUL_BLEND,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
      this.slots.push({ mesh, mat, pos, attr, pts: Array.from({ length: SEG + 1 }, () => new THREE.Vector3()), o: null, t: 0, born: 0 });
    }
  }

  get live(): number {
    let n = 0;
    for (const s of this.slots) if (s.o) n++;
    return n;
  }

  spawn(o: RibbonOpts): void {
    let slot = this.slots.find((s) => !s.o);
    if (!slot) slot = this.slots.reduce((a, b) => (a.born < b.born ? a : b));
    slot.o = o;
    slot.t = 0;
    slot.born = this.born++;
    const u = slot.mat.uniforms;
    u.uColor.value.set(o.color).multiplyScalar(o.intensity ?? 1);
    u.uStyle.value = o.style === 'beam' ? 1 : o.style === 'slash' ? 2 : 0;
    u.uCore.value = o.core ?? (o.style === 'beam' ? 1.2 : 0.6);
    u.uFlow.value = o.flow ?? 1.4;
    slot.mesh.visible = true;
  }

  clear(): void {
    for (const s of this.slots) {
      s.o = null;
      s.mesh.visible = false;
    }
  }

  update(dt: number, cam: THREE.Camera): void {
    cam.getWorldPosition(this.camPos);
    for (const s of this.slots) {
      const o = s.o;
      if (!o) continue;
      s.t += dt;
      const hold = o.hold ?? 0;
      const head = Math.min(1, s.t / o.travel);
      const after = Math.max(0, s.t - o.travel - hold);
      if (after >= o.fade) {
        s.o = null;
        s.mesh.visible = false;
        continue;
      }
      const fade = 1 - after / o.fade;
      const beam = o.style === 'beam';
      const slash = o.style === 'slash';
      const tailLen = beam ? (s.t < o.travel ? o.tail : 1) : slash ? o.tail * (0.7 + 0.3 * fade) : o.tail * fade;
      const tail = Math.max(0, head - tailLen);
      s.mat.uniforms.uAlpha.value = (o.alpha ?? 1) * (beam ? fade * fade : fade);
      for (let i = 0; i <= SEG; i++) o.path(tail + ((head - tail) * i) / SEG, s.pts[i]);
      let len = 0;
      for (let i = 1; i <= SEG; i++) len += s.pts[i].distanceTo(s.pts[i - 1]);
      s.mat.uniforms.uLen.value = Math.max(0.01, len);
      const wk = beam ? Math.min(1, s.t / 0.06) * (0.35 + 0.65 * fade) * (1 + 0.25 * Math.exp(-s.t * 8)) : 1;
      for (let i = 0; i <= SEG; i++) {
        const a = s.pts[Math.max(0, i - 1)];
        const b = s.pts[Math.min(SEG, i + 1)];
        this.tan.subVectors(b, a);
        this.view.subVectors(this.camPos, s.pts[i]);
        this.side.crossVectors(this.tan, this.view);
        const l = this.side.length();
        if (l > 1e-6) this.side.multiplyScalar(1 / l);
        const k = i / SEG;
        const w = beam
          ? o.width * wk
          : slash
            ? o.width * Math.pow(Math.sin(Math.PI * Math.pow(k, 1.5)), 0.85) * (0.25 + 0.75 * fade)
            : o.width * Math.pow(k, 0.6) * Math.min(1, (SEG - i + 0.6) / 2.2);
        const p = s.pts[i];
        const j = i * 6;
        s.pos[j] = p.x - this.side.x * w;
        s.pos[j + 1] = p.y - this.side.y * w;
        s.pos[j + 2] = p.z - this.side.z * w;
        s.pos[j + 3] = p.x + this.side.x * w;
        s.pos[j + 4] = p.y + this.side.y * w;
        s.pos[j + 5] = p.z + this.side.z * w;
      }
      s.attr.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const s of this.slots) {
      s.mesh.geometry.dispose();
      s.mat.dispose();
    }
    this.group.removeFromParent();
  }
}
