import { finePointer } from '../core/device';

const TAP = finePointer ? 'Press Space' : 'Tap';

export type Element = 'fire' | 'wind' | 'frost' | 'volt';

export interface ElementDef {
  id: Element;
  name: string;
  desc: string;
  color: string;
}

export const ELEMENTS: Record<Element, ElementDef> = {
  fire: { id: 'fire', name: 'Fire', desc: 'Flame and heat. Armor and padding burn through.', color: '#ff8a3d' },
  wind: { id: 'wind', name: 'Wind', desc: 'A hard blast of air. It knocks light machines off course and pushes foes back.', color: '#dff5e8' },
  frost: { id: 'frost', name: 'Frost', desc: 'Biting cold. Plate freezes brittle, then cracks.', color: '#9fd8ff' },
  volt: { id: 'volt', name: 'Volt', desc: 'A forked arc of current. It jolts a foe out of whatever it was winding up.', color: '#d9c8ff' },
};

export type Grade = 'miss' | 'clean' | 'perfect';

export const RULES = {
  flowMax: 5,
  flowStart: 1,
  flowAmbush: 1,
  surgeMax: 100,
  timeBase: 100,
  variance: 0.08,
  weakMult: 1.5,
  weakPoise: 2,
  brokenMult: 1.5,
  perfectPoise: 1,
  grade: { miss: 1, clean: 1.2, perfect: 1.5 } as Record<Grade, number>,
  parry: { miss: 1, clean: 0.6, perfect: 0.25 } as Record<Grade, number>,
  guardMult: 0.5,
  foeGuardMult: 0.5,
  breakPush: 0.5,
  surgeHurt: 70,
  surgeTiming: { miss: 0, clean: 4, perfect: 8 } as Record<Grade, number>,
  surgeParry: { miss: 0, clean: 6, perfect: 10 } as Record<Grade, number>,
  levelUpHeal: 0.15,
  burnFloor: 1,
  windupWeight: 0.7,
  recoverWeight: 1.0,
  summonDelay: 1.0,
  maxFoes: 3,
  interrupt: 'spent' as 'spent' | 'repick',
  opening: {
    none: { hero: 0.5, foes: [0.55, 1.0] },
    hero: { hero: 0, foes: [0.9, 1.25] },
    foes: { hero: 1.0, foes: [0.05, 0.3] },
  } as Record<'none' | 'hero' | 'foes', { hero: number; foes: [number, number] }>,
};

export const TIMING = { cleanMs: 150, perfectMs: 45, guardWiden: 1.6, assistNote: finePointer ? 'A missed press counts as Clean.' : 'Missed taps count as Clean.' };

export const GAUGES = {
  flow: { name: 'Flow', desc: 'Five pips of power in the glaive. Strike and Guard gain one; Arts spend them.' },
  surge: { name: 'Surge', desc: 'Builds when Neri is hurt and when she times things well. Full, it unlocks Steel Storm.' },
  poise: { name: 'Poise', desc: 'A foe’s footing. Knock it to zero to Break the foe: its action is lost and it takes half again the damage.' },
} as const;

export interface GrowthRow {
  level: number;
  hp: number;
  str: number;
  spd: number;
  xp: number;
}

export const HERO = {
  id: 'neri',
  name: 'Neri',
  desc: 'A former Corvane reactor mechanic, armed with the glaive.',
  growth: [
    { level: 1, hp: 110, str: 10, spd: 10, xp: 0 },
    { level: 2, hp: 128, str: 12, spd: 10, xp: 30 },
    { level: 3, hp: 146, str: 14, spd: 11, xp: 80 },
    { level: 4, hp: 164, str: 16, spd: 11, xp: 150 },
    { level: 5, hp: 182, str: 18, spd: 11, xp: 250 },
  ] as readonly GrowthRow[],
  sockets: 3,
};

export function growthAt(level: number): GrowthRow {
  const g = HERO.growth;
  return g[Math.max(0, Math.min(g.length - 1, level - 1))];
}

export function levelForXp(xp: number): number {
  let lv = 1;
  for (const row of HERO.growth) if (xp >= row.xp) lv = row.level;
  return lv;
}

export type CommandKind = 'strike' | 'guard' | 'art' | 'item' | 'surge';

export interface CommandDef {
  id: CommandKind;
  name: string;
  desc: string;
  power: number;
  poise: number;
  taps: number;
  weight: number;
  flow: number;
}

