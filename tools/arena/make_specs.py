#!/usr/bin/env python3
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SPECS = os.path.join(ROOT, "tools", "specs")
EDIT = "openai/gpt-image-2.6/sunburst/edit"
T2I = "openai/gpt-image-2.6/sunburst/text-to-image"

BANNED = (
    "Do not show any of these anywhere: lanterns, hanging lamps, caged lamps or old-fashioned lamp posts; trains, "
    "rail tracks, carriages or stations; high-rise tower blocks or skyscrapers with grids of lit windows; "
    "lightning-bolt signs or electric arcs drawn as bolts; telephones, intercoms or handsets; radio masts, aerials or "
    "dish antennas; oil-drum fires; animals or birds of any kind; rockets or missile-shaped tanks; boilers with "
    "spouts; airships or blimps; a searchlight tower or sweeping searchlight beams; lava, molten metal, flames or "
    "fire from stacks; a big wheel on the skyline; a ringed planet or a ringed logo; readable text, letters, numbers "
    "or logos. The reactor glow is blue-white, never green."
)

FINISH = (
    "Finish: a cinematic pre-rendered background: the dense, moody, highly detailed look of a late-1990s "
    "pre-rendered role-playing game screen brought up to modern AAA standard: believable materials and lighting with "
    "a matte painter's hand over them, dense industrial detail (rust streaks, grime, rivets, stencilled hazard "
    "stripes), deep atmosphere, subtle film grain. Dark but always readable: the floor is never pure black. Not a "
    "cartoon. No interface, no text, no border, no frame."
)

EMPTY = (
    "This is an EMPTY battle stage, painted before the fighters are put in by the game: no people, no characters, "
    "no figures, no silhouettes, no creatures, no robots or machines that walk or fly, nothing standing on the open "
    "floor. The large open stretch of floor in the middle must stay completely clear, flat and unbroken: no pools, "
    "puddles of glow, crates, pipes, cables or debris on it, only wet concrete with soft reflections."
)

DECK = (
    "Paint over the first image. The first image is a plain clay blockout render of a battle stage for an original "
    "dark industrial role-playing game; follow its layout and perspective exactly: the same camera, the same horizon "
    "line, the same floor plane with the same perspective (its 2 metre checker squares are concrete slabs, keep their "
    "seams on the same vanishing lines), and every shape in the same place and at the same size: the reactor wall "
    "with its pipe runs on the left, the red valve handwheel, the three rectangular floodlight boxes on brackets high "
    "on that wall, the five round coolant pools with raised steel rims (three in a row along the back, two on the "
    "right), the steel railing across the back and down the right side with small red warning lights on its posts, "
    "and beyond the railing the city far below with the distant reactor dome on the horizon. Take the finish, "
    "palette, lighting and atmosphere from the second image, which is from the same game. "
    "The scene: the Coolant Deck of Reactor Nine at night, high on the outside of the reactor: a wide deck of wet, "
    "stained concrete slabs. The coolant pools are shallow and glow blue-white, clean and cold like the glow in a "
    "reactor pool, with a faint shimmer; steam rises gently from them. The reactor wall on the left is heavy "
    "industry: dark stained concrete and riveted steel, pipes of several gauges with flanges and clamps. Light: "
    "pools of warm amber light from the floodlight boxes fall across the wet concrete on the left half; the coolant "
    "pools light the floor around them cold blue-white; teal-black shade between the lights, never pure black; wet "
    "reflections of every light in the concrete; steam drifting through the amber beams. Beyond the railing, the city "
    "far below at night: a dense carpet of low rooftops, sheds, chimney stacks, tanks, cranes and pipe bridges, "
    "thousands of small warm and cold lights, a few neon signs as glowing coloured bars without letters, steam rising "
    "everywhere, heavy overcast and drifting smoke lit a soft, dull orange from underneath by the city's lights (hazy "
    "and low-key: no fiery glow, no flames, no burning on the horizon); far off on the horizon another reactor: a "
    "broad dark dome with a plain glowing blue-white ring at its crown, its glow rising into the haze. " + EMPTY + " " + FINISH + " " + BANNED
)

