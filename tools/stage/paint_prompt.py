import json
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))

LAYOUT = (
    "Repaint the FIRST image as a finished pre-rendered background for an original dark industrial role-playing game. "
    "The first image is a rough 3D layout render of the level, made with the exact camera of the game: keep its camera, "
    "perspective and framing exactly, and keep every element where it is and the size it is. Every floor edge, step, stair, "
    "railing, column, pipe, wall, the pipe elbow and the round door must stay in exactly the same place in the frame, with "
    "the same outline, so the finished painting lines up with the layout render pixel for pixel: do not move, add, remove, "
    "widen or narrow any walkable floor, stair, railing, column or the pipe elbow, and do not add new floors, bridges or "
    "stairs. Replace the plain grey shapes with fully detailed, believable materials. Take ONLY the finish, the palette, the "
    "lighting mood and the atmosphere from the SECOND image (a concept painting of the same place); its layout is different "
    "and must not be copied. "
)

PLACE = (
    "The place: the outside of a power company's reactor, Reactor Nine, at night, high above a huge industrial city. "
    "What the layout shows, from the lower left to the upper right: at the bottom left a wet steel loading dock with "
    "puddles, a freight lift cage hanging on its cables at the dock's left end, and a low loading shed with a closed "
    "roll-up shutter behind the dock; a broad flight of grated steel steps up to a wide stained concrete deck with six "
    "shallow round coolant pools in steel rims glowing blue-white, thin steam rising off them; on the deck's right a massive "
    "wall of reactor machinery with a small recess in it, squat flat-headed tanks and pipe runs on top; behind the deck a "
    "deep pipe trench full of rusty pipes; a sloped grated ramp at the right crossing the trench up to a narrow grated "
    "catwalk (the pipe gallery) that runs left along a wall of pipes and valve handwheels; one great pipe elbow rising out "
    "of the trench in front of the catwalk, arching over it and diving into the terrace behind (keep it exactly as drawn); "
    "at the catwalk's left end a landing and a small tiled workers' rest alcove, warmly lit, with a bench, a row of "
    "lockers and a white wall-mounted first-aid cabinet with a small green light; a second flight of grated steps up to "
    "Condenser Row: three tall cylindrical condenser columns of dark riveted steel with banded joints standing on the "
    "near side of a grated walkway, each with a thick pipe looping from its domed top back into the reactor wall; on the "
    "right a short final flight up to the top platform before a colossal round blast door of dark steel set in the "
    "reactor's wall, with locking lugs around its rim and a thick round glass port glowing blue-white, and to its right, "
    "standing in front of the ring's lower right edge, the manual shutdown lever: one big lever with a red grip rising from "
    "a squat steel box (the only lever in the picture). Three plain notice boards (on the deck's back rail, on the catwalk wall "
    "and on the condenser walkway wall) carry only blurred, unreadable marks. Dark steel railings on every open edge, "
    "with small red warning lights on their posts. Amber rectangular floodlight boxes on wall brackets exactly where the "
    "layout shows bright lights, throwing warm pools of light onto the floors; short amber strip lights under the "
    "platforms' front edges. Hazard chevrons painted on the edges of the dock and the deck. The reactor's own glow (pools "
    "and door port) is clean cold blue-white, never green. Below everything the reactor's dark battered base falls away. "
    "In the upper left, far below beyond the railings, the city at night: a dense carpet of low industrial rooftops, sheds, "
    "chimney stacks, squat tanks, cranes and pipe bridges, thousands of small warm and a few cold lights, a few neon bars "
    "and shapes in pink and cyan with no letters, steam rising everywhere, smog lit dull orange from underneath; far off, "
    "one other domed reactor glows blue-white through the haze. "
)

FINISH = (
    "Finish: the dense, moody, highly detailed look of a late-1990s pre-rendered role-playing game screen brought up to "
    "modern AAA standard: wet dark steel and stained concrete, rust streaks and grime, wet floors mirroring the amber "
    "lights, teal-black shadows, thin steam drifting through the light beams, believable materials and lighting with a "
    "matte painter's hand over them, deep atmosphere, subtle film grain. Night, dark but always readable: every floor of "
    "the route is lit well enough that a small figure could be seen anywhere along it, nothing on the route is pure "
    "black, and the floors stay clear and uncluttered (no crates, barrels or objects standing on the walkable floors). "
    "No people, no creatures. No interface, no border, no frame, no text. "
)

BANNED = (
    "Do not show any of these anywhere: lanterns, hanging lamps, caged lamps or old-fashioned lamp posts; bells; "
    "lighthouses or a tower with a searchlight or sweeping searchlight beams; trains, rail tracks, carriages or stations; "
    "high-rise tower blocks or skyscrapers with grids of lit windows; lightning-bolt signs or electric arcs drawn as bolts; "
    "telephones, intercoms or handsets; radios, radio masts, aerials, dish antennas or radio telescopes; oil-drum fires, "
    "campfires, flames from stacks, lava or molten metal; animals, birds, cats, dogs, bats, moths, frogs or insects of any "
    "kind; rockets or missile-shaped tanks; boilers or tanks with spouts; airships, blimps or balloons; a big wheel on the "
    "skyline; a ringed planet or a ringed logo; fireworks; stars or shooting stars; snowflakes; plants, leaves or lily pads "
    "on the pools; flying drones; readable text, letters, numbers or logos. "
)


