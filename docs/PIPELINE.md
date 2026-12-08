# Ashgate: pipeline and contracts

Read [PROMPT.md](../PROMPT.md) first. This file is the shared technical contract. Several people build parts of this
game at the same time; the contracts below are how the parts meet. If you must change a contract, change this file
and say so in your final report.

## 1. Stack

- TypeScript, Vite, three.js on **WebGL 2** (`WebGLRenderer`). No WebGPU: we want every phone.
- UI is plain DOM + CSS over the canvas (no framework). Fonts via Fontsource packages.
- Asset tools: Python 3 (NumPy, Pillow, SciPy are installed), Blender 5.2 headless
  (`/Applications/Blender.app/Contents/MacOS/Blender -b -P script.py`), ffmpeg, Node 26.
- Generators (keys are already in the environment; never print them or write them to disk):
  - `FAL_KEY`: fal.ai queue. Painter: `openai/gpt-image-2.6/sunburst/text-to-image` and `.../edit` (accepts
    `image_urls`, `image_size {width,height}`, `quality` low|medium|high, `background: "transparent"`,
    `output_format`). Sound: `elevenlabs/sound-effects/v3`, `elevenlabs/music/v2.5`. Segmentation (SAM-3) as used by
    `last-lantern/tools/trace.py`. See `last-lantern/tools/fal.py` and `gen.py`: copy and adapt them.
  - `TRIPO_API_KEY`: Tripo3D (image to 3D, auto-rig, preset animation retargeting). Read the current docs at
    https://developers.tripo3d.com before calling; the API has changed over time.
  - `ELEVENLABS_API_KEY` is also set, if a direct call is ever simpler than fal.
- **Spend with care.** Draft at `quality: "medium"` or small sizes, finish at `"high"`. Do not regenerate what is
  already good. Keep every raw result in `art-src/`.

## 2. Folders and who owns them

```
held-sea/
  PROMPT.md  docs/           the brief and contracts
  concept/                   approved concept paintings (style references for everything else)
  art-src/                   raw generated art, blender files, intermediate renders   (not shipped)
  tools/                     asset pipeline, blender scripts, simulator, screenshot rig
    fal.py gen.py specs/     generation batch tools (specs/ holds job lists)
    blender/                 blockout scripts
    sim/                     headless battle simulator
    shot.mjs                 headless screenshot rig
  public/assets/
    stages/<id>/             one painted scene: stage.json, stage.glb, paint.webp, masks, overlays
    models/                  <id>.glb
    audio/sfx  audio/music
    ui/                      painted UI art (title, core icons, portraits)
  src/
    main.ts app.ts           boot, mode machine (title / field / battle), save
    core/                    math, rng, tween, events, save, clock
    data/                    types, defs (foes, arts, cores, items, growth, encounters), models.json, sounds.json
    sim/                     the battle rules: pure TypeScript, deterministic, no DOM, no three.js
    render/                  renderer, stage, actor, vfx, post
    field/                   field mode: walkmesh, hero control, camera follow, things to use, patrols
    battle/                  battle mode: presentation driven by sim events, camera, timing ring
    ui/                      DOM interface
    input/  audio/  debug/
```

Write only in the folders your task names. Do not run `git init`, commit, or push. Do not edit `PROMPT.md`.

## 3. Coordinates

three.js convention everywhere at runtime: **right-handed, +Y up, metres**. Characters face **+Z** in their own
space. `yaw` is a rotation about +Y in radians; forward = `(sin(yaw), 0, cos(yaw))`. Blender is Z-up: a Blender
point `(x, y, z)` is the runtime point `(x, z, -y)`. Paint pixels: origin top-left, x right, y down.

## 4. The stage contract (`public/assets/stages/<id>/`)

A stage is one painted scene and everything needed to put 3D characters into it.

**`paint.webp`** the master painting (lossy WebP, quality about 90), and **`paint@half.webp`** at half size for
low-memory phones.

**`paint_dawn.webp`** and **`paint_dawn@half.webp`** (optional, field stages with an ending at dawn) the same view
at dawn, the same size and lined up with `paint.webp` to about a pixel, with no tiles. Named in `paint.dawn` and
`paint.dawnHalf`. See "The dawn painting" below.