CORE = (
    "Paint over the first image. The first image is a plain clay blockout render of a battle stage for an original "
    "dark industrial role-playing game; follow its layout and perspective exactly: the same camera, the same eye "
    "level, the same floor plane with the same perspective (its 2 metre checker squares are steel deck plates, keep "
    "their seams on the same vanishing lines), and every shape in the same place and at the same size: the colossal "
    "round blast door in the wall at the back with its round glass port in the centre (the door exactly the size of "
    "the blockout's disc, with dark wall and pipes above it), the hinges on its left and "
    "the locking bars, the manual shutdown lever on its pedestal to the right of the door, the heavy pipes climbing "
    "the wall either side of the door and across above it, the four tall cylindrical condenser columns framing the "
    "two sides, and the railing at the far right. Take the finish, palette, lighting and atmosphere from the second "
    "image, which is from the same game and shows the same door. "
    "The scene: the platform before the Core Door, deep in Reactor Nine at night. The blast door is a colossal disc of "
    "dark riveted steel, seven metres across, set in a recessed steel ring in the reactor wall, with a thick round "
    "glass port in its centre glowing intensely blue-white (clean, cold reactor glow, never green). The shutdown "
    "lever is a heavy steel lever arm with a red grip on a riveted pedestal. The condenser columns are banded dark "
    "steel with narrow glowing blue-white sight-glass slits. The floor is dark, wet steel deck plates with a "
    "hazard-striped strip along the foot of the door. Light: the door's port is the main light: a cold blue-white "
    "glow pours from it across the wet deck plates toward us, with long cold reflections; two amber box floodlights "
    "high on the wall either side of the door throw cones of warm amber light down onto the platform; deep "
    "teal-black shade at the sides, never pure black on the floor; steam curls at the foot of the door and from the "
    "pipe joints and drifts across. Beyond the railing at the far right, only a dim glimpse of the city far below in "
    "orange-lit haze. The mood is more ominous than the rest of the reactor: colder, darker, heavier, monumental. "
    + EMPTY.replace("wet concrete", "wet steel deck plates") + " " + FINISH + " " + BANNED
)


def arena_jobs(stage, prompt, ref):
    jobs = []
    for name, q in (("p1", "medium"), ("p2", "medium"), ("h1", "high"), ("h2", "high")):
        jobs.append({
            "name": f"{stage.split('_')[1]}_{name}",
            "endpoint": EDIT,
            "out": f"art-src/stages/{stage}/paint_{name}.png",
            "keep_json": True,
            "input": {
                "prompt": prompt,
                "image_urls": [f"@art-src/stages/{stage}/guide.png", f"@{ref}"],
                "image_size": {"width": 3072, "height": 2048},
                "quality": q,
                "output_format": "png",
            },
        })
    return jobs


ICON = (
    "A single game interface icon on a fully transparent background, for an original dark industrial role-playing "
    "game: centred, upright, seen straight on, filling about 80 percent of the square, with a clean, bold silhouette "
    "that still reads when shown 40 pixels tall. Stylised-realistic, crisp, high-end game icon rendering: sharp facet "
    "highlights, a soft inner glow, no drop shadow, no ground, no background, no frame, no text, no letters, no numbers."
)
CRYSTAL = (
    "The icon: one Core: a faceted glint crystal, an elongated six-sided gem with a pointed faceted tip at the top and "
    "a shorter pointed tip at the bottom, held upright in a simple setting of dark riveted steel: a band round its "
    "middle with two small clamping prongs above and below and a short threaded stub under the bottom tip, so it can "
    "screw into a socket in a weapon. The crystal is translucent and glows from within. "
)
CORES = {
    "fire": "This one is the Fire Core: the crystal glows warm orange, and inside the glow, at its heart, is one simple "
            "bold flame shape (a single teardrop flame with one lick to the side, brighter yellow-orange; no logs, no "
            "wood, no sparks flying out).",
    "wind": "This one is the Wind Core: the crystal glows pale green-white (a cool mint white, not a saturated green), "
            "and inside the glow, at its heart, are three curved gust lines sweeping across it side by side, brighter "
            "white, like a simple wind symbol.",
    "frost": "This one is the Frost Core: the crystal glows ice blue, and inside the glow, at its heart, is one simple "
             "faceted ice shard (a single sharp angular splinter of ice, brighter white-blue). Not a snowflake: no "
             "six-armed star, no branching arms.",
    "mend": "This one is the Mend Core: the crystal glows soft white-gold, warm and gentle, and inside the glow, at its "
            "heart, is one plain rounded cross (a simple plus sign with rounded ends, brighter warm white).",
    "volt": "This one is the Volt Core: the crystal glows violet-white: a pale lavender-white light at its heart, "
            "deepening to a clear, rich electric violet (a true purple, not blue, not pink) in its facets and edges, "
            "so it can never be mistaken for ice blue. Inside the glow, at its heart, is one single forked thread of "
            "lightning caught in the crystal: a thin, bright, crisp jagged line running down the crystal's length "
            "that splits once into two short branches, glowing brighter white with a violet halo. Only this one "
            "thread, held inside the crystal: no sparks, arcs or bolts outside it, no cloud, no warning-sign symbol.",
}
BANNED_VOLT = BANNED.replace("lightning-bolt signs or electric arcs drawn as bolts; ",
                             "lightning-bolt warning signs, and any lightning or electric arcs outside the crystal; ")
