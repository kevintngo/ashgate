import * as THREE from 'three';

type V3 = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0): V3 => new THREE.Vector3(x, y, z);

function dotTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.12, 'rgba(255,255,255,0.95)');
  r.addColorStop(0.3, 'rgba(255,255,255,0.3)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SIGHT_VERT = `
attribute float aAlong;
attribute float aSide;
varying float vAlong;
varying float vSide;
void main() {
  vAlong = aAlong;
  vSide = aSide;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SIGHT_FRAG = `
uniform vec3 uColor;
uniform float uAlpha;
varying float vAlong;
varying float vSide;
void main() {
  float core = exp(-vSide * vSide * 40.0);
  float halo = exp(-vSide * vSide * 4.0) * 0.22;
  float a = (core + halo) * uAlpha * (0.55 + 0.45 * vAlong);
  vec3 c = mix(uColor, vec3(1.0, 0.93, 0.8), core * 0.5);
  gl_FragColor = vec4(c * a, a);
}`;

class Sight {
  readonly mesh: THREE.Mesh;
  readonly dot: THREE.Sprite;
  private readonly geo = new THREE.BufferGeometry();
  private readonly pos = new Float32Array(12);
  private readonly mat: THREE.ShaderMaterial;
  private readonly dotMat: THREE.SpriteMaterial;
  private readonly a = v3();
  private readonly b = v3();
  private readonly mid = v3();
  private readonly side = v3();
  private readonly view = v3();
  private age = 0;
  private stopAge: number | null = null;
  private stopFade = 0.15;
  done = false;
  constructor(
    private readonly get: (from: V3, to: V3) => boolean,
    dotTex: THREE.Texture,
    color: string,
  ) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1]), 1));
    this.geo.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array([-1, 1, -1, 1]), 1));
    this.geo.setIndex([0, 1, 2, 1, 3, 2]);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 } },
      vertexShader: SIGHT_VERT,
      fragmentShader: SIGHT_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.dotMat = new THREE.SpriteMaterial({ map: dotTex, color: new THREE.Color(color), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
    this.dot = new THREE.Sprite(this.dotMat);
    this.dot.frustumCulled = false;
  }

  stop(fade = 0.15): void {
    if (this.stopAge === null) this.stopAge = this.age;
    this.stopFade = Math.min(this.stopFade, fade);
  }

  update(dt: number, cam: THREE.Camera): void {
    this.age += dt;
    const on = this.get(this.a, this.b);
    const fadeIn = Math.min(1, this.age / 0.3);
    const fadeOut =
      this.stopAge === null ? 1 : this.stopFade <= 0 ? 0 : 1 - Math.min(1, (this.age - this.stopAge) / this.stopFade);
    if (fadeOut <= 0) {
      this.done = true;
      return;
    }
    const k = (on ? 1 : 0) * fadeIn * fadeOut * (0.85 + 0.15 * Math.sin(this.age * 7.3));
    this.mat.uniforms.uAlpha.value = 0.9 * k;
    this.dotMat.opacity = 0.9 * k;
    this.mesh.visible = this.dot.visible = on;
    if (!on) return;
    const { a, b } = this;
    this.mid.addVectors(a, b).multiplyScalar(0.5);
    const side = this.side
      .subVectors(b, a)
      .cross(this.view.subVectors(cam.position, this.mid))
      .normalize()
      .multiplyScalar(0.03);
    this.pos.set([a.x - side.x, a.y - side.y, a.z - side.z, a.x + side.x, a.y + side.y, a.z + side.z], 0);
    this.pos.set([b.x - side.x, b.y - side.y, b.z - side.z, b.x + side.x, b.y + side.y, b.z + side.z], 6);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.dot.position.copy(b);
    const s = 0.13 * (0.9 + 0.1 * Math.sin(this.age * 11));
    this.dot.scale.set(s, s, 1);
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.dotMat.dispose();
  }
}

export class Fx {
  readonly group = new THREE.Group();
  private readonly dotTex = dotTexture();
  private readonly sights: Sight[] = [];

  constructor(parent: THREE.Object3D) {
    this.group.name = 'battle-fx';
    parent.add(this.group);
  }

  sight(get: (from: V3, to: V3) => boolean, color = '#ffb347'): { stop(fade?: number): void } {
    const s = new Sight(get, this.dotTex, color);
    this.group.add(s.mesh, s.dot);
    this.sights.push(s);
    return { stop: (fade) => s.stop(fade) };
  }

  update(dt: number, cam: THREE.Camera): void {
    for (let i = this.sights.length - 1; i >= 0; i--) {
      const s = this.sights[i];
      s.update(dt, cam);
      if (s.done) {
        this.group.remove(s.mesh, s.dot);
        s.dispose();
        this.sights.splice(i, 1);
      }
    }
  }

  get live(): number {
    return this.sights.length;
  }

  clear(): void {
    for (const s of this.sights.splice(0)) {
      this.group.remove(s.mesh, s.dot);
      s.dispose();
    }
  }

  dispose(): void {
    this.clear();
    this.dotTex.dispose();
    this.group.removeFromParent();
  }
}
