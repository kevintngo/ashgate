import type * as THREE from 'three';

export interface VfxHost {
  flash?(position: THREE.Vector3, color: THREE.ColorRepresentation, strength: number, radius: number, seconds: number): void;

  kick?(strength: number, at?: THREE.Vector3): void;

  groundAt?(x: number, z: number, yHint: number): number | null;

  light?(p: THREE.Vector3, out: VfxLightSample): VfxLightSample;

  haze?: VfxHazePass | null;

  sceneDepth?(): VfxSceneDepth | null;

  viewport?(): { width: number; height: number; pixelRatio: number };
}

export interface VfxLightSample {
  ambient: THREE.Color;
  lamps: { p: THREE.Vector3; color: THREE.Color; radius: number }[];
}

export interface VfxHazePass {
  readonly enabled: boolean;
  attach(group: THREE.Object3D): void;
  detach(group: THREE.Object3D): void;
}

export const HAZE_SCALE = 0.012;

export interface VfxSceneDepth {
  texture: THREE.Texture;
  near: number;
  far: number;
  width: number;
  height: number;
}

export const NULL_HOST: VfxHost = {};
