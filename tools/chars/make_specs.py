#!/usr/bin/env python3
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EP = "openai/gpt-image-2.6/sunburst/edit"
SHEET_A = "@concept/02-cast-a.png"
SHEET_C = "@concept/02-cast-c.png"

BANNED = (
    "Do not show any of these anywhere: lanterns, hanging lamps, caged lamps or lamp posts; bells; trains or rails; "
    "tower blocks; lightning-bolt signs or electric arcs drawn as bolts; telephones, intercoms or handsets; radios, "
    "radio masts, aerials or dish antennas; rockets or missile shapes; kettles or boilers with spouts; fireworks; "
    "ringed planets or ringed logos; snowflakes; animals, birds or insects of any kind (no wings, no stingers, no "
    "yellow-and-black bee stripes on anything that flies); musical instruments."
)

GROUND = (
    "Plain flat light-grey background (a seamless even mid-light grey, about #bcbcbc), no floor line, no horizon, no "
    "scenery, no cast shadow, no drop shadow, no contact shadow, no reflections. Flat, even, soft diffuse lighting "
    "from the front, like an overcast studio, so every colour and material reads as it really is: no strong "
    "highlights, no rim light, no coloured light, no glow halos or bloom around the glowing parts (they are simply "
    "bright flat colour). One subject only, the whole of it in frame with a clear margin on every side, centred. "
    "Stylised-realistic modern AAA game character finish: detailed steel, leather and canvas with honest wear, "
    "matching the reference painting. No captions, labels, logos, watermarks or any writing except where stated. "
)

REF_INTRO = (
    "Make a clean reference picture of one design for an image-to-3D model generator. The first image is a crop of "
    "the design from the approved character line-up in the second image; keep its design, shapes, colours, "
    "materials, markings and proportions exactly as painted there, and change only the pose, view, lighting and "
    "background as described. "
)

