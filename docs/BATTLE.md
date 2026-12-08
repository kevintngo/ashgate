# Ashgate: the battle core

The rules of battle as pure, deterministic TypeScript. No DOM, no three.js, no clock, no Node APIs: it takes a state
and an input and returns a new state and a list of events, so the on-screen battle only has to *play* what it is told.

| Path | What |
| --- | --- |
| `src/core/rng.ts` | Seeded generator (mulberry32). `next()`, `int(n)`, `range(a, b)`, `pick(arr)`, `chance(p)`, `fork()`; `state` is one uint32 (`Rng.from(state)` restores it). |
| `src/data/defs.ts` | All battle data as typed constants: elements, rules, gauges, growth, commands, arts, cores, items, foes, moves, boss phases, hints, encounters. Display names and one-line descriptions live here. |
| `src/sim/index.ts` | The public API (re-exports `battle.ts`, `turnline.ts`, `bot.ts`, `types.ts`). Import from `src/sim`. |
| `src/sim/battle.ts` | The rules. |
| `src/sim/turnline.ts` | Turn order, turn delay, the turn-line forecast, the Overload count. |
| `src/sim/bot.ts` | Reference players (`striker`, `sensible`, `skilled`, and variants such as `striker-arc`): a pure policy used by the balance tools and by the game's autoplay. |
| `src/sim/types.ts` | State, commands, steps, views and events. |
| `tools/sim/test.ts` | Tests: `npx -y tsx tools/sim/test.ts` (or `npx tsx --test tools/sim/test.ts`). |
| `tools/sim/balance.ts` | Headless balance report: `npx -y tsx tools/sim/balance.ts [--runs 1000] [--seed 1]` (also `npm run sim`). |
| `tools/sim/dump.ts` | One battle as a readable log: `npx -y tsx tools/sim/dump.ts --enc boss --bot sensible --seed 3 [--events]`. |
| `tools/sim/tune.ts` | Boss tuning sweep (in memory only): `npx -y tsx tools/sim/tune.ts`. |
| `tools/sim/run.ts`, `node.ts` | The level-run model and a little Node glue (tools only). |

---

## 1. The API

```ts
import { createBattle, next, commit, resolveFoe, heroOut, turnLine, view } from '../sim';

let { state, events } = createBattle({ encounter: 'enc_1', hero: snapshot, seed, ambush: 'none', assist: false });
play(events);                                  // 'start', each foe's first 'intent', the first 'turn', 'turnline'
for (;;) {
  const step = next(state);
  if (step.kind === 'ended') break;            // step.result: 'victory' | 'defeat'
  if (step.kind === 'hero_turn') {
    const cmd = await panel(step.commands);    // CommandInfo[]: what to show, enabled, reason, targets, taps
    const grades = await ring(cmdTaps);        // one Grade per tap: Strike 1, Arc 1, Steel Storm 3, others 0
    ({ state, events } = commit(state, cmd, grades));
  } else {
    // step.foe acts: step.action (move, name, kind, num), step.hits parry taps, step.window 'normal' | 'wide'
    const grades = await parryRing(step);      // one Grade per hit; [] when hits is 0
    ({ state, events } = resolveFoe(state, grades));
  }
  await play(events);
}
const carry = heroOut(state);                  // HeroSnapshot for the field (and the save)
```

Every function is pure: it never changes the state it is given, and a state is plain JSON (`JSON.parse(JSON.stringify(s))`
gives an equal state that plays on identically). The same seed with the same commands and grades always produces the
same events.

### Functions

| Function | Returns | Notes |
| --- | --- | --- |
| `createBattle(setup: BattleSetup)` | `Resolution` | `{ encounter, hero: HeroSnapshot, seed, ambush?, assist? }`. Clamps the snapshot (health to the bar, Surge to 100, items to their max, three distinct cores). |
| `next(state)` | `Step` | `hero_turn` with `commands`, `foe_action` with `foe`, `action`, `hits`, `window`, or `ended` with `result`. Cheap; call it as often as you like. |
| `commandsFor(state)` | `CommandInfo[]` | The command panel (also inside `hero_turn`). |
| `checkCommand(state, cmd)` | `CommandInfo` | Throws with a reason if `cmd` is not allowed now. |
| `commit(state, cmd, grades?)` | `Resolution` | Neri acts. `grades[i]` is the grade of tap `i` (missing = `'miss'`). Throws on a foe's turn, after the end, or for a disabled command or bad target. |
| `resolveFoe(state, grades?)` | `Resolution` | The foe whose turn it is acts. One parry grade per hit. |
| `turnLine(state, n = 6, plan?)` | `TurnEntry[]` | The next `n` turns, the current one first (`now: true`). Pass the command under the player's finger as `plan` to preview how it moves the line (Guard and Restore bring her sooner, Steel Storm later, Gale blows foes back, Arc on a wind-up turns that foe's blow into a lost turn). |
| `view(state)` | `BattleView` | Hero, foes (with weakness `'?'` until known) and the turn line, for drawing the HUD from scratch (after a load, say). |
| `heroOut(state)` | `HeroSnapshot` | Level, XP, health, Surge, items, cores and the weaknesses she has found. |
| `setAssist(state, on)` | `BattleState` | Turn timing assist on or off mid-battle (Settings). |
| `summary(state)` | object | Small plain summary for `window.__game.state()` and logs. |
| `BOTS`, `botCommand(bot, state, rng)`, `botParry(bot, step, rng)` | | The reference players, for autoplay: `botCommand` gives `{ cmd, grades }` on her turn, `botParry` the parry grades for a foe's action. Pass your own `Rng` (from `src/core/rng`); the battle's random stream is untouched. |
| `heroView`, `foeView`, `livingFoes`, `foeById`, `weakKey`, `weaknessOf`, `movesOf`, `delayOf`, `commandWeight`, `phaseOf` | | Helpers. |

