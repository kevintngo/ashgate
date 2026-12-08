#!/usr/bin/env python3
import concurrent.futures as cf
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
import fal
from screen import allowing, heard, listenable, parse_json, sound_length
from screen_focus import FLASH, PRO, Q
from defs import SFX, sfx_brief

PANELS = {
    "fresh": [(PRO, 0.8), (PRO, 0.8), (FLASH, 0.8)],
    "large": [(PRO, 0.0), (PRO, 0.8), (PRO, 0.8), (FLASH, 0.0), (FLASH, 0.8)],
    "three": [(PRO, 0.0), (PRO, 0.8), (FLASH, 0.0)],
    "pro3": [(PRO, 0.0), (PRO, 0.8), (PRO, 0.8)],
    "pro5": [(PRO, 0.0), (PRO, 0.8), (PRO, 0.8), (PRO, 0.8), (PRO, 0.8)],
}
QUESTIONS = dict(Q)
QUESTIONS["tune"] = """Listen carefully to the melodies in this instrumental track. Does any melody follow a specific,
well-known existing tune (classical, film, television, game, folk, pop, or a song such as a birthday song) note for
note or nearly so? Generic genre similarity, a common chord progression or a typical heroic rhythm does not count.
If it does, name the one tune it follows most closely and its source, and estimate how many seconds of our track
follow that tune note for note or nearly (count only those seconds).
Reply with JSON only: {"follows_known_tune": <bool>, "tune": "<title or none>", "source": "<composer, film, game or none>", "matching_seconds": <number, 0 if none>, "where": "<m:ss-m:ss or none>", "confidence": <0-1>, "reasoning": "<one sentence>"}"""
QUESTIONS["sfx_bell"] = """(The clip may have silence before and after the sound; judge only the sound itself.)
Listen to this short sound effect from a video game. Does it contain a bell or a bell-like
ringing tone anywhere: a church, temple or hand bell, a gong, a glockenspiel, a chime or wind chime, a music box, or
a struck metal tone that rings on with a clear sustained musical pitch the way a bell does? A brief metallic shing,
scrape or clang of steel that dies away quickly is NOT a bell; a pitched ring that sings on after the hit is.
Reply with JSON only: {"heard_sound": <bool>, "sound_length_s": <seconds, not counting silence>, "bell_like": <bool>, "confidence": <0-1>, "what": "<what rings, or none>", "ring_seconds": <how long a pitched ring lasts, 0 if none>, "reasoning": "<one sentence>"}"""
QUESTIONS["sfx_banned"] = """(The clip may have silence before and after the sound; judge only the sound itself.)
Listen to this short sound effect from a video game set in a dark industrial city. The game
bans these sounds, lookalikes included: a bell of any kind or a bell-like ringing tone (a struck tone that sings on
with a clear pitch), chimes or wind chimes, glockenspiel, music box, piano, cello; any animal (birds, bees or other
insects, crickets, frogs, owls, bats, wolves or dogs, cats, whales); a train, a telephone, a radio, vinyl crackle, a
firework, a rocket, a kettle whistle, a crackling campfire, thunder or lightning, a volcano, a hot-air balloon burner,
a foghorn, a siren. Ordinary industrial sounds (steel clangs and shings that die away quickly, steam, hydraulics,
electrical hums, gas jets, whooshes) are allowed. Is anything from the banned list clearly there?
Reply with JSON only: {"heard_sound": <bool>, "sound_length_s": <seconds, not counting silence>, "banned_present": <bool>, "which": "<the banned sound, or none>", "confidence": <0-1>, "description": "<one sentence: what you hear>"}"""
QUESTIONS["annoy"] = """This is a background music track for a video game. In the game it loops: players hear it
repeat for long sessions. Listen to the whole track, then answer as an experienced game-audio director.
1. Would this become irritating if it looped for ten minutes? Rate the irritation from 0 (never) to 10 (unbearable).
2. What is the single most irritating element (an instrument, a figure, a register, a sound), and where is it?
3. Is any instrument shrill, whiny, piercing or bell-like? Which, and where?
4. Does the track keep building or getting louder, or does it have risers or big stabs?
5. Is any of these instruments present: piano or electric piano (Rhodes, Wurlitzer or any keyboard with a piano-like
   attack), cello, bells of any kind, chimes, glockenspiel, celesta, music box, vibraphone, marimba, xylophone? Or any
   of these sounds: a train, a telephone, a radio, vinyl crackle, a firework, a rocket, a kettle whistle, a crackling
   campfire, bees or other insects, birds, owls, frogs, bats, wolves or dogs, crickets, whales, cats, thunder, a
   volcano, a hot-air balloon burner, a foghorn?
6. Which is the highest-pitched melodic instrument, and does any melody go above the top of the treble staff (above
   about G5)?
Reply with JSON only: {"would_irritate": <bool>, "irritation": <0-10>, "most_irritating": "<element>",
"most_irritating_where": "<m:ss-m:ss>", "shrill_or_bell_like": <bool>, "shrill_what": "<instrument or none>",
"keeps_building": <bool>, "risers_or_stabs": <bool>, "banned_present": <bool>, "banned_which": "<instrument or sound, or none>",
"banned_where": "<m:ss or none>", "highest_instrument": "<name>", "melody_above_treble_staff": <bool>,
"instruments": ["<each instrument you hear>"], "confidence": <0-1>}"""
QUESTIONS["amb_irritant"] = """This is an ambient background loop for a video game (night outside an industrial reactor
above a city). Players hear it loop for long sessions under the music. Listen to the whole clip. Is there any whine
(a sustained high-pitched tone), whistle, or hiss (steady high noise like steam or tape hiss) that would become
irritating over ten minutes? What is the single most irritating element? Is anything from this list present: bells,
chimes, birds, insects, crickets, frogs, owls, bats, dogs or wolves, a train, a telephone, a radio, a kettle whistle, a
crackling campfire, a foghorn, thunder?
Reply with JSON only: {"irritating": <bool>, "irritation": <0-10>, "whine": <bool>, "hiss": <bool>,
"hiss_level": "<none, faint, noticeable or strong>", "most_irritating": "<element>", "banned_present": <bool>,
"banned_which": "<sound or none>", "description": "<one sentence>", "confidence": <0-1>}"""
QUESTIONS["sfx_real"] = """(The clip may have silence before and after the sound; judge only the sound itself.)
Listen to this short sound effect from a video game. It is meant to be: "{brief}"
Answer as an experienced game sound designer.
1. Does it sound like a real recording of that, or synthetic, toy-like or cartoonish? Rate realism from 0 (not at
   all) to 5 (indistinguishable from a real recording).
2. Played loudly on a phone speaker, would any part be harsh, painful or piercing (a shrill crack, a fizzy top end, an
   ear-stinging spike)? Which part?
3. Is there a bell or a bell-like ringing tone: a struck tone that rings on with a clear, sustained musical pitch? A
   brief dry metallic spang, clang or zing that dies away at once is NOT a bell.
4. Is anything from this banned list clearly there, lookalikes included: bells, chimes, piano, cello, any animal
   (birds, insects, frogs, owls, bats, dogs or wolves, cats, whales), a train, a telephone, a radio, vinyl crackle, a
   firework, a rocket, a kettle whistle, a crackling campfire, thunder or lightning, a volcano, a hot-air balloon
   burner, a foghorn, a siren?
5. How many separate shots or impacts do you hear?
Reply with JSON only: {"heard_sound": <bool>, "sound_length_s": <seconds, not counting silence>, "description": "<one plain sentence: what you actually hear>", "realistic": <0-5>, "harsh": <bool>, "harsh_what": "<which part, or none>", "bell_like": <bool>, "banned_present": <bool>, "banned_which": "<which, or none>", "events": <number>, "confidence": <0-1>}"""
KEY = {"sfx_real": "harsh", "annoy": "would_irritate", "amb_irritant": "irritating", "melody": "resembles_known_piece", "tune": "follows_known_tune", "sfx_bell": "bell_like",
       "sfx_banned": "banned_present"}


