#!/usr/bin/env python3
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EDIT = "openai/gpt-image-2.6/sunburst/edit"
SHEET = "@concept/02-cast-a.png"

BANNED = (" Do not paint any of these: lanterns, lamps or hanging lights of any kind; bells or anything bell-shaped; a lighthouse; "
          "jellyfish; whales; lily pads; frogs; bats; owls; moths; bees; black cats; wolves; birds; sunflowers; campfires or any "
          "fire; lightning; snow or snowflakes; stars, planets or a night sky; balloons; rockets; trains or rails; telephones, "
          "radios or antennas; tower blocks or modern buildings; large spoked wheels; volcanoes; pianos or other musical "
          "instruments; kettles or teapots; fireworks; skulls or bones of any kind.")

BARNACLES = ("Any barnacles are small ridged acorn barnacles: closed little pale cones with fine vertical ridges and a slit top, in "
             "tight clusters; never round white lumps with dark holes, nothing that could look like a tiny skull.")

STYLE = ("painted in exactly the same gouache-and-oil brushwork, palette and finish as the reference model sheet: confident, loose, "
         "visible brushwork and painted texture on every surface, matte painted materials with a soft pearl sheen, luminous colour "
         "that is never neon, the hand-painted finish of a prestige animated feature, not a glossy digital render.")

SHEET_LIGHT = ("Flat, even, shadowless light from the front: no cast shadows, no dark side, no rim light, no strong highlights, so every "
               "surface shows its true painted colour, like a texture reference for a 3D model. Orthographic, at the subject's own mid "
               "height, no perspective distortion. Every part solid with a clear, clean silhouette: no loose floating wisps, no steam, "
               "no glow, no motion lines. Transparent background: no floor, no ground shadow, no paper texture, no height lines, no "
               "text, no labels, no captions, no frame.")

TWO_VIEWS = ("Two views of the same character, side by side at exactly the same scale and size, the soles of the feet on the same "
             "level, with clear empty space between them and nothing overlapping: on the LEFT half of the picture the FRONT view, "
             "facing straight toward the viewer; on the RIGHT half the BACK view of the very same pose, seen straight from behind. ")

A_POSE = ("Standing in a relaxed symmetrical A-pose for rigging: the arms straight and held out and down at about 35 degrees from "
          "the body, well clear of the torso and the hips, palms facing down and slightly back, fingers relaxed, slightly spread "
          "and clearly visible, hands EMPTY; legs straight and slightly apart, feet flat, toes pointing forward; head level, "
          "looking straight ahead. ")