SUBJECT = {
    "trooper": (
        "The subject: a Corvane security trooper, an adult man of ordinary human build and proportions (1.8 m, a "
        "little taller than an average woman, not a giant, not bulky), dressed exactly as in the first image: a long "
        "dark armoured coat in charcoal and slate falling to mid-shin, open at the front below the belt so his "
        "trouser legs show between the coat panels; riveted steel shoulder plates; a riveted segmented chest plate "
        "over padded plates; a broad belt with a square buckle and a riveted pouch on each hip; plated forearm "
        "guards; heavy armoured gloves; a riveted knee guard; heavy black boots. A smooth rounded full-face helmet "
        "with one narrow horizontal glowing amber visor slit and a round disc over each ear; no face visible. In his "
        "right hand a short black stun baton with two glowing amber bands near its tip. On his left forearm a small "
        "rectangular steel shield with bevelled corners and worn diagonal yellow and dark hazard stripes, strapped "
        "flat to the outside of the forearm. "
        "Pose and view: seen from the front, square-on, at eye level, standing straight in a relaxed A-pose: both "
        "arms held out from the body at about 35 degrees, elbows very slightly bent, hands well clear of the coat; "
        "the right fist holding the baton pointing straight down; the left hand open with the fingers spread apart, "
        "the shield on the outside of the left forearm; legs straight and slightly apart, feet a little wider than "
        "the hips, toes forward. The whole figure from helmet to boots, symmetrical stance. "
    ),
    "drone": (
        "The subject: a hovering security drone, a machine, 0.8 m across, exactly as in the first image: a squat "
        "rounded armoured pod of riveted plates in scuffed grey steel and dark red, a carry handle on top, the "
        "stencilled number 072 in worn white on the front upper plate, one round red glowing lens eye low on the "
        "front in a steel bezel, one small ducted fan on each side (a round steel duct with fan blades inside, "
        "mounted on a short strut), and two thin jointed prod arms dangling below, each ending in a sharp steel "
        "point. No wings, no stripes, no legs, no tail. "
        "View: a clean three-quarter front view at eye level (turned about 30 degrees to the left), the whole drone "
        "in frame, the prod arms hanging straight down, both fans level and fully visible. "
    ),
    "crawler": (
        "The subject: a heavy six-legged security robot the size of a big dog (1.6 m long, 0.9 m tall), exactly as "
        "in the first image: a low domed shell of thick riveted plates in dark steel and worn maroon, worn yellow "
        "and dark hazard chevrons on the rear flank, a slit sensor band glowing amber under the front rim of the "
        "shell; six short jointed armoured legs, three on each side, all clearly separate, each with a blocky foot; "
        "one big hydraulic claw arm with a two-pronged steel pincer, and one small claw arm with a small pincer, "
        "both reaching forward from the front under the shell. It has no tail and nothing trailing behind it. "
        "View: a clean three-quarter front view from slightly above eye level, the front of the robot turned "
        "toward the viewer and to the left, all six legs visible and standing on the same level, both claw arms "
        "held forward and slightly open, clear of the legs. "
    ),
    "warden": (
        "The subject: the Warden, a towering two-legged guard machine 3.4 m tall, exactly as in the first image: "
        "heavy riveted plates of dark steel; shoulders like great curved pipe elbows with worn yellow and dark "
        "hazard chevrons; a round thick glass port in the centre of its chest, ringed with bolts, behind which "
        "blue-white light glows; a low riveted domed helm sunk between the shoulders with one narrow glowing amber "
        "visor slit; two short round exhaust stacks rising from its back behind the head; its right arm (on the "
        "viewer's left) a massive piston ram: a heavy riveted cylinder sleeve in dark red-brown steel with hazard "
        "chevrons over bright steel piston rods ending in a blocky octagonal steel ram head; its left arm (on the "
        "viewer's right) ending in a three-fingered steel clamp; slatted cooling shutters down both flanks of the "
        "hips, closed; ribbed cables trailing from its limbs; massive armoured legs with blocky feet. "
        "Pose and view: seen from the front, square-on, at eye level, standing straight in a relaxed A-pose: both "
        "arms held out from the body at about 35 degrees so they are clearly separated from the torso and hips, "
        "the ram arm pointing down and outward, the clamp hand open with its three fingers spread; legs straight "
        "and apart, feet planted flat, toes forward. The whole figure from the exhaust stacks to the feet. "
    ),
    "crate": (
        "The subject: a squat Corvane supply crate, 0.8 m tall, exactly as in the first image: riveted steel box "
        "with reinforced corner plates, a flat lid with a small glowing blue-white status light on its front edge, "
        "two steel latches on the front, the stencilled number 284 in worn white on the front, a band of worn "
        "yellow and dark hazard stripes along the bottom of the front. Closed. "
        "View: a clean three-quarter front view from slightly above, so the front, one side and the top of the lid "
        "are all visible. "
    ),
    "glaive": (
        "The subject: the hook-glaive from the first image, a 2 m polearm built from reactor tools: a long steel pipe "
        "haft with a ringed steel butt cap at the bottom, wrapped in dark brown cord in the middle section; at the "
        "top a steel housing with three small sockets stacked one above the other on one face, each socket holding a "
        "faceted crystal that glows blue-white; above the housing a long curved, hooked steel blade with a ground "
        "bright edge, curving out and down to one side like a hook. Exactly the design in the first image. "
        "View: the glaive alone, nobody holding it, standing perfectly straight and vertical with the blade at the "
        "top, seen exactly side-on so the blade is a flat profile and the three crystals face the viewer, no "
        "perspective, the whole weapon from the butt cap to the blade tip in frame. "
    ),
    "neri": (
        "The subject: Neri, the hero, a former reactor mechanic, a lean, capable woman in her late twenties, 1.72 m, "
        "exactly as in the first image: warm brown skin, short choppy black hair with one copper-wrapped braid, "
        "grey-green eyes, welder's goggles pushed up on her forehead; a weathered rust-orange mechanic's jacket "
        "cropped at the waist, worn on both shoulders, sleeves pushed up to the elbows, a dark teal band around each "
        "upper sleeve; under it a dark teal crew-neck work shirt; a riveted steel bracer on her left forearm; a tool "
        "harness with steel buckles and a coiled line at her hip; fingerless gloves; dark canvas trousers with knee "
        "guards tucked into heavy buckled boots. No shoulder armour, no pauldron, no high collar. "
        "Her hands are empty: no weapon, no glaive, no staff, nothing held. "
        "Pose and view: seen from the front, square-on, at eye level, standing straight in a relaxed A-pose: both "
        "arms held out from the body at about 35 degrees, elbows very slightly bent, palms facing down and slightly "
        "back, fingers spread apart; legs straight and slightly apart, feet a little wider than the hips, toes "
        "forward; face looking straight ahead with a calm, neutral expression. The whole figure from her hair to "
        "her boots. "
    ),
}

SIZE = {
    "trooper": (1024, 1536),
    "neri": (1024, 1536),
    "warden": (1024, 1536),
    "drone": (1536, 1024),
    "crawler": (1536, 1024),
    "crate": (1024, 1024),
    "glaive": (768, 2304),
}

EXTRA_TEXT = {"drone": "The only writing is the stencilled number 072. ", "crate": "The only writing is the stencilled number 284. "}