REFINE = (
    "Repaint the FIRST image (a draft painting of a game level) as the finished painting at full quality, with richer and "
    "sharper detail everywhere. Keep its camera, framing, composition, palette, lighting and mood, and keep every element "
    "exactly where it is and the size it is. The SECOND image is the exact 3D layout render of the same level, made with "
    "the game's camera: every floor edge, step, stair, railing, column, pipe, wall, the pipe elbow and the round door must "
    "line up with it exactly; where the draft departs from the layout, follow the layout. Do not move, add, remove, widen "
    "or narrow any walkable floor, stair, railing, column or the pipe elbow. "
)


DAWN_LEAD = (
    "Edit this painting of a game level. The result must be the same image exactly: the same camera, framing and "
    "composition, and every deck, floor edge, step, stair, railing and railing post, pipe, the great pipe elbow, column, "
    "tank, door, wall, the lift cage, every roof and every distant building in exactly the same place, at the same size "
    "and with the same outline, so the edited picture lines up with the original pixel for pixel. Do not move, add, "
    "remove, resize, simplify or redraw any object, and keep every rivet, seam, stain, rust streak and texture. Change ONLY "
    "the light, the sky and the weather. "
)
DAWN_PLACE = (
    "The picture shows the outside of a reactor high above a huge industrial city: a wet steel loading dock with a freight "
    "lift cage at the lower left, a flight of grated steps up to a concrete deck with six round coolant pools in steel "
    "rims, a pipe trench, a grated catwalk with one great pipe elbow arching over it, a small tiled rest alcove, three tall "
    "riveted condenser columns on a walkway, a short final stair up to a platform before a colossal round blast door with "
    "a round glass port, and the shutdown lever with a red grip to the door's right. "
)
DAWN_LIGHT = (
    "The new time: early morning just after sunrise, the reactor has just been shut down. The smog has broken. Low, warm "
    "golden sunlight comes from the upper left and rakes across the reactor's walls, decks, pipes and columns, with long "
    "soft shadows falling toward the lower right; sunlit faces glow warm gold, shadowed faces are soft cool blue-grey, "
    "never black. The sky at the top is clearing to pale blue, with peach and soft gold low down and a few thin "
    "clouds. The city far below at the upper left lies in soft pale morning haze, its low rooftops, stacks and tanks "
    "catching the gold light, with only a few small lights still on and no neon. The reactor is shut down: the six "
    "coolant pools are dark, still water reflecting the pale sky, with no glow at all; the blast door's round port is dark "
    "glass reflecting the morning; every floodlight box and strip light is switched off (plain unlit fittings); the "
    "small red warning lights on the railing posts are off. Steam is thin, white and wispy, lit by the sun. Wet steel, "
    "puddles and wet concrete catch the gold light. Still the same dense, worn industrial place, now calm and quiet. "
    "No people, no creatures. "
)
DAWN_BANNED = (
    "Do not draw the sun itself: no sun disc, no sun with rays, no sunburst or flower-like sun, no lens flare. No birds of "
    "any kind, no flocks, no gulls, no rainbow, no kites. "
)


def dawn_job(name, src="@art-src/stages/reactor/paint/finish_b.png"):
    return {
        "name": name,
        "endpoint": "openai/gpt-image-2.6/sunburst/edit",
        "out": f"art-src/stages/reactor/paint/{name}.png",
        "keep_json": True,
        "input": {
            "prompt": DAWN_LEAD + DAWN_PLACE + DAWN_LIGHT + DAWN_BANNED + BANNED,
            "image_urls": [src],
            "image_size": {"width": 3072, "height": 2304},
            "quality": "high",
            "output_format": "png",
        },
    }


def job(name, quality, extra="", lead=LAYOUT, images=("@art-src/stages/reactor/guide_clay.png", "@concept/01-keyframe-a.png")):
    return {
        "name": name,
        "endpoint": "openai/gpt-image-2.6/sunburst/edit",
        "out": f"art-src/stages/reactor/paint/{name}.png",
        "keep_json": True,
        "input": {
            "prompt": lead + PLACE + FINISH + BANNED + extra,
            "image_urls": list(images),
            "image_size": {"width": 3072, "height": 2304},
            "quality": quality,
            "output_format": "png",
        },
    }


def main():
    jobs = [
        job("draft_a", "medium"),
        job("draft_b", "medium"),
        job("finish_a", "high"),
        job("finish_b", "high", lead=REFINE, images=("@art-src/stages/reactor/paint/draft_b.png", "@art-src/stages/reactor/guide_clay.png"),
            extra="The small box at the left of the round door is a plain electrical cabinet, not a lever. "),
    ]
    out = os.path.join(ROOT, "tools", "specs", "stage_reactor_paint.json")
    with open(out, "w") as f:
        json.dump(jobs, f, indent=1)
    print("wrote", out, "prompt length", len(jobs[0]["input"]["prompt"]))
    dawn = [dawn_job("dawn_a"), dawn_job("dawn_b"), dawn_job("dawn_c")]
    out = os.path.join(ROOT, "tools", "specs", "stage_reactor_dawn.json")
    with open(out, "w") as f:
        json.dump(dawn, f, indent=1)
    print("wrote", out, "prompt length", len(dawn[0]["input"]["prompt"]))


if __name__ == "__main__":
    main()