def stem(f):
    return os.path.basename(os.path.dirname(os.path.abspath(f))) + "_" + os.path.basename(f).rsplit(".", 1)[0]


def sfx_name(f):
    b = os.path.basename(f).rsplit(".", 1)[0]
    for c in (re.sub(r"_[tc]\d+$", "", b), re.sub(r"_\d+$", "", b), b):
        if c in SFX:
            return c
    return None


def prompt_for(q, f):
    p = QUESTIONS[q]
    name = sfx_name(f) if q.startswith("sfx_") else None
    if "{brief}" in p:
        if not name:
            raise SystemExit(f"no sound effect named like {f}")
        p = p.replace("{brief}", sfx_brief(name))
    return allowing(p, name)


def main():
    q, panel, label, files = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
    outdir = os.path.join(HERE, "screen", "panel", label)
    os.makedirs(outdir, exist_ok=True)
    urls = {f: fal.upload(listenable(f)) for f in files}
    jobs = [(f, i, m, t) for f in files for i, (m, t) in enumerate(PANELS[panel])]

    def one(j):
        f, i, m, t = j
        try:
            r = fal.run("openrouter/router/audio", {"model": m, "audio_url": urls[f], "prompt": prompt_for(q, f),
                                                   "temperature": t, "reasoning": True},
                        label=f"{os.path.basename(f)}:{q}", timeout=900)
            out = parse_json(r.get("output", ""))
            out["_cost"] = (r.get("usage") or {}).get("cost")
        except Exception as e:
            out = {"error": str(e)[:300]}
        out["_model"], out["_temp"], out["_vote"] = m, t, i
        return f, out
    res = {f: [] for f in files}
    with cf.ThreadPoolExecutor(8) as ex:
        for f, out in ex.map(one, jobs):
            res[f].append(out)
    key = KEY.get(q, "present")
    for f, outs in res.items():
        outs.sort(key=lambda o: o["_vote"])
        if q.startswith("sfx_"):
            n = sound_length(f)
            for o in outs:
                if "error" not in o and not heard(o, n):
                    o["_untrusted"] = f"did not hear the clip (said {o.get('sound_length_s')} s, measured {n:.2f} s)"
        json.dump({"question": q, "panel": panel, "votes": outs}, open(os.path.join(outdir, f"{stem(f)}.{q}.json"), "w"), indent=1)
        ok = [o for o in outs if "error" not in o and "_untrusted" not in o]
        yes = [o for o in ok if o.get(key)]
        print(f"== {stem(f)}  {q}: yes {len(yes)}/{len(ok)}" + (f"  ({len(outs) - len(ok)} votes dropped: error or did not hear the clip)" if len(ok) < len(outs) else ""))
        for o in ok:
            extra = ""
            if q == "tune" and o.get(key):
                extra = f" {o.get('tune')} / {o.get('source')} ({o.get('matching_seconds')} s @{o.get('where')})"
            elif q == "melody" and o.get(key):
                extra = f" {o.get('piece')} / {o.get('closeness')}"
            elif q == "annoy":
                extra = (f" irr {o.get('irritation')} | worst: {str(o.get('most_irritating'))[:70]} @{o.get('most_irritating_where')}"
                         f" | shrill {'Y ' + str(o.get('shrill_what'))[:40] if o.get('shrill_or_bell_like') else 'n'}"
                         f" | builds {'Y' if o.get('keeps_building') else 'n'} risers/stabs {'Y' if o.get('risers_or_stabs') else 'n'}"
                         f" | banned {'Y ' + str(o.get('banned_which')) + ' @' + str(o.get('banned_where')) if o.get('banned_present') else 'n'}"
                         f" | top {o.get('highest_instrument')} {'ABOVE staff' if o.get('melody_above_treble_staff') else ''}")
            elif q == "amb_irritant":
                extra = (f" irr {o.get('irritation')} whine {'Y' if o.get('whine') else 'n'} hiss {o.get('hiss_level')}"
                         f" | worst: {str(o.get('most_irritating'))[:60]} | banned {o.get('banned_which') if o.get('banned_present') else 'n'}"
                         f" :: {str(o.get('description'))[:80]}")
            elif q == "sfx_real":
                extra = (f" real {o.get('realistic')} | harsh {'Y ' + str(o.get('harsh_what'))[:40] if o.get('harsh') else 'n'}"
                         f" | bell {'Y' if o.get('bell_like') else 'n'} | banned {o.get('banned_which') if o.get('banned_present') else 'n'}"
                         f" | ev {o.get('events')} :: {str(o.get('description'))[:90]}")
            elif q == "sfx_bell" and o.get(key):
                extra = f" {o.get('what')} ({o.get('ring_seconds')} s)"
            elif q == "sfx_banned":
                extra = f" {o.get('which') if o.get(key) else ''} :: {str(o.get('description', ''))[:80]}"
            elif q == "bells" and o.get(key):
                extra = f" {o.get('what')} @{o.get('where')}"
            elif o.get(key):
                extra = f" @{o.get('where')}"
            print(f"   {o['_model'].split('/')[-1]:24s} t{o['_temp']}  {'YES' if o.get(key) else 'no '} {o.get('confidence', '')}{extra}")


if __name__ == "__main__":
    main()
