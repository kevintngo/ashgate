import type { Audio } from '../audio/audio';
import type { EncounterId } from '../data/defs';
import type { Actor } from '../render/actor';
import type { Renderer } from '../render/renderer';
import type { Stage } from '../render/stage';
import type { HeroSnapshot } from '../sim';

export interface BattleHost {
  renderer: Renderer;
  uiRoot: HTMLElement;
  audio: Audio;
  loadStage(id: string): Promise<Stage>;
  spawnActor(modelId: string): Promise<Actor>;
  show?(stage: Stage | null): void;
  wipe?: { reveal(ms?: number): Promise<void>; cover(ms?: number): Promise<void>; readonly covered: boolean };
}

export interface BattleRequest {
  encounterId: EncounterId;
  hero: HeroSnapshot;
  advantage: 'none' | 'hero' | 'foe';
  seed?: number;
  assist?: boolean;
}

export interface BattleStats {
  turns: number;
  seconds: number;
  perfectParries: number;
  perfectStrikes: number;
}

export interface BattleResult {
  outcome: 'victory' | 'defeat';
  hero: HeroSnapshot;
  stats?: BattleStats;
}

export interface BattleMode {
  run(req: BattleRequest): Promise<BattleResult>;
  update(dt: number): void;
  resize(): void;
  autoplay(on: boolean, bot?: string): void;
  state(): Record<string, unknown>;
  dispose(): void;
}
