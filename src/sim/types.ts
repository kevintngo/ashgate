import type { ArtId, Element, EncounterId, FoeKind, Grade, HintId, IntentKind, ItemId, MoveId, CoreId } from '../data/defs';

export type { Grade };

export type FighterId = string;
export type Ambush = 'none' | 'hero' | 'foes';
export type Result = 'victory' | 'defeat';

export interface HeroSnapshot {
  level: number;
  xp: number;
  hp: number;
  surge: number;
  items: Partial<Record<ItemId, number>>;
  cores: CoreId[];
  known?: Partial<Record<string, Element>>;
}

export interface BattleSetup {
  encounter: EncounterId;
  hero: HeroSnapshot;
  seed: number;
  ambush?: Ambush;
  assist?: boolean;
}

export interface Intent {
  move: MoveId;
  name: string;
  kind: IntentKind;
  num: number;
  power: number;
  hits: number;
  windup: number;
  element: Element | null;
}

export interface Burn {
  dmg: number;
  turns: number;
}

export interface HeroState {
  id: 'hero';
  name: string;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  str: number;
  spd: number;
  flow: number;
  surge: number;
  items: Record<ItemId, number>;
  cores: CoreId[];
  at: number;
  turns: number;
  guarding: boolean;
  burn: Burn | null;
}

export interface FoeState {
  id: FighterId;
  kind: FoeKind;
  name: string;
  boss: boolean;
  slot: number;
  hp: number;
  maxHp: number;
  poise: number;
  maxPoise: number;
  spd: number;
  armour: number;
  at: number;
  turns: number;
  intent: Intent | null;
  broken: boolean;
  guarding: boolean;
  windingUp: boolean;
  jolted: boolean;
  phase: number;
  overload: number | null;
  overloadRest: number;
  cooldowns: Partial<Record<MoveId, number>>;
  ko: boolean;
  summoned: boolean;
}

export interface BattleStats {
  heroTurns: number;
  foeTurns: number;
  dealt: number;
  taken: number;
  breaks: number;
  perfects: number;
  parries: number;
  perfectParries: number;
  overloadsLanded: number;
  overloadsBroken: number;
  interrupts: number;
}

export interface BattleState {
  v: 1;
  encounter: EncounterId;
  seed: number;
  rng: number;
  assist: boolean;
  ambush: Ambush;
  now: number;
  turn: number;
  actor: FighterId | null;
  hero: HeroState;
  foes: FoeState[];
  nextId: number;
  known: Partial<Record<string, Element>>;
  tried: Partial<Record<string, Element[]>>;
  hints: HintId[];
  stats: BattleStats;
  result: Result | null;
}

export type Command =
  | { kind: 'strike'; target: FighterId }
  | { kind: 'guard' }
  | { kind: 'art'; art: ArtId; target?: FighterId }
  | { kind: 'item'; item: ItemId }
  | { kind: 'surge' };

export interface CommandInfo {
  id: string;
  kind: Command['kind'];
  group: 'main' | 'arts' | 'items' | 'surge';
  name: string;
  desc: string;
  art: ArtId | null;
  item: ItemId | null;
  element: Element | null;
  enabled: boolean;
  reason: string | null;
  cost: { flow: number; surge: number; item: number };
  gain: number;
  count: number | null;
  taps: number;
  target: 'one' | 'all' | 'self';
  targets: FighterId[];
  command: Command | null;
  weight: number;
}

export type ActKind = 'strike' | 'guard' | 'art' | 'item' | 'surge' | IntentKind | 'windup' | 'recover';

export interface FoeAction {
  move: MoveId | 'windup' | 'recover';
  windingUp: MoveId | null;
  kind: ActKind;
  name: string;
  num: number;
  power: number;
  hits: number;
  element: Element | null;
}

export type Step =
  | { kind: 'hero_turn'; commands: CommandInfo[] }
  | {
      kind: 'foe_action';
      foe: FighterId;
      action: FoeAction;
      hits: number;
      window: 'normal' | 'wide';
    }
  | { kind: 'ended'; result: Result };

export interface Resolution {
  state: BattleState;
  events: BattleEvent[];
}

export type TurnMarker = 'heavy' | 'windup' | 'overload' | 'recover';

