#!/usr/bin/env python3
import os
import sys

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lib
from lib import SR

ROOT = os.path.dirname(os.path.dirname(HERE))
RAW = os.path.join(ROOT, "art-src", "audio")


def src(rel):
    return lib.decode(os.path.join(RAW, rel), 1)[:, 0]


def first_event(a, rel_db=-20.0, length=0.35, pre=0.01):
    e = lib.env_db(a[:, None] if a.ndim == 1 else a)
    i = int(np.argmax(e > e.max() + rel_db))
    hop = len(a) / len(e)
    s = max(0, int(i * hop - pre * SR))
    return a[s: s + int(length * SR)]


def slow(a, factor):
    up = int(round(factor * 100))
    return resample_poly(a, up, 100)


def lp(a, f):
    return sosfilt(butter(4, f, btype="low", fs=SR, output="sos"), a)


def hpf(a, f):
    return sosfilt(butter(2, f, btype="high", fs=SR, output="sos"), a)


def norm(a, peak_db=-6.0):
    return a * 10 ** (peak_db / 20) / (np.max(np.abs(a)) + 1e-12)


def place(out, a, t, gain_db=0.0):
    i = int(t * SR)
    if i + len(a) > len(out):
        out = np.concatenate([out, np.zeros(i + len(a) - len(out))])
    out[i: i + len(a)] += a * 10 ** (gain_db / 20)
    return out


def fade(a, fin, fout):
    a = a.copy()
    n1, n2 = int(fin * SR), int(fout * SR)
    if n1:
        a[:n1] *= np.sin(0.5 * np.pi * np.arange(n1) / n1) ** 2
    if n2:
        a[-n2:] *= np.cos(0.5 * np.pi * np.arange(n2) / n2) ** 2
    return a


def glide(f0, f1, dur, partials=(1.0, 0.5, 0.3, 0.18, 0.1), curve=1.0, seed=1):
    n = int(dur * SR)
    t = np.arange(n) / n
    rng = np.random.default_rng(seed)
    wob = 1 + 0.004 * np.sin(2 * np.pi * 5.3 * np.arange(n) / SR) + 0.002 * np.cumsum(rng.normal(0, 1, n)) / np.sqrt(n)
    f = f0 * (f1 / f0) ** (t ** (1 / curve)) * wob
    ph = 2 * np.pi * np.cumsum(f) / SR
    out = np.zeros(n)
    for k, amp in enumerate(partials, 1):
        out += amp * np.sin(k * ph) * (k * f < SR / 2 - 1000)
    return out


