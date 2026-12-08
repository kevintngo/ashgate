#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lib
from check import engine_period
from process import ENGINE_XF

OUTD = os.path.join(lib.ROOT, "art-src/audio/_listen_period")
os.makedirs(OUTD, exist_ok=True)
for name in sys.argv[1:]:
    a = lib.decode(os.path.join(lib.ROOT, "public/assets/audio/music", name + ".mp3"), 2)
    per, err = engine_period(a, ENGINE_XF["amb" if name == "amb_field" else "music"])
    p = os.path.join(OUTD, name + ".mp3")
    lib.encode(per, p, 160)
    print(p, f"{len(per) / lib.SR:.2f} s")
