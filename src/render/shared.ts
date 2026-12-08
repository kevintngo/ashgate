import * as THREE from 'three';

export const WORLD = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.3).normalize() },
  uSunColor: { value: new THREE.Color(1.2, 1.3, 1.5) },
  uSky: { value: new THREE.Color(0.04, 0.11, 0.18) },
  uGround: { value: new THREE.Color(0.02, 0.02, 0.016) },
  uAmbient: { value: 0.7 },
  uCausticTex: { value: null as THREE.Texture | null },
  uCausticU: { value: new THREE.Vector3(1, 0, 0) },
  uCausticV: { value: new THREE.Vector3(0, 0, 1) },
  uCausticScale: { value: 0.42 },
  uCausticStrength: { value: 0 },
  uCausticSpeed: { value: 0.35 },
  uCausticColor: { value: new THREE.Color(0.8, 0.9, 1.0) },
  uCrop: { value: new THREE.Vector4(0, 0, 1, 1) },
  uViewport: { value: new THREE.Vector2(1, 1) },
  uKeyMask: { value: null as THREE.Texture | null },
  uHasKeyMask: { value: 0 },
  uWaterMask: { value: null as THREE.Texture | null },
  uHasWater: { value: 0 },
  uReflectY: { value: 0 },
  uReflectStrength: { value: 0 },
  uDim: { value: 0 },
  uDawn: { value: 0 },
  uDawnPainted: { value: 0 },
  uDawnKey: { value: null as THREE.Texture | null },
};

export const DAWN_SUN = new THREE.Color(1.0, 0.74, 0.48);
export const DAWN_SKY = new THREE.Color(0.55, 0.5, 0.48);

export const CAUSTIC_GLSL = `
uniform sampler2D uCausticTex;
uniform vec3 uCausticU;
uniform vec3 uCausticV;
uniform float uCausticScale;
uniform float uCausticSpeed;
uniform float uTime;
float causticAt(vec3 wp) {
  vec2 p = vec2(dot(wp, uCausticU), dot(wp, uCausticV)) * uCausticScale;
  float t = uTime * uCausticSpeed;
  vec2 w = vec2(sin(p.y * 2.1 + t * 0.55), cos(p.x * 1.9 - t * 0.47)) * 0.045;
  float a = texture(uCausticTex, p * 0.5 + w + vec2(0.021, 0.012) * t).r;
  float b = texture(uCausticTex, p * 0.71 - w + vec2(-0.016, 0.019) * t + 0.37).r;
  float c = min(a, b);
  return c * c * 2.2;
}
`;

export function setCausticBasis(keyDir: THREE.Vector3): void {
  const d = keyDir.clone().normalize();
  const up = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(up, d).normalize();
  const v = new THREE.Vector3().crossVectors(d, u).normalize();
  WORLD.uCausticU.value.copy(u);
  WORLD.uCausticV.value.copy(v);
}

export function makeCausticTexture(size = 256, cells = 7): THREE.DataTexture {
  const pts: [number, number][] = [];
  let seed = 9173;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + 0.15 + 0.7 * rnd()) / cells, (j + 0.15 + 0.7 * rnd()) / cells]);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const ci = Math.floor(u * cells);
      const cj = Math.floor(v * cells);
      let f1 = 9;
      let f2 = 9;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = (ci + di + cells) % cells;
          const jj = (cj + dj + cells) % cells;
          const p = pts[jj * cells + ii];
          const ox = ci + di < 0 ? -1 : ci + di >= cells ? 1 : 0;
          const oy = cj + dj < 0 ? -1 : cj + dj >= cells ? 1 : 0;
          const dx = p[0] + ox - u;
          const dy = p[1] + oy - v;
          const d = (dx * dx + dy * dy) * cells * cells;
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) f2 = d;
        }
      }
      const e = Math.sqrt(f2) - Math.sqrt(f1);
      const t = Math.max(0, 1 - e / 0.34);
      const b = Math.round(Math.pow(t, 2.6) * 255);
      const o = (y * size + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