def ref_job(cid, quality, n, sheet=SHEET_A):
    w, h = SIZE[cid]
    prompt = REF_INTRO + SUBJECT[cid] + GROUND + EXTRA_TEXT.get(cid, "") + BANNED
    tag = "m" if quality == "medium" else "h"
    return {
        "name": f"{cid}_ref_{tag}{n}",
        "endpoint": EP,
        "out": f"art-src/chars/refs/{cid}_ref_{tag}{n}.png",
        "keep_json": True,
        "input": {
            "prompt": prompt,
            "image_urls": [f"@art-src/chars/crops/{cid}.png", sheet],
            "image_size": {"width": w, "height": h},
            "quality": quality,
            "output_format": "png",
        },
    }


PORTRAIT = {
    "neri": "Neri's head and shoulders, three-quarter view, looking slightly toward the viewer: warm brown skin, short "
    "choppy black hair with one copper-wrapped braid, grey-green eyes, welder's goggles pushed up on her forehead, the "
    "collar of her rust-orange jacket and dark teal crew-neck shirt. Calm, determined expression.",
    "trooper": "the Trooper's helmeted head and shoulders, three-quarter view: the smooth rounded full-face helmet "
    "with its one narrow glowing amber visor slit and ear discs, the raised collar and riveted shoulder plates of the "
    "dark armoured coat.",
    "drone": "the Drone's front, filling the frame: the rounded armoured pod in scuffed grey and dark red with the "
    "round red glowing lens eye in the centre, the stencilled 072 above it, the edges of the two ducted fans at the "
    "sides.",
    "crawler": "the Crawler's front, filling the frame: the low riveted domed shell in dark steel and worn maroon, the "
    "slit sensor band glowing amber under its front rim, the tops of its claw arms.",
    "warden": "the Warden's helm and upper chest, filling the frame: the low riveted domed helm with its narrow "
    "glowing amber visor slit, the great pipe-elbow shoulders with hazard chevrons, the top of the round glass chest "
    "port glowing blue-white, an exhaust stack behind.",
}


NO_HALO = (" Keep the background flat and dark right up to the silhouette: no glow, halo, haze, light bloom or "
           "spotlight behind or around the subject; the rim light touches only the subject's own edges.")


def portrait_job(cid, quality, n, src, extra=""):
    tag = "m" if quality == "medium" else "h"
    prompt = (
        "Paint a small square character portrait for a game's turn-order bar, in exactly the style, finish and "
        "colours of the design in the first image (a reference of the character) and the approved line-up in the "
        "second image. Show " + PORTRAIT[cid] + " Centred, large in the frame, a clear strong silhouette that still "
        "reads when shown tiny (44 pixels). Lit by a cool soft key light from the upper left and a warm amber rim "
        "light from behind on the right. Plain dark background: a smooth near-black blue-grey (about #12161c) with "
        "no pattern, no scenery, no frame, no border, no text." + extra + " " + BANNED
    )
    return {
        "name": f"portrait_{cid}_{tag}{n}",
        "endpoint": EP,
        "out": f"art-src/chars/portraits/portrait_{cid}_{tag}{n}.png",
        "keep_json": True,
        "input": {
            "prompt": prompt,
            "image_urls": [src, SHEET_C if cid == "neri" else SHEET_A],
            "image_size": {"width": 1024, "height": 1024},
            "quality": quality,
            "output_format": "png",
        },
    }


def main():
    jobs = []
    for cid in ("trooper", "drone", "crawler", "warden", "crate", "glaive"):
        jobs.append(ref_job(cid, "medium", 1))
        jobs.append(ref_job(cid, "high", 1))
        jobs.append(ref_job(cid, "high", 2))
    for cid in ("neri",):
        jobs.append(ref_job(cid, "medium", 1, SHEET_C))
        jobs.append(ref_job(cid, "high", 1, SHEET_C))
        jobs.append(ref_job(cid, "high", 2, SHEET_C))
    for cid in ("neri", "trooper", "drone", "crawler", "warden"):
        src = f"@art-src/chars/refs/{cid}_ref_h1.png"
        jobs.append(portrait_job(cid, "medium", 1, src))
        jobs.append(portrait_job(cid, "high", 1, src))
    for cid in ("trooper", "drone"):
        jobs.append(portrait_job(cid, "high", 2, f"@art-src/chars/refs/{cid}_ref_h1.png", NO_HALO))
    out = os.path.join(ROOT, "tools", "specs", "chars.json")
    with open(out, "w") as f:
        json.dump(jobs, f, indent=1)
    print(f"wrote {len(jobs)} jobs to {os.path.relpath(out, ROOT)}")


if __name__ == "__main__":
    main()
