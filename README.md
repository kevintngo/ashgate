# Ashgate

A turn-based RPG for the browser: real-time 3D characters in a painted reactor at night.

Play it at https://kevintngo.github.io/ashgate/

![Neri looks over the city at the reactor](public/og.jpg)

One level, one hero, three kinds of foe and a boss. It runs on phones in portrait and landscape, and on a desktop.

## Run it

```bash
npm install
npm run dev
```

## Check it

```bash
npm run typecheck
npx tsx tools/sim/test.ts
```

The full play-through, title to ending, runs in a real browser against the dev server:

```bash
npm run shot:install
node tools/shot.mjs --url "http://127.0.0.1:5173/?stage=reactor" --size 390x844 --touch --timeout 1500000 --script tools/flow.mjs --outdir /tmp/ashgate-flow
```

## Where things are

- `src/` is the game: `sim/` holds the battle rules, `battle/` and `ui/` present them, `field/` is the walkable level, `vfx/` the effects.
- `public/assets/` is everything the game loads: stages, models, effects, sounds, music.
- `tools/` made those assets and checks the game. `tools/trailer/` records and cuts the gameplay trailer.
- `docs/` holds the contracts: [the engine](docs/ENGINE.md), [the battle rules](docs/BATTLE.md), [the battle screen](docs/BATTLE_SCREEN.md), [the pipeline](docs/PIPELINE.md).

Pushing to `main` builds the game and publishes it to GitHub Pages.

## Credits

- Explosion, fire and smoke footage: Unity Labs Paris, "Free VFX image sequences and flipbooks", CC0. Details are in [docs/SOURCES.md](docs/SOURCES.md).
- Fonts: Krona One and IBM Plex Sans Condensed, both under the SIL Open Font License.
