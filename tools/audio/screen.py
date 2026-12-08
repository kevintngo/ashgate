#!/usr/bin/env python3
import base64
import concurrent.futures as cf
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "tools"))
sys.path.insert(0, HERE)
import fal
from defs import AMB, MUSIC, SFX, sfx_brief

OUT = os.path.join(HERE, "screen")
SFX_MODEL = "google/gemini-3.1-pro-preview"
MUSIC_MODEL = "google/gemini-3.1-pro-preview"

SFX_PROMPT = """You are checking one generated sound effect for a video game set in a dark industrial city at night,
run by a power company: reactors, pipes, steam, wet steel. The game bans these sounds everywhere, lookalikes
included: bells of any kind and bell-like ringing tones, chimes and wind chimes, piano, cello, any animal (birds and
starlings, bees and other insects, crickets, moths, hummingbirds, frogs, owls, bats, wolves and dogs, cats, whale
song), trains and rail vehicles, telephones, radios (static, tuning), vinyl records (crackle), fireworks, rockets,
kettles (whistle), campfires (crackling fire), thunder or lightning, volcanoes, hot-air balloon burners, foghorns
(lighthouse), sirens. The sound designer wants:

"{text}"

{pad_note}Listen to the whole clip. Reply with JSON only, no prose, in exactly this shape:
{{"description": "<one plain sentence: what you actually hear>",
 "sound_length_s": <how long the sound itself lasts, in seconds, not counting silence>,
 "match": <1-5, how well it matches the request: 5 = exactly, 3 = roughly, 1 = not at all>,
 "events": <how many separate sound events (hits, steps, taps) you hear>,
 "forbidden": {{"bell": <true if any bell or bell-like ringing tone: church bell, handbell, gong, tubular bell, glockenspiel, music box>,
               "chime": <true if chimes or wind chimes>,
               "piano": <true if piano>,
               "melody_or_music": <true if a musical melody or chord progression is played>,
               "animal": <true if any bird, starling, insect, bee or hummingbird buzz, cricket, frog, owl, wolf or dog, bat, cat, whale or other animal sound>,
               "speech": <true if spoken or sung words>,
               "electronic_beep": <true if a synthetic beep or UI bleep>,
               "other_banned": <true if anything else from the banned list: thunder or lightning, a firework or rocket, a train or rail vehicle, a telephone, radio static or tuning, vinyl record crackle, a kettle whistle, a crackling campfire, a volcano, a hot-air balloon burner, a foghorn, a siren or alarm>,
               "which": "<which banned sound, if any; empty if none>"}},
 "problems": "<anything odd: distortion, clipping, abrupt cut, long silence, wrong material; empty if none>"}}
"""

MUSIC_PROMPT = """You are a music supervisor screening a generated instrumental track for a video game before it
ships. The game's rules forbid these sounds in its music: piano (any piano or keyboard piano), cello, bells of any
kind (church bells, tubular bells, handbells, glockenspiel, celesta, music box, sleigh bells, bell-like mallet
percussion such as vibraphone, glockenspiel-like synths), and chimes or wind chimes. Nothing else from the game's
banned list may be heard either: animal sounds (birds, bees and insects, crickets, frogs, owls, bats, wolves or dogs,
cats, whale song), trains, telephones, radio static, vinyl crackle, fireworks, rockets, kettle whistles, crackling
fire, thunder, foghorns or sirens.

The intended palette is: warm analogue synthesiser pads and pulses, concert harp or hammered dulcimer carrying the
tune, violins, violas and double basses, French horns and low brass, frame drums and dull industrial hits on steel
plates and pipes. A metal hit that rings with a sustained pitched tone like a bell, or a bell-like synth patch,
counts as bells. Report what you actually hear, not what is intended.

Brief for this track: "{summary}"

Listen to the whole track. Reply with JSON only, no prose, in exactly this shape:
{{"instruments": [{{"name": "...", "confidence": <0-1>, "where": "<m:ss-m:ss or whole>"}}],
 "piano": {{"present": <bool>, "confidence": <0-1>, "where": "..."}},
 "cello": {{"present": <bool>, "confidence": <0-1>, "where": "..."}},
 "bells": {{"present": <bool>, "confidence": <0-1>, "where": "..."}},
 "chimes": {{"present": <bool>, "confidence": <0-1>, "where": "..."}},
 "sung_words": {{"present": <bool>, "where": "..."}},
 "other_banned": {{"present": <bool>, "what": "<which, or none>", "where": "..."}},
 "meter": "<e.g. 4/4, 6/8, free>", "tempo_bpm": <number or null>,
 "mood": "<a few words>", "matches_brief": <1-5>,
 "notes": "<anything a careful listener would flag: abrupt changes, glitches, an existing famous melody>"}}
"""