`Resolution` is `{ state, events }`. `HeroSnapshot` is `{ level, xp, hp, surge, items: { tonic }, cores: CoreId[], known? }`.

### Ids

| | Ids (display names) |
| --- | --- |
| Elements | `fire` (Fire), `wind` (Wind), `frost` (Frost), `volt` (Volt: violet-white `#d9c8ff`; no foe is weak to it) |
| Cores (`CoreId`) | `fire` (Fire Core), `wind` (Wind Core), `frost` (Frost Core), `mend` (Mend Core), `volt` (Volt Core) |
| Arts (`ArtId`) | `blaze` (Blaze), `gale` (Gale), `shatter` (Shatter), `restore` (Restore), `arc` (Arc) |
| Item (`ItemId`) | `tonic` (Tonic) |
| Ultimate | command `{ kind: 'surge' }`, panel id `surge`, played as `act.action === 'steel_storm'` (Steel Storm) |
| Foes (`FoeKind`) | `trooper` (Trooper), `drone` (Drone), `crawler` (Crawler), `warden` (The Warden) |
| Moves (`MoveId`) | `burst` (Burst), `aimed_shot` (Aimed Shot), `shot` (Shot), `burner` (Burner), `claw` (Claw), `shell_up` (Shell Up), `ram` (Ram), `vent` (Vent), `grasp` (Grasp), `call` (Call), `charge` (Charge), `overload` (Overload) |
| Encounters | `enc_1` .. `enc_4`, `boss`; arenas `arena_deck`, `arena_core`; `ENCOUNTERS.enc_4.reward = { core: 'volt' }` (docs/PIPELINE.md section 9) |
| Hints (`HintId`) | `strike`, `parry`, `flow`, `weak`, `break`, `armour`, `overload`, `surge`, `arc` ("Arc stops a wind-up."), `arc_overload` ("Only a Break stops the Overload.") |
| Gauges | `flow`, `surge`, `poise` (`GAUGES` has their names and descriptions) |

The word **windup** is used for the turn a foe spends winding up a telegraphed blow (Aimed Shot, Ram): `act.action`,
`action.move` and `kind` `'windup'`, the turn-line marker `'windup'`, the status `'windup'`, `intent.windup` (turns
still to wind up). It is not the Warden's **Charge** move (`charge`), which is the first two turns of the Overload
count.

### Commands

```ts
type Command =
  | { kind: 'strike'; target: FighterId }
  | { kind: 'guard' }
  | { kind: 'art'; art: 'blaze' | 'gale' | 'shatter' | 'restore' | 'arc'; target?: FighterId }  // one-foe arts
  | { kind: 'item'; item: 'tonic' }
  | { kind: 'surge' };                                                               // Steel Storm
```

`CommandInfo` (one per button): `id` (`strike`, `guard`, `art:<id>`, `item:<id>`, `surge`), `group` (`main` 2x2 block,
`arts`, `items`, `surge`), `name`, `desc`, `element`, `enabled`, `reason` (shown on a disabled button: "Needs 2 Flow",
"Health is full", "None left", "Surge is not full"), `cost`, `gain`, `count` (items left), `taps`, `target`
(`one` pick a foe from `targets`, `all`, `self`), `targets`, `command` (ready-made when no target is needed), `weight`.
Arts appear only for socketed cores, in socket order.

### One turn, step by step

1. The previous call's events end with `turn` (whose turn it is), any turn-start effects (her Guard ending, a burn
   tick, a hint) and a `turnline`.
2. `next(state)`:
   - **Neri's turn**: show the panel. When the player picks a command that needs a target, let them pick it from
     `targets`. If `taps > 0`, run the timing ring that many times on the target (Steel Storm: on all foes; Arc: once,
     on the foe struck) and collect a `Grade` per tap. Then `commit`.
   - **A foe's turn**: frame the foe and start its animation from `step.action`. If `step.hits > 0`, run the parry
     ring on Neri once per hit (wider when `step.window === 'wide'`), collect the grades, then `resolveFoe`. If
     `hits === 0` (winding up, recovering from a Break, Shell Up, Call, Charge) call `resolveFoe(state)` straight away.