**`tiles/paint_{col}_{row}.webp`** (optional, field stages) the same painting at twice the size (6144x4608), cut
into 3x3 tiles of 2048x1536 (within every phone's texture limit), `col` and `row` counting from 0 at the top left.
On the field a phone shows a small crop of the painting magnified 1.6x to 3x, and the tiles keep that crop sharp.
The base painting is always loaded and drawn first, so the game never waits for tiles; the runtime then loads the
tiles under the view (not on low-memory devices), fades them in over the base and releases the far ones. Every other
coordinate (crop rects, masks, occlusion map, overlays) stays in the `size` frame. Arena stages do not use tiles.

**`stage.glb`** exported from Blender (glTF, +Y up, metres, no materials needed). Meshes are told apart by name
prefix:

| Prefix | Meaning | Runtime use |
| --- | --- | --- |
| `walk` | The walkmesh: every place the hero's **centre** may stand, already inset about 0.3 m from walls and drops. Triangles; shared vertices between neighbours so adjacency can be found. Stairs are ramps. | Movement, height, path finding, tap-to-move ray casts |
| `occ` | Occluders: simple solid shapes for anything in the painting a character can walk *behind* (columns, arches, parapets, the front faces of raised terraces, rocks). | Drawn to the depth buffer only |
| `catch` | Shadow catchers: the floors, steps and nearby walls a character's shadow can fall on (not inset). | Drawn with a shadow-only material |

A camera node named **`PaintCam`** may be included, but `stage.json` is the authority for the camera.

**`stage.json`**

```jsonc
{
  "id": "reactor",
  "kind": "field",                               // "field" | "arena"
  "paint": { "file": "paint.webp", "half": "paint@half.webp", "size": [3072, 2304],
             "tiles": { "scale": 2, "cols": 3, "rows": 3, "pattern": "tiles/paint_{col}_{row}.webp" },   // tiles optional
             "dawn": "paint_dawn.webp", "dawnHalf": "paint_dawn@half.webp" },   // optional: the view at dawn
  "geometry": "stage.glb",
  "camera": {                                    // the camera the painting was made from (runtime coordinates)
    "position": [x, y, z],
    "quaternion": [x, y, z, w],                  // camera looks down its local -Z, +Y up, as in three.js and Blender
    "fovY": 30.0,                                // vertical field of view of the WHOLE painting, degrees
    "near": 0.5, "far": 400
  },
  "light": {
    "sunDir": [x, y, z],                         // unit vector from the scene toward the KEY light (our scenes are
                                                 // always night: the key is one big cold floodlight bank high on the
                                                 // reactor wall, which gives one consistent shadow direction, like a sun)
    "sunColor": "#cfe2ff", "sunIntensity": 1.5,
    "skyColor": "#3a5f78", "groundColor": "#2a2622", "ambientIntensity": 0.7,
    "shadowOpacity": 0.45, "shadowTint": "#060d16",
    "dawnSun": [x, y, z]                         // optional: unit vector toward the dawn painting's sun
  },
  "lamps": [                                     // optional local lights painted into the picture (floodlights, strip
    { "p": [x, y, z], "color": "#ffb45a", "intensity": 3.0, "radius": 7.0 },   // lights: amber. Coolant pools, sight-glasses, core door: blue-white)
    { "p": [x, y, z], "color": "#bfe4ff", "intensity": 2.0, "radius": 5.0 }    // the few nearest light each character
  ],
  "masks": {                                     // optional; greyscale WebP in the painting's frame at 1/2 or 1/4 size
    "water": "mask_water.webp",                  // white = wet, mirror-like surfaces (puddles, wet deck, coolant pools): shimmer, reflections
    "glow":  "mask_glow.webp",                   // white = reactor glow (coolant pools, sight-glasses, the core door's port): pulses slowly, blooms
    "steam": "mask_steam.webp"                   // white = steam, by density: it billows (warped and hazed), see below
  },
  "overlays": [                                  // optional painted cut-outs (RGBA WebP cut from the painting itself)
    { "file": "ov_arch.webp", "rect": [x, y, w, h], "anchor": [x, y, z] }
    // drawn over any character that is farther from the camera than `anchor`
  ],
  "occlusion": { "file": "occ.png", "size": [1536, 1152] },   // optional paint-accurate occlusion map, see below
  "reflect": { "y": 1.2, "strength": 0.35 },     // optional: mirror characters in wet floor at height y, where the water mask is white
  "vapour": [                                    // optional ambient vapour emitters (section 10): wisps rise all the time
    { "p": [x, y, z], "kind": "pool", "size": 1.2, "rate": 0.6, "dir": [0, 1, 0] }   // kind: pool | vent | drift; size m; rate 0..1
  ],
  "points": {                                    // named places, all ON the walkmesh unless noted
    "spawn_start": { "p": [x, y, z], "yaw": 0.0 }
  },
  "paths": { "patrol_1": [[x, y, z], [x, y, z]] },
  "zones": [ { "id": "gate", "p": [x, y, z], "r": 1.6 } ],
  "views": {                                     // field: hero height as a fraction of the view height
    "landscape": { "heroFrac": 0.24 }, "portrait": { "heroFrac": 0.15 },
    "desktop": { "heroFrac": 0.16 },              // optional: used instead of landscape on screens wider than ~1100 CSS px
    "ending": {                                  // optional (field stage with a lever): how the ending is framed, every key optional
      "tallBelow": 1.0,                          //   screens narrower than this (width / height) count as tall
      "pan": 6,                                  //   tall: seconds of the move after the dawn has come up
      "tall": [0, 0, 0, 2304],                   //   tall: the rect it ends on, paint px (default: full height, flush left)
      "wide": [0, 400, 3072, 0]                  //   wide: the rect it pulls back to (default: the whole width, centred on her)
    }
  },
  "formations": {                                // arenas only: where fighters stand, per screen shape
    "landscape": { "hero": { "p": [..], "yaw": 0 }, "foes": [ { "p": [..], "yaw": 0 } ], "boss": { "p": [..], "yaw": 0 } },
    "portrait":  { "hero": { }, "foes": [ ], "boss": { } }
  },
  "frames": {                                    // arenas only: the establishing crop in paint pixels, per screen shape
    "landscape": { "wide": [x, y, w, h] }, "portrait": { "wide": [x, y, w, h] }
  }
}
```

**Field stage `reactor` must provide** these names:
`points`: `spawn_start`, `cache_1`, `cache_2`, `cache_3` (a clear flat spot where a 0.8 m supply crate model will
stand, plus its yaw), `font` (where the hero stands to use the painted first-aid station), `sign_1`, `sign_2`,
`sign_3` (standing spot in front of a painted company notice), `boss_stand` (where the 3.4 m dormant boss kneels),
`lever` (where the hero stands to pull the painted shutdown lever, beside the core door),
`enc_1` .. `enc_4` (where each foe group starts). `paths`: `patrol_1` .. `patrol_4` (2 to 4 points each, a short
beat on the walkmesh). `zones`: `gate` (walking in wakes the boss).

**Arena stages** `arena_deck` (normal battles, on the Coolant Deck) and `arena_core` (the boss, on the platform
before the core door). Formations for 1 hero, up to 3 foes, and a boss slot. Landscape formation: hero to one side, foes to
the other, a slightly-from-above three-quarter view. Portrait formation: a diagonal in depth, hero nearer the camera
low in frame, foes farther and higher, so the fight fits a view about as tall as it is wide.

**How the runtime uses a stage** (so authors know what matters):
- The runtime camera is the paint camera. The screen shows a **crop window** of the painting; the 3D camera uses the
  matching sub-frustum (`camera.setViewOffset(fullW, fullH, x, y, w, h)`), so characters stay locked to the painting
  at any pan or zoom. The crop never leaves the painting, so **leave a margin of beautiful painting around the
  playable area** (at least 12% on every side) and keep nothing important hard against an edge.
- Occluders are drawn depth-only, then characters, then shadow catchers, then overlays, then effects.
- Characters are shaded physically (not cel-shaded) and lit by `light`, by the nearest `lamps`, and by the picture
  itself: the runtime samples a blurred copy of the picture under each character for ambient colour and brightness.
  So put light and shade *onto the ground* clearly: pools of amber and blue-white light on the decks, honest darkness
  between them (never pure black on the route), and place a `lamps` entry at every painted light source near the route.

**The dawn painting.** When the stage has one, the ending's dawn (0 to 1 over eight seconds) cross-fades the whole
background from the night painting (and its tiles) to the dawn painting; the occlusion-map pass and the overlays
re-draw the same blended pixels, so a character behind a railing stays behind it throughout. The glow mask's pulse
fades out with the night painting (the dawn painting shows the glass by day), the steam thins, and the night grade
(toe, cold shade, warm lights, bloom, vignette) eases to a clean daylight grade that leaves the painting's own colour
alone. The characters' light follows the painting: the ambient under each character is read from the dawn painting,
where its sun reaches from the dawn painting's brightness, the reactor lamps and the amber floodlights go out, and the
key light turns into a warm low sun. Its direction turns from `sunDir` to `light.dawnSun` as the dawn comes up
(without `dawnSun` it keeps the night direction), so a character's lit side and cast shadow agree with the painted
shadows: paint the dawn with one clear sun direction and give it in `dawnSun` (a top-level `dawnSun` is read too).
The runtime loads the dawn painting (the `@half` one on low-memory devices) once the boss is beaten, ahead of the
ending, and before the field shows a finished journey. Without a dawn painting the night painting is lifted into a
warm morning instead (brighter, gold light, soft blue shade).

**The ending's framing** (`views.ending`). A wide screen pulls back over the level as the dawn comes up. A tall one
(narrower than `tallBelow`, default 1) holds on Neri at the lever while the dawn cross-fades, then eases over `pan`
seconds (default 6) to the `tall` rect, and the closing line and the results card come up over that last frame, the
line high on the screen. The default `tall` rect is the painting's full height, flush to its left edge, so paint the
left end of the picture to end on (the reactor's: the morning sky and city, the first-aid alcove, the loading dock and
the lift cage where she started) and keep its upper part quiet enough (sky, haze) to carry a line of text. The shape
is read every frame, so turning a phone mid-ending lands on the other framing.

**The steam mask and the vapour.** The painted steam moves: the runtime carries the pixels under the `steam` mask
along a slow rising, curling flow (up to 2% of the picture's height over about 4.5 s) and lays a drifting haze that
swells and thins over them. Paint the mask as the steam's density (grey is thin steam and still moves; from about
0.25 it moves fully) and **leave out what stands in or behind the steam** (railings, pool rims, pipes, door edges,
hazard stripes): a hole in the mask, or sharp painted detail, is never carried, so solid things do not wobble, but a
mask that paints straight over a solid edge makes the steam round it hold still. The `vapour` emitters add real
wisps in 3D that pass in front of and behind the characters: `pool` (coolant pools: off the surface, about 3 m up,
at most twice the pool's size wide), `vent` (a jet along `dir` that slows and lifts) and `drift` (a low mist creeping
along `dir`). Put a `pool` emitter on each pool whose plume is painted: at dawn the runtime stops the pool emitters
and stills and clears the painted steam over each one (from just under the pool to 3.2 m up, the pool's `size` plus
0.3 m to each side), because the dawn painting has no plumes there; `vent` and `drift` thin to half. `?nowarp` shows
the painting with the haze only, for comparison.

**The occlusion map (`occ.png`)** is how a character passes behind painted things with a pixel-true edge (a
railing in front of her legs, a column, a pipe elbow), even where the painter did not follow the blockout exactly.
It is a lossless RGBA PNG in the painting's frame, at full or half size:

- `R`,`G`: the high and low byte of a 16-bit depth, `d16 = round(65535 * (z - near) / (far - near))`, where `z` is
  the distance in metres along the camera's forward axis to the occluding surface, and `near`/`far` are the camera's
  in `stage.json`. Take `z` from the blockout's occluder geometry rendered through the paint camera.
- `A`: how much of the pixel belongs to an occluder **as painted** (0 to 255, a soft edge a pixel or two wide). Take
  the silhouette from the finished painting (segment the painted railings, columns, pipe elbows, tanks and other
  foreground machinery), not from the blockout; where the painted object spills past the blockout shape, extend the nearest depth
  into it.
- `B`: zero. Pixels that occlude nothing have `A = 0`.

The runtime draws characters, then one full-screen pass that re-draws the painting's own pixels with alpha `A`
wherever the map's depth is nearer than the character already drawn there (depth sampled unfiltered, alpha filtered).
The map's depth is then written (with `A` as coverage) before the effects and the ambient vapour, so a wisp or a
spark behind a painted railing is hidden by it too, with the same soft edge.
A stage may use `occ*` meshes, an occlusion map, or both; the map wins where both exist. Shadows still use the
`catch*` meshes.

**Accuracy test for every stage.** A debug overlay (`?debug`) draws the walkmesh and occluders in wireframe over the
painting. Floors, stair edges and column silhouettes must coincide with the paint to within about 12 px at full
size. Where the painter moved an edge, fix the geometry or cut an overlay.

## 5. The model contract (`public/assets/models/<id>.glb` + `src/data/models.json`)

- One GLB per character with **all its animation clips inside**. Origin at the centre of the feet on the ground,
  facing +Z, scaled to true metres. Meshopt-compressed geometry and WebP textures are welcome (the loader supports
  both). Budgets: hero up to 40k triangles and one 2048 px texture set; foes up to 20k and 1024 px; boss up to 40k
  and 2048 px; props up to 6k.
- Ids: `neri`, `glaive`, `trooper`, `drone`, `crawler`, `warden`, `crate` (with `crate_open` or an `open` clip).
- The supply crate is built in Blender by a script, not generated: `tools/chars/crate_build.py` models a hard-edged
  steel crate, bakes its color and roughness maps and writes `crate.glb` and `crate_open.glb` to
  `art-src/chars/build/`; `zsh tools/chars/pack.sh crate crate_open` packs them for the game. Its height in
  `src/data/models.json` is 0.68 m.
- `carbine` is the Trooper's weapon: a separate model attached to its right hand like the glaive, with a `muzzle`
  attach point (position and forward direction in the weapon's own space) for flashes and tracers. The Drone's gun is
  part of its mesh; its `muzzle` attach point is on the drone itself.
- Trooper clips add `shoot` (three-round burst from the shoulder, one mark per round) and `aim` (shoulder and hold)
  plus `aim_fire` (one heavy round with recoil, one mark). Drone clips add `shoot` (one mark).
- `src/data/models.json`:

```jsonc
{
  "neri": {
    "file": "models/neri.glb",
    "height": 1.72, "radius": 0.32,
    "clips": {                      // game name -> clip name inside the GLB
      "idle": "idle", "walk": "walk", "run": "run",
      "attack": "slash", "cast": "cast", "guard": "guard", "hurt": "hurt", "ko": "fall", "victory": "cheer"
    },
    "marks": { "attack": 0.42, "cast": 0.6 },          // seconds into the clip when the blow lands / the art fires
    "loops": ["idle", "walk", "run", "guard", "victory"], // optional: which game clips loop (see below)
    "attach": { "weapon": { "bone": "RightHand", "p": [0, 0, 0], "r": [0, 0, 0], "s": 1 } },
    "procedural": false             // true = no skeleton; the engine animates it (hover, hop, lunge, flinch, collapse)
  }
}
```

Game clip names: `idle`, `walk`, `run`, `attack`, `cast`, `guard`, `hurt`, `ko`, `victory`, plus `dormant` and
`wake` for the boss and `attack2` where a foe has a second attack. Missing optional clips fall back
(`cast`→`attack`, `guard`→`idle`, `victory`→`idle`, `run`→`walk`). If a model file is missing altogether the engine
shows a labelled capsule of the right height, so the game always runs.

**Looping.** A clip from the file loops (repeats until something else plays) when its game name is in the entry's
`loops` list; anything else plays once and settles back into `idle` (except `ko` and `open`, which hold their last
frame). Without `loops` the list is `idle`, `walk`, `run`, `guard`, `dormant`, `victory`. A `loops` list replaces that
list rather than adding to it, so name every cycle and held pose the file has (the Trooper:
`["idle", "walk", "guard", "aim"]`, so `aim` holds while it takes aim). A game clip shown through a fallback loops
when its name is a cycle in the default list and the clip it fell back to loops for that model: the Trooper's `run`
loops as its `walk`, while a `wake` shown as `idle` still plays once.

**Mixed models.** A model with a skeleton may carry only some clips (`procedural: false`): the clips in the file play
on the skeleton, and every other game clip is the engine's stand-in motion on the whole body, as for a capsule. When
a file clip ends the skeleton goes back to its rest pose. The Drone works this way: its file has one clip (`shoot`);
`idle`, `attack`, `hurt` and `ko` are the engine's, and `hover` lifts and bobs it all the time, file clip or not.

**Painted UI art** (`public/assets/ui/`): `title_wide.webp` (2:1) and `title_tall.webp` (1:2), no lettering;
`portrait_<id>.webp` (256 px square head-and-shoulders, for the turn line and status) for `neri`, `trooper`,
`drone`, `crawler`, `warden`; `core_<id>.webp` (256 px, transparent) for `fire`, `wind`, `frost`, `mend`, `volt`;
`item_tonic.webp` (256 px, transparent). Missing files fall back to a plain tinted disc with an initial.

## 6. The audio contract (`public/assets/audio/` + `src/data/sounds.json`)

```jsonc
{
  "sfx":   { "strike_hit": { "files": ["sfx/strike_hit_1.mp3", "sfx/strike_hit_2.mp3"], "gain": 0.8 } },
  "music": { "field": { "file": "music/field.mp3", "gain": 0.55, "loop": true } }
}
```

Code calls sounds by name; a name with no entry or a missing file is silent, never an error. Names:

`ui_tap ui_confirm ui_back ui_error` · `step_metal step_stone step_wet` (4 variants each: steel grating, wet
concrete, puddles) · `cache_open core_get item_get aid_heal sign_read` · `battle_wipe` · `turn_hero` ·
`strike_swing strike_hit strike_crit` · `timing_clean timing_perfect parry parry_perfect guard_up hurt_hero` ·
`art_fire art_wind art_frost art_mend art_volt` · `flow_gain break foe_hit foe_ko` · `trooper_burst trooper_aimed drone_shot
drone_burn ricochet crawler_attack crawler_guard` · `boss_wake boss_ram boss_vent boss_shutters boss_overload_tick
boss_overload` · `surge_ready surge_cast` · `levelup victory defeat core_shutdown` · loop `amb_field`.
Music: `title field battle boss victory`.

## 7. Runtime behaviour everyone relies on

- `<html>` carries `is-portrait` or `is-landscape`, and `is-touch` on touch devices. Layout keys off those and the
  safe-area insets.
- Interface text is never all capitals (no `text-transform: uppercase`, no capitalised strings): sentence case
  everywhere. It meets WCAG 2.2 AA contrast, and text over the picture gets that from outlines and soft shadows, not
  from solid blocks behind it.
- Renderer pixel ratio is capped at 2 and drops when frames run long.
- URL switches: `?debug` (overlays, stats), `?nointro`, `?stage=<id>`, `?battle=<encounter id>` (jump straight into
  a battle), `?seed=<n>`, `?mute`.
- `window.__game` is a small test handle: `state()` (mode, hero position, battle summary as plain JSON),
  `teleport(pointName)`, `startBattle(encounterId)`, `autoplay(on)` (a simple bot plays battles), `timeScale(n)`.
  Automated checks and the screenshot rig drive the game through it.

## 8. Working rules

- Verify with your own eyes. Painters and model generators miss; look at every image and every model render before
  you call it done. For the running game use the headless screenshot rig (`node tools/shot.mjs ...`, Playwright with
  its own Chromium) at **390x844, 844x390 and 1440x900**. Do not use the desktop app's Browser pane or preview
  tools: the lead uses those.
- If you start a dev server, give it your own port (it is named in your task), and stop it when you finish.
- Type-check clean (`npx tsc --noEmit`) and build clean (`npx vite build`) before you report.
- Final report: what you made (paths), what you verified and how, what is unfinished or doubtful, and anything the
  next person must know. Be plain about failures.

## 9. Names used in code and data

The rules, data and assets all use these ids. Display names are in PROMPT.md.

| Thing | Ids |
| --- | --- |
| Elements | `fire`, `wind`, `frost`, `volt` |
| Cores | `fire`, `wind`, `frost`, `mend`, `volt` (crates give wind, mend, frost in that order; the hero starts with fire; `volt` is the reward of the optional encounter `enc_4`) |
| Arts | `blaze` (Fire Core), `gale` (Wind Core), `shatter` (Frost Core), `restore` (Mend Core), `arc` (Volt Core) |
| Encounter rewards | `ENCOUNTERS[id].reward?: { core?: CoreId }` in `src/data/defs.ts`: on victory the field shows the same card a crate does and adds the Core (once; kept in the save) |
| Item | `tonic` |
| Ultimate | `steel_storm` |
| Foes | `trooper`, `drone`, `crawler`, `warden` |
| Foe moves | trooper `burst`, `aimed_shot` (wind-up turn, then the shot); drone `shot`, `burner`; crawler `claw`, `shell_up`; warden `ram`, `vent`, `grasp`, `call` |
| Boss moves | `charge` (the two charging turns) and `overload` (the three blasts) |
| Stages | field `reactor`; arenas `arena_deck`, `arena_core` |
| Gauges | Flow (`flow`), Surge (`surge`), Poise (`poise`) |

## 10. Effects (`src/vfx/`, `public/assets/vfx/`)

The effects library is its own module with its own agent. Nothing else writes inside `src/vfx/`.

- Assets: flipbook atlases in `public/assets/vfx/` (WebP, premultiplied alpha, at most 2048 px a side) and one
  `manifest.json` listing each sheet's grid, frame count, frame rate, blend mode and source. Every source file's page,
  licence (CC0 only) and download date is logged in `art-src/vfx/SOURCES.md`; the originals stay in `art-src/vfx/`.
- Code: `src/vfx/` exports one `Vfx` class (create with the scene, camera and a small host interface; `update(dt)`;
  `dispose()`), a set of named effect recipes, and ambient emitters. The host interface is how the library asks for
  things it does not own: a transient light (`flash(position, colour, strength, radius, seconds)`), a camera kick, the
  ground height under a point, and the screen-space haze pass. The engine and the battle screen supply those.
- Stage data: an optional `vapour` list in `stage.json`: `[{ "p": [x, y, z], "kind": "pool" | "vent" | "drift",
  "size": metres, "rate": 0..1, "dir": [x, y, z] }]`. The stage renderer starts an ambient emitter for each. The
  painted steam under the `steam` mask also moves (it is warped by a slow flow, not just tinted).
- The engine's side (docs/ENGINE.md section 3, Effects): each `Stage` owns one `Vfx` (`stage.vfx`) made with
  `{ scene: stage.fx, camera: stage.camera, host: stage.vfxHost, renderer }`, starts the ambient vapour from
  `vapour`, advances it with `stage.vfxTick(dt)` (the stage's own frame time, or the battle's when it sets
  `stage.vfxClock = 'external'`), stops the `pool` kind and thins the others at dawn, and disposes it with the stage.
  `stage.vfxHost` supplies `flash` (four slots: lights the fighters' lamp slots past a knee of its own, so a blast
  clearly lights the fighter beside it; a pool of light on the painting; a streak in wet floor), `kick` (shake plus a punch toward `at`), `groundAt` (walkmesh, then catchers), `light`
  (`sampleLight` ambient plus four `lampsNear`), `haze` (the renderer's `HazeTarget`, off with `?half`, on low-memory
  phones and while the pixel ratio is stepped down), `sceneDepth` (the characters' depth at half size, drawn only while
  asked for) and `viewport`. Preloading: `stage.preloadVfx(names, timeoutMs)`, and `ctx.battlePreloads` awaited
  behind the slash-wipe before a battle starts (bounded at 5 s). Everything in `stage.fx` is depth-tested against
  the characters, the `occ*` meshes and the occlusion map (its depth is written for them), so it passes behind
  painted railings and columns as the characters do.
- Banned shapes still apply to effects: no fireworks, shooting stars or snowflakes, and no lightning bolts anywhere
  except the Volt Core's art `arc` (the user lifted that one ban for the lightning spell only).

