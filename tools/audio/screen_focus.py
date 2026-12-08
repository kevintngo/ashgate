#!/usr/bin/env python3
import concurrent.futures as cf
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE)))
sys.path.insert(0, HERE)
import fal
from screen import listenable, parse_json

Q = {
    "piano": """Listen to this instrumental track. Is a PIANO playing anywhere? Be careful: a hammered dulcimer (strings struck
with small hammers; brighter, thinner and more metallic than a piano, with a jangling shimmer and often rapid repeated or
tremolo notes) and a concert harp (plucked; soft attack, no hammer) are expected in this music and are NOT pianos.
Only answer yes if you hear the specific sound of a piano (felt hammers, full sustained keyboard chords, pedal resonance).
Reply with JSON only: {"present": <bool>, "confidence": <0-1>, "could_be_dulcimer_or_harp": <bool>, "where": "<m:ss-m:ss or none>", "reasoning": "<one sentence>"}""",
    "bells": """Listen to this instrumental track. Is there any bell, glockenspiel, celesta, music box, tubular bell, gong,
chime or wind chime anywhere, or any metal hit or synthesiser tone that rings with a sustained pitched tone like a
bell? Be careful: a concert harp playing high notes or harmonics, and short, dull, unpitched hits on steel plates and
pipes (industrial percussion), are expected in this music and are NOT bells. Answer yes for a real bell-family sound
or a bell-like ringing tone.
Reply with JSON only: {"present": <bool>, "confidence": <0-1>, "could_be_harp_or_handpan": <bool>, "what": "<instrument or none>", "where": "<m:ss-m:ss or none>", "reasoning": "<one sentence>"}""",
    "cello": """Listen to the low and middle string parts of this instrumental track. Is a cello (or cello section) playing?
Tell cello apart from viola (higher, more nasal) and double bass (an octave lower, a deep foundation). Only say yes if you
can actually hear a cello timbre, not because a string orchestra usually includes one.
Reply with JSON only: {"present": <bool>, "confidence": <0-1>, "where": "<m:ss-m:ss or none>", "reasoning": "<one sentence>"}""",
    "melody": """Listen to the melodies in this instrumental track. Does any melody quote or closely resemble a specific,
well-known existing piece of music (classical, film, game, folk or pop)? Generic genre similarity does not count; only a
recognisable tune or motif does. Name the piece only if you are confident.
Reply with JSON only: {"resembles_known_piece": <bool>, "piece": "<title or none>", "closeness": "<exact quote | close paraphrase | loose similarity | none>", "confidence": <0-1>, "where": "<m:ss-m:ss or none>", "reasoning": "<one sentence>"}""",
}
PRO, FLASH = "google/gemini-3.1-pro-preview", "google/gemini-3.8-flash"
MODELS = [(PRO, 0.0), (PRO, 0.8), (FLASH, 0.0)]


def out_path(f):
    stem = os.path.basename(os.path.dirname(os.path.abspath(f))) + "_" + os.path.basename(f).rsplit(".", 1)[0]
    return os.path.join(HERE, "screen", "focus", stem + ".json")


def load(f):
    try:
        old = json.load(open(out_path(f)))
    except FileNotFoundError:
        return {}
    res = {}
    for q, outs in old.items():
        for o in outs:
            if "error" in o:
                continue
            res.setdefault(q, {}).setdefault((o["_model"], float(o.get("_temp", 0.0))), o)
    return res


def votes(f):
    have = load(f)
    return {q: [have.get(q, {}).get(mt) for mt in MODELS] for q in Q}


def main():
    files = sys.argv[1:]
    os.makedirs(os.path.join(HERE, "screen", "focus"), exist_ok=True)
    have = {f: load(f) for f in files}
    jobs = [(f, q, m, t) for f in files for q in Q for m, t in MODELS if (m, t) not in have[f].get(q, {})]
    urls = {f: fal.upload(listenable(f)) for f in {j[0] for j in jobs}}
    print(f"{len(jobs)} questions to ask")

    def one(j):
        f, q, m, t = j
        try:
            r = fal.run("openrouter/router/audio", {"model": m, "audio_url": urls[f], "prompt": Q[q], "temperature": t,
                                                   "reasoning": True}, label=f"{os.path.basename(f)}:{q}", timeout=900)
            return j, parse_json(r.get("output", ""))
        except Exception as e:
            return j, {"error": str(e)[:300]}
    with cf.ThreadPoolExecutor(8) as ex:
        for (f, q, m, t), out in ex.map(one, jobs):
            out["_model"], out["_temp"] = m, t
            if "error" in out:
                print("  error", f, q, m, t, out["error"][:120])
                continue
            have[f].setdefault(q, {})[(m, t)] = out
    for f in files:
        qs = {q: [have[f].get(q, {}).get(mt) for mt in MODELS if mt in have[f].get(q, {})] for q in Q}
        json.dump(qs, open(out_path(f), "w"), indent=1)
        print(f"== {f}")
        for q, outs in qs.items():
            key = "resembles_known_piece" if q == "melody" else "present"
            yes = sum(1 for o in outs if o.get(key))
            detail = " | ".join(
                f"{'Y' if o.get(key) else 'n'}{o.get('confidence', '')}"
                + (f" {o.get('piece')}/{o.get('closeness')}" if q == "melody" and o.get(key) else "")
                + (f" {o.get('what')}" if q == "bells" and o.get(key) else "")
                + (" (maybe dulcimer/harp)" if o.get("could_be_dulcimer_or_harp") or o.get("could_be_harp_or_handpan") else "")
                + (f" @{o.get('where')}" if o.get(key) else "")
                for o in outs)
            print(f"   {q:7s} yes {yes}/{len(outs)}  {detail}")


if __name__ == "__main__":
    main()