assert BANNED_VOLT != BANNED
SAME_AS = (
    "Paint a new icon that matches the first image exactly in everything but colour and the motif inside: the same "
    "crystal cut and proportions, the same dark riveted steel setting with its band, prongs and threaded stub, the same "
    "size and placement in the square, the same angle, lighting and rendering. Only the crystal's glow colour and the "
    "simple shape glowing inside it change. "
)
TONIC = (
    "The icon: a Tonic: one small glass vial of amber tonic: a slim straight-sided glass tube with a rounded bottom, "
    "about three times as tall as it is wide, filled almost to the top with clear glowing amber liquid with a few tiny "
    "bubbles, closed with a knurled steel screw cap with a small ring on top, a thin riveted steel band round its "
    "middle; standing upright, turned a little so the cap's top shows. A vial, not a bottle with a neck, not a flask, "
    "no spout, no cork, no label, no handle."
)
TITLE_WIDE = (
    "Key art for the title screen of an original dark industrial role-playing game. No lettering at all: the game "
    "puts its own title and buttons over it. Use the character design from the first image (the young woman on the far "
    "left of the line-up, Neri, with her hooked glaive: short choppy black hair with one copper-wrapped braid, "
    "welder's goggles pushed up, a weathered rust-orange mechanic's jacket cropped at the waist worn on both shoulders "
    "with the sleeves pushed up and a dark teal band round each upper sleeve, a dark teal work shirt, a riveted steel "
    "bracer on her left forearm, a tool harness with a coiled line at her hip, dark canvas trousers, heavy buckled "
    "boots; no shoulder armour) and the world, palette, light and finish of the second image (the same game). "
    "The picture, wide 2:1: night over a huge industrial city, seen from high up. In the lower middle-right, Neri "
    "stands at a steel railing on a high rooftop gantry, seen from behind and a little to her left. She is small and "
    "some way from the viewer: from her boots to the top of her head she fills only about one sixth of the "
    "picture's height, with a wide stretch of wet gantry deck below and around her and the railing running away to "
    "both sides; the city and the reactor dominate, not her. Her right hand holds the glaive upright beside her, its "
    "hooked blade up and its three small crystals glowing; she looks out across the city toward Reactor Nine. Reactor Nine rises huge and dark in "
    "the right half of the picture, a few kilometres away: a colossal stepped cylinder of concrete and dark steel "
    "wrapped in pipes, catwalks and condenser columns, a blue-white glow pouring up from its crown into the steam, "
    "pinpricks of amber floodlight and small red warning lights up its flanks, steam plumes rising from it. Below and "
    "between, the city: a dense, warm carpet of thousands of small lights over low rooftops, sheds, chimney stacks, "
    "tanks, cranes and pipe bridges, a few neon signs as glowing coloured bars without letters, steam rising "
    "everywhere. Over everything a heavy overcast lit dull orange from underneath. The left side of the picture, "
    "about the left two fifths, is calm and darker: dim smog and heavy cloud over a fainter stretch of distant city, "
    "with no strong shapes or bright lights, a quiet area where the title and buttons will sit. Mood: lonely, "
    "resolute, beautiful: the city at night seen from far away. "
    + FINISH.replace("background", "key-art painting") + " " + BANNED
)
TITLE_TALL = (
    "Repaint the same scene as the first image as a tall portrait picture, 1:2, for a phone's title screen, with no "
    "lettering at all. Same place, same night, same palette, light and finish; Neri exactly as in the first image and "
    "the second image (her design: short black hair with a copper-wrapped braid, goggles pushed up, rust-orange "
    "cropped jacket on both shoulders with teal bands on the sleeves, teal shirt, tool harness, the hooked glaive "
    "with three glowing crystals; no shoulder armour). Composition for the tall frame: Neri at the steel railing in the "
    "lower part of the picture, seen from behind and a little to her left, small and some way from the viewer (from "
    "her boots to the top of her head only about one eighth of the picture's height, with wet gantry deck below her), "
    "the glaive upright in her right hand; the city and the reactor dominate, not her. Reactor Nine rising huge and "
    "dark in the middle of the picture "
    "beyond the city, its blue-white glow pouring up from its crown into the steam, amber floodlights and red warning "
    "lights on its flanks; the warm carpet of city lights below; heavy overcast lit dull orange from underneath. The "
    "upper third of the picture is calm and darker: heavy cloud and dim smog with no strong shapes or bright lights, "
    "a quiet area where the title and buttons will sit. "
    + FINISH.replace("background", "key-art painting") + " " + BANNED
)


