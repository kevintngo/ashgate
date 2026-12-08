# Ashgate: the engine

How the runtime works and how to use it. The contracts it reads (stages, models, sounds, URL switches, the test
handle) are in `docs/PIPELINE.md`; this file covers the code behind them and the engine extensions to them. The rules
of battle are in `src/sim/` (the rules programmer's) and `docs/BATTLE.md`.

```
src/main.ts            fonts + theme, new App(), boot
src/app.ts             the App: frame loop, mode machine (boot -> title -> field <-> battle), GameContext, battle hand-off
src/core/              assets manifest, clock, tween, events, params (URL switches), save, math   (rng.ts is the rules programmer's)
src/render/            renderer + post, stage (painting, crop camera, passes, looks, light sampling), tiles, actor, materials, loader
src/field/             field mode (usables, foe groups, the boss, scenes), hero controller, roamer, navmesh (A* + funnel)
src/input/input.ts     pointer, touch stick, keys, gamepad -> taps, axis and actions
src/audio/audio.ts     Web Audio: sfx bus, music bus, loops, volumes
src/ui/                theme.css + game.css, el.ts (h()), components (Dialog, slider, toggle ...), ui.ts (layers, modal stack),
                       wipe.ts (slash-wipe), fieldhud.ts, menu.ts, screens.ts (story lines, results)   (ui/battle/ is the battle programmer's)
src/modes/title.ts     the title screen (Continue / New game)
src/battle/index.ts    THE BATTLE STUB: the battle programmer replaces it
src/debug/             ?debug overlay, window.__game
tools/shot.mjs         headless screenshot rig
tools/flow.mjs         the whole game, title to ending, as a rig script (section 11)
tools/blender/dev_stage.py  the _dev stage, built the real way; its "REUSABLE EXPORT" section is for stage scripts
```

## 1. The frame and the modes

`App` (src/app.ts) owns one of each: `Renderer`, `Clock`, `Input`, `Audio`, `UI`, `Save`, `ModelLibrary`, an event
`Emitter<GameEvents>`, the URL `Params`, and the stage cache. One `requestAnimationFrame` loop:

```
clock.tick -> renderer.frameTiming -> input.update -> mode.update(dt) -> stage.update(dt) -> renderer.render(stage)
           -> debug.update -> input.endFrame
```

`dt` is game time (`clock.timeScale`, hit-stop); `clock.rawDt` is wall time. Anything that must run per frame without
being a mode uses `clock.every(fn)` (returns an unsubscribe). `clock.wait(s)` and `tween(clock, s, fn, ease)`
(src/core/tween.ts) are on game time, so `__game.timeScale(n)` slows everything, the wipe included.

A **mode** is `{ name, enter?, update(dt), exit?, state? }`. `boot` (a quiet "Loading" line) -> `title` ->
`field` <-> `battle`. `?nointro` skips the title and the opening (it continues the save, or starts a new journey
without the opening); `?stage=<id>` picks the field stage (else `reactor`, else `_dev`); `?battle=<encounter>` goes
straight into a battle from the field.

**The journey** is `app.run` (a `GameSave`, section 5): what is being played, `null` on the title. The flow:

- `newGame()`: a fresh journey, saved at once (so Continue exists from the first second), then the field with the
  opening. On the title, New game over a save asks first ("Start a new game?" / "Keep my save", a `confirm` modal);
  the title's name and choices fade out while it asks. On a wide screen with the key art, the name and choices sit
  centred at 40% of the width, clear of the art's figure. On a tall screen with the key art the name block
  (`.title-name`) sits in the open night sky of the upper third (from 11% down) and the choices are centred 67% down
  (about 62-72%), clear of Neri at the bottom; the veil over the art is light (the words keep their contrast from
  their outline and shadow, the buttons from their own fill). `continueGame()`: the saved journey; if it was saved on another stage (`_dev` -> `reactor`), progress is
  kept and she starts at `spawn_start`.
- `commit()`: the field writes her position into the journey, then `save.setGame(run)`. Called after every battle,
  crate, first-aid station, socket change, the opening, the end, Back to title, and when the page is hidden or goes
  away while she is walking (`pagehide`, `visibilitychange`; not mid-battle or mid-scene).
- `toTitle({save})`: saves (unless told not to), fades, disposes the field, the title.
- `restoreLastSave()`: Give up. The journey goes back to the save; the running totals and play time are kept.

**Modals** (`ui.open(m)` / `ui.close(m)` / `ui.top`): anything that takes the player's attention over the field is a
`Modal { kind, action?(a), tap?() }` on one stack: the text box (`text`), dialogs (`dialog` or their `kind`: `card`,
`gate`, `confirm`), the menu (`menu`), story lines (`opening`, `closing`) and the results (`results`). The app gives
every key and pad action to the top modal first (and consumes it), and a tap on the picture (not on a control) goes
to `top.tap()`. While anything is open `ui.busy` is true and the field pauses (the foes stand still). Play time
(`run.playSeconds`, wall clock) counts while an unfinished journey is on the field or in a battle; a hidden tab runs
no frames, so it does not count.

**GameContext** is what modes and the battle get: `renderer, clock, input, audio, ui, save, params, models, events`,
`stage` (the one drawn), `show(stage)`, `loadStage(id)` (cached by id), `dropStage(id)` (frees GPU memory on the next
`show`), `hero: HeroSnapshot` (what Neri carries between battles), `autoplay`.

**Events** (`ctx.events.on(name, fn)`): `mode`, `resize`, `step {actor, surface}`, `use {id}`,
`zone {id, inside}`, `battleStart {encounter}`, `battleEnd {encounter, outcome}`.

## 2. The battle hand-off (the stub)

`src/battle/index.ts` started as a stub; **the battle programmer replaces it** (and adds whatever src/battle needs).
They have since done so (their docs: docs/BATTLE_SCREEN.md). The only fixed thing is the call the app makes:

```ts
runBattle(ctx: GameContext, setup: BattleSetup): Promise<BattleResult>   // BattleResult { outcome: 'victory' | 'defeat', hero: HeroSnapshot }
```

`App.battle(encounter, ambush, onVictory?)`: plays `battle_wipe`, `await ui.wipe.cover()` (the slash-wipe, below),
switches to the battle mode, `await runBattle(ctx, setup)`, then, with the screen still covered:

- **victory**: the returned hero is kept (its socketed Cores stay as they went in), `onVictory()` runs (the field takes
  the group or the boss away), the journey is saved, the field comes back and the wipe reveals it;
- **defeat**: the battle's own panel offers Try again (it replays the battle from its start inside `runBattle`) and
  Give up; only Give up resolves, and the app then goes back to the last save (`restoreLastSave`);
- either way the running totals add `battles`, `victories` and the result's `stats` (`turns`, `seconds`,
  `perfectParries`, `perfectStrikes`) when present.

So `runBattle`:

- is called with the screen covered (`ctx.ui.wipe.covered`); loads its arena (`await ctx.loadStage('arena_deck')`),
  places fighters (stage `formations`), `ctx.show(arena)`, then `await ctx.ui.wipe.reveal()`;