export const COMMANDS: Record<CommandKind, CommandDef> = {
  strike: {
    id: 'strike',
    name: 'Strike',
    desc: `A blow with the glaive. ${TAP} as the ring meets the mark. Gains 1 Flow.`,
    power: 1,
    poise: 0,
    taps: 1,
    weight: 1,
    flow: 1,
  },
  guard: {
    id: 'guard',
    name: 'Guard',
    desc: 'Halves damage until her next turn, widens the parry ring, and her next turn comes sooner. Gains 1 Flow.',
    power: 0,
    poise: 0,
    taps: 0,
    weight: 0.7,
    flow: 1,
  },
  art: { id: 'art', name: 'Arts', desc: 'Spend Flow on the art of a socketed Core.', power: 0, poise: 0, taps: 0, weight: 1, flow: 0 },
  item: { id: 'item', name: 'Item', desc: 'Use something from her belt.', power: 0, poise: 0, taps: 0, weight: 0.8, flow: 0 },
  surge: {
    id: 'surge',
    name: 'Steel Storm',
    desc: `Three great sweeping cuts of the glaive that hit every foe. Ignores armor. ${finePointer ? 'Three timed presses' : 'Three taps'}.`,
    power: 1.1,
    poise: 1,
    taps: 3,
    weight: 1.5,
    flow: 0,
  },
};

export type CoreId = 'fire' | 'wind' | 'frost' | 'mend' | 'volt';
export type ArtId = 'blaze' | 'gale' | 'shatter' | 'restore' | 'arc';

export interface ArtDef {
  id: ArtId;
  name: string;
  desc: string;
  core: CoreId;
  cost: number;
  element: Element | null;
  target: 'one' | 'all' | 'self';
  power: number;
  poise: number;
  heal: number;
  cleanse: boolean;
  drag: number;
  taps: number;
  fork: number;
  interrupt: boolean;
  weight: number;
}

export const ARTS: Record<ArtId, ArtDef> = {
  blaze: {
    id: 'blaze',
    name: 'Blaze',
    desc: 'A burst of flame: Fire damage to one foe.',
    core: 'fire',
    cost: 2,
    element: 'fire',
    target: 'one',
    power: 2.0,
    poise: 0,
    heal: 0,
    cleanse: false,
    drag: 0,
    taps: 0,
    fork: 0,
    interrupt: false,
    weight: 1,
  },
  gale: {
    id: 'gale',
    name: 'Gale',
    desc: 'A howling gust: lighter Wind damage to every foe, and blows each back on the turn line.',
    core: 'wind',
    cost: 2,
    element: 'wind',
    target: 'all',
    power: 0.9,
    poise: 0,
    heal: 0,
    cleanse: false,
    drag: 0.35,
    taps: 0,
    fork: 0,
    interrupt: false,
    weight: 1,
  },
  shatter: {
    id: 'shatter',
    name: 'Shatter',
    desc: 'It freezes, then cracks: Frost damage to one foe, and knocks off three poise.',
    core: 'frost',
    cost: 3,
    element: 'frost',
    target: 'one',
    power: 2.0,
    poise: 3,
    heal: 0,
    cleanse: false,
    drag: 0,
    taps: 0,
    fork: 0,
    interrupt: false,
    weight: 1,
  },
  restore: {
    id: 'restore',
    name: 'Restore',
    desc: 'Heals a third of her health and clears burns.',
    core: 'mend',
    cost: 2,
    element: null,
    target: 'self',
    power: 0,
    poise: 0,
    heal: 1 / 3,
    cleanse: true,
    drag: 0,
    taps: 0,
    fork: 0,
    interrupt: false,
    weight: 0.9,
  },
  arc: {
    id: 'arc',
    name: 'Arc',
    desc: 'Lightning: heavy Volt damage to one foe that forks to the others, and stops its wind-up. ' + (finePointer ? 'One timed press.' : 'One timed tap.'),
    core: 'volt',
    cost: 3,
    element: 'volt',
    target: 'one',
    power: 2.8,
    poise: 2,
    heal: 0,
    cleanse: false,
    drag: 0,
    taps: 1,
    fork: 0.6,
    interrupt: true,
    weight: 1,
  },
};