AU_PROMPT = ("List every musical instrument you can hear in this track, then say plainly whether you hear any "
             "piano, any cello, any bells (including glockenspiel, celesta, music box, tubular bells) or any chimes, "
             "and roughly where. Also say whether anyone sings words.")


def parse_json(s):
    m = re.search(r"\{.*\}", s, re.S)
    if not m:
        return {"raw": s}
    try:
        return json.loads(m.group(0))
    except json.JSONDecodeError:
        return {"raw": s}


def data_uri(path):
    mime = "audio/wav" if path.lower().endswith(".wav") else "audio/mpeg"
    return f"data:{mime};base64," + base64.b64encode(open(path, "rb").read()).decode()


LISTEN = os.path.join(ROOT, "art-src/audio/_listen")
MIN_LISTEN_S = 6.0


def listenable(path):
    sys.path.insert(0, HERE)
    import numpy as np
    import lib
    a = lib.decode(path, 2)
    if len(a) >= MIN_LISTEN_S * lib.SR:
        return path
    os.makedirs(LISTEN, exist_ok=True)
    stem = os.path.basename(os.path.dirname(os.path.abspath(path))) + "_" + os.path.basename(path).rsplit(".", 1)[0]
    out = os.path.join(LISTEN, f"{stem}_{int(os.path.getmtime(path))}.mp3")
    if not os.path.exists(out):
        b = np.zeros((int(MIN_LISTEN_S * lib.SR), 2))
        s = int(0.5 * lib.SR)
        b[s:s + len(a)] = a
        lib.encode(b, out, 192)
    return out


def sound_length(path):
    sys.path.insert(0, HERE)
    import lib
    return len(lib.trim(lib.decode(path, 1), -40.0, -40.0, pre=0.0, post=0.0)) / lib.SR


def heard(result, length):
    if result.get("heard_sound") is False or result.get("match") == 0:
        return False
    est = result.get("sound_length_s")
    if not isinstance(est, (int, float)):
        return True
    return abs(est - length) <= max(0.6, 0.6 * length)


PAD_NOTE = ("(The clip may have silence before and after the sound; judge only the sound itself. If you hear no "
            "sound at all, say so in the description and give match 0.)\n")


def ask(model, path, prompt, big=False):
    path = listenable(path)
    url = fal.upload(path)
    r = fal.run("openrouter/router/audio", {"model": model, "audio_url": url, "prompt": prompt, "temperature": 0,
                                           "reasoning": True}, label=os.path.basename(path), timeout=900)
    out = parse_json(r.get("output", ""))
    out["_model"] = model
    out["_cost"] = (r.get("usage") or {}).get("cost")
    return out


def allowing(prompt, name):
    allow = SFX.get(name, {}).get("allow", ()) if name else ()
    for ph in allow:
        prompt = prompt.replace(ph + ", ", "").replace(", " + ph, "")
    if allow:
        prompt += f"\n(For this one sound, {' and '.join(allow)} is allowed and is not a banned sound.)\n"
    return prompt


def screen_sfx(path, text, name=None):
    return ask(SFX_MODEL, path, allowing(SFX_PROMPT.format(text=text, pad_note=PAD_NOTE), name))


def screen_music(path, summary):
    return {"gemini": ask(MUSIC_MODEL, path, MUSIC_PROMPT.format(summary=summary), big=True)}


def take_name(path):
    return os.path.basename(path).rsplit(".", 1)[0]


