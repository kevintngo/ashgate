# Effects sources

Every image the effects use, where it came from and under what licence. Only CC0 (public domain dedication) material
is used; anything not marked CC0 on its publisher's own page was not taken. Originals stay in
`art-src/vfx/downloads/<source>/`; what ships is packed by `tools/vfx/pack.py` into `public/assets/vfx/` (see
`public/assets/vfx/manifest.json`, whose `source` field names the entry below for each sheet).

## unity-labs: Unity Labs Paris, "Free VFX image sequences and flipbooks"

- Page: https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks (Thomas Iché, Unity Technologies,
  28 November 2016; sequences authored by the Unity Labs Paris team in Houdini).
- Licence wording on the page: "Here are some image sequences we want to share with you under CC0 license." and
  "we release some of these sequences under CC0 license so you can use them in your projects.", the word CC0 linked
  to https://creativecommons.org/publicdomain/zero/1.0/
- Downloaded 8 December 2026, from the page's own links (`https://unity3d.com/files/labs/downloads/vfx/assets01/<Name>/...`):
  - flipbook archives (`<Name>-flipbooks.zip`, TGA and EXR atlases) for CandleSmoke01, Cloud01, Cloud02, Cloud03,
    Cloud04, DiscSmoke01, Explosion00, Explosion01, Explosion01-light, Explosion01-light-nofire, Explosion01-nofire,
    Explosion02, Explosion02HD, FireBall01, FireBall02, FireBall03, FireBall04, Flame02, Flame02-temperature, Flame03,
    Flame03-hollow, SmallFlame01, WispySmoke01, WispySmoke02, WispySmoke03, WispySmoke03b
    (in `downloads/unity-labs/zips/`, extracted to `downloads/unity-labs/flipbooks/`);
  - the TGA frame sequence of Explosion00 (`Explosion00-sequence-tga.zip`, 100 frames of 400 x 400; in
    `downloads/unity-labs/seq-zips/`, extracted to `downloads/unity-labs/seq/Explosion00/`).
- Checked: every archive holds only flat-named `.tga` / `.exr` files, and `file` reports each as Targa or OpenEXR.
- Used in the game (packed sheet <- source file):
  - `explosion_big` <- `Explosion02HD_5x5.tga` (all 25 frames)
  - `explosion_fire` <- `explosion00-frame001..100.tga` (36 frames, evenly spaced)
  - `explosion_smoky` <- `Explosion01_5x5.tga`
  - `smoke_burst` <- `Explosion01-nofire_5x5.tga`
  - `fire_loop` <- `FireBall02_8x8.tga`
  - `flame` <- `Flame02_16x4.tga`
  - `wisp` <- `WispySmoke01_8x8.tga`
  - `cloud` <- `Cloud01_8x8.tga`
  The rest are kept for later tuning (other explosions, fireballs, flames and smoke loops).

## ashgate: made here

Not downloaded; drawn by our own scripts from seeded noise, so wholly ours (and CC0 like the rest, if anyone asks).

- `tools/vfx/procedural.py` -> `art-src/vfx/made/*.png`, packed into the `misc` sheet and `noise.webp`: soft glow,
  flash core, three side-on muzzle flashes and one end-on, the dust ring, scorch, glowing embers, frost rime, deck
  cracks, and a tiling four-octave noise.
- Everything else the effects draw is made at runtime in `src/vfx/` (sparks, embers and tracers as shaded streaks,
  ice crystals and shards, plates and spent cases as geometry, beams, heat haze, the light thrown on the wet floor).

## Looked at and not used

- OpenGameArt, "2D Explosion Animations 2 frame by frame" by Sinestesia
  (https://opengameart.org/content/2d-explosion-animations-2-frame-by-frame), licence field "CC0": only the preview
  GIF was fetched (8 December 2026, kept in the session scratchpad, not in the project). Stylised, with radial streaks
  that read as fireworks: not used, nothing downloaded from it.
- Kenney, "Particle Pack" and "Smoke Particles" (https://kenney.nl/assets/particle-pack,
  https://kenney.nl/assets/smoke-particles), both marked "CC0 License". The site refuses plain clients (HTTP 403) and
  hands out its download through a script-issued signed link; treated as a bot check and skipped. Nothing downloaded.
