#!/usr/bin/env python3
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from defs import AMB, MUSIC, MUSIC_PLANS, PARTS, SFX, music_prompt, sfx_text, take_text

HERE = os.path.dirname(os.path.abspath(__file__))
SPECS = os.path.join(HERE, "specs")
RETAKES = os.path.join(HERE, "retakes.json")


def takes(key, default):
    try:
        return max(default, json.load(open(RETAKES)).get(key, 0))
    except FileNotFoundError:
        return default


def main():
    os.makedirs(SPECS, exist_ok=True)
    sfx = []
    for name, d in SFX.items():
        t = takes(f"sfx/{name}", d.get("takes", 2))
        for k in range(1, t + 1):
            sfx.append({
                "name": f"sfx_{name}_t{k}", "endpoint": "elevenlabs/sound-effects/v3",
                "out": f"art-src/audio/sfx/{name}_t{k}.mp3",
                "input": {"text": sfx_text(name, k), "duration_seconds": max(0.5, d["dur"]),
                          "prompt_influence": d.get("influence", 0.55), "output_format": "mp3_44100_192"},
            })
    amb = []
    for name, d in AMB.items():
        for k in range(1, takes(f"amb/{name}", d["takes"]) + 1):
            amb.append({
                "name": f"amb_{name}_t{k}", "endpoint": "elevenlabs/sound-effects/v3",
                "out": f"art-src/audio/amb/{name}_t{k}.mp3",
                "input": {"text": take_text(d, k), "duration_seconds": d["dur"], "loop": d["loop"],
                          "prompt_influence": 0.45, "output_format": "mp3_44100_192"},
            })
    music = []
    for name, d in MUSIC.items():
        for k in range(1, takes(f"music/{name}", d.get("takes", 1)) + 1):
            if (name, k) in MUSIC_PLANS:
                plan = MUSIC_PLANS[(name, k)]
                for c in plan["chunks"]:
                    assert "no piano, no cello, no bells, no chimes" in c["text"].lower(), (name, k)
                music.append({
                    "name": f"music_{name}_t{k}", "endpoint": "elevenlabs/music/v2.5",
                    "out": f"art-src/audio/music/{name}_t{k}.mp3", "keep_json": True, "summary": d["summary"],
                    "input": {"composition_plan": plan, "output_format": "mp3_44100_192"},
                })
                continue
            prompt = music_prompt(name, k)
            assert "no piano, no cello, no bells, no chimes" in prompt.lower(), (name, k)
            music.append({
                "name": f"music_{name}_t{k}", "endpoint": "elevenlabs/music/v2.5",
                "out": f"art-src/audio/music/{name}_t{k}.mp3", "keep_json": True, "summary": d["summary"],
                "input": {"prompt": prompt, "music_length_ms": d["ms"], "force_instrumental": True,
                          "output_format": "mp3_44100_192"},
            })
    parts = []
    for name, d in PARTS.items():
        for k in range(1, takes(f"parts/{name}", d["takes"]) + 1):
            parts.append({
                "name": f"part_{name}_t{k}", "endpoint": "elevenlabs/sound-effects/v3",
                "out": f"art-src/audio/parts/{name}_t{k}.mp3",
                "input": {"text": d["text"], "duration_seconds": max(0.5, d["dur"]),
                          "prompt_influence": d.get("influence", 0.55), "output_format": "mp3_44100_192"},
            })
    for fn, jobs in (("sfx.json", sfx), ("amb.json", amb), ("music.json", music), ("parts.json", parts)):
        with open(os.path.join(SPECS, fn), "w") as f:
            json.dump(jobs, f, indent=1)
        secs = sum(j["input"].get("duration_seconds") or j["input"].get("music_length_ms", 0) / 1000 or
                   sum(c["duration_ms"] for c in j["input"].get("composition_plan", {}).get("chunks", [])) / 1000
                   for j in jobs)
        print(f"{fn:11s} {len(jobs):4d} jobs  {secs:7.1f} s of audio")


if __name__ == "__main__":
    main()
