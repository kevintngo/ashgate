# The battle screen

The battle screen presents what `src/sim` decides. It asks the sim what happens next, collects Neri's command and
the timed taps (from the player or a bot), hands them to the sim, and plays the events that come back in order. It
never decides a rule: damage, Breaks, KOs, the turn order and every number come out of the events.

## Files

| Path | What |
| --- | --- |
| `src/battle/index.ts` | `createBattleMode(host)` (the contract) and `runBattle(ctx, setup)` (what `src/app.ts` calls) |
| `src/battle/types.ts` | `BattleHost`, `BattleRequest`, `BattleResult`, `BattleMode` |
| `src/battle/director.ts` | the loop, her turn, foe turns, each move's choreography, the event player, victory and defeat |
| `src/battle/arena.ts` | the stage, the formation, the crop framings, punch-in, shake, the Overload dim, picking foes |
| `src/battle/fighter.ts` | one fighter: an engine Actor plus its spot, facing, lean, run in / go home / lunge / knock |
| `src/battle/fx.ts` | the one effect the library does not draw: the Aimed Shot's sight line (every other effect is `src/vfx`, the stage's `vfx`) |
| `src/battle/timing.ts` | the closing ring and how a tap is judged |
| `src/battle/gunfire.ts` | gunfire timing as data (each gun sound's shot onsets, round flight, `aim_in`'s length, the round mark names) and each gun move's look |
| `src/battle/headless.ts` | the same battle with no screen (for checking autoplay against the sim) |
| `src/ui/battle/hud.ts`, `battle.css`, `icons.ts` | the interface: turn line, chips, status, commands, pops, end screens |
| `battle-dev.html`, `src/battle/dev.ts` | the harness |
| `src/battle/tools/verify.mjs` | screenshots, autoplay of every encounter at three sizes, rotation |
| `src/battle/tools/vite.battle.config.mjs` | a build with the harness as a second page (the main config is not the battle's) |

## The contract

```ts
createBattleMode(host: BattleHost): BattleMode
host  = { renderer, uiRoot, audio, loadStage(id), spawnActor(modelId), show?(stage), wipe? }
mode  = { run(req): Promise<BattleResult>, update(dt), resize(), autoplay(on, bot?), state(), dispose() }
req   = { encounterId, hero: HeroSnapshot, advantage: 'none' | 'hero' | 'foe', seed?, assist? }
result = { outcome: 'victory' | 'defeat', hero: HeroSnapshot, stats: { turns, seconds, perfectParries, perfectStrikes } }
```

`runBattle(ctx, setup)` and `mode.run(req)` always resolve with `stats` (typed `BattleResult & { stats: BattleStats }`):
`turns` is everyone's turns (hers and the foes'), `seconds` the real time from the reveal to the end screen being
dismissed, `perfectParries` and `perfectStrikes` the sim's counts. On a defeat the panel's two choices are distinct:
Try again replays the same battle from its start state inside the battle (same seed, same foes, Neri as she came in)
and does not resolve; Give up resolves `{ outcome: 'defeat', ... }`.

Changes from the first sketch, and why:

- `outcome` is `'victory' | 'defeat'`, not `'win' | 'lose'`: `src/app.ts` already reads `result.outcome` with those
  words and emits it on `battleEnd`. `BattleResult.stats` stays optional in the shared type only because app.ts
  builds a result without it when a battle throws; what the battle resolves with always has it.