def ui_jobs():
    t = {"background": "transparent", "output_format": "png", "image_size": {"width": 1024, "height": 1024}, "quality": "high"}
    jobs = [{"name": "core_fire_h1", "endpoint": T2I, "out": "art-src/ui/core_fire_h1.png", "keep_json": True,
             "input": {"prompt": ICON + " " + CRYSTAL + CORES["fire"] + " " + BANNED, **t}}]
    for k in ("wind", "frost", "mend"):
        jobs.append({"name": f"core_{k}_h1", "endpoint": EDIT, "out": f"art-src/ui/core_{k}_h1.png", "keep_json": True,
                     "input": {"prompt": SAME_AS + ICON + " " + CRYSTAL + CORES[k] + " " + BANNED,
                               "image_urls": ["@art-src/ui/core_fire_h1.png"], **t}})
    jobs.append({"name": "core_volt_h1", "endpoint": EDIT, "out": "art-src/ui/core_volt_h1.png", "keep_json": True,
                 "input": {"prompt": SAME_AS + ICON + " " + CRYSTAL + CORES["volt"] + " " + BANNED_VOLT,
                           "image_urls": ["@art-src/ui/core_fire_h1.png"], **t}})
    jobs.append({"name": "tonic_h1", "endpoint": T2I, "out": "art-src/ui/item_tonic_h1.png", "keep_json": True,
                 "input": {"prompt": ICON + " " + TONIC + " " + BANNED, **t}})
    for name, q in (("title_wide_m1", "medium"), ("title_wide_h1", "high")):
        jobs.append({"name": name, "endpoint": EDIT, "out": f"art-src/ui/{name}.png", "keep_json": True,
                     "input": {"prompt": TITLE_WIDE, "image_urls": ["@concept/02-cast-c.png", "@concept/01-keyframe-a.png"],
                               "image_size": {"width": 3840, "height": 1920}, "quality": q, "output_format": "png"}})
    jobs.append({"name": "title_tall_h1", "endpoint": EDIT, "out": "art-src/ui/title_tall_h1.png", "keep_json": True,
                 "input": {"prompt": TITLE_TALL, "image_urls": ["@art-src/ui/title_wide_h1.png", "@concept/02-cast-c.png"],
                           "image_size": {"width": 1920, "height": 3840}, "quality": "high", "output_format": "png"}})
    return jobs


def main():
    deck = arena_jobs("arena_deck", DECK, "concept/03-battle-a.png")
    core = arena_jobs("arena_core", CORE, "concept/01-keyframe-a.png")
    json.dump(deck, open(os.path.join(SPECS, "arena_deck.json"), "w"), indent=1)
    json.dump(core, open(os.path.join(SPECS, "arena_core.json"), "w"), indent=1)
    ui = ui_jobs()
    json.dump(ui, open(os.path.join(SPECS, "ui.json"), "w"), indent=1)
    print("wrote", len(deck) + len(core), "arena jobs,", len(ui), "ui jobs")


if __name__ == "__main__":
    main()