3. Play the events in order. Each call's events describe one action, then the opening of the next turn: split them at
   the `turn` event if you want a pause between.

The rules decide everything from the grades, so the ring is purely a presentation of timing: `TIMING` in defs gives
suggested windows (Clean 150 ms either side, Perfect 45 ms, Guard widens the parry window 1.6x). With assist on, a
missed tap counts as Clean (offence) or a plain Parry (defence), and the `timing` event says `assisted: true`.

### Events

Every event is a plain object with a `type`. They arrive in the order they should be shown. Fighters are `'hero'` or
foe ids `f0`, `f1`, ... (summoned foes get fresh ids; ids are never reused).

| Event | When | Meaning / what to show |
| --- | --- | --- |
| `start` | first | `encounter`, `ambush`, `hero` (HeroView), `foes` (FoeView[], with `slot` and display `name`: "Trooper A"). Stand everyone up. |
| `turn` | a turn begins | `actor`, `turn`. Frame the actor. |
| `hint` | teaching moment | `id`, `text`: a one-line prompt. Once per battle per id, and only the ones the encounter lists; skip any the player has already seen if you like. |
| `act` | an action begins | `actor`, `action` (command, art id, item id, `steel_storm`, foe move, `windup`, `recover`), `kind` (icon/anim family), `name`, `targets`, `element`. Arc's `targets` are the foe struck, then every foe the fork reaches. A foe's `recover` named `Jolted` is the turn it lost to Arc. |
| `timing` | each graded tap | `side` (`offence`/`defence`), `grade`, `hit` (tap index), `assisted`. Show "Clean", "Perfect", "Parry", "Perfect parry". |
| `damage` | health lost | `target`, `source`, `amount`, `hp`, `maxHp`, `element`, flags `weak`, `crit` (Perfect), `broken` (target was Broken), `armour` (shell or Shell Up cut it), `guarded`, `parry` (grade on a blow at Neri), `heavy`, `tick` (a burn, not a blow), `fork` (Arc's lighter jump to another foe), `hit` (tap/cut/blast index). Pop the number; call out "Weak!". |
| `poise` | poise lost or restored | `target`, `delta`, `poise`, `max`. |
| `break` | poise hits zero | "Break!" An `intent` cancel, a `push` and a `turnline` follow. |
| `interrupt` | Arc stopped a wind-up | `target`, `move`, `name` (the move cancelled). "Interrupted!" A `status` windup clear (if it was winding), an `intent` cancel and a `turnline` follow. |
| `recover` | a Broken foe's turn | It gets up with full poise. A fresh `intent` follows. |
| `push` | moved back on the turn line | `target`, `by`, `reason` (`break`, `gale`, `phase`). A `turnline` follows. |
| `flow` | Flow changed | `delta`, `flow`, `reason` (`strike`, `guard`, `art`, `parry`). |
| `surge` | Surge changed | `delta`, `surge`, `ready` (full), `reason` (`hurt`, `timing`, `parry`, `spend`). |
| `status` | apply / tick / clear | `target`, `status` (`guard`, `burn`, `broken`, `windup`, `shelled`), `op`, `turns`. |
| `heal` | health restored | `target`, `amount`, `hp`, `maxHp`, `source` (`tonic`, `restore`). |
| `item` | item used | `item`, `left`. |
| `intent` | a foe's next action | `foe`, `intent` (move, name, kind, num, hits, windup) or `null`, `reason` (`declare` after its turn, `windup` while winding up, `cancel` on a Break, an interrupt or a phase change). |
| `reveal` | weakness found | `key`, `element`, `foes`: replace the `?` on every foe listed. |
| `notweak` | wrong element tried | `key`, `element`, `foes`: cross that element out beside the `?`. |
| `turnline` | the line changed | `line` (TurnEntry[], 6 entries, current first). Animate portraits by `key`. |
| `phase` | boss changes phase | `foe`, `phase`, `name`, `line` (spoken), `weak` (`?` until found), `poise`, `maxPoise`. |
| `summon` | a foe arrives | `by`, `foe` (FoeView with a `slot`). |
| `overload` | the Overload count | `foe`, `op` (`begin` at 3, `tick` to 2 then 1, `land` when it fires, `cancel` by a Break), `count`. |
| `ko` | a fighter falls | `target`, `reason` (`blow`, or `master` when the boss falls and its helpers collapse). |
| `xp` | victory | `amount`, `xp`, `level`, `next` (XP for the next level or null). |
| `levelup` | per level gained | `level`, `maxHp`, `str`, `spd`, `healed`, `hp`. |
| `reward` | items found | `item`, `count`, `total`. |
| `end` | last | `result`. |

### The turn line

`TurnEntry`: `key` (`<id>:<that fighter's turn number>`, stable as the line changes, so animate portraits by key),
`id`, `kind`, `foe`, `boss`, `at`, `now`, `marker` and `count`:

- `marker: 'windup'` its next turn is spent winding up a telegraphed blow; `'heavy'` the heavy blow lands on this turn
  (shown on wound-up blows and on the Crawler's Claw); `'overload'` the Overload fires; `'recover'` it gets up from a
  Break, or shakes off Arc's jolt (the turn it lost).
- `count` on a boss portrait while the Overload count runs: 3, 2, 1 (1 is the Overload itself).

Delay per turn = `100 / speed x weight`. Weights: Strike, Arts 1; Guard 0.7; Restore 0.9; Item 0.8; Steel Storm 1.5;
a foe's wind-up turn 0.7, recovery 1.0, Shell Up 0.8, Call 0.8, Overload 1.2. Ties go to Neri, then the foes in order.

---

## 2. The rules as built

- **Turn line.** Count-time: each fighter's next turn is `now + delay x weight`. Fast foes (Drones, speed 14) act
  1.3 to 1.4 times as often as Neri. Opening positions: an ordinary meeting puts Neri at half a turn and the foes
  spread between 0.55 and 1.0 of theirs; ambushing them puts her first with an extra Flow; being caught puts every
  foe before her.
- **Intent.** Each foe declares its next action when its turn ends (and at the start). The number is exact: foe
  damage has no variance, so "Burst 6" hurts 6 before Guard and parry. Telegraphed blows (Aimed Shot, Ram) spend one
  turn winding up (no damage) and land on the foe's next turn. A Break cancels the intent.
- **Flow.** Five pips of power in the glaive, start 1 (+1 for an ambush). Strike +1, Guard +1, Perfect parry +1.
  Arts spend 2 or 3.
- **Arc (the Volt Core).** 3 Flow, one timed tap on the foe struck: 2.8 x strength Volt damage (graded like a Strike:
  x1.2 Clean, x1.5 Perfect, +1 poise and +4 / +8 Surge for the tap) and 2 poise; then the fork, 0.6 x strength Volt
  to every other foe standing, untimed and with no poise; then the **interrupt**: if the foe struck is still up, not
  Broken, and its intent is a wind-up move (Aimed Shot, Ram: any move with `windup`, declared or already winding), the
  move is cancelled (`interrupt`, the windup status cleared, `intent` null), the move goes on cooldown, and the foe's
  coming turn is lost shaking off the jolt (a `recover` turn named `Jolted`, weight 1, then a fresh intent). The
  Overload count is not a wind-up and goes on; only a Break stops it. No foe in this slice is weak to Volt.
- **Weakness.** Hidden as `?` until hit by that element; then shown on every foe of that kind and remembered in
  later battles (`HeroSnapshot.known`). An element that hits and is not the weakness is crossed out. Strikes and
  Steel Storm carry no element. The boss's second phase has a new, hidden weakness (key `warden_2`).
- **Damage.** Neri: `power x strength x (0.92..1.08) x timing (1 / 1.2 Clean / 1.5 Perfect) x 1.5 weak x 1.5 Broken`,
  then x0.5 for the Crawler's shell on Strikes until Broken, x0.5 while it is shelled up (Steel Storm ignores both),
  rounded, at least 1. Foes: `power x 0.5 if she Guards x parry (1 / 0.6 Parry / 0.25 Perfect parry)`, at least 1.
- **Poise and Break.** A hit knocks off its own poise (Shatter 3, each Steel Storm cut 1, Strike 0), +2 if weak,
  +1 if Perfect. At zero the foe is Broken: its intent is cancelled, it is pushed back half a turn, it takes half
  again damage, and its next turn is spent getting up with full poise.
- **Guard.** Halves damage until her next turn, widens the parry window, gains 1 Flow, and her next turn comes sooner
  (weight 0.7).
- **Surge.** 0 to 100, carried between battles. +70 per whole health bar of damage taken (pro rata, burns included),
  +4 / +8 per Clean / Perfect Strike or Steel Storm tap, +6 / +10 per Parry / Perfect parry. Full: **Steel Storm**,
  three timed sweeping cuts of 1.1 x strength on every foe, 1 poise each, ignoring armour; spends all Surge; weight 1.5.
- **Burns (Burner, Vent).** Tick at the start of her turn for two turns; never below 1 health; a Perfect parry stops
  one being applied; Restore clears them; a new burn refreshes to two turns.
- **Armour (Crawler).** Strikes do half until it is Broken; Arts and Steel Storm are not reduced. Shell Up (only
  when it has lost poise): restores full poise and halves all but Steel Storm until its next turn.
- **The Warden.** Phase one (weak to Frost): Ram (wound up, 34), Vent (9 and a 5 burn), Grasp (14). Health cannot
  fall below 30% in phase one. At half health it throws open its cooling shutters and overclocks: the `phase` event,
  its intent is cancelled, it loses 0.8 of a turn, its weakness changes to Wind (hidden again), two Drones arrive,
  and the **Overload** count begins at 3. Its next two turns are **Charge** (no damage; the portraits show 3, 2) and
  the third is the **Overload**: three blasts of 44, each parried separately (Guard makes each 22). A Break before
  then cancels it. After an Overload fires the next count begins two boss turns later; after a Break, three. While a
  count runs it does not wind up a Ram. In phase two it may also **Call** a Drone when it stands alone. When it falls,
  its Drones collapse.
- **Victory.** XP for the encounter; each level gained raises health, strength and speed and heals the health gained
  plus 15% of the new bar; items found; `end`. Defeat: `end` with `defeat` (her snapshot has 0 health; the field
  decides what a defeat means).

---

## 3. The numbers (final)

**Neri** (3 sockets in the glaive; starts with the Fire Core and 2 Tonics)

| Level | XP to reach | Health | Strength | Speed |
| --- | --- | --- | --- | --- |
| 1 | 0 | 110 | 10 | 10 |
| 2 | 30 | 128 | 12 | 10 |
| 3 | 80 | 146 | 14 | 11 |
| 4 | 150 | 164 | 16 | 11 |
| 5 | 250 | 182 | 18 | 11 |

**Commands, arts, items**

| | Cost | Power (x str) | Poise | Taps | Weight | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Strike | +1 Flow | 1.0 | 0 | 1 | 1 | Halved by the Crawler's shell |
| Guard | +1 Flow | | | 0 | 0.7 | Damage x0.5, parry window x1.6 |
| Blaze (Fire Core) | 2 Flow | 2.0 Fire, one foe | 0 | 0 | 1 | |
| Gale (Wind Core) | 2 Flow | 0.9 Wind, all foes | 0 | 0 | 1 | Blows each foe back 0.35 of a turn |
| Shatter (Frost Core) | 3 Flow | 2.0 Frost, one foe | 3 | 0 | 1 | |
| Restore (Mend Core) | 2 Flow | heals 1/3 | | 0 | 0.9 | Clears burns |
| Arc (Volt Core) | 3 Flow | 2.8 Volt, one foe; fork 0.6 to each other foe | 2 (fork 0) | 1 | 1 | Stops a wind-up (not the Overload) |
| Tonic | 1 item | heals 1/2 | | 0 | 0.8 | Carry up to 3 |
| Steel Storm | 100 Surge | 1.1 x 3 cuts, all foes | 1 per cut | 3 | 1.5 | Ignores armour |

**Foes**

| Foe | Health | Speed | Poise | Weak | Armour | Moves |
| --- | --- | --- | --- | --- | --- | --- |
| Trooper | 38 | 9 | 3 | Fire | | Burst 6; Aimed Shot 15 heavy, wound up 1 turn (cooldown 2) |
| Drone | 34 | 14 | 2 | Wind | | Shot 5; Burner 3 + burn 3 x 2 turns (cooldown 2) |
| Crawler | 50 | 7 | 5 | Frost | Strikes x0.5 | Claw 18 heavy; Shell Up (when poise lost, cooldown 2) |
| The Warden, phase 1 | 400 | 9 | 5 | Frost | | Ram 34 heavy, wound up (cooldown 2); Vent 9 + burn 5 x 2 (cooldown 2); Grasp 14 |
| The Warden, phase 2 (from 200) | | | 5 | Wind | | as phase 1 + Call (alone only, cooldown 3); Charge x2 then Overload 3 x 44 |

Move choice is a weighted pick among the moves off cooldown (Burst, Shot, Claw 3; Aimed Shot 1.3; Burner 1.6;
Shell Up, Ram, Grasp 2; Vent, Call 1.5).

**Encounters**

| Id | Name | Foes | XP | Found | Arena |
| --- | --- | --- | --- | --- | --- |
| enc_1 | Coolant Deck | Trooper x2 | 30 | | arena_deck |
| enc_2 | Pipe Gallery | Drone x2 | 50 | 1 Tonic | arena_deck |
| enc_3 | Condenser Row | Crawler, Trooper | 70 | | arena_deck |
| enc_4 (optional) | The Final Stair | Crawler, Drone x2 | 100 | the Volt Core (`reward`) | arena_deck |
| boss | The Core Door | The Warden | 200 | | arena_core |

**Other rules:** Neri's damage varies 8% either way; weak x1.5 and +2 poise; Broken x1.5, pushed back 0.5 of a turn;
Perfect +1 poise; three foes at most on the field; summoned foes first act one full turn after arriving.

---

## 4. Balance report

`npx -y tsx tools/sim/balance.ts` (1000 runs per bot and route, seed 1; about 20 seconds). Three bots (`src/sim/bot.ts`):

- **striker**: only ever Strikes (a Tonic when low), no timing.
- **sensible**: uses weaknesses (tries untried elements on a `?`), Breaks or Guards telegraphed blows and the
  Overload, heals sensibly, uses Steel Storm when it is safe, no timing at all.
- **skilled**: sensible plus timing (20% Perfect, 70% Clean, 10% missed taps).
- With the Volt Core socketed, sensible and skilled also cast Arc: to cancel a telegraphed blow they cannot Break
  (before Guarding), on a foe still winding one up, for the fork when three foes stand, and to spend Flow that would
  otherwise sit full; they keep 3 Flow in hand for it while a foe that can wind up a blow stands (unless an art
  Breaks now). **striker-arc** only Strikes, but casts Arc whenever it has the Flow.

The level run: enc_1, enc_2, enc_3, optionally enc_4, then a full heal at the first-aid station, then the boss,
carrying Neri between battles. Cores are found after enc_1 (Wind), enc_2 (Mend) and enc_3 (Frost); for the boss the
sensible choice is Wind + Frost + Mend. 25% of ordinary battles start with Neri's ambush, 15% with theirs. A lost
battle is retried from the save; the tables count first attempts. "Est. time" assumes 7 s per hero turn and 4 s per
foe turn. The replay tables are seeded from row indices, never from names, so renaming things cannot move a number
(checked across the last three renames, the latest Baton, Heavy Swing and Prod becoming Burst, Aimed Shot and Shot
when the Troopers and Drones got guns: every number identical, line for line).

**Run without enc_4**

| Bot | Battle | Win | Health left | Hero turns | Est. time |
| --- | --- | --- | --- | --- | --- |
| striker | enc_1 | 100% | 44% | 8.0 | 1:36 |
| striker | enc_2 | 98% | 21% | 6.0 | 1:24 |
| striker | enc_3 | 0% | | 5.3 | |
| striker | boss | 0% | | | |
| sensible | enc_1 | 100% | 78% | 5.7 | 1:04 |
| sensible | enc_2 | 100% | 71% | 4.7 | 1:00 |
| sensible | enc_3 | 100% | 61% | 6.9 | 1:07 |
| sensible | boss | 96% | 57% | 22.7 | 4:07 |
| skilled | enc_1 | 100% | 87% | 5.4 | 1:00 |
| skilled | enc_2 | 100% | 88% | 3.6 | 0:45 |
| skilled | enc_3 | 100% | 83% | 4.3 | 0:42 |
| skilled | boss | 100% | 65% | 16.1 | 2:54 |

Whole run won without a single defeat: striker 0%, sensible 96%, skilled 100%.

**Run with enc_4**: sensible enc_4 100% / 66% left / 4.7 turns, boss 100% / 57% / 21.4 turns (3:53); skilled enc_4
100% / 79% / 4.4, boss 100% / 67% / 14.2; striker 0% at enc_4. Whole run: sensible 100%, skilled 100%.

**The boss with each trio of the four cores found on the way** (from the snapshots sensible reaches it with)

| Trio | Sensible win | Health left | Hero turns | Skilled win |
| --- | --- | --- | --- | --- |
| Wind + Frost + Mend | 97% | 57% | 22.8 | 100% |
| Fire + Wind + Mend | 86% | 49% | 27.0 | 100% |
| Fire + Frost + Mend | 57% | 53% | 23.1 | 100% |
| Fire + Wind + Frost | 51% | 35% | 19.2 | 100% |

The choice matters to a player without timing: leaving the Mend Core behind, or the Wind Core (phase two's
weakness), turns the boss into a coin flip; good timing makes any trio work.

**The Overload demands an answer** (boss, Wind + Frost + Mend): Breaks or Guards it 96%; ignores the count 16%;
never Guards 14%; only Strikes 0%.

**The Volt Core** (the reward of the optional enc_4; replayed on the boss snapshots sensible reaches after enc_4). All
the tables above are unchanged by it, number for number: the Core is only socketed here.

| Bot | Trio | Win | Health left | Hero turns | Arc / Shatter / Gale per fight | Wind-ups stopped |
| --- | --- | --- | --- | --- | --- | --- |
| sensible | Wind + Frost + Mend (no Volt) | 100% | 56% | 21.5 | 0 / 2.2 / 2.8 | 0 |
| sensible | Wind + Mend + Volt | 100% | 57% | 22.0 | 2.2 / 0 / 2.6 | 1.3 |
| sensible | Frost + Mend + Volt | 93% | 56% | 22.6 | 1.8 / 2.0 / 0 | 1.1 |
| sensible | Fire + Mend + Volt | 88% | 52% | 22.2 | 2.8 / 0 / 0 | 1.3 |
| sensible | Wind + Frost + Volt | 86% | 41% | 20.5 | 1.8 / 1.2 / 2.1 | 1.1 |
| sensible | Fire + Wind + Volt | 69% | 39% | 18.9 | 2.4 / 0 / 1.1 | 1.3 |
| sensible | Fire + Frost + Volt | 67% | 31% | 19.2 | 1.9 / 1.3 / 0 | 1.2 |
| skilled | Wind + Frost + Mend (no Volt) | 100% | 68% | 14.1 | 0 / 2.2 / 1.8 | 0 |
| skilled | Frost + Mend + Volt | 100% | 67% | 12.1 | 1.7 / 1.2 / 0 | 0.6 |
| skilled | Wind + Mend + Volt | 100% | 66% | 13.3 | 2.1 / 0 / 1.5 | 0.7 |
| skilled | Fire + Mend + Volt | 100% | 65% | 11.7 | 2.6 / 0 / 0 | 0.6 |
| striker-arc | Wind + Mend + Volt | 0% | | 11.4 | 3.0 / 0 / 0 | 0.8 |

A whole run with enc_4 that sockets Wind + Mend + Volt at the boss: sensible 100% (boss 100%, 57% left, 22.1 turns),
skilled 100% (boss 65% left, 13.5 turns). What it shows: Volt is a real choice, not a free upgrade. In place of Frost
or Wind it matches the best trio without it for a player without timing (the same wins, a point more health) and
saves a player who times well two turns; in place of Mend it is worse (Restore is what a careful player leans on).
Nobody finishes above 57% with it (the ceiling asked for was about 75%), and a Strike-only player with Arc still loses
every time. The health left at the boss barely moves with Arc's numbers (tried 2.4 to 3.6 power, 1 to 3 poise, a
push on the interrupt): the Overload, which Arc does not stop, decides it.

**The Crawler's shell demands an answer**: enc_3, striker 67% with the shell and 100% without it (on sensible's
snapshots); sensible needs 7.2 turns with the shell, 5.4 without. enc_4, striker 0% with the shell, 12% without.