- `audio` is the engine's `Audio`, so it is `sfx(name)` and `music(name)` (not `play(name)`). Missing files are silent.
- `show` and `wipe` are optional extras: with `show` the host draws the stage (the app's frame loop); without it the
  battle updates and draws its own stage inside `update(dt)`. With `wipe`, `run` reveals at the start and covers
  before resolving, as the app's contract asks.
- The returned mode also has `setTimeScale(n)`, `pauseAt(types)` and `resume()` for tools.
- `advantage: 'foe'` is the sim's ambush `'foes'`.

`runBattle(ctx, setup)` builds the host from the app context (`ctx.ui.root`, `ctx.models.spawn`, `ctx.show`,
`ctx.ui.wipe`), runs `mode.update` on `ctx.clock.every`, restages on `renderer.onResize`, follows `ctx.autoplay`
(the sensible bot; `?bot=skilled` picks another), and drops the arena stage afterwards unless it is the field's own.

## The loop

```
createBattle(setup) -> stand the fighters up from the 'start' event -> opening -> play the rest
loop: step = next(state)
  hero_turn   -> the command panel (or the bot) -> that command's choreography -> commit(state, cmd, grades)
  foe_action  -> that move's choreography with one parry ring per hit -> resolveFoe(state, grades)
  ended       -> victory (bloom, panel) or defeat (Try again: same seed from the start / Give up)
```

Multi-hit actions (Steel Storm's three cuts, the Overload's three blasts) are shown one hit at a time. After each tap
the sim is asked again with the taps so far (later ones counted as misses) and only the events up to the next tap are
shown. The sim resolves hit by hit and is deterministic, so what was shown always matches the final answer; the
director checks that and counts disagreements in `state().mismatches` (always 0 in the runs below).

A tap is judged on real time (`performance.now()`, not the battle clock, which hit-stops): within `TIMING.perfectMs`
of the ring meeting its mark is Perfect, within `cleanMs` Clean, else a miss. Both windows widen by
`TIMING.guardWiden` when she Guards and by a quarter more with timing assist. The blow's clip is started so its mark
lands as the ring closes; if the tap is late, the blow holds on contact until it is judged.

The ring sits over the fighter it is about (the strike target, or her when she parries) and draws its windows as thin
edges only: the Clean window's two edges and the Perfect window's two edges, which light while the ring is inside
them. A filled band there washed amber over the target's body and read as the target fading. Nothing dims, fades or
x-rays the strike target; `state().xray` reports the stage's silhouette amount per fighter (0 for the target).

Gunfire (`src/battle/gunfire.ts`, `Director.gunPlan` / `fire`). Troopers (Burst, Aimed Shot) and Drones (Shot) fire
from where they stand: they turn square to her and shoot; the camera frames the shooter and Neri together. The parry
ring closes as the first round reaches her (rounds take `ROUND_FLIGHT`, 0.06 s, from the muzzle). The rounds come from
the firing clip: one round leaves on each of its marks (`shoot`, `shoot_2`, `shoot_3` for the Trooper's Burst at 0.42 /
0.53 / 0.64 s; `aim_fire` 0.22 s; the Drone's `shoot` 0.1 s), and the gun sound is started so its first shot lands on
the first mark. `SHOT_ONSETS` holds the seconds from the start of each gun sound to each shot in it, measured once from
the files (Burst 0.01 / 0.11 / 0.215 s, the mean of its three variants); the clip's rounds are 0.11 s apart and the
sound's 0.10 / 0.105, so the second and third rounds show 10 and 15 ms after they are heard. Every firing logs how its
rounds kept with the sound and the clip (`state().gunSync`: the planned gap per round, the gap as played on the wall
clock, the clip's first mark against the first round, and how far the barrel pointed off her as each round left). The
steps are timed from one start, so frame steps do not add up across a burst: as played, every round is within one
frame (17 ms) of its plan. There is no hit-stop inside a burst. A Burst is still one hit for the rules: one ring, one
tap, one damage number. Each round: the library's `muzzleFlash` at the real `muzzle` point (`Fighter.muzzle`: the
carbine's `muzzle`, else the model's own, e.g. the Drone's `drone_gun`; only a stand-in capsule fires from in front of
its chest), its flame along the barrel (`Fighter.pointDir`), and one `tracer` round to where it lands, sized by the
move (the Aimed Shot's 1.6 is a longer, heavier tracer, a bigger flash and a shock ring); a spent case jumps from the
carbine's breech to its right after each Trooper round (`cases`). On a Parry she snaps the glaive across
the line of fire (her `guard` pose, quickly, then back unless she is Guarding) and every round meets the glaive where
it crosses the line of fire (`Arena.glaiveHit`): `bulletImpact(..., 'steel')` and a `ricochet` skipping off the haft
(the line of fire mirrored in it, `Arena.glaiveAxis`), with the `ricochet` sound; on a Perfect Parry she does not
flinch at all (no knock-back, flash or punch). Unparried rounds strike her chest (`bulletImpact(..., 'neri')`,
`bullet_hit`). An Aimed Shot's wind-up turn: the Trooper shoulders the carbine (`gun_aim`, `aim_in`, then the `aim`
loop held) and a thin amber sight line runs from the carbine's `lamp` to her chest; its far end moves with the gun's
sway about where the held gun points (a slow average), held to her body, so the dot drifts on her as the gun breathes
(`state().sightOff`: how far the barrel points off her, turned and raised). A flinch while aiming goes back through
`aim_in` to `aim`; a Break or the wind-up ending without a shot lowers the gun to idle. The line stays through every
turn until the shot (it goes as the round leaves) or until a Break or a KO stops it (`state().sights`). The firing turn
blends from the held `aim` into `aim_fire` with the round on its mark, then back to idle. The caption reads "Trooper A
takes aim: Aimed Shot next" and the intent shows the sight icon. The Drone's Burner comes from its `burner` point
(`drone_burner`). Sounds: `trooper_burst`, `trooper_aimed`, `drone_shot`, `ricochet`, `bullet_hit`, `gun_aim`,
`cases`; a missing one is silent. Clips: `shoot`, `aim_in`, `aim`, `aim_fire` (`attack` stands in for a firing clip a
model lacks; without `aim` the shooter simply holds). The carbine is spawned and held in the Trooper's right hand when
`models.json` has `carbine` and the Trooper's `attach.weapon`.

Effects (`src/vfx`, the stage's `vfx`; `Arena.vfx`). Every effect but the sight line is the effects library's, made by
the stage with its host wired (transient lights on the fighters, the deck and the wet-floor mirror; the camera kick;
the floor; heat haze). While a battle is up the stage's effects clock is the battle's (`stage.vfxClock = 'external'`,
`Arena.update` calls `stage.vfxTick(dt)` with battle time), so a hit-stop or the slow-motion handle freezes the fire,
the smoke and their light with the fighters; the arena hands the clock back when it is disposed. The recipes the
battle can use (her Arts by core, each foe's moves, the ends) are fetched and compiled behind the slash-wipe
(`Director.effectsFor`, `stage.preloadVfx`, bounded at 4 s), and so is anyone who may be called in mid-battle (the
Warden's Drones: `Director.calledIn`, from the moves' and phases' `summon`): `Arena.warm` puts one of each on the stage
far under the deck for two frames, so its materials compile and its textures upload there, and keeps it (unseen,
off the stage) until the arena is disposed, so the programs stay; without it the Drones' arrival at the phase change
cost a dropped frame. Every recipe answers `{ hit, end }`: the damage number,
the hit-stop, the struck flash and the knock land on `hit`, and the turn moves on when the target reads; the smoke
finishes under what follows. Blaze detonates at its `hit` (0.56 s: the gather comes first); Gale answers `hits`, when
its wall reaches each foe, and each foe leans and takes its number then (`Style.due`); Shatter's ice is cracked when
its blow lands (`crack()`) and the number shows when the burst does. Steel Storm's cut, the Burner, the Vent, the Grasp
and the Overload's blast are thrown so they reach their mark as the ring closes, using the reach the library last
answered for each (`Director.lead`). The Warden's wake, Charge, Overload, shutters and death are centred on its
glowing chest core (`Director.core`: the model's `core` point when it has one, else `at(0.72)`), not its chest; before
each blast the core alone gathers a small glow (a whole-body flash under the Overload dim read as a grey ghost of the
Warden). A Charge turn lasts until `chargeIn`'s `hit` (the core's flare, 1.5 s) and the reactor's light drains over
it (the dim's half-life is half the `hit`). A machine knocked out comes apart at `machineDeath`'s `hit` (the blast):
the dissolve starts there and the battle moves on just after it. The camera: the library's recipes kick it themselves
(`impact` 0.15 or 0.4, Blaze 0.7, Break 0.35, Ram 0.55, the Overload 1, a machine's death 0.5 or 0.8, a muzzle 0.05,
the Aimed Shot's 0.12); the battle adds its own shake and punch-in only where none was thrown (a parried blow, an
unparried light round, a blow on armour), and the Ram, the Overload, the jets and the Grasp draw no impact on top of
their own blow. If the library did not start, `Arena.vfx` is a stand-in that draws nothing and answers zero timings.

Arc (the Volt Core: the one lightning in the game, PROMPT.md section 0's exception). One ring on the foe struck
(`Director.heroArc`); she turns to it and stays on her mark. Over the ring she raises the glaive (`cast`, its mark
timed to the recipe's lead) while its socket crackles violet-white (`Director.crackle`: small glows and sparks on the
glaive, `Arena.glaivePoint`); then `vfx.arc(from, to, others, size)` is called from the raised glaive, with
`size = max(1, height / 1.6)`: it builds its own crackle at the glaive for 0.4 s and the stroke lands on its `hit`
(0.445 s), which is when the ring closes, so the strike lands on the tap. The main number lands on `hit`, each fork's
number, flash and hurt on `forks[i]` (`Style.due`): `Director.foresee` sets each fork's blow going as the part of the
action with the blows is shown, so it lands as its branch arrives and not after the main blow's own beat; the events
after a fork wait for it (`Style.early`). Measured in effect time at 390x844 (enc_1 seed 11): the fork's number at
+0.082 s for a `forks[0]` of +0.080 s. The forks are lighter `dmg-small` numbers with a small knock and hit-stop. A Volt
hit's white flash on the foe is 0.08 s (other hits 0.16 s): the bolt lights the foe already. The recipe lights the
whole picture for an instant and kicks the camera (0.55); the battle tops the kick up (0.35 more) for a hard one. The
sound `art_volt` (two variants, 1.85 s) has its thunder crack
0.40 s into the file (`gunfire.ts` `VOLT_CRACK`, measured from both files): it starts that long before the stroke, so
its crackle sits under the raise and the crack lands on the strike. With other foes standing the framing is wide (the
forks run along the deck to them); alone, the pair framing with room for the shove.

The interrupt. The foes Arc stops are read ahead of the events (`Director.foresee`, from the `interrupt` events): as
its blow lands on one (the main on `hit`, a fork on `forks[i]`), `Director.jolt` cuts the Trooper's sight line on that
frame (`Fx.sight` `stop(0)`, gone even in the hit-stop) and clears the intent chip and wind-up mark with it, so the
flinch never carries a lit sight line. After the forks, `interrupt` shows "Interrupted!" (`call-interrupt`,
violet-white, in the foe's column of numbers and call-outs, ranked with Break!) with a few violet sparks and a glow;
the windup status clearing lowers the carbine, or straightens the Warden out of its lean back for the Ram; the turn
line shows its next turn as a recovery. That turn plays as a
small hop with a last few sparks, captioned "<name> shakes off the jolt". Tried on the charging Warden, nothing is
cancelled and the hint says "Only a Break stops the Overload." The victory card lists "N wind-ups stopped" with the
other numbers, and enc_4's card shows "Core found: Volt Core" (`ENCOUNTERS.enc_4.reward`; the field adds the Core).

## Layout and framing

Three shapes, keyed off `is-portrait` / `is-landscape` and the height:

- Portrait: the fight under the turn line; below it a panel only as tall as what is in it (her status, the hint when
  there is one, the 2 x 2 commands or a sub-menu), held to the bottom so the commands stay under the thumb. With no
  hint and no sub-menu the panel is short and the fight takes the height; when the panel grows or shrinks
  (`Hud.onLayout`, a ResizeObserver on the panel and the turn line) the fight is re-framed with an eased move. The
  camera leads a panel that grows, never follows it: as the move before her turn ends (and at her turn's start) the
  fight is framed above the tallest panel her turn can open (the commands with the Surge plate and the hint, the
  Arts list, the Items list: each laid out and measured off-screen, `Hud.holdPanelRoom`), so opening a list never
  covers her feet; the room is given back when her commands close. A hint that needs more room than the panel has
  holds back 0.42 s while the camera makes it (`Hud.hint`). `clearRect()` is the measured rectangle less what is held
  this way. While a timing ring is up the hint fades but keeps its space, so the camera does not move under the tap.
- Landscape phones (height 430 px or less): a slim status strip at the bottom left (name, level, health bar and
  number, the five Flow cells, a small Surge ring, in one row, 48 px tall), one column of four commands under the
  right thumb (48 px each, at most the right 22% of the screen), a slimmer turn line (within the top 16%). The hint
  sits directly under the turn line's caption on one line, its type shrunk (to 13 px at least) until it fits; the
  fight owns everything else.
- Larger landscape (tablets, desktop): status bottom left, the 2 x 2 commands bottom right, the hint under the turn
  line's caption as on phones.
- Desktop: with a mouse or trackpad the copy says "Press Space" where a phone says "Tap" (`finePointer` in
  `src/core/device.ts`), a key legend sits between the two corner panels on windows at least 1280 px wide, and every
  size in the interface CSS is multiplied by `--u` (`bindUiScale`: 1 up to 1440 x 840, then growing with the window
  to 1.75), so the interface keeps its share of a large monitor. Sizes set from code use `uiScale()`.

The fight is framed from the fighters, not from fixed rectangles. `Hud.clearRect()` measures the screen the turn
line (and its caption), the status and the commands leave free, with `getBoundingClientRect` each time it is asked
(so it follows rotation and any change to the panels); the top of it is kept for the chips. The arena projects every
fighter's box still on the stage (feet to head, 8% headroom, turned square to the painting's camera so a deep
footprint does not frame a big fighter too tall) into painting pixels, takes the union and fits the crop window
(screen-shaped, never past the painting) so that the union sits centred in that rectangle as large as it fits, but
no larger than the tallest fighter standing about 70% of the clear height (`FightRegion.tallest`; the rest is the
chips' and air). The stage's `frames.*.wide` is only the opening's establishing shot. Push-ins (the pair at a blow,
her own moves, the boss) use the same routine with fewer fighters, at least 62% (80% for the boss) of the wide
framing, and ease back toward wide if someone would end up behind a panel or within a camera kick of the clear
area's edge (1.4% of the screen's height: about what a heavy kick moves an edge); a push-in frames each fighter where
it is going (her strike spot), not where it stands, with room round the foe she casts an Art at for the shove the
hit gives it (0.3 m). A shove is cut short where it would carry the shoved fighter's box out of the clear area
(`Arena.shoveRoom`, a search along the shove for the farthest spot still inside; a heavy blow on her, the Ram, the
Overload or the Claw, pushed her up to 30 px out of it). The framing is of the marks, so no one is left off theirs: a
shove leaves about half its distance (`Fighter.knock`), and at the end of every action the camera eases out to wide as whoever ran out runs home
(not after: running home from a push-in took her past its bottom edge), and anyone a blow left off its mark steps
back onto it under what follows (`Fighter.settle`, a short walk still facing the fight; Neri not while she holds
her Guard, but as soon as it ends); without it a shooter, which never runs home, or Neri under gunfire drifted toward
the screen's edge over a fight, and she began the move after a Guard from wherever the blows on it had left her.

Formation fit, at the start of a battle and when the screen turns:

- Facing: she is on the left facing right and every foe is to her right on screen, with at least 1.3 of her body
  widths of clear floor (on screen, at rest) between her and the nearest foe (`SPACE` in `arena.ts`). A foe that
  would stand closer is moved back along the floor (or she is, if the floor runs out).
- Draw-in: the marks may be drawn in toward their middle, in depth as well as across, or her mark toward the foes,
  when that lets the fighters stand larger on this screen; this is what fills the portrait fight area. Each pair
  keeps at least 30% of its authored spacing (and at least 0.9 m of floor next to her, 0.6 m between foes); foes
  may stand a little in front of one another as a group does, but she keeps her own clear space and the spacing rule
  above still holds. If even the widest crop cannot hold the formation it is drawn in until it fits
  (`state().drawnIn`).
- Help a boss calls in later (`later` in the cast) is left out of the opening framing; when it arrives the camera
  eases back to the wide framing of everyone before it drops in.
- Anyone running home, lunging or knocked back when the screen turns ends on their new spot.
- A foe knocked out stays in the framing (wide or pair) until it is taken off the stage: its fall, or a machine's
  blast and break-up, is the thing to see, so a panel change or the end of the turn does not push in past it. Once
  it is gone the camera eases to those left (`Director.showKo` reframes).

Striking, she stops on the camera side of her target and a little to its left (`Director.strikeSpot`), so both are
seen when the ring closes and the blow lands.

Chips and call-outs are kept inside the clear rectangle. A chip floats over its foe's head; where there is no room
above the head (a tall foe on a short screen) it hangs beside the head, on the right if that fits, else the left.
Two chips that meet settle sideways if the overlap is small; otherwise the upper one (the foe further back) steps up,
or if it cannot, the lower one hangs beside its own foe's head rather than over its body.

Numbers and call-outs share one placement (`Hud.pop` with the fighter's id and its box on screen,
`Arena.screenBox`): everything about one fighter that is still showing stands in one short column, the numbers
nearest the fighter, then a grade, then Weak!, then Break! and other words. The column takes the first of a few
places (above the head, beside it at the shoulders on the right then the left, over the head, beside it lower,
above off to a side, over the body) where it covers none of the other columns, the chips, the hint, a banner, a
ring's tip or a timing ring still closing (a disc as wide as the ring is now, plus 8 px; the ring only shrinks, so
what is outside it stays outside); its own fighter may be covered, but beside it is preferred. A number has to read
as its own fighter's: the battle passes every other fighter's box where it stands (`others`) and its own (`body`),
and no item may sit nearer another fighter's box centre than its own (8 px to spare, as the glyphs drawn sit a
little off the room they take), and another fighter's body is avoided as anything clear is better. When another
fighter stands against it on screen (`outerSide`: anyone within a column's width of either side, weighed by how
much), the places run outer side first, away from the other (above off to the outer side, beside it at the shoulders
on the outer side), then up over its own head (above it, higher), the outer side lower, over the head, over the body,
and the side toward the other last: so with two Troopers overlapping at 390x844, the number for the one behind and
to the left goes up and to its left, the one in front's to its right. A call-out that joins a column and would carry
its numbers away from where they are being read (a wide "Interrupted!" with no room on the outer side) takes a place
of its own instead (the fighter's call-outs column, `<id>~calls`, where its later call-outs join it). If every place
is taken (a ring over a whole group, on a phone), the nearest clear place anywhere in the clear rectangle is found on
a coarse grid. verify `auto` checks every damage number once its pop has settled: the fighter whose box centre is
nearest it (where each stood as it came up, `state().bodies`) must be the one it is about (`data-for`). Each item's footprint allows for its pop (a number rises as it fades, a word swells as it lands), and
a column keeps its place while that stays clear. A ring that comes up later moves the columns it would cover (a
MutationObserver on the ring layer); a tap with another to follow announces its ring before its numbers are shown
(`Hud.expectRing`: where the last ring was, its full reach plus room for the shove), so Steel Storm's and a
multi-hit foe's numbers land clear of the next ring rather than sliding out from under it. A column that moves glides
(0.16 s), unless the way crosses something (a ring, a chip, another column, one of its own as a call-out joins):
then it steps straight to its new place. Grades are columns of their own where their ring closed. A chip carried
into a column by a knock-back steps to the nearest place clear of all of them and of the other chips. While a timing ring or a banner is up, or a foe's move is being shown (`Hud.setActing`: a
muzzle flash, a jet or the Warden's core sits right under a chip), the chips step back. Damage numbers carry a dark
stroke as well as the outline, so they read over a white-hot fireball; they live in battle time (`Hud.setSpeed`), so
the slow-motion handle and the 0.1x films keep them on screen as long as the player sees them. The screenshot pass
(`verify.mjs shots`) fails any shot where a panel, the turn line, a chip, a call-out, the hint or an end card is
clipped by the screen edge or overlaps another. The opening shows the arena's name over the clean picture before the
interface comes in.

The ending. Victory: she turns three-quarters to the camera and plays her `victory` loop; the close-up is framed from
the bounds of her pose as drawn (body, both hands and the glaive, from the skinned vertices: `Fighter.poseBox`), with
her reach overhead allowed for from the start, and re-framed with an eased move while the loop runs if the pose
reaches past it (`Director.followPose`), so her head, both hands and the glaive between them stay in the clear area
above the results card at every size (boots may crop). The victory warmth is a glow at the screen's edges only, never
over her, so the orange jacket stays orange. Defeat: the card waits until her `ko` clip has settled (the clip ends or
her pose stops moving), any small gap between her body and the floor is closed, the glaive is laid flat on the deck
beside her (on the camera side, haft along her body) and a soft shadow shaped to her lying footprint fades in under
her (`Arena.dropWeapon`, `Arena.layRestShade`); then the card. Try again puts the glaive back in her hand.

`state()` also reports the framing at rest: `spacing` (clear floor between her and the nearest foe, in her body
widths, on screen), `tallest` (px), `clearH` (the clear rectangle's height) and `drawnIn`; `clear` is the rectangle
the camera frames for (holds included) and `clearNow` the one the panels leave as they stand.

Element icons (`icons.ts`, drawn): Fire a single flame, Wind three gust lines, Frost a faceted shard, Volt one forked
bolt in violet-white (`--volt`, `#d9c8ff`; the only bolt drawn anywhere): on the Arts row, the weakness chip (Volt
crossed out beside the `?` once tried: no foe is weak to it) and the victory card when the Core's art is missing.
Interface art: `public/assets/ui/core_<fire|wind|frost|mend|volt>.webp` and `item_<id>.webp` replace the line icons in
the Arts list, the Item button and list, and the victory card when they exist; `portrait_<kind>.webp` (`neri`,
`trooper`, `drone`, `crawler`, `warden`) replace the lettered discs on the turn line when they exist.

## Engine surface relied on

- `render/stage`: `Stage` (`data.formations`, `data.frames`, `data.views.ref`, `paintW`, `paintH`, `fullCam`,
  `camera`, `crop`, `setCrop(rect, {smooth})`, `snap()`, `shake()`, `setDim(v, halfLife)`, `dim`, `update(dt)`,
  `project()`, `projectPaint()`, `sampleLight()`, `lampsNear()`, `walkTriangles`, `add/remove(actor)`, `actors`,
  `fx`, `applyLight()`, `vfx`, `vfxClock`, `vfxTick(dt)`, `preloadVfx(names)`), `raycastTriangles`, types `Rect`,
  `StagePoint`, `LightSample`, `LampPick`.
- `vfx` (the effects library, types only; the stage makes the instance): `Vfx` recipes (`blaze`, `gale`,
  `shatterFreeze`, `restore`, `guard`, `warmth`, `stormCut`, `impact`, `breakBurst`, `ram`, `burner`, `vent`, `grasp`,
  `chargeIn`, `blast`, `wake`, `shutters`, `machineDeath`, `slump`, `burnTick`, `muzzleFlash`, `tracer`,
  `bulletImpact`, `ricochet`, `cases`, `glow`, `sparks`, `dust`, `after`), `FxTiming`.
  `render/shared` `WORLD.uCrop`.
- `render/actor`: `Actor` (`play`, `waitMark`, `flash`, `setTint`, `setDissolve`, `setLight`, `update`, `dispose`,
  `attach`, `bone`, `hasClip`, `hasModelClip`, `clip`, `def` (`height`, `radius`, `hover`, `marks`, `attach` points
  with `dir`, `loops`), `dummy`, `body`, `object`), `MODELS`,
  `ModelLibrary.spawn` (through the host).
- `render/renderer`: `width`, `height`, `portrait`, `render(scene, camera, time)`, `onResize`, `frameTiming`.
- `core`: `Clock` (`tick`, `hitStop`, `wait`, `every`, `timeScale`), `tween`, `ease`, `clamp`, `damp`,
  `dampAngle`, `Rng`, `hasAsset`, `assetUrl`.
- `audio/audio`: `Audio.sfx`, `music`, `unlock`; the names in `src/data/sounds.json` (PIPELINE section 6).
- `ui`: `components` `flowCells`, `surgeRing`; `el` `h`; the theme variables and fonts; `SlashWipe` through
  `ctx.ui.wipe`.
- `app`: `GameContext`.

## What to add to the engine (wishes, in order of use)

1. `Actor.clipInfo(name)` returning `{ duration, mark }` for the clip a game name resolves to. The battle starts a
   blow's clip so its mark meets the closing ring; today it reads `def.marks` or a copy of the procedural marks
   (`fighter.ts` `PROC_MARK`), and a model with a clip but no mark lands a little off the ring.
2. A punch-in on the stage (`stage.punch(amount, atPaintPoint)` applied after the crop springs and before
   `setViewOffset`). The battle patches `stage.update` on its own instance for this and removes the patch on dispose.
3. `stage.cropFor(rect)` as the stage will clamp it (inside the painting, screen-shaped). The arena reimplements the
   clamp to test whether a formation fits the fight region.
4. `BattleMode.state()` in `src/app.ts` could forward the battle's own state for `__game.state()`; today it returns
   the stub's `{ encounter, ambush, stub: true }`. `createBattleMode(...).state()` has it (turn, phase, whose input
   is awaited, hero, foes, line).
5. `readParams` could carry `?bot=` for the game's autoplay (the battle reads it from the URL itself).
6. `vite.config.ts` could list `battle-dev.html` as a second input so `npm run build` includes the harness; until then
   `src/battle/tools/vite.battle.config.mjs` builds it without touching the main config. The dev server serves it
   either way.
7. Arena stages: the battle computes its framing from the fighters and the measured clear rectangle, so the
   formations need no particular screen numbers. A formation the widest crop cannot hold is drawn in at runtime.
8. Hovering models (Drone) could get a falling `ko` clip; the battle breaks them up with sparks, plates and the
   dissolve where they hang.
9. `Input` calls `preventDefault` on Space keydown, which stops Space from pressing a focused button. The battle
   listens in the capture phase and presses the focused battle button itself on Space and Enter.
10. (Done: the Trooper's `aim` is a loop listed in its `loops`, and the battle plays `aim_in` then `aim`.) A public
    clip length (`Actor.clipInfo`, wish 1) would let the battle read `aim_in`'s length instead of keeping it in
    `gunfire.ts` (`AIM_IN`, 0.4 s).
11. `StageVfx` could be typed as the library's `Vfx` (or a `stage.vfxAs<T>()`), so the battle need not cast
    `stage.vfx`; and `preloadVfx` could take `'all'` as the library's `preload` does.
12. An `attach.core` point on the Warden (on `Spine2`, at the glowing chest plate) in `models.json`. The battle reads
    it when it is there (`Director.core`); until then the core is a fixed height (`at(0.72)`), right when it stands
    but above its shoulders while it is still crouched at the wake.

## The harness

`battle-dev.html?enc=enc_1&seed=1&autoplay=sensible&assist=1&mute` (also `adv`, `speed`, `level`, `xp`, `hp`,
`surge`, `tonic`, `cores=fire,wind`, and `calm`: no camera shake, kick or punch-in from the battle or the effects,
so a tool can play the same seeded battle with and without them; `trace` puts the stage on `window.__stage`, so a
tool can time the effects' calls). `window.__battle`: `ready`, `state()`,
`autoplay(on, bot)`, `result` (promise), `done`, `setup`, `headless(bot)`, `speed(n)`, `pauseAt(types)`, `resume()`.

`pauseAt` takes event types (`break`, `ko`, ...), `overload:<op>` for the Overload count, and `panel` (hold the
victory or defeat panel even under autoplay).

## Verifying

```
BATTLE_OUT=/tmp/battle-dist npx vite build --config src/battle/tools/vite.battle.config.mjs
BATTLE_OUT=/tmp/battle-dist npx vite preview --config src/battle/tools/vite.battle.config.mjs --port 5196 --strictPort
node src/battle/tools/verify.mjs --base http://127.0.0.1:5196 --out shots/battle            # shots, auto, rotate
node src/battle/tools/verify.mjs --base http://127.0.0.1:5196 --out shots/battle --size 375x812 shots
```

`--size` picks one of the three standard sizes (390x844, 844x390, 1440x900) or any other `WxH`.

Port 5196 is this tool's own (5186 was taken by another project's server on this machine). Every screenshot is
checked for layout before it is taken: nothing clipped by the screen edge, and no chip, call-out, hint, ring tip or
banner on a panel, on the turn line or on another one. The autoplay battles are watched frame by frame: no number
or call-out may overlap another, a chip or a timing ring still closing (by more than 3 px, the glyphs' box as
drawn). The rotation check also asks that everyone is back on their
spot of the refitted formation after each turn of the screen (`state().offSpot` empty).