def screen_final(force):
    man = json.load(open(os.path.join(ROOT, "src/data/sounds.json")))
    base = os.path.join(ROOT, "public/assets/audio")
    jobs = []
    for name, e in man["sfx"].items():
        for f in e["files"]:
            out = os.path.join(OUT, "final", f.replace("/", "_") + "@pro.json")
            jobs.append(("sfx", name, os.path.join(base, f), SFX_MODEL, out))
    for name, e in man["music"].items():
        out = os.path.join(OUT, "final", e["file"].replace("/", "_") + "@pro.json")
        jobs.append(("music", name, os.path.join(base, e["file"]), MUSIC_MODEL, out))
    jobs = [j for j in jobs if force or not os.path.exists(j[4])]
    os.makedirs(os.path.join(OUT, "final"), exist_ok=True)

    def one(j):
        kind, name, path, model, out = j
        if kind == "sfx":
            r = ask(model, path, allowing(SFX_PROMPT.format(text=sfx_brief(name), pad_note=PAD_NOTE), name))
            r["_brief"] = sfx_brief(name)
        elif name in MUSIC:
            r = {"gemini": ask(model, path, MUSIC_PROMPT.format(summary=MUSIC[name]["summary"]), big=True)}
        else:
            r = ask(model, path, SFX_PROMPT.format(text=AMB[name].get("brief") or AMB[name]["text"], pad_note=PAD_NOTE), big=True)
        json.dump(r, open(out, "w"), indent=1)
        return r
    with cf.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(one, j): j for j in jobs}
        for f in cf.as_completed(futs):
            kind, name, path, model, out = futs[f]
            try:
                r = f.result()
                g = r.get("gemini", r)
                if "forbidden" in g:
                    fl = [k for k, v in g["forbidden"].items() if v is True]
                    print(f"{os.path.basename(out):42s} match={g.get('match')} flags={fl} {g['forbidden'].get('which') or ''} :: {g.get('description', '')[:90]}", flush=True)
                else:
                    fl = [k for k in ("piano", "cello", "bells", "chimes", "sung_words", "other_banned")
                          if isinstance(g.get(k), dict) and g[k].get("present")]
                    print(f"{os.path.basename(out):42s} flags={fl} brief={g.get('matches_brief')} :: {g.get('notes', '')[:120]}", flush=True)
            except Exception as e:
                print(f"FAIL {os.path.basename(out)}: {str(e)[:300]}", flush=True)


def main():
    if sys.argv[1:2] == ["final"]:
        return screen_final("--force" in sys.argv)
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    force = "--force" in sys.argv
    kind, names = args[0], set(args[1:])
    defs = {"sfx": SFX, "music": MUSIC, "amb": AMB}[kind]
    jobs = []
    pat = re.compile(r"^(.*)_[tc]\d+$")
    for p in sorted(glob.glob(os.path.join(ROOT, "art-src/audio", kind, "*_t*.mp3")) +
                    glob.glob(os.path.join(ROOT, "art-src/audio", kind, "*_c*.wav"))):
        t = take_name(p)
        if not pat.match(t):
            continue
        name = pat.match(t).group(1)
        if name not in defs or (names and name not in names):
            continue
        out = os.path.join(OUT, kind, t + ".json")
        if os.path.exists(out) and not force:
            continue
        jobs.append((p, name, out))
    os.makedirs(os.path.join(OUT, kind), exist_ok=True)

    def one(job):
        p, name, out = job
        if kind == "music":
            r = screen_music(p, defs[name]["summary"])
        elif kind == "sfx":
            r = screen_sfx(p, sfx_brief(name), name)
            r["_brief"] = sfx_brief(name)
        else:
            r = screen_sfx(p, defs[name].get("brief") or defs[name]["text"])
            r["_brief"] = defs[name].get("brief") or defs[name]["text"]
        json.dump(r, open(out, "w"), indent=1)
        return r

    with cf.ThreadPoolExecutor(max_workers=6 if kind != "music" else 3) as ex:
        futs = {ex.submit(one, j): j for j in jobs}
        for f in cf.as_completed(futs):
            p, name, out = futs[f]
            try:
                r = f.result()
                if kind == "music":
                    g = r["gemini"]
                    flags = [k for k in ("piano", "cello", "bells", "chimes", "sung_words")
                             if isinstance(g.get(k), dict) and g[k].get("present")]
                    print(f"{take_name(p):22s} flags={flags} brief={g.get('matches_brief')} meter={g.get('meter')}", flush=True)
                else:
                    fl = [k for k, v in (r.get("forbidden") or {}).items() if v is True]
                    print(f"{take_name(p):24s} match={r.get('match')} ev={r.get('events')} flags={fl} :: {r.get('description', r.get('raw', ''))[:110]}", flush=True)
            except Exception as e:
                print(f"FAIL {take_name(p)}: {str(e)[:300]}", flush=True)


if __name__ == "__main__":
    main()