**Ambush** (sensible): her ambush shortens battles by up to a turn and saves health (enc_2: 86% left vs 68%); theirs
costs health (enc_2: 58%). Nobody loses an ordinary battle either way.

**Without the full heal before the boss** (a one-off measurement, if the field offers no heal there): sensible wins
the boss 89% without enc_4 and 99% with it (53% health left), skilled 100%.

**Targets from the brief:** all pass. Striker wins enc_1 (100%) and enc_2 (98%), loses the boss (0%); sensible wins
the whole run 96% (100% with enc_4) and beats the boss with 57% left; skilled is comfortable; normal battles take
4.7-6.9 hero turns and the boss 21-23 (about 1 minute and 4 minutes); no encounter's first-attempt win rate lies
between 30% and 70%; ignoring the Overload loses (16%); the shell beats a Strike-only answer. Volt: the boss is no
harder with it and quicker for a player who times well; never above 75% health; the whole run with it is won;
Strike-only with Arc loses (0%); with Shatter beside it both get cast.

---

## 5. Choices made where the brief left room

1. **Weakness reveal** is per element: hitting with the weak element reveals it (on every foe of that kind); hitting
   with another element crosses that one out. Knowledge carries to later battles through an optional `known` field
   on the hero snapshot (old snapshots without it still work).
