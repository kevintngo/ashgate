#!/usr/bin/env python3
import json
import os
import sys

import numpy as np
from scipy.signal import welch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lib

ROOT = os.path.dirname(os.path.dirname(HERE))


def harsh_peaks(a, lo=2000.0, hi=4000.0, min_db=3.0):
    m = a.mean(axis=1)
    f, p = welch(m, fs=lib.SR, nperseg=16384, noverlap=8192)
    s = 10 * np.log10(p + 1e-20)
    ref = np.empty_like(s)
    for i, fi in enumerate(f):
        if fi < 50:
            ref[i] = s[i]
            continue
        j0, j1 = np.searchsorted(f, fi * 2 ** (-1 / 6)), np.searchsorted(f, fi * 2 ** (1 / 6))
        ref[i] = np.median(s[j0:max(j1, j0 + 1)])
    ex = s - ref
    out = []
    i = np.searchsorted(f, lo)
    while i < np.searchsorted(f, hi):
        if ex[i] > min_db and ex[i] == ex[max(0, i - 8): i + 9].max():
            half = ex[i] - 3.0
            a_, b_ = i, i
            while a_ > 0 and ex[a_] > half:
                a_ -= 1
            while b_ < len(ex) - 1 and ex[b_] > half:
                b_ += 1
            out.append((float(f[i]), float(ex[i]), float(f[b_] - f[a_])))
            i += 8
        i += 1
    return sorted(out, key=lambda x: -x[1])


def short_term(a, win=3.0, hop=1.0):
    return lib.blocks(a, win, hop)


def measure(path, gain=None):
    a = lib.decode(path, 2)
    L = lib.loud_whole(a)
    st = short_term(a)
    st = st[st > -70]
    n = len(st)
    drift = float(np.mean(st[-n // 3:]) - np.mean(st[: n // 3])) if n >= 6 else 0.0
    m = a.mean(axis=1)
    spec = np.abs(np.fft.rfft(m)) ** 2
    f = np.fft.rfftfreq(len(m), 1 / lib.SR)
    hf = float(10 * np.log10(spec[f > 5000].sum() / spec.sum()))
    pk = harsh_peaks(a)
    r = {"file": os.path.relpath(path, ROOT), "dur_s": round(len(a) / lib.SR, 2), "lufs_i": round(L, 1),
         "tp_dbtp": round(lib.true_peak(a), 1), "lra_db": round(float(np.percentile(st, 95) - np.percentile(st, 10)), 1),
         "st_p95": round(float(np.percentile(st, 95)), 1), "drift_db": round(drift, 1), "hf_above_5k_db": round(hf, 1),
         "harsh_peak": (f"{pk[0][0]:.0f} Hz +{pk[0][1]:.1f} dB ({pk[0][2]:.0f} Hz wide)" if pk else "none")}
    if gain is not None:
        r["gain"] = gain
        r["plays_at_lufs"] = round(L + 20 * np.log10(gain), 1)
        r["plays_st_p95"] = round(r["st_p95"] + 20 * np.log10(gain), 1)
    return r


def main():
    args = sys.argv[1:]
    man = None
    if args and args[0].endswith(".json"):
        man = json.load(open(args[0]))
        args = args[1:]
    for p in args:
        g = None
        if man:
            stem = os.path.basename(p).rsplit(".", 1)[0]
            g = man.get("music", {}).get(stem, {}).get("gain")
        r = measure(p, g)
        print("  ".join(f"{k}={v}" for k, v in r.items()))


if __name__ == "__main__":
    main()