- draws by having a stage shown (the app's loop updates and draws it); per-frame work via `ctx.clock.every`;
- before resolving: `ctx.audio.sfx('battle_wipe'); await ctx.ui.wipe.cover()`, then cleans up (its DOM, actors,
  clock hooks, `stage.setDim(0)`), and resolves;
- plays itself when `ctx.autoplay` is true.

**Preloads behind the wipe.** Between `wipe.cover()` and `runBattle` the app loads the encounter's arena
(`ENCOUNTERS[id].arena`; the same promise `ctx.loadStage` later returns) and awaits every function in
`ctx.battlePreloads` with that stage and the setup, until all have settled or `BATTLE_PRELOAD_MS` (5 s) has passed,
whichever is first. Failures are swallowed (the battle loads its arena itself and reports what failed). The battle
screen adds what it wants ready before the reveal, for example
`ctx.battlePreloads.add((st, setup) => st.preloadVfx(['blaze', 'impact']))` (`preloadVfx(names, timeoutMs = 4000)`
hands the names to the effects library's `preload`; it never throws and never waits past its timeout). A stage already
waits (up to 4 s) for its ambient vapour's sheet when it loads.

The stub (proof shots 28-31 in art-src/shots/proof/) used the arena stage if its files existed (else it dimmed the
field to 0.55), stood the fighters at the formation, and showed a placeholder panel (encounter name, health bar,
Surge ring, Flow cells, "Win this battle"); it won on that button, on confirm, or after 0.9 s with autoplay. The real
battle now runs through the same call (shot 33: the roaming trooper starts `enc_1` on `arena_deck`).

## 3. The stage (src/render/stage.ts)

`Stage.load(id, renderer, { half?, tiles? })` reads `public/assets/stages/<id>/stage.json` (PIPELINE section 4) and
everything it names. Missing optional files are skipped (the `virtual:assets` manifest says what exists, so there are
no 404s). The painting is `paint.file`, or `paint.half` on low-memory devices (`deviceMemory <= 3` or a max texture
size under 4096) or with `?half`.

**The camera.** The runtime camera is the paint camera (`camera` in stage.json). The screen shows a *crop window* of
the painting; the 3D camera renders the matching sub-frustum with `camera.setViewOffset(paintW, paintH, crop...)`, so
a character at a world point lands on the same painted pixel at any crop, zoom or screen shape. `fullCam` is an
untouched copy for whole-picture maths.

- Field: `stage.follow(worldPos)` each frame. The crop width makes a 1.72 m figure `heroFrac` of the screen height at
  `views.ref` (`views.portrait`, `views.landscape`, and `views.desktop` on screens wider than about 1100 CSS px;
  defaults 0.15 / 0.24). **It leads her run**: while she runs the crop centre aims `leadX` of the view's width and
  `leadY` of its height ahead of her along her direction on screen (eased in with half-life `ease`, back to centred
  with `settle` when she stops), and the crop's own spring lag (`smooth` s) is fed forward, so the lead is not eaten.
  Whatever the spring does, she never leaves the middle `2 * box` of the view in either axis. All per screen shape in
  `FOLLOW_TUNING` (stage.ts): portrait and landscape lead 18%, desktop 15%; `box` 0.185 (inside the middle 40%).
  Measured while running on the reactor, worst distance from the centre: 0.185 (390x844, 375x812), 0.184 (844x390),
  0.156 (1440x900). Coming back from a fixed crop (a scene) the spring starts slow and the box starts wide, both
  closing in over a second, so there is no jump. The painting's edge still wins over the lead and the box.
- `setCrop(rect)`, `frame(boxes, {pad, minSize})` (fit world boxes, for battle framing), `shake(0..1)`, `snap()`.
- `project(p)` -> CSS px + depth + onScreen; `projectPaint(p)` -> paint px; `screenToPaint`, `rayAt(sx, sy)`,
  `pickGround(sx, sy)` (the walkmesh), `pickSurface(sx, sy)` (walk + catch + occ).

**Draw order** (one scene, render-order bands):

| Order | Pass |
| --- | --- |
| -1000 | the painting (full-screen, `paintAt()` with its life and looks) |
| -900 | depth pre-pass of `catch*` and `occ*` meshes |
| -800 | key-light shadows and contact shade on the catchers (multiplied into the painting, tinted `shadowTint`) |
| -700 | depth reset |
| -600 | `occ*` meshes, depth only (where the occlusion map covers, it wins and the mesh is skipped) |
| 0 | characters (`stage.actors`); each writes stencil 1 ("seen") where it is drawn |
| transparent | reflections of characters in wet floor (`reflect`), not on low-memory devices |
| 400 | **occlusion-map pass**: `occ.png` depth per pixel; the painting's own pixels are redrawn over any character behind them (fine railings, pipes) |
| 401 | the same test, no colour: where the map covers a character by more than half, stencil back to 0 |
| 450, 451 | overlays: painted cut-outs at their anchor's depth; then the same for the stencil |
| 500+ | **silhouettes** of hidden characters (nearest first), where their stencil is 0 |
| 590 | the occlusion map's **depth** (`stage.occFxDepth`), no colour, through alpha to coverage: what draws after it (the effects, the ambient vapour, the debug lines) is hidden behind painted occluders per sample, with the soft edge a character gets. Before and after: `art-src/shots/host/occlusion_vapour_before_after_844x390.png` |
| 600 | `stage.fx`: the effects (`stage.vfx`) and the ambient vapour; depth-tested, so wisps pass in front of and behind characters, occluder meshes and the occlusion map (590) by depth |
| 1000 | `stage.debug` |

Every pass that redraws painted pixels (painting, occlusion map, overlays) calls the same `paintAt(uv)`, so they match
exactly: the tiles, the water wobble, the glow pulse, the steam and both looks included.

**Silhouettes** (on every stage). Where the painting hides a character (an `occ*` mesh, the occlusion map or an
overlay), a see-through silhouette of it is drawn over the paint: a faint fill (about 20 %) with a thin brighter rim,
cool blue-white for Neri (`XRAY_HERO`), amber for everyone else (`XRAY_FOE`); props have none. The scene target has a
stencil buffer: characters mark the pixels where they are seen, the occlusion-map and overlay stencil passes unmark the
pixels they paint over, and each silhouette (a twin of every mesh with `makeXrayMaterial`, no depth test) draws only
on unmarked pixels of its own body, marking them as it goes, so its own arm never shows through its chest and two
silhouettes never stack. Its strength fades in and out over 0.15 s (`XRAY_FADE`, with a 0.12 s hold so a column's
edge does not flicker it) from a CPU test: at load the occluders are rendered once from the whole-painting camera
into a 512 px wide depth map (`buildOccluderMap`), and each frame 15 points over each body (five heights, three
across) are tested against it; at least half must be hidden (`XRAY_MIN_HIDDEN`), so a railing post or rail in front
of her does not bring it up and a condenser column or the pipe elbow does. `stage.hiddenAt(p)`, `bodyHidden(b)`,
`silhouette(b)`; `__game.hiddenSpots(step)` lists walkmesh spots where she would be hidden (reactor: the pipe elbow,
the five condenser columns, and a few smaller spots).

**Reflections** in wet floor are limited to the floor round the character's own feet: within about a body length of
the feet on screen (`uReflectSpot`), below them, fading downward, and only while the feet stand within 0.25 m of the
reflecting height (fading out by 0.8 m), so a wet patch on another level, or far behind her, can never show her.

**Painting life** (from the masks): water gets a slight wobble and faint streaks of glint; the reactor glow pulses
slowly along the glass; the painted steam **billows**:

- *The warp.* The pixels under the steam mask are carried by a slow flow: rising, with a sideways curl that changes
  across the plume (two noise octaves), in two layers half a period apart that cross-fade, so the carry never snaps
  back. Up to `STEAM_AMP` (2% of the picture's height) over a `STEAM_PERIOD` of 4.5 s, scaled by the mask (full from
  about 0.25). On top, the white-grey haze drifts upward and swells (a slow density variation).
- *No jelly.* A carried sample counts only as far as the **carry map** allows, both where it lands and where it comes
  from. The carry map is drawn once per stage at the mask's size (`CARRY_FRAG`, a small render target): it is 1 in
  steam, falls to 0 where the mask is a hole in the steam around it (under 45-80% of its local average, from the mask's
  mips: a railing or a rim the mask leaves out), and falls to 0 where the painting has sharp structure within a few
  pixels (the painting against a blurred copy of itself, the largest of nine taps), so rails, pool rims, hazard stripes
  and door edges under thin steam stay put while the steam round them moves. Measured on the strips below: outside
  the mask nothing changes (frame-to-frame change identical with and without the warp); inside it the change per
  second is 2.0x (reactor), 1.9x (arena_deck) and 1.4x (arena_core) that of the haze alone (strips shot with the
  ambient vapour off, so only the painting moves; the sheets in art-src/shots/steam/ have it on).
- *Dawn.* The warp calms to 40% and the haze thins as the dawn comes in; over the `pool` vapour emitters' plumes
  (stage.json `vapour`, projected into the painting at load: from a little under the pool to `POOL_PLUME_H` 3.2 m up,
  the pool's size plus 0.3 m to each side, soft-edged) both go to nothing, because the dawn painting has no plumes there.
- `?nowarp` turns the warp (and the swell) off, for comparison. With `?half` the same warp runs on the half painting.
- Strips (six frames a second apart, with the frame-to-frame change under each, x8):
  `art-src/shots/steam/steam_<stage>_warp_844x390.png` and `..._nowarp_...` for `reactor`, `arena_deck` and
  `arena_core`, and `steam_reactor_dawn_844x390.png` (the reactor's three without the wisps, the arenas' with them);
  `steam_reactor_vapour_844x390.png` and `steam_reactor_vapour_dawn_844x390.png` (the warp and the wisps together,
  night and dawn); close crops, warp above and `?nowarp` below, frames 1-5, wisps off:
  `steam_reactor_zoom_...`, `steam_arena_core_zoom_stripe_...` (the hazard stripe under the steam stays put) and
  `steam_arena_deck_zoom_plume_...` (the plume moves, the rail and its lamp do not).

**Detail tiles** (engine extension, in PIPELINE section 4). `paint.tiles: { scale: 2, cols: 3, rows: 3, pattern }`:
the painting at twice the size cut into tiles of at most 2048 px. The base painting is always loaded and drawn first;
the game never waits for tiles. When tiles exist and the device is not low-memory (and no `?half` / `?notiles`),
`PaintTiles` (src/render/tiles.ts):

- loads only while the screen magnifies the painting (buffer height / crop height >= 1.1);
- wants the tiles that touch the crop plus 30 % each side, releases tiles beyond 90 %, at most 6 on the GPU (six
  shader slots) and 2 downloading;
- decodes off the main thread (`createImageBitmap`), then streams the nearest decoded tile to the GPU 256 rows per
  frame (raw pixels into an sRGB texture with a full mip chain, through three's state cache; one whole-tile upload
  stalled a frame by 15-22 ms), builds the mipmaps after the last strip, frees the bitmap, and fades the tile in over
  0.15 s;
- `paintBase(uv)` in the shader samples the base, then each live tile over it, with `textureGrad` and analytic
  gradients (safe inside branches and after `discard`).

`?debug` shows the tiles on the minimap (faint blue = loading or streaming, green = on the GPU; the amber box is the
crop) and in the stats line;
`__game.tiles()` lists them.

**Light for characters.** At load the painting is shrunk to 192 px wide and blurred into a light map. Each frame the
field (and the battle) calls `actor.setLight(stage.sampleLight(p), stage.lampsNear(p), dt)`:

- `sampleLight(p)`: the ambient colour and brightness of the picture at her feet, and how much key light reaches
  there (`masks.key`, an engine extension: white = lit; without it the key is read from brightness);
- `lampsNear(p)`: the 4 strongest `lamps` there by smooth falloff (`lampFalloff`, 1 at the lamp, 0 at its radius),
  and the effects' transient lights (`stage.flash`) among them. A lamp is *warm* when its red is over 1.4x its blue.
  It allocates nothing: the picks are the stage's own and are good until the next call (use them at once, as
  `setLight` does).
- **Readability** (`setLight`): the picture's ambient and the lamp colours reach the albedo at half their saturation
  (`LIGHT_SATURATION` 0.5), so amber pools and blue glass tint a character without dyeing it; the ambient has a fill
  floor (`FILL_FLOOR` 0.3 luminance, slightly cool), so a character on the route is never darker than about a third
  of full brightness; and a thin cool rim (`RIM_COLOR`, `RIM_AMOUNT` 0.42 in materials.ts) comes from the side away
  from the key, which separates a dark figure from a dark background. The rim is taken round the character's upright
  axis (`uAxis`, its feet point, set in `Actor.update`) on the ground plane, as if the figure were a column, and kept
  to surfaces turned away from the eye (the smooth normal, not the normal map): so it traces the outline. A per-pixel
  fresnel on the folds of the cloth came out as a scatter of bright dots that, once the adaptive resolution stepped the
  pixel ratio down, made her read as see-through. Before and after:
  `art-src/shots/flow/lighting_before_after_375x812.png` (spawn, coolant deck, alcove, behind a column, both arenas,
  the Warden at `boss_stand`). Neri's rim and outline at the lever, the gate, `sign_1` and the stairs by the gate,
  before and after the outline rim, at pixel ratios 2 and 1.5: `art-src/shots/flow/neri_ghosting_before_after_390x844.png`.
- **Figures and set dressing** (`Actor.setFigure`): the readability treatment (half saturation, fill floor, cool rim)
  is for figures: Neri, the foes, and whatever one of them holds (`attach` passes it on, so the glaive in her hand is
  lit like her). Props on their own (`prop` in models.json: the crates, closed and open) take the picture's ambient and
  lamps at full colour, with no floor and no cool rim, so a crate in the amber alcove is amber like the painted
  lockers round it. Before and after: `art-src/shots/flow/crates_before_after_390x844.png`.
- **The light knee** (`setLight`): the direct light at the chest (key times key amount plus every lamp, by luminance)
  is compressed past `LIGHT_KNEE` = 1.6 with slope `LIGHT_SLOPE` = 0.15, scaling key and lamps together
  (`actor.lightScale`). One lamp and a little key (Neri at `spawn_start`, about 1.75) pass nearly unchanged; the full
  key plus three lamps at the reactor's core door (about 3.2) had turned the near-black Warden pale grey.
  The knee is for standing light. The effects' flashes (`stage.flash`, marked `transient` in `lampsNear`) are summed
  apart and compressed on their own past `FLASH_KNEE` = 3 with slope `FLASH_SLOPE` = 0.35 (`actor.flashScale`), at
  full colour (no readability desaturation); they never scale the key and lamps down. Before, Blaze's detonation
  beside a Trooper pushed its scale to 0.38 (the blast made it darker); now the standing light stays at 1 and the
  blast side lights up warm for the flash's life. Before and after (with the effects drawn, then hidden):
  `art-src/shots/host/flash_blaze_trooper_before_after_844x390.png` and
  `art-src/shots/host/flash_overload_neri_before_after_844x390.png` (vfx-dev.html, manual clock).

`wetAt(p)` reads the water mask; `stepAt(p)` gives the footstep sound (`step_wet` in water, else `step` from
stage.json, default `step_metal`).

**The looks.**

- `stage.setDim(v, halfLife)`: a power dip. The picture drains and cools; the reactor glow holds on longest. Smoothed
  toward the target. For the Overload in battle.
- `stage.setDawn(v)`: the ending, 0 = night .. 1 = dawn, applied as given (tween it: the lever does
  `tween(clock, 8, (t) => stage.setDawn(t))`).
  - **With a dawn painting** (`paint.dawn` / `paint.dawnHalf`, PIPELINE section 4): `stage.loadDawn()` loads it once
    (the field calls it when the Warden is down, before the ending, and before showing a finished journey; it uploads
    the texture there, so the fade does not hitch). `paintAt()` cross-fades the night painting and its tiles to it, so
    the painting pass, the occlusion-map pass and the overlays all draw the same blended pixels. The glow pulse fades
    with the night painting, the steam thins, the tiles stop loading once the dawn is full. The post eases to a clean
    daylight grade (`uDawnPainted`: no toe, neutral split-tone, bloom down 85%, vignette down 60%). Characters: the
    ambient comes from the dawn painting's light map, where its sun reaches from its brightness (`DAWN_KEY_RANGE`,
    crisper than the night's); the amber floodlights and blue-white lamps go out; the key becomes the warm low sun
    (`DAWN_SUN` times `sunIntensity * 1.6`) and its direction turns from `sunDir` to `light.dawnSun` (so the shadow
    camera and the cast shadows turn with it); the catchers weaken a cast shadow where the dawn painting is already in
    shade (`uDawnKey`). On the reactor the sun comes from the upper left (`dawnSun` [-0.76, 0.41, -0.51]): Neri's lit
    side is her screen-left and her shadow falls to the right, as the painted railings' do.
  - **Without one** (`_dev`): the night painting is lifted into a warm morning: exposure up about 2x, a soft blue sky
    fill in the shade (more toward the top), gold light, the colour kept rich; the glass goes dull steel, blue-white
    lamps go out and amber ones fall to under half, the ambient gains a warm sky; the post adds a gentle gold/blue
    split-tone, less bloom and vignette.

**Effects** (`stage.vfx`, `stage.vfxHost`; the library is `src/vfx/`, PIPELINE section 10).

- Each stage owns one `Vfx` (`stage.vfx`), made when the stage loads with the stage's effects group, its camera,
  `stage.vfxHost` and the renderer, and runs the stage's ambient vapour (`vapour` in stage.json: an emitter per entry).
  The library is found with `import.meta.glob` (`src/vfx/index.ts` or `vfx.ts`), so the engine would build without
  it (then `stage.vfx` stays null and everything below except the wisps still works). The stage waits up to 4 s for
  the wisps' sheet (`preload(['vapour'])`); a sheet that fails to load only leaves the wisps waiting, never the stage.
  The battle screen can preload its recipes behind the slash-wipe: `ctx.battlePreloads.add((arena, setup) =>
  arena.preloadVfx([...]))` (section 2).
- **The clock.** `stage.vfxTick(dt)` advances the effects and the flashes. By default the stage calls it from its own
  `update` with the frame's time (`vfxClock = 'stage'`); a battle that wants a hit-stop to freeze the effects and their
  light together sets `stage.vfxClock = 'external'` and calls `stage.vfxTick(battleDt)` itself (and sets it back when
  it ends). A hidden tab runs no frames, so the vapour and every effect pause with it.
- **At dawn** `setDawn(v)` stops the `pool` emitters (level 1 - v) and thins `vent` and `drift` to half
  (`VAPOUR_DAWN_THIN`); the painted steam over the pools goes still with them (above).
- **The host** (`stage.vfxHost`, the `VfxHost` of src/vfx/host.ts):
  - `flash(p, colour, strength, radius, seconds)` (`stage.flash`): one of four slots (`Flashes`, src/render/flashes.ts;
    a fifth replaces the weakest, or is dropped if weaker than all), a 30 ms attack and a (1 - t)^2 decay. It lights
    the characters through their lamp slots (`lampsNear`, as `transient` lights past their own knee: section 3,
    "The light knee"), puts a soft pool of its light on the painting (projected
    at the light, its radius across the view; it multiplies what is painted there and lifts the black a little;
    `FLASH_FULL` = 9 lights it fully, Blaze's detonation), and a long streak in wet floor through its mirror image
    under the reflecting height (`reflect.y`, else the floor under it). Every paint pass draws them, so the occlusion
    map and overlays match. Nothing is done while none is alive (the shader loop is skipped).
  - `kick(strength, at?)` (`stage.kick`): a shake of `0.85 x strength` trauma and, with `at`, a 0.22 s punch-in of up to
    3.5% toward that point (a quarter under prefers-reduced-motion).
  - `groundAt(x, z, yHint)` (`stage.groundAt`): a downward ray from 1.5 m above `yHint` on the walkmesh, else the
    catchers; null where there is neither.
  - `light(p, out)` (`stage.lightFor`): `sampleLight(p).ambient` and up to four `lampsNear` (flashes included), into
    `out` without allocating once its lamp entries exist.
  - `haze`: the renderer's heat-haze pass; `sceneDepth()`: the characters' depth at half size (below, section 9);
    `viewport()`: the scene target's size and the pixel ratio in use.

**Engine extensions to stage.json** (all optional): `masks.key`, `paint.tiles`, `paint.dawn`, `paint.dawnHalf`,
`light.dawnSun`, `views.desktop`,
`caustics {strength, scale, speed, color}` (moving caustic light on floors and characters; off unless given), `step`
(dry footstep sound).

## 4. Characters (src/render/actor.ts)

`ModelLibrary` (`ctx.models`): `preload(ids)`, `spawn(id) -> Actor`, `def(id)`, `has(id)`. `src/data/models.json`
(PIPELINE section 5) holds each model's `file, height, radius, clips, marks, attach`; engine fields: `procedural`
(no skeleton: the engine animates it), `prop`, `color` and `label` (the stand-in), `outline` (thin dark outline, off
unless true), `hover` (metres the body floats above its feet point, with a slow bob; its shadow and contact shade stay
on the floor: the drone).

When a GLB is missing the actor is a **labelled capsule stand-in** of the right height and radius (a box for squat
props such as the crate), with an amber nose showing where it faces, and procedural versions of every clip (idle, walk, run, attacks, hit, ko, open...). Labels
are drawn text with an outline and a soft shadow (no plate), only for characters, not props.

`Actor`: `play(name, {loop, fade, speed}) -> Promise` (resolves at the end; missing clips fall back per PIPELINE
section 5), `waitMark(name)` (resolves when the blow lands, from `marks`), `stop()`, `flash(s)`, `setTint(color, a)`,
`setDissolve(0..1)`, `setOutline(px)`, `attach(slot, child)` / `detach(slot)` (the glaive in Neri's hand),
`bone(name)`, `yaw`, `position`, `setLight(...)`, `update(dt)`, `dispose()`.

Whether a file clip loops: `opts.loop` when given, else whether its game name is in the model entry's `loops`
(models.json), or in `DEFAULT_LOOPS` (`idle walk run guard dormant victory`) when the entry has none; a clip shown
through a fallback loops when its game name is in `DEFAULT_LOOPS` and the clip it fell back to loops for the model
(`run` as `walk` loops, `wake` as `idle` plays once). A one-shot settles
back into idle when it ends (not `ko` or `open`); a looping clip runs until something else plays, and playing it
again while it runs only changes its speed. Procedural stand-ins have their own setting. A skeleton model with only
some clips in its file (the Drone: `shoot`) plays those on the skeleton and the rest as stand-in motion on the body;
the mixer gives the bones back their rest pose when a file clip has faded out, and `hover` lifts and bobs the body
throughout. Checked with the Trooper (`aim`, a 3 s clip, still playing after 8 s; `shoot` back to idle) and the
Drone (procedural idle with the bob, file `shoot` moving its gun bones, then idle again with every bone at rest).

**Shading** (src/render/materials.ts): physically based (base colour, roughness, metalness from the GLB). The key light
(direction and colour from stage.json, scaled by how much key reaches her feet, with a soft shadow from
`stage.light`), up to 4 lamps with smooth falloff, ambient from the picture under her (sky/ground split, with the fill
floor), a rim in the colour of the light behind, the cool outline rim from the side away from the key (both rims from
the smooth normal), then flash, tint and dissolve. Shadows: one directional shadow map hugging the characters (1024 on low-memory, else 2048)
plus contact shade under the feet, both multiplied into the painting on the `catch*` meshes.

## 5. The field (src/field/)

- **NavMesh** (`navmesh.ts`): built from the `walk*` triangles (welded to the millimetre; zero-area slivers that
  tessellation leaves at collinear outline points are flipped into their neighbour so the pieces stay joined, which
  had cut the stair and the ramp off from the terraces). `locate`, `closest(p, r)`, `raycast(ray)`,
  `heightAt`, `move(tri, pos, dx, dz)` (slides along boundary edges, never leaves the mesh), `findPath(a, b)` (A* over
  triangles, then a funnel pass for the straight-line path).
- **HeroController** (`hero.ts`): runs at 4.2 m/s (the walk clip plays below 2.5 m/s, a light push on the stick). Stick or keys move her relative to the
  screen; a tap on the ground paths her there (`moveTo(target, onArrive, face)`). Turns smoothly, detects being stuck,
  picks walk/run clips, and plays footsteps from `stage.stepAt`. Funnel corners lie on a wall's end, so she takes the
  next leg once within 0.6 m of a corner if a dry-run `nav.move` toward the next point (2.5 m of it) is not turned by an
  edge; otherwise she reaches the corner (0.1 m). If she is stuck for 0.4 s she paths again from where she stands (twice
  at most) before giving up, so `onArrive` is not lost to a snag.
  `HeroController.blockers` are circles she slides around (the crates, the kneeling Warden). `update(dt, axis,
  enabled, follow)`: a scene can walk her along a path (`follow`) while the stick and taps are off.
- **Roamer** (`roamer.ts`): one visible foe per group. Walks its beat (`patrol`, a short `wait` at each end), and when
  it notices her (same floor, within `see`, in front of it or closer than 1.6 m) it `chase`s, re-pathing every
  0.35 s, until it touches her (a battle) or she gets beyond its leash (`return` to its beat). Speeds by kind
  (`ROAM`): trooper walk 1.4 / chase 2.8 m/s, sees 4.5 m; drone 1.7 / 3.2, 4.8 m; crawler 1.1 / 2.4, 4.0 m. The
  ambush comes from facing: she touched it from behind = `hero`, it caught her from behind = `foes`.
- **Threats off-screen** (`field.updateThreats`): while a foe group is chasing her (it has noticed her and not given
  up) and its middle is off the view, a small amber chevron (`.threat`, no text, `aria-hidden`) sits on the edge of
  the safe area, `THREAT_INSET` (26 px) inside it, where the line from the middle of the view to the foe leaves it,
  pointing at the foe, with a slow nudge (none with reduced motion). It fades out when the foe comes into view, gives
  up, or the field is not hers to move in (a scene, a menu). `state().field.threats` lists the groups shown. Shots:
  `43_threat_chevron_*.png` (on a desktop screen the foe stays in view while it chases, so none shows there).
- **FieldMode** (`field.ts`): loads the stage, the navmesh, Neri with the glaive attached, places her at the saved
  position or `spawn_start`, follows her with the crop camera. Everything it changes is in `app.run`.
  - **Taps**: a tap on a usable's marker walks her there and uses it; a tap on the ground walks there (the nearest
    walkable point if the tap hit a wall or a step face). A small amber ring marks the target.
  - **Usables** come from point names. Each has a DOM marker (amber chevron and an outlined sentence-case label,
    `data-id` = the point) that shows when she is within 9 m, free, and it can be used. Near a screen edge the label
    slides in to stay 10 px inside the safe area (the chevron stays on the thing). Confirm uses the nearest one
    within 1.4 m.
    - `sign_N`: the company notice in the text box (`NOTICES`), sound `sign_read`.
    - `cache_N`: a supply crate (model `crate`, a blocker). It plays `open` (or swaps in `crate_open`), sounds
      `cache_open` then `core_get` (and `item_get` for the Tonic). `CRATES`: cache_1 the Wind Core, cache_2 the Mend
      Core, cache_3 the Frost Core, each with one Tonic up to the carry limit. A new Core goes into a free socket;
      the card (a centred dialog, `kind: 'card'`) shows the Core's art, its Art's name, cost and line from
      CORES/ARTS, the Tonic, and, when she owns more Cores than sockets, that the menu lets her choose three. Opened
      crates are in `run.opened` and come back open. The crystal in the crate's cradle (node `crate_crystal` of
      crate.glb and crate_open.glb) is hidden as she takes its Core, and stays hidden in opened crates on load.
    - `font`: the first-aid station. Full health for her level, saves, toast "Patched up. Progress saved.", sound
      `aid_heal`. (Ailments do not outlast a battle, so there are none to clear on the field.)
    - `lever`: usable once the Warden is beaten. The ending (below).
  - **Foe groups** (`GROUPS`): `patrol_1..4` start at `enc_1..4` and walk those paths; each is drawn as the lead of
    its encounter (`ENCOUNTERS[enc].foes[0]`: Trooper, Drone, Crawler, Crawler). Touching one starts its encounter;
    after a win it is in `run.beaten` and never comes back. A grace time after a load, a battle or a scene stops a
    group catching her at once.
  - **A battle's prize** (`ENCOUNTERS[id].reward.core`, PIPELINE section 9; read through `rewardCore(id)`): on a
    victory, if she does not own that Core yet, it is added to `run.owned` (into a free socket if there is one) and
    to `run.cardsDue`, and saved with the victory. Back on the field, once the slash-wipe has cleared and nothing else
    is on screen (`showDueCards`, started by the victory and again from `enter()` after a load), the scene `reward` shows the same card a crate does
    (sound `core_get`, the Core's art or a disc in its element's colour, its Art's line, "It is in a free socket of
    the glaive." or the more-Cores-than-sockets note) without the Tonic line; closing it takes the Core off
    `cardsDue` and saves. A reload between the victory and the card still shows it; nothing shows twice; a defeat
    (Try again, Give up) gives nothing. The optional `enc_4` gives the Volt Core this way.
  - **The boss**: the `warden` stands at `boss_stand` playing `dormant` (a blocker). Zone `gate` (or, on a stage
    without one, a 3.2 m circle round `boss_stand`) asks once per visit: "Go on" walks her up, the HUD goes, the view
    eases to a fixed crop round the two of them (`frameWith`: both head to feet, at least the follow width, so a tall
    screen does not cut the Warden off), the Warden plays `wake` with `boss_wake` and a shake, then the `boss`
    encounter; "Not yet" walks her a step back out. After the
    win the Warden is gone and the lever's marker shows.
  - **Zones** (`zones` in stage.json) emit `zone {id, inside}` events (and a toast with `?debug`).
  - **Scenes** (`field.scene`): `opening`, `gate`, `wake`, `battle`, `ending`, `crate`, `reward`, `notice`, `aid`. While one
    plays she is not free (no stick, taps or confirm), the HUD may hide, and the foes do not start battles.
    - The opening (new game only): the crop widens to 2.1x the follow width over her, three story lines one at a time
      (`OPENING` in src/ui/screens.ts; tap, Enter or Space; a line cannot be skipped in its first 350 ms), then the
      crop comes down to her and the journey is saved.
    - The ending: she plays `cast` at the lever, `core_shutdown`, the field music and `amb_field` fade, dawn comes
      up over 8 s (`stage.setDawn`), the journey is marked finished and saved, the line "For the first time in years,
      morning reaches the Lows.", the results card (time played, level, Cores found of `CORE_IDS.length`, perfect
      parries, battles fought; "Back to title"). The framing (`Field.endingFrame`, every frame, by the screen's shape: `stage.data.views.ending`,
      PIPELINE section 4): a wide screen pulls back to the whole painting width as the dawn comes up; a tall one
      (width / height under `tallBelow`, default 1) holds on her through the dawn, then eases over `pan` seconds
      (default 6) to the painting's full height flush to its left edge, and the closing line waits for the move and
      sits high, over the sky (`html.ending-tall .story-closing`). Turning the phone mid-ending re-frames it; the
      springs ease across.
  - **A finished journey**: Continue starts it at its saved place at dawn (`setDawn(1)`), title music, no foes, no
    Warden, the lever spent; crates and notices still work.
  - **The HUD** (`src/ui/fieldhud.ts`), top corners inside the safe area: a chip with the level and a health bar
    (tap: the menu at Status), and the menu button (three bars, `aria-label` "Menu"; also M, pad Start/Select,
    Escape). Nothing else.
- **The menu** (`src/ui/menu.ts`, a modal; the field is paused under it). Tabs Cores, Status, Settings (1/2/3,
  left/right between tabs, up/down between controls, Enter presses, Escape or a tap outside the panel closes). The
  panel is one fixed frame (full height up to 760 px on a tall screen, up to 660 px on a wide one, which holds five
  Cores in two columns without a scroll at 1280x720 and up) so the tabs stay put when a shorter tab opens; the body
  scrolls.
  - Cores: the sockets (`HERO.sockets`), then every Core found as a card (its art, `ui/core_<id>.webp`, or a disc
    with its initial in its element's colour from `ELEMENTS` until the file exists; name, Art, cost in Flow, the Art's
    line, in or out). One column on a tall screen, two on a wide one; the body scrolls, so five Cores fit at 375x812.
    The line above counts from the data ("She has 5 Cores and the glaive has 3 sockets..."). A tap puts a Core in or
    takes it out; one more than the sockets hold is refused with a note ("All three sockets are full. Take a Core out
    first.", the count from `HERO.sockets`). Sockets stay in CORE_IDS order. Every change saves.
  - Status: portrait (or an initial), level, health bar, experience and how much to the next level, strength, speed,
    Tonics, Cores found.
  - Settings: music and sound volume (sliders: drag, tap, or left/right), timing assist (a switch with the rules'
    note), "Back to title" (saves first).

**Save** (`src/core/save.ts`, localStorage key `ashgate`, version 2; version 1 saves migrate): settings (volumes,
timing assist) and the journey, `GameSave`:

```ts
{ stage, pos: V3 | null, yaw, hero: HeroSnapshot, owned: CoreId[], cardsDue: CoreId[], opened: string[], beaten: string[],
  finished: boolean, totals: { battles, victories, perfectParries, perfectStrikes, turns, battleSeconds },
  playSeconds, flags }
```

`beaten` holds group ids (`patrol_N`) and `boss`; `opened` holds crate point names; `hero.cores` are the sockets,
`owned` every Core found, `cardsDue` the Cores won in battle whose card has not been seen yet (older saves load with
it empty: `normalizeGame` fills in missing fields, so this did not need a version step). `loadGame()` returns a copy and `setGame()` stores one, so the journey in play is never the
saved object. Volumes also live under `ashgate-volume`.

## 6. Input (src/input/input.ts)

One `Input` for touch, mouse, keys and gamepads.

- **Taps**: a short press without much travel -> `input.consumeTap()` (CSS px) and the `tap` event.
- **Stick**: on touch, a press-and-drag anywhere on the field becomes a floating stick (radius 54 px, drawn with an
  amber knob); keys (WASD, arrows) and the gamepad's left stick feed the same `input.axis` (`axisSource` says which).
- **Actions**: `confirm` (Enter, Space, pad A), `back` (Escape, Backspace, pad B), `menu` (M, pad Start/Select),
  `up/down/left/right` (arrows, WASD, d-pad), `num1..num9`. `pressed(a)` is this frame, `held(a)` is down. Enter,
  Space and the arrows never reach a focused button natively (default prevented): the screen on top clicks its focused
  control itself, so a key never presses twice.
- Every action goes to the top modal first (section 1); `input.consume(a)` takes it away from the field.
- `input.fire(a)` and `input.injectTap(x, y)` are for tests and on-screen buttons. The first real gesture emits
  `gesture` (the audio unlock).
- The overlay blocks the context menu (long press), `gesturestart` (pinch) and `dblclick` (double-tap zoom).

## 7. Audio (src/audio/audio.ts)

Reads `src/data/sounds.json` (the audio artist's file; PIPELINE section 6). Nothing plays until the first gesture
(`unlock`). `sfx(name, {gain, pan, rate})` (round-robin variants, pitch scatter, a minimum gap, at most 24 voices),
`loop(name)` / `stopLoop(name)` (an sfx or music entry played as a seamless crossfaded loop: `amb_field`),
`music(name | null, fade)` (crossfade), `setVolumes({master, music, sfx})`, `has(name)`. Missing files are silent,
never errors. `?mute` starts muted.

**Loops and the music files.** Each pass of a loop starts a cross-fade (3 s for music, 2 s for `amb_field`) before
the previous one ends; the files are built for exactly that (each ends with a faded copy of its own opening), so do
not change those lengths. The musical period is the decoded file's length less the cross-fade; nothing assumes a
length.

**Music resumes.** `music(name)` is always a cross-fade over `fade` seconds: the piece playing goes on until the new
one is decoded (no gap, no cut under the slash-wipe), then fades out while the new one fades in. Each looping piece
remembers where it was when it faded out (its playhead, modulo the period) and comes back in 0.75 s before that
(field, battle, field: the field picks up where it was). `FROM_TOP` pieces start from the top instead: the title
always, `battle` and `boss` unless they faded out less than `RETRIGGER_GAP` (5 s) ago, so the same battle piece
asked for twice in a few seconds is picked up, not restarted. A piece asked for again while it is still fading out
comes back in step with itself. The victory flourish (`loop: false`) plays once from its start. Two decoded looping
pieces stay in memory (the one playing and the one to go back to); the others are let go. Music and effects have
separate buses and Settings sliders; the default music volume is 0.6 against 0.9 for effects (Settings keeps the
player's own). `__game.music()` gives the piece, its playhead and the left-off marks; `__game.playMusic(name)` asks
for one.

## 8. Interface kit (src/ui/)

Rules (PIPELINE section 7): no all-caps anywhere, sentence case, WCAG 2.2 AA. Text over the picture gets its contrast
from an outline and a soft shadow (`.on-picture`, `--outline`), never from a solid block.

**theme.css variables**: `--glass-fill` (near-black blue-grey glass), `--void`, `--edge` / `--edge-hi`, `--rule`
(the hairline amber rule), `--amber` / `--amber-hi` / `--amber-dim` / `--amber-glow` (the active thing), `--flow*`
(blue-white), `--hp*` (warm white-amber), `--surge*` (orange), `--danger`, `--ink` / `--ink-dim` / `--ink-faint`,
`--outline` (the text outline + soft shadow), `--fs-*` sizes, `--radius`, `--gap`, `--touch` (smallest touch
target), `--font-display` (Krona One: wide, industrial, a little Art Deco), `--font-body` (IBM Plex Sans Condensed;
numbers use tabular figures), safe-area insets `--safe-t/r/b/l`. `<html>` carries `is-portrait` / `is-landscape` /
`is-touch`.

**Building blocks**: `h('div.class', props?, ...children)` (src/ui/el.ts); `button(label, onClick, {kind})`,
`panel(title, ...kids)` (glass with an amber hairline on top), `healthBar({label})` -> `{el, set(v, max)}`,
`flowCells(5)` -> `{el, set(n)}`, `surgeRing()` -> `{el, set(0..1)}` (`ready` at 1), `Toasts`, `TextBox`
(`say(text, {speaker})` types out, confirm or tap advances), `Fader`.

Also: `Dialog` through `ui.ask({kind, place: 'bottom' | 'center', speaker, title, art, artInitial, body, options,
cancel, tapIndex}) -> Promise<index>` (options are strings or `{label, primary, quiet}`; picks are ignored for 220 ms
after it opens; arrows move focus, Enter presses the focused button or the primary, Escape is `cancel`),
`slider(label, value, onInput, {step, onCommit})` (role slider: drag, tap, arrows), `toggle(label, on, onChange,
note)` (role switch), `focusables(root)` / `moveFocus(list, d)`. Screens: `storyLines(ui, lines, {kind, onLine})`
(lines straight on the picture, one at a time) and `resultsCard(ui, {seconds, level, totals})` (src/ui/screens.ts);
the menu (src/ui/menu.ts) and the field HUD (src/ui/fieldhud.ts) are in section 5. Their styles are in
`src/ui/game.css`; every screen keeps inside the safe-area insets, and in landscape the crate card and the menu turn
into two columns.

**`ctx.ui` layers**: `world` (markers pinned to world points; its own stacking context, so a marker never rises over a
screen), `hud` (inside the safe area), `screen` (full-screen panels), `layer` (dialogs, story lines, the menu, the
results), toasts, the text box, the fader and the wipe. `ui.say(...)`, `ui.ask(...)`, `ui.toast(...)`, the modal stack
(`open`, `close`, `top`, `modals`), `ui.busy` (anything open: the field pauses).

**The slash-wipe** (`ui.wipe`, src/ui/wipe.ts): `cover(ms = 760)` snapshots the frame on screen
(`renderer.capture()`), a bright diagonal cut crosses it, a flash, then the two halves slide apart over the dark; at
the end the screen is dark and `covered` is true. `reveal(ms = 520)` fades the dark away from the new picture.
`prefers-reduced-motion`: a plain fade. `timeScale` follows `__game.timeScale`.

## 9. Renderer and post (src/render/renderer.ts, post.ts)

WebGL 2, no tone mapping (the painting is final colour), one 4x MSAA scene target (2x on low-memory) and one post
pass. The pixel ratio is capped at 2, drops by quarters when frames average over 21 ms for a second, and climbs back
after 6 s under 12.5 ms. `renderer.lowMemory`, `touch`, `portrait`, `onResize(fn)`, `capture()`.

**Post** (the night grade): a lifted toe (blacks never crush), light contrast, split-tone (warm lights, teal-black
shade), bloom from the bright parts (floods, glow), fine grain, vignette; `uFade` for fades under the DOM. Dim and dawn
both reach it.

**Heat haze** (`renderer.haze`, the effects library's `HazeTarget` from src/vfx/hazepass.ts): after the scene, the
effects' haze shapes are drawn with the scene camera into a half-size RGBA8 offset target cleared to (0.5, 0.5), and
the post pass reads the scene through it (`patchPostMaterial`: the one `texture(tScene, vUv)` read becomes
`texture(tScene, hazeUv(vUv))`; bloom keeps the straight uv). It costs nothing while no shape is alive (nothing drawn,
`uHazeOn` 0). Off with `?half`, on low-memory phones, and while the adaptive pixel ratio is stepped down below 1.5
on a 2x screen (`hazeAllowed`, set each frame). `__game.hazeTest(where)` puts a test ripple in it.

**Scene depth for soft particles** (`renderer.sceneDepth()`, the library's `DepthPrepass`): the stage's characters
drawn depth-only at half size before the scene. Only while the effects have asked for it in the last second (so it
is free otherwise); the app passes `stage.actors` to `renderer.render`.

## 10. Testing: URL switches, `window.__game`, the overlay

URL switches (`src/core/params.ts`): `?debug`, `?nointro`, `?stage=<id>`, `?battle=<encounter id>`, `?seed=<n>`,
`?mute`; engine: `?half` (half-size painting, no heat haze), `?notiles` (no detail tiles), `?nowarp` (the painted steam
only hazes, it is not carried: for comparison).

On the dev server only, `window.__stage` is the stage loaded last (the game's, or a dev page's such as vfx-dev.html),
for tools that need what the plain-JSON handle does not give (an actor's light factors, `occFxDepth.visible`).

`window.__game` (src/debug/handle.ts), all plain JSON:

| Call | Does |
| --- | --- |
| `ready` | true once the title or field is up |
| `state()` | mode, stage, field (hero position/tri/path/clip, roamer, zones, usables), battle, dawn, dim, crop, tiles, fps, pixel ratio, hero snapshot, wipe |
| `teleport(name \| [x,y,z], yaw?)` | put Neri on a point (snapped to the walkmesh); the crop jumps |
| `startBattle(id)` | start a battle from the field |
| `autoplay(on)`, `timeScale(n)` | battles play themselves; game speed (wipe too) |
| `pixelRatio(n \| null)` | hold the render pixel ratio (a slow device's adaptive step-down, at will); null: adaptive again |
| `point(name)`, `points()`, `project(where, lift?)` | stage points; a point on screen (CSS px) |
| `moveTo(where)`, `tap(x, y)`, `use(name)` | walk somewhere; a tap through input; use a usable |
| `wait(s)` | game seconds |
| `setDawn(v, painted?)`, `setDim(v)` | the looks, instantly (`setDawn` loads the stage's dawn painting first unless `painted` is false; resolves true when there is one) |
| `music()`, `playMusic(name, fade?)` | the piece playing, its playhead and the left-off marks; ask for a piece as the game does |
| `tiles()` | the detail tiles and their states |
| `ui(on)`, `wires(on)`, `roamer(on)` | hide the interface; hide the debug wireframes; hide and stop the foe groups |
| `begin()`, `continueGame()` | New game (no question asked; the opening plays), Continue, from the title |
| `engage(id)` | put her a step in front of a group's lead (`patrol_N` or `enc_N`), facing it: it catches her at once |
| `menu(tab \| false)` | open the menu at `cores`, `status` or `settings`, or close it |
| `run()`, `wipeSave()` | the journey as JSON; forget the save and settings |
| `setHp(n)` | her health on the field (the defeat test) |
| `setTonics(n)` | how many Tonics she carries (with none, the autoplay cannot drink its way out of a defeat test) |
| `light(where)` | the light a character gets there: picture ambient, key, wetness, lamps |
| `hiddenSpots(step)` | walkmesh spots where the painting would hide her (the silhouette shows) |
| `view([x, y, w, h] \| null)` | on the field, hold the view still on a rect of the painting (paint px); null: follow her again |
| `flash(where, {lift, color, strength, radius, seconds}?)`, `kick(n, where?)` | the effects host's transient light and camera kick |
| `vfx()` | the stage's effects: running, the library's counters, flashes alive, haze allowed, vapour emitters |
| `hazeTest(where \| null, size?)` | a test ripple in the heat-haze pass (proves the pass end to end without an effect) |
| `vapour(level)` | every kind of ambient vapour to `level` (0..1, 1 = as the stage has it) at once |
| `frameCost(n?, seconds?)` | frame costs: the rAF interval over `seconds` (mean, 95th percentile, worst), the frame loop's own main-thread work (`app.frameWork`: smoothed, recent worst) and the stage drawn `n` times waiting for the GPU (mean, worst), all ms |

`state()` also has `modals` (the stack's kinds), `title` (the title's choices), `run` (opened, beaten, owned, cardsDue, savedOwned (the saved file's), sockets,
level, xp, hp, Tonics, finished, totals, play seconds), `saved`, `wakeLock`, and in `field`: `scene`, `openingLine`,
`menu`, `busy`, each group's state and silhouette, the boss, the usables (done, usable, marker shown) and the hero's
silhouette and `look` (visible, dissolve, flash, tint, silhouette amount, how many copies of her are on the stage and
which characters are shown).

**`?debug`** draws on the picture: the walkmesh (green), occluders (magenta), catchers (faint cyan), paths (amber),
zones (rings), each lamp (a cross and its reach on the floor) and point names; a stats block (fps, ms, buffer size and
pixel ratio, crop and magnification, tiles, hero position and triangle, dawn and dim) and a minimap of the painting with
the crop and the tiles.

## 11. The screenshot rig (tools/shot.mjs)

Playwright with its own Chromium (inside node_modules: `npm run shot:install` once), on the real GPU, refuses software
rendering, and exits 1 on any console error or failed request.

```
node tools/shot.mjs --url "http://127.0.0.1:5181/?stage=_dev&nointro&debug" --size 390x844,844x390,1440x900 \
  --eval "__game.teleport('col_behind'); 1" --wait 1400 --shot art-src/shots/x.png
```

For long runs start the dev server with `ASHGATE_STILL=1 npx vite --port <yours>`: no hot reload, and no reload when
someone adds a file under public/assets (otherwise a reload mid-run silently resets the page to its starting state).

Steps run in order: `--wait MS`, `--eval JS` (awaited, result printed), `--click X,Y`, `--click-eval JS`
(returns `[x, y]`), `--drag`, `--key`, `--hold`, `--shot FILE`, `--script FILE`. Options: `--size` (several = one run
each, files get `_WxH`), `--dpr` (default 2), `--touch` (a phone: touch events, mobile viewport), `--ready JS|none`,
`--quiet`, `--allow-errors`, `--headed`, `--timeout MS`, `--outdir DIR` (where a script's shots go).

**`--script FILE`**: an ES module whose default export is `async (api) => {}`, for whole runs. `api.shot(name)`
saves `<outdir>/<name>_<W>x<H>.png`; `api.game(js)` evaluates in the page and returns JSON; `api.until(js, ms)` waits
for a truthy value; `api.tap(x, y)` (a touch on `--touch` runs, else a click), `api.click(selector)`,
`api.role(role, name)` / `api.button(name)` (by accessible name, the way a player finds a control; these scroll the
control into view first, then tap its middle), `api.press(key)`,
`api.wait(ms)`, `api.resize(w, h)` (a phone rotating), `api.reload()`, `api.log(...)`; `api.page` and `api.ctx` are
Playwright's. A failed step stops the run (exit 2); console errors still fail it (exit 1).

**The flow (tools/flow.mjs)** plays the whole game through the player's controls on any stage with the journey's
points: title, new game, the opening, a mid-run shot (`05b_running`, with a check that she stays in the middle 40% of
the view while running), notices, every foe group (autoplay), crates, first aid, the menu tabs, Settings, a reload
and Continue, group 4 and its prize (the Volt Core's card after the wipe, `22a_reward_volt`; the Core in the run and
the save; the menu with five Cores, counted from the data and none clipped, `22b`/`22c`; a reload and Continue that
does not show the card again), the Cores for the Warden chosen in the menu (Wind, Mend and Volt; Wind, Frost and Mend
when group 4 is skipped: the balance report's best trios for the autoplay's sensible bot, which wins only about half
its fights with the Fire, Wind and Frost the crates leave socketed), the Warden, the lever, the dawn, the closing line,
the results, the finished title.
`FLOW_PARTS` (env) picks `main` (default), `defeat` (Try again, then Give up; then a lost fight with group 4, which
must give no Core and no card) and `rotate`; `FLOW_SKIP_ENC4=1` leaves
the optional fight and its Core alone (the run must still pass end to end). Each step checks the state it expects
and stops the run with `check failed: ...` when it is not there; a wait that runs out names what it waited for. After a
battle or a load it waits for "free, or a prize card" (`settleOrCard`), never for "free" alone: the game opens a due
card on its next 0.1 s tick once the wipe has cleared, so the field is free for one to six frames at most and a
100 ms poll can miss it.

```
node tools/shot.mjs --url "http://127.0.0.1:5181/?stage=reactor" --size 390x844 --touch \
  --script tools/flow.mjs --outdir art-src/shots/flow --timeout 1200000
```

## 12. Making a stage

1. Build the scene in Blender (or paint over a blockout). Copy the **REUSABLE EXPORT** section of
   `tools/blender/dev_stage.py`; its header lists each helper. The order the dev stage uses:
   - name meshes `walk*` (one welded walkable surface, `WalkBuilder`), `occ*` (painted things that hide characters;
     tops lowered a little, `occ_copy`), `catch*` (surfaces that take character shadows, `catch_copy`);
   - `camera_json()` (whole-frame vertical FOV, no camera shift), `sun_json()` (the key light), `lamp_json()` for each
     point light (`lamp_color`, `lamp_intensity`, `lamp_radius` properties), `to_runtime()` for every point;
   - `export_stage_glb()` (only walk/occ/catch + camera, Y-up);
   - `render_still()` (the painting or its guide), `render_mask()` (water, glow, steam), `render_sun_mask()` (key);
   - `render_depth_npy()` + `finish_occlusion()` -> `occ.png` (16-bit view depth in RG, coverage in A) for fine
     occluders the meshes cannot follow (railings, pipe runs);
   - `finish_images()` (WebP, the half-size painting, overlay cut-outs with their rects; `soften` blurs a rendered
     mask's hard edge, which steam needs);
   - `finish_tiles(src_2x, out, size)` when the painting exists at twice the size (keeps each tile <= 2048 px and
     returns the `paint.tiles` entry).
2. Points: `spawn_start`, usables (`sign_N`, `cache_N`, `font`, `lever`), patrol paths, zones, formations; `on_walk()`
   snaps a point to the walkmesh and fails loudly if it is off it.
3. Check it: `?stage=<id>&nointro&debug` and the rig at the three sizes. The green walkmesh must sit on the painted
   floor at every crop, magenta on the painted occluders; teleport to points behind and in front of each occluder.

`_dev` itself: `Blender -b --factory-startup -P tools/blender/dev_stage.py -- --samples 64` (about 90 s on an M5
Max; `--draft` is faster and skips tiles, `--no-tiles` skips tiles). It renders the painting at 6144 x 4608, halves it
for `paint.webp`, and cuts the 2x tiles from the full render. `-- --points` rewrites only the points, paths and zones
in its stage.json (seconds, no render): `_dev` carries the whole contract (`spawn_start`, `cache_1..3`, `font`,
`sign_1..3`, `boss_stand`, `lever`, `enc_1..4`, paths `patrol_1..4`, zone `gate`), each snapped onto the walkmesh.

## 13. Phones

What the page does for a phone, and where:

- `index.html`: `viewport-fit=cover`, no user scaling, `format-detection` off (no phone-number or date links),
  `theme-color`, the web app manifest (`public/manifest.webmanifest`: fullscreen, then standalone; any orientation;
  the gate glyph icons in `public/icons/`, maskable included) and the Apple touch icon.
- No scrolling, bounce or pull-to-refresh (`html, body` `overflow: hidden` and `overscroll-behavior: none`, `#app`
  fixed with `overflow: hidden` and `touch-action: none`), no text selection, no long-press callout (`-webkit-touch-callout: none`, the context menu
  blocked), no image dragging, no double-tap or pinch zoom (`touch-action`, `gesturestart` and `dblclick` blocked).
  The canvas has `touch-action: none`; the menu's body scrolls itself (`pan-y`).
- Safe areas: the HUD, toasts, the text box, dialogs, the menu, story lines, the results and the title all keep inside
  `env(safe-area-inset-*)` (`--safe-t/r/b/l`).
- Rotation at any moment: the renderer re-lays out on resize; screens are CSS and keep their state (checked during
  the opening lines, with the menu open and with a crate card up).
- A hidden tab runs no frames (the game and play time stop), the audio context is suspended and resumed, the clock
  is resynced so no long frame lands on return, the wake lock is asked for again, and her place is saved.
- Audio unlocks on the first gesture. The screen wake lock is held while the field or a battle is up (where the
  browser offers it; refusals are silent).
- `prefers-reduced-motion`: the title art does not drift, text appears whole instead of typing, the wipe is a fade,
  screen shake is a quarter, markers do not bob, and lines, toasts and dialogs appear without their motion.

## 14. Performance notes

- Measured on an M5 Max (headless Chromium, real GPU) at 1440x900, 844x390 and 390x844, pixel ratio 2: 60 fps
  (16.7 ms frames, vsync-bound) in the field with debug on. Detail tiles stream at one 256-row strip per frame; the
  worst frame's tile work seen was about 1 ms (a whole 2048 x 1536 tile in one call had cost 15-22 ms).
- Per frame: one painting pass, a few depth passes over small meshes, one shadow map, the characters, the
  occlusion-map pass (full screen, discarded outside covered pixels), one post pass. Silhouettes add the occluder
  stencil passes and, only while a body is hidden, one more draw of that body's meshes; the CPU occluder map is
  rendered and read back once when the stage loads (15 lookups per body per frame after that). Reflections are skipped on
  low-memory devices, as are tiles; they also get the half painting, 2x MSAA and a 1024 shadow map.
- **Ambient vapour and effects, on and off** (`__game.frameCost(30, 4)` after 6 s settled, then `__game.vapour(0)`
  and 9 s for the last wisps to go; M5 Max, headless Chromium, pixel ratio 2, the haze pass on, painted-steam warp on).
  Wisps = live wisps when measured. rAF intervals in ms (mean / 95th percentile / worst over 4 s); JS = the frame
  loop's own main-thread work per frame (smoothed, ms; battle work included); draw = the stage drawn once with the GPU
  waited for (ms). Vapour on / off:

  | where | size | wisps | rAF, vapour on | rAF, vapour off | JS on / off | draw on / off |
  | --- | --- | --- | --- | --- | --- | --- |
  | field (reactor, by the pools) | 390x844 | 32 | 16.67 / 16.7 / 16.8 | 16.67 / 16.8 / 16.8 | 0.83 / 0.77 | 0.28 / 0.25 |
  | field (reactor, by the pools) | 844x390 | 29 | 16.67 / 16.7 / 16.8 | 16.67 / 16.8 / 16.8 | 0.95 / 1.59 | 0.23 / 0.45 |
  | field (reactor, by the pools) | 1440x900 | 38 | 16.67 / 16.8 / 16.8 | 16.67 / 16.8 / 16.8 | 0.64 / 0.73 | 0.24 / 0.24 |
  | arena_deck (battle) | 390x844 | 22 | 16.67 / 16.8 / 16.8 | 16.67 / 16.7 / 16.8 | 0.96 / 1.13 | 0.14 / 0.20 |
  | arena_deck (battle) | 844x390 | 31 | 16.67 / 16.8 / 16.8 | 16.67 / 16.7 / 16.8 | 1.52 / 0.65 | 0.27 / 0.13 |
  | arena_deck (battle) | 1440x900 | 29 | 16.67 / 16.7 / 16.8 | 16.67 / 16.7 / 16.8 | 0.45 / 0.49 | 0.13 / 0.13 |
  | arena_core (boss battle) | 390x844 | 5 | 16.67 / 16.7 / 16.8 | 16.67 / 16.7 / 16.8 | 0.56 / 0.53 | 0.10 / 0.10 |
  | arena_core (boss battle) | 844x390 | 16 | 16.67 / 16.7 / 16.8 | 16.67 / 16.8 / 16.8 | 0.98 / 0.55 | 0.26 / 0.09 |
  | arena_core (boss battle) | 1440x900 | 18 | 16.67 / 16.8 / 16.8 | 16.67 / 16.7 / 16.8 | 0.56 / 0.53 | 0.10 / 0.09 |

  No frame over 16.8 ms anywhere: 60 fps, vsync-bound, with the vapour on and off. The vapour's cost is under the
  noise of these numbers (each kind is one instanced draw; the JS differences swing both ways between runs).
- Phones are untested on real hardware here. The pixel-ratio governor is the safety net.