2. **Poise**: Strikes knock off none unless Perfect (1). Shatter 3, Steel Storm 1 per cut, +2 for a weak hit.
3. **"Telegraphed a turn ahead"** is a wind-up turn: the foe spends a short turn (weight 0.7) winding up, shown on the
   intent and the turn line (`windup`, then `heavy`), and the blow lands on its next turn. Aimed Shot works the same
   way (the Trooper holds a sight line on her through the wind-up). Claw is heavy but not wound up.
4. **Broken** lasts until the foe's next turn, which is spent getting up (full poise, fresh intent).
5. **Overload**: "charges for two turns, then fires three crushing blasts" is a count of the boss's own turns: two
   **Charge** turns (portraits 3, 2) and the Overload (1), three separately parried blasts of 44. Added for fairness:
   a 0.8-turn pause when the shutters open, no Ram during or just before a count, and a rest of 2 (after it fires) or
   3 (after a Break) boss turns before the next count.
6. **Phase one floor at 30% health** so one huge blow cannot skip the second phase.
7. **Added moves**: Grasp (the boss's plain blow), Call (a Drone, only when it stands alone in phase two), Charge.
   Shell Up only when the Crawler has lost poise.
8. **Burns** tick at the start of her turn, cannot KO her, and are stopped by a Perfect parry.
9. **Timing grades are collected before `commit`/`resolveFoe`**, so the rules stay pure; `hit` indices tie each
   damage number to its tap. A Perfect hit is flagged `crit`.
10. **Foe damage is exact** (the intent number is honest); only Neri's damage varies.
11. **Steel Storm** has a heavier turn weight (1.5): the big move costs time.
12. **The turn line includes the turn in progress** as its first entry, so `turnLine(state, 6)` shows the current turn
    and five more; ask for 7 if you want six after it.
13. **Hints** are events (once per battle, only those the encounter lists); same-kind foes are lettered ("Drone A").
14. **enc_4** gives XP and the Volt Core (`reward`, carried as data: the field shows the card and adds the Core);
    enc_2 gives one Tonic; Tonics cap at 3.
15. **Speed** rises once (10 to 11 at level 3); the brief only asks levels to raise health and strength.
16. **Balance model**: cores Wind, Mend, Frost in that order (Coolant Deck, Rest Alcove, behind the last condenser),
    a full heal before the boss, no ambush at the boss; the striker's boss and enc_4 numbers are measured on
    sensible's snapshots because the striker never gets there.
17. **The Frost Core is not decisive in enc_4**: the sensible bot never Strikes an unbroken shell, so Arts already
    answer it.
18. **Display text** is sentence case with no all-caps words (a test checks every name, description, line and hint).
19. **Arc's interrupt costs the foe its turn** (`RULES.interrupt: 'spent'`). The other reading, a fresh intent at once
    and the turn kept (`'repick'`, still in the code and tested), came out within a point or two at the boss; 'spent'
    is what "loses that action" says, and it reads plainly: the intent clears and its next portrait shows a recovery.
    It interrupts a wind-up whether the move was only declared or already winding (both are the telegraph the player
    sees), puts the move on cooldown, and never touches the Overload (the hint says so the first time she tries).
20. **Arc's numbers**: 2.8 x strength and 2 poise on the foe struck (no weakness anywhere, so heavier than Blaze or
    Shatter's 2.0), 0.6 on each other foe. One tap, graded like a Strike; the forks are untimed. The fork lands before
    the interrupt in the event list, so its numbers can land on the effect's `forks[i]`.
21. **Hints**: "Arc stops a wind-up." at the start of her turn when the Volt Core is socketed, she has the 3 Flow and a
    foe (not Broken) has a wind-up intent; "Only a Break stops the Overload." when Arc strikes a foe whose Overload
    count is running and does not Break it. Every encounter lists `arc`; the boss also lists `arc_overload`.

---

## 6. What the presentation needs to know

- Drive the loop with `next()`; never compute rules on screen. Draw from events; use `view(state)` only to redraw from
  scratch (after a load). Everything is JSON, so a battle can be saved mid-fight and resumed.
- Collect timing **before** the call: `taps` for Neri's command (Strike 1 on the target, Arc 1 on the foe struck,
  Steel Storm 3 on all foes),
  `step.hits` parry taps for a foe's blow (Overload: 3), wider when `step.window === 'wide'`. No taps: call at once.