CHARS = {
    "neri": dict(
        name="NERI",
        desc=("NERI, the hero, a tide-reader woman in her late twenties, 1.72 m, athletic and sure-footed. Warm brown skin, short "
              "wind-tousled black hair cut above the jaw with one thin copper-wrapped braid hanging in front of her right shoulder, "
              "grey-green eyes, a calm, confident, friendly face with natural adult proportions. A fitted sleeveless jerkin of oiled "
              "deep-teal sailcloth with small brass buckles down the front, over a cream wrap shirt whose sleeves are rolled to the "
              "elbows; a broad belt of braided cord with brass clasps and two leather pouches at the hips (nothing else hangs from "
              "it); loose sand-coloured trousers gathered into laced brown leather sea-boots that reach just below the knee; "
              "forearms wrapped in pale rope from wrist to elbow; a short capelet of overlapping iridescent pearl-shell scales on "
              "her LEFT shoulder only (so it appears on the right side of the picture in the front view, and on the left side of "
              "the picture in the back view); her right shoulder is bare of armour. She carries nothing: no weapon, no glaive, no "
              "staff, no bag in her hands. She is an original design that does not resemble any existing game or film character."),
        pose=A_POSE, views=TWO_VIEWS, size=(2048, 1536)),
    "wrackling": dict(
        name="WRACKLING",
        desc=("WRACKLING, 1.5 m: a hunched, lanky shambler woven of wet olive-green kelp and golden-brown bladderwrack over a frame "
              "of bleached pale driftwood; thin driftwood legs; long thin driftwood arms with long tangled root fingers; for a face "
              "a cracked pink-cream scallop shell worn as a mask, with two dark round eye holes with a faint amber glint; a few "
              "small barnacles on its shoulders. The kelp clings tightly to its body and limbs in short ragged layers: nothing "
              "hangs loose between the arms and the body or between the legs. " + BARNACLES),
        pose=("Standing in a hunched A-pose that keeps its character: the back bent forward, the shell mask pushed forward, knees "
              "a little bent, legs apart with clear space between them; the long arms hang down and out to the sides at about 35 "
              "degrees from the body, well clear of the torso and the legs, the elbows straight, the long root fingers spread and "
              "visible, ending above knee height and not touching the ground. "),
        views=TWO_VIEWS, size=(2048, 1536)),
    "valvekin": dict(
        name="VALVEKIN",
        desc=("VALVEKIN, a small custodian automaton, 1 m tall including its head: a barrel-shaped body like an upright cask, made "
              "of riveted verdigris copper with copper hoops, its front inlaid with an iridescent nacre fan pattern; short jointed "
              "piston legs with flat round feet; long thin jointed copper arms ending in open wrench pincers; for a head a brass "
              "valve handwheel standing upright on a short neck, facing forward, with one round glass eye set in its hub; two short "
              "vent stubs on its shoulders, with no steam. Barrel-shaped like a cask, with no spout and no lid handle: it must not "
              "read as a kettle."),
        pose=("Standing straight in an A-pose for rigging: the long arms straight and held out and down at about 35 degrees from "
              "the barrel, well clear of it, pincers open; the piston legs straight and slightly apart, feet flat; the handwheel "
              "head upright and facing forward. "),
        views=TWO_VIEWS.replace("character", "automaton"), size=(2048, 1536)),
    "sluicewarden": dict(
        name="THE SLUICEWARDEN",
        desc=("THE SLUICEWARDEN, the boss, a towering guardian automaton 3.4 m tall, broad and heavy: plates of verdigris copper "
              "inlaid with iridescent mother-of-pearl scallop shapes, shoulders like great pipe elbows, a round brass-rimmed "
              "porthole in its chest behind which turquoise seawater churns, a low rounded helm of copper plates with a narrow eye "
              "slit (not a knight's helmet) with a crown of branching rose-coral grown over it; its RIGHT arm (on the left side of "
              "the picture in the front view) is a massive piston ram: a cluster of copper cylinders ending in a flat round ram "
              "head; its LEFT arm ends in a three-fingered hand: exactly three thick fingers in all, two fingers and one thumb, "
              "like a great clamp; short strands of olive kelp clinging close to its limbs and a few small barnacles. " + BARNACLES),
        pose=("Standing straight in an A-pose for rigging: both arms held out and down at about 35 degrees from the body, well "
              "clear of the torso and the legs, the clamp hand open with its three fingers visible; legs straight and apart with "
              "clear space between them, feet flat; the helm level, facing forward. "),
        views=TWO_VIEWS.replace("character", "automaton"), size=(2048, 1536)),
}