export interface CoreDef {
  id: CoreId;
  name: string;
  desc: string;
  art: ArtId;
  element: Element | null;
}

export const CORES: Record<CoreId, CoreDef> = {
  fire: { id: 'fire', name: 'Fire Core', desc: 'A faceted glint crystal, hot in its socket. Grants Blaze.', art: 'blaze', element: 'fire' },
  wind: { id: 'wind', name: 'Wind Core', desc: 'A faceted glint crystal that hums with moving air. Grants Gale.', art: 'gale', element: 'wind' },
  frost: { id: 'frost', name: 'Frost Core', desc: 'A faceted glint crystal, rimed with frost at the edges. Grants Shatter.', art: 'shatter', element: 'frost' },
  mend: { id: 'mend', name: 'Mend Core', desc: 'A faceted glint crystal with a soft white-gold glow. Grants Restore.', art: 'restore', element: null },
  volt: { id: 'volt', name: 'Volt Core', desc: 'A faceted glint crystal with a violet-white spark caught inside. Grants Arc.', art: 'arc', element: 'volt' },
};
export const CORE_IDS: readonly CoreId[] = ['fire', 'wind', 'frost', 'mend', 'volt'];

export type ItemId = 'tonic';

export interface ItemDef {
  id: ItemId;
  name: string;
  desc: string;
  heal: number;
  max: number;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  tonic: { id: 'tonic', name: 'Tonic', desc: 'A field tonic from a first-aid kit. Heals half her health.', heal: 0.5, max: 3 },
};
export const ITEM_IDS: readonly ItemId[] = ['tonic'];

export type FoeKind = 'trooper' | 'drone' | 'crawler' | 'warden';

export type IntentKind = 'attack' | 'heavy' | 'ailment' | 'guard' | 'call' | 'channel' | 'overload';

export type MoveId = 'burst' | 'aimed_shot' | 'shot' | 'burner' | 'claw' | 'shell_up' | 'ram' | 'vent' | 'grasp' | 'call' | 'charge' | 'overload';

export interface MoveDef {
  id: MoveId;
  name: string;
  desc: string;
  kind: IntentKind;
  power: number;
  hits: number;
  windup: number;
  weight: number;
  pick: number;
  cooldown: number;
  burn?: { dmg: number; turns: number };
  shellUp?: boolean;
  summon?: { kind: FoeKind; count: number };
  when?: 'poiseLost' | 'alone';
  ranged?: boolean;
}

export const MOVES: Record<MoveId, MoveDef> = {
  burst: {
    id: 'burst',
    name: 'Burst',
    desc: 'Three quick rounds from the carbine.',
    kind: 'attack',
    power: 6,
    hits: 1,
    windup: 0,
    weight: 1,
    pick: 3,
    cooldown: 0,
    ranged: true,
  },
  aimed_shot: {
    id: 'aimed_shot',
    name: 'Aimed Shot',
    desc: 'It shoulders the carbine and holds an amber sight line on Neri for a turn, then fires one heavy round.',
    kind: 'heavy',
    power: 15,
    hits: 1,
    windup: 1,
    weight: 1,
    pick: 1.3,
    cooldown: 2,
    ranged: true,
  },
  shot: { id: 'shot', name: 'Shot', desc: 'A snap of its twin gun.', kind: 'attack', power: 5, hits: 1, windup: 0, weight: 1, pick: 3, cooldown: 0, ranged: true },
  burner: {
    id: 'burner',
    name: 'Burner',
    desc: 'A jet of flame: a burn that ticks for two turns.',
    kind: 'ailment',
    power: 3,
    hits: 1,
    windup: 0,
    weight: 1,
    pick: 1.6,
    cooldown: 2,
    burn: { dmg: 3, turns: 2 },
  },
  claw: { id: 'claw', name: 'Claw', desc: 'The big hydraulic claw comes down.', kind: 'heavy', power: 18, hits: 1, windup: 0, weight: 1, pick: 3, cooldown: 0 },
  shell_up: {
    id: 'shell_up',
    name: 'Shell Up',
    desc: 'It drops its shell to the floor: poise restored, damage halved until its next turn.',
    kind: 'guard',
    power: 0,
    hits: 0,
    windup: 0,
    weight: 0.8,
    pick: 2,
    cooldown: 2,
    shellUp: true,
    when: 'poiseLost',
  },
  ram: {
    id: 'ram',
    name: 'Ram',
    desc: 'The piston ram draws back for a crushing drive.',
    kind: 'heavy',
    power: 34,
    hits: 1,
    windup: 1,
    weight: 1,
    pick: 2,
    cooldown: 2,
  },
  vent: {
    id: 'vent',
    name: 'Vent',
    desc: 'Scalding steam roars from its stacks and burns for two turns.',
    kind: 'ailment',
    power: 9,
    hits: 1,
    windup: 0,
    weight: 1,
    pick: 1.5,
    cooldown: 2,
    burn: { dmg: 5, turns: 2 },
  },
  grasp: { id: 'grasp', name: 'Grasp', desc: 'The three-fingered clamp sweeps and squeezes.', kind: 'attack', power: 14, hits: 1, windup: 0, weight: 1, pick: 2, cooldown: 0 },
  call: {
    id: 'call',
    name: 'Call',
    desc: 'A Drone answers the Warden’s call.',
    kind: 'call',
    power: 0,
    hits: 0,
    windup: 0,
    weight: 0.8,
    pick: 1.5,
    cooldown: 3,
    summon: { kind: 'drone', count: 1 },
    when: 'alone',
  },
  charge: {
    id: 'charge',
    name: 'Charge',
    desc: 'It pulls power from the reactor and the lights dim. Overload is coming.',
    kind: 'channel',
    power: 0,
    hits: 0,
    windup: 0,
    weight: 1,
    pick: 0,
    cooldown: 0,
  },
  overload: {
    id: 'overload',
    name: 'Overload',
    desc: 'It fires everything it has pulled in: three crushing blasts.',
    kind: 'overload',
    power: 44,
    hits: 3,
    windup: 0,
    weight: 1.2,
    pick: 0,
    cooldown: 0,
  },
};