export interface TurnEntry {
  key: string;
  id: FighterId;
  kind: 'hero' | 'foe';
  foe: FoeKind | null;
  boss: boolean;
  at: number;
  now: boolean;
  marker: TurnMarker | null;
  count: number | null;
}

export interface HeroView {
  id: 'hero';
  name: string;
  level: number;
  hp: number;
  maxHp: number;
  flow: number;
  flowMax: number;
  surge: number;
  surgeMax: number;
  guarding: boolean;
  burn: Burn | null;
  cores: CoreId[];
  items: Record<ItemId, number>;
}

export interface FoeView {
  id: FighterId;
  kind: FoeKind;
  name: string;
  boss: boolean;
  slot: number;
  hp: number;
  maxHp: number;
  poise: number;
  maxPoise: number;
  weak: Element | '?';
  notWeak: Element[];
  armoured: boolean;
  intent: Intent | null;
  broken: boolean;
  guarding: boolean;
  windingUp: boolean;
  phase: number;
  overload: number | null;
  ko: boolean;
}

export interface BattleView {
  encounter: EncounterId;
  turn: number;
  actor: FighterId | null;
  result: Result | null;
  assist: boolean;
  hero: HeroView;
  foes: FoeView[];
  line: TurnEntry[];
}

export type StatusId = 'guard' | 'burn' | 'broken' | 'windup' | 'shelled';

export type BattleEvent =
  | { type: 'start'; encounter: EncounterId; ambush: Ambush; hero: HeroView; foes: FoeView[] }
  | { type: 'turn'; actor: FighterId; turn: number }
  | { type: 'hint'; id: HintId; text: string }
  | { type: 'act'; actor: FighterId; action: string; kind: ActKind; name: string; targets: FighterId[]; element: Element | null }
  | { type: 'timing'; actor: FighterId; side: 'offence' | 'defence'; grade: Grade; hit: number; assisted: boolean }
  | {
      type: 'damage';
      target: FighterId;
      source: FighterId;
      amount: number;
      hp: number;
      maxHp: number;
      element: Element | null;
      weak: boolean;
      crit: boolean;
      broken: boolean;
      armour: boolean;
      guarded: boolean;
      parry: Grade | null;
      heavy: boolean;
      tick: boolean;
      fork: boolean;
      hit: number;
    }
  | { type: 'poise'; target: FighterId; delta: number; poise: number; max: number }
  | { type: 'interrupt'; target: FighterId; move: MoveId; name: string }
  | { type: 'break'; target: FighterId }
  | { type: 'recover'; target: FighterId; poise: number; max: number }
  | { type: 'push'; target: FighterId; by: number; reason: 'break' | 'gale' | 'phase' }
  | { type: 'flow'; delta: number; flow: number; reason: 'strike' | 'guard' | 'art' | 'parry' }
  | { type: 'surge'; delta: number; surge: number; ready: boolean; reason: 'hurt' | 'timing' | 'parry' | 'spend' }
  | { type: 'status'; target: FighterId; status: StatusId; op: 'apply' | 'tick' | 'clear'; turns: number | null }
  | { type: 'heal'; target: FighterId; amount: number; hp: number; maxHp: number; source: string }
  | { type: 'item'; item: ItemId; left: number }
  | { type: 'intent'; foe: FighterId; intent: Intent | null; reason: 'declare' | 'windup' | 'cancel' }
  | { type: 'reveal'; key: string; element: Element; foes: FighterId[] }
  | { type: 'notweak'; key: string; element: Element; foes: FighterId[] }
  | { type: 'turnline'; line: TurnEntry[] }
  | { type: 'phase'; foe: FighterId; phase: number; name: string; line: string; weak: Element | '?'; poise: number; maxPoise: number }
  | { type: 'summon'; by: FighterId; foe: FoeView }
  | { type: 'overload'; foe: FighterId; op: 'begin' | 'tick' | 'land' | 'cancel'; count: number | null }
  | { type: 'ko'; target: FighterId; reason: 'blow' | 'master' }
  | { type: 'xp'; amount: number; xp: number; level: number; next: number | null }
  | { type: 'levelup'; level: number; maxHp: number; str: number; spd: number; healed: number; hp: number }
  | { type: 'reward'; item: ItemId; count: number; total: number }
  | { type: 'end'; result: Result };