PROPS = {
    "ebbhook": dict(
        text=("Prop modelling sheet for a 3D game model, from the reference model sheet: the EBB-HOOK, the hero's weapon, alone, "
              "nobody holding it, exactly as designed there: a tall glaive about 2 m long: one long, perfectly straight, unbroken "
              "haft of pale silvery-brown driftwood bound in a spiral of copper wire, with a short copper ferrule at the bottom end; "
              "at the top end a long single-edged curved blade of translucent sea-glass green, sweeping forward in a crescent with "
              "a hooked tip and a small back spur, set into a copper collar on the haft. Two views side by side at exactly the "
              "same scale, both standing perfectly upright and vertical, the bottom ends level, with clear space between them: on "
              "the LEFT the SIDE view, showing the full curve of the blade flat to the viewer; on the RIGHT the same glaive turned "
              "90 degrees so the blade is seen edge-on as a thin sliver. The whole glaive fits inside the frame from tip to bottom "
              "with a small margin. "),
        size=(1024, 1536)),
    "clam": dict(
        text=("Prop modelling sheet for a 3D game model, from the reference model sheet: the CLAM CACHE alone, exactly as designed "
              "there: a giant fluted clam a metre across, CLOSED, its two heavy scalloped valves with deep radiating ribs meeting "
              "in a wavy lip, iridescent pearly pink, lilac and cream nacre outside; just two or three tiny ridged cone barnacles "
              "near the hinge, nothing under it. Seen from a three-quarter front view, a little from above, the hinge at the back, "
              "the wavy opening facing toward the viewer and to the left. " + BARNACLES + " "),
        size=(1536, 1024)),
    "clam_open": dict(
        text=("Prop modelling sheet for a 3D game model: the SAME giant fluted clam as the first reference picture (the closed "
              "clam modelling sheet), exactly the same shell, size, colours and viewpoint, but now OPEN: the lower valve stays "
              "where it is, the upper valve is raised on its hinge at the back to about 70 degrees, showing the smooth, pearly, "
              "iridescent mother-of-pearl interior of both valves, rose, mint and gold. The inside is EMPTY: no pearl, no flesh, "
              "nothing inside. Seen from a three-quarter front view, a little from above, so the open interior is clearly visible. "
              + BARNACLES + " "),
        size=(1536, 1024)),
    "urnback": dict(
        text=("Creature modelling sheet for a 3D game model, from the reference model sheet: the URNBACK alone, exactly as designed "
              "there: a hermit crab the size of a big dog living in an ancient glazed amphora that lies on its side, cream glaze "
              "with a teal wave band, cracked, with a few small barnacles and its two small loop handles on top; out of the "
              "amphora's mouth the crab's front half: two stalk eyes, one huge armoured claw in coral red (its right claw) and one "
              "small claw, and six stubby jointed coral-red legs, three on each side, standing on the ground and clearly separated "
              "from each other. About 0.8 m tall and 1.1 m long. Seen from a three-quarter front view at its own height, the crab "
              "facing toward the viewer and to the left, the amphora stretching back to the right, every leg visible. "
              + BARNACLES + " "),
        size=(1536, 1024)),
}

PORTRAITS = {
    "neri": ("NERI, the hero (the first figure on the sheet): head and shoulders, three-quarter view turned slightly to the left, "
             "warm brown skin, short wind-tousled black hair with one copper-wrapped braid, grey-green eyes, a calm determined look, "
             "the collar of her deep-teal jerkin over a cream wrap shirt, the pearl-shell capelet on her left shoulder. Backdrop: a "
             "soft, plain, luminous turquoise-teal wash.", "#2f8a8f"),
    "wrackling": ("the WRACKLING: its head and hunched shoulders, three-quarter view turned slightly to the right: the cracked "
                  "pink-cream scallop-shell mask with two dark eye holes and a faint amber glint, wet olive kelp and bladderwrack "
                  "over bleached driftwood, a few small ridged cone barnacles on the shoulders. Backdrop: a soft, plain, deep "
                  "olive-green wash.", "#4f5a2c"),
    "valvekin": ("the VALVEKIN: its handwheel head and the top of its barrel body, three-quarter view turned slightly to the right: "
                 "the brass valve handwheel with one round glass eye in its hub, the riveted verdigris copper barrel with a nacre "
                 "inlay, a shoulder vent. Backdrop: a soft, plain, warm copper-orange wash.", "#b06a3a"),
    "urnback": ("the URNBACK: its face close up, three-quarter view turned slightly to the right: the two stalk eyes, the huge "
                "coral-red armoured claw raised in front, and the rim of the cream amphora with its teal wave band above and behind. "
                "Backdrop: a soft, plain, sandy apricot wash.", "#c98d5a"),
    "sluicewarden": ("THE SLUICEWARDEN: its helm and great shoulders, three-quarter view turned slightly to the right: the low "
                     "rounded copper helm with a narrow eye slit glowing faintly, the crown of branching rose coral over it, the "
                     "pipe-elbow shoulders of verdigris copper inlaid with mother-of-pearl, the top of the chest porthole with "
                     "churning seawater. Backdrop: a soft, plain, deep blue-violet wash.", "#3b3a6e"),
}