def buzz(dur, f0=100.0, seed=2):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    saw = 2 * ((f0 * tt + 0.3 * rng.normal(0, 0.002, n).cumsum()) % 1.0) - 1
    a = np.sign(saw) * np.abs(saw) ** 0.5
    a = sosfilt(butter(2, [250, 4500], btype="band", fs=SR, output="sos"), a)
    a *= 0.6 + 0.4 * (rng.random(n // 220 + 1).repeat(220)[:n] > 0.35)
    return fade(a, 0.004, 0.06)


def surge_cast():
    sw = [hpf(lib.trim(src(f"sfx/strike_swing_t{k}.mp3")[:, None], -36, -46)[:, 0], 70.0) for k in (1, 2, 3)]
    sw = [norm(x) for x in sw]
    sw[2] = norm(slow(sw[2], 1.08))
    out = np.zeros(int(0.1 * SR))
    out = place(out, sw[0], 0.0, -2.5)
    out = place(out, sw[1], 0.45, -1.5)
    out = place(out, sw[2], 0.95, 0.0)
    return fade(out, 0.002, 0.15)


def trooper_attack():
    sw = norm(hpf(lib.trim(src("sfx/strike_swing_t2.mp3")[:, None], -36, -46)[:, 0], 70.0))
    crack = norm(first_event(src("sfx/art_frost_t1.mp3"), length=0.3))
    pk = int(np.argmax(np.abs(sw))) / SR
    out = place(np.zeros(1), sw, 0.0, -3.0)
    out = place(out, fade(crack, 0.0, 0.08), pk + 0.04, 0.0)
    out = place(out, norm(buzz(0.2)), pk + 0.09, -9.0)
    return fade(out, 0.002, 0.08)


def battle_wipe():
    sw = norm(hpf(lib.trim(src("sfx/strike_swing_t3.mp3")[:, None], -36, -46)[:, 0], 70.0))
    thump = norm(hpf(lp(first_event(src("sfx/break_t2.mp3"), length=0.4), 320.0), 60.0))
    pk = int(np.argmax(np.abs(sw))) / SR
    out = place(np.zeros(1), sw, 0.0, 0.0)
    out = place(out, fade(thump, 0.0, 0.15), pk + 0.12, -6.0)
    return fade(out, 0.002, 0.1)


def latch_clunk(factor):
    return norm(fade(slow(first_event(src("sfx/cache_open_t2.mp3"), length=0.3), factor), 0.0, 0.06))


def boss_overload_tick():
    w = glide(160.0, 1300.0, 0.9, partials=(1.0, 0.35, 0.2, 0.1), curve=0.7)
    env = np.linspace(0.0, 1.0, len(w)) ** 1.6
    w = norm(hpf(w * env, 120.0))
    out = place(np.zeros(1), fade(w, 0.02, 0.01), 0.0, -8.0)
    out = place(out, latch_clunk(1.15), 0.9, 0.0)
    return fade(out, 0.0, 0.05)


def core_shutdown():
    total = 9.6
    out = np.zeros(int(total * SR))
    out = place(out, latch_clunk(1.3), 0.0, 0.0)
    steam = norm(lib.trim(src("sfx/boss_vent_t2.mp3")[:, None], -36, -50)[:, 0])
    out = place(out, fade(steam, 0.01, 0.4), 0.25, -5.0)
    w = glide(700.0, 45.0, 8.4, partials=(1.0, 0.45, 0.25, 0.12, 0.06), curve=2.2, seed=4)
    w = norm(hpf(w, 35.0)) * np.concatenate([np.ones(int(5.0 * SR)), np.linspace(1, 0, int(3.4 * SR))])[:len(w)]
    out = place(out, fade(w, 0.25, 0.5), 0.35, -12.0)
    bed = src("amb/amb_field_t1.mp3")[int(2.0 * SR): int((2.0 + total) * SR)]
    gain = np.interp(np.arange(len(bed)) / SR, [0, 1.0, 3.0, 8.5, total], [0.0, 1.0, 1.0, 0.0, 0.0])
    bed = norm(bed) * gain
    out = place(out, bed[: len(out)], 0.0, -10.0)
    return fade(out, 0.0, 0.8)


VOLT_AT = 0.40


def onset_from_quiet(a, rel_db=-30.0):
    e = lib.env_db(a[:, None], 0.001)
    i = int(np.argmax(e > e.max() + rel_db))
    j = max(0, i - 10) + int(np.argmin(e[max(0, i - 10): i + 1]))
    return j * 0.001


def volt_lead(k, length=0.40):
    a = hpf(src(f"parts/volt_lead_t{k}.mp3"), 300.0)
    e = lib.env_db(a[:, None], 0.025)
    end = (int(np.max(np.nonzero(e > e.max() - 6)[0])) + 1) * 0.025
    seg = a[max(0, int((end - length) * SR)): int(end * SR)]
    ramp = 10 ** (np.linspace(-18.0, 0.0, len(seg)) / 20)
    return fade(seg * ramp, 0.015, 0.0)


def volt_crack(k, length=1.6):
    a = hpf(src(f"sfx/art_volt_t{k}.mp3"), 30.0)
    on = onset_from_quiet(a)
    s = max(0, int((on - 0.002) * SR))
    return a[s: s + int(length * SR)], on - s / SR


def rms_max(a, win=0.025):
    return lib.env_db(a[:, None], win).max()


def art_volt():
    out = []
    for lead_k, crack_k in ((4, 13), (1, 9), (3, 2), (1, 13)):
        crack, on = volt_crack(crack_k)
        crack = crack / 10 ** (rms_max(crack) / 20)
        lead = volt_lead(lead_k)
        lead = lead * 10 ** ((-12.0 - rms_max(lead[-int(0.1 * SR):])) / 20)
        lead = np.concatenate([lead, lead[-int(0.03 * SR):][::-1] * np.linspace(1, 0, int(0.03 * SR))])
        start = VOLT_AT - 0.40
        mix = place(np.zeros(1), lead, start, 0.0)
        mix = place(mix, crack, VOLT_AT - on, 0.0)
        out.append(fade(mix, 0.0, 0.12))
    return out


RECIPES = {"art_volt": art_volt, "surge_cast": surge_cast, "trooper_attack": trooper_attack, "battle_wipe": battle_wipe,
           "boss_overload_tick": boss_overload_tick, "core_shutdown": core_shutdown}


def main():
    names = sys.argv[1:] or list(RECIPES)
    import subprocess
    for n in names:
        made = RECIPES[n]()
        for c, a in enumerate(made if isinstance(made, list) else [made], 1):
            a = norm(a, -1.0)[:, None]
            p = os.path.join(RAW, "sfx", f"{n}_c{c}.wav")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f64le", "-ac", "1", "-ar", str(SR), "-i", "-",
                            "-c:a", "pcm_s16le", p], input=a.astype(np.float64).tobytes(), check=True)
            st = lib.stats(a)
            print(f"{n}_c{c:<14d} {st['dur']:.2f}s peak {st['peak_dbfs']:.1f} dBFS  loud {st['lufs_max_m']:.1f}  cen {st['centroid_hz']:.0f} Hz")


if __name__ == "__main__":
    main()