export interface PhaseDef {
  at: number;
  name: string;
  line: string;
  weak: Element;
  poise: number;
  moves: MoveId[];
  summon?: { kind: FoeKind; count: number };
  overload?: { move: MoveId; charge: MoveId; count: number; restLand: number; restBreak: number };
  floor: number;
  pause: number;
}

export interface FoeDef {
  id: FoeKind;
  name: string;
  desc: string;
  role: string;
  hp: number;
  spd: number;
  poise: number;
  weak: Element;
  armour: number;
  moves: MoveId[];
  boss: boolean;
  phases?: PhaseDef[];
  height: number;
}

export const FOES: Record<FoeKind, FoeDef> = {
  trooper: {
    id: 'trooper',
    name: 'Trooper',
    desc: 'Corvane security in a long armored coat, with a company carbine and a small shield. It fights from range.',
    role: 'The basic foe.',
    hp: 38,
    spd: 9,
    poise: 3,
    weak: 'fire',
    armour: 1,
    moves: ['burst', 'aimed_shot'],
    boss: false,
    height: 1.5,
  },
  drone: {
    id: 'drone',
    name: 'Drone',
    desc: 'A hovering Corvane security drone with one red eye and a twin gun slung under it. Quick, and quick to break.',
    role: 'Fast and fragile.',
    hp: 34,
    spd: 14,
    poise: 2,
    weak: 'wind',
    armour: 1,
    moves: ['shot', 'burner'],
    boss: false,
    height: 1.0,
  },
  crawler: {
    id: 'crawler',
    name: 'Crawler',
    desc: 'A heavy security robot under a domed shell of riveted plate. Its shell turns Strikes aside.',
    role: 'Armored: Strikes do half damage until it is Broken.',
    hp: 50,
    spd: 7,
    poise: 5,
    weak: 'frost',
    armour: 0.5,
    moves: ['claw', 'shell_up'],
    boss: false,
    height: 1.1,
  },
  warden: {
    id: 'warden',
    name: 'The Warden',
    desc: 'The towering guard machine of the reactor core, glint churning in its chest.',
    role: 'Boss.',
    hp: 400,
    spd: 9,
    poise: 5,
    weak: 'frost',
    armour: 1,
    moves: ['ram', 'vent', 'grasp'],
    boss: true,
    height: 3.4,
    phases: [
      {
        at: 1,
        name: 'Guardian',
        line: '',
        weak: 'frost',
        poise: 5,
        moves: ['ram', 'vent', 'grasp'],
        floor: 0.3,
        pause: 0,
      },
      {
        at: 0.5,
        name: 'Overclocked',
        line: 'It throws open its cooling shutters and overclocks.',
        weak: 'wind',
        poise: 5,
        moves: ['ram', 'vent', 'grasp', 'call'],
        summon: { kind: 'drone', count: 2 },
        overload: { move: 'overload', charge: 'charge', count: 3, restLand: 2, restBreak: 3 },
        floor: 0,
        pause: 0.8,
      },
    ],
  },
};