def sheet_prompt(k):
    c = CHARS[k]
    return ("Character modelling sheet for a 3D game model, made from the reference model sheet (the first image) and the close "
            "crop of the same design from it (the second image): " + c["desc"] + " " + c["views"] + c["pose"] +
            "Exactly the same design, proportions, costume, colours and materials as on the reference sheet, " + STYLE + " " +
            SHEET_LIGHT + BANNED)


def prop_prompt(k):
    return PROPS[k]["text"] + "Exactly the same design and colours as on the reference sheet, " + STYLE + " " + SHEET_LIGHT + BANNED


def portrait_prompt(k):
    return ("Small painted character portrait for a game's turn-order bar, made from the reference model sheet: " + PORTRAITS[k][0] +
            " Square composition, the head large and centred, filling most of the frame, with a strong clear silhouette and "
            "simple big shapes so that it still reads at 40 pixels across; gentle warm golden key light from the upper left and a "
            "cool teal fill. " + STYLE + " The backdrop is an even soft painted wash with no scenery and no objects. No text, no "
            "border, no frame, no interface." + BANNED)


def main():
    spec = []
    for k in CHARS:
        for r in (1, 2, 3):
            spec.append({"name": f"{k}_sheet_r{r}", "endpoint": EDIT, "out": f"art-src/chars/{k}_sheet_r{r}.png", "keep_json": True,
                         "input": {"prompt": sheet_prompt(k), "image_urls": [SHEET, f"@art-src/chars/ref/{k}_crop.png"],
                                   "image_size": {"width": CHARS[k]["size"][0], "height": CHARS[k]["size"][1]},
                                   "quality": "high", "background": "transparent", "output_format": "png"}})
    for k in PROPS:
        for r in (1, 2, 3):
            refs = [SHEET, f"@art-src/chars/ref/{k if k != 'clam_open' else 'clam'}_crop.png"]
            if k == "clam_open":
                refs = ["@art-src/chars/clam_sheet.png", SHEET]
            spec.append({"name": f"{k}_sheet_r{r}", "endpoint": EDIT, "out": f"art-src/chars/{k}_sheet_r{r}.png", "keep_json": True,
                         "input": {"prompt": prop_prompt(k), "image_urls": refs,
                                   "image_size": {"width": PROPS[k]["size"][0], "height": PROPS[k]["size"][1]},
                                   "quality": "high", "background": "transparent", "output_format": "png"}})
    for k in PORTRAITS:
        for r in (1, 2, 3):
            spec.append({"name": f"portrait_{k}_r{r}", "endpoint": EDIT, "out": f"art-src/chars/portrait_{k}_r{r}.png",
                         "keep_json": True,
                         "input": {"prompt": portrait_prompt(k), "image_urls": [SHEET, f"@art-src/chars/ref/{k}_crop.png"],
                                   "image_size": {"width": 1024, "height": 1024}, "quality": "high", "output_format": "png"}})
    path = os.path.join(ROOT, "tools/specs/chars.json")
    with open(path, "w") as f:
        json.dump(spec, f, indent=1)
    print(len(spec), "jobs ->", path)


if __name__ == "__main__":
    main()