- Events in one result run from the action to the opening of the next turn; split at `turn`. `damage.hit` tells
  which tap, cut or blast a number belongs to. `break` is followed by `intent` (null), `push` and `turnline`.
- The intent icon comes from `intent.kind` (`attack`, `heavy`, `ailment`, `guard`, `call`, `channel`, `overload`) and
  the number from `intent.num`; `intent.windup > 0` means it will spend its next turn winding up. Gunfire
  (`MOVES[id].ranged`: Burst, Aimed Shot, Shot) has its own icons and is shot from where the foe stands; the rules do
  not read `ranged`. A Burst is one hit for the rules (one parry tap, one damage result): its three rounds are only
  on screen.
- Animate turn-line portraits by `key`. Show `marker` badges and the boss `count` (3, 2, 1). For the panel preview,
  `turnLine(state, 6, command)` shows where her next portrait goes and how Gale blows the foes back.
- The Overload: the Warden pulls so much power that the arena lights dim. Dim them from the first Charge turn
  (`overload` `begin`, then `act.action === 'charge'`), deeper at each `tick`, and bring them back when the Overload
  fires (`land`) or is cancelled (`cancel`).
- Weakness: `?` until a `reveal`; cross out elements from `notweak`; boss phase two starts at `?` again. Arc's fork
  crosses Volt out on every kind it reaches (nobody is weak to it).