export type HintId = 'strike' | 'parry' | 'flow' | 'weak' | 'break' | 'armour' | 'overload' | 'surge' | 'arc' | 'arc_overload';

export const HINTS: Record<HintId, string> = {
  strike: finePointer
    ? 'Choose Strike, then a foe. Press Space as the ring meets the mark.'
    : 'Tap Strike, then a foe. Tap again as the ring meets the mark.',
  parry: `An attack is coming. ${TAP} as the ring closes on Neri to Parry.`,
  flow: 'Two Flow. Open Arts and cast Blaze.',
  weak: 'Weak! A weak hit does more and knocks off poise.',
  break: 'Broken! Its action is lost and it takes more damage until it recovers.',
  armour: 'Its shell halves Strikes. Arts get through, and a Break cracks it open.',
  overload: 'Overload in 3. Break it before the count runs out, or Guard.',
  surge: 'Surge is full. Steel Storm is ready.',
  arc: 'Arc stops a wind-up.',
  arc_overload: 'Only a Break stops the Overload.',
};

export type EncounterId = 'enc_1' | 'enc_2' | 'enc_3' | 'enc_4' | 'boss';

export interface EncounterDef {
  id: EncounterId;
  name: string;
  desc: string;
  foes: FoeKind[];
  xp: number;
  items: Partial<Record<ItemId, number>>;
  arena: 'arena_deck' | 'arena_core';
  music: 'battle' | 'boss';
  optional: boolean;
  hints: HintId[];
  reward?: { core?: CoreId };
}

export const ENCOUNTERS: Record<EncounterId, EncounterDef> = {
  enc_1: {
    id: 'enc_1',
    name: 'Coolant Deck',
    desc: 'Two Troopers among the glowing coolant pools.',
    foes: ['trooper', 'trooper'],
    xp: 30,
    items: {},
    arena: 'arena_deck',
    music: 'battle',
    optional: false,
    hints: ['strike', 'parry', 'flow', 'weak', 'break', 'surge', 'arc'],
  },
  enc_2: {
    id: 'enc_2',
    name: 'Pipe Gallery',
    desc: 'Two Drones on patrol.',
    foes: ['drone', 'drone'],
    xp: 50,
    items: { tonic: 1 },
    arena: 'arena_deck',
    music: 'battle',
    optional: false,
    hints: ['surge', 'arc'],
  },
  enc_3: {
    id: 'enc_3',
    name: 'Condenser Row',
    desc: 'A Crawler and a Trooper among the condenser columns.',
    foes: ['crawler', 'trooper'],
    xp: 70,
    items: {},
    arena: 'arena_deck',
    music: 'battle',
    optional: false,
    hints: ['armour', 'surge', 'arc'],
  },
  enc_4: {
    id: 'enc_4',
    name: 'The Final Stair',
    desc: 'A Crawler and two Drones guard the last flight.',
    foes: ['crawler', 'drone', 'drone'],
    xp: 100,
    items: {},
    arena: 'arena_deck',
    music: 'battle',
    optional: true,
    hints: ['armour', 'surge', 'arc'],
    reward: { core: 'volt' },
  },
  boss: {
    id: 'boss',
    name: 'The Core Door',
    desc: 'Before the reactor core, the Warden wakes.',
    foes: ['warden'],
    xp: 200,
    items: {},
    arena: 'arena_core',
    music: 'boss',
    optional: false,
    hints: ['overload', 'surge', 'arc', 'arc_overload'],
  },
};
export const ENCOUNTER_IDS: readonly EncounterId[] = ['enc_1', 'enc_2', 'enc_3', 'enc_4', 'boss'];

export const START_HERO = {
  level: 1,
  xp: 0,
  hp: HERO.growth[0].hp,
  surge: 0,
  items: { tonic: 2 } as Partial<Record<ItemId, number>>,
  cores: ['fire'] as CoreId[],
};