- Arc: the main number is the `damage` without `fork`, the others have `fork: true`; then `interrupt` (call out
  "Interrupted!") with the windup status clear and `intent` null after it.
- Summoned foes take formation `slot` 0-2 (the boss has its own spot, `boss: true`). KO'd foes stay in `state.foes`
  with `ko: true`. When the boss falls, its helpers fall with it (`ko` reason `master`).
- `setAssist(state, on)` for the timing-assist option; the rules otherwise ignore the clock entirely.
- `ENCOUNTERS[id]` gives `name`, `desc`, `arena` (`arena_deck` / `arena_core`), `music` (`battle` / `boss`),
  `optional` and `hints`; `FOES[kind].height` is for framing; `GAUGES` names and describes Flow, Surge and Poise.
  All display text is sentence case: show it as written, never upper-cased.
- Battle seeds: any integer (from the field's own generator). Same seed plus same inputs gives the same battle.
- Carry `heroOut(state)` between battles and into the save. On a defeat it has 0 health; restore the pre-battle
  snapshot to retry (the balance assumes that).
- Autoplay: `botCommand(BOTS.sensible, state, rng)` on her turn and `botParry(BOTS.sensible, step, rng)` on a foe's,
  with `rng = new Rng(anySeed)`; `BOTS.skilled` also times its taps.
- The balance assumes the field gives the cores in the order Wind, Mend, Frost (then the Volt Core for winning enc_4)
  and heals Neri fully before the boss.
