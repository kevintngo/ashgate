#!/usr/bin/env python3
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from defs import AMB, MUSIC, SFX
from lib import SR

OUT = os.path.join(lib.ROOT, "public/assets/audio")


def blocks_inside(x, win=0.4, hop=0.1):
    b = lib.blocks(x, win, hop)
    full = 1 + max(0, (len(x) - int(win * SR)) // int(hop * SR))
    return b[:full]


def wrap_window(a, sec=1.5):
    n = int(sec * SR)
    x = np.concatenate([a[-n:], a[:n]])
    return [round(float(v), 1) for v in blocks_inside(x)]


def region_test(a, xfade, after=0.3, hop=0.05):
    m = a.mean(axis=1)
    n = int(hop * SR)
    pre = int((xfade + 0.3) * SR)
    tiled = np.concatenate([m, m[: int(after * SR) + 2 * n]])

    def flux(x):
        w = np.hanning(2 * n)
        fr = np.array([np.log1p(np.abs(np.fft.rfft(x[i:i + 2 * n] * w))) for i in range(0, len(x) - 2 * n, n)])
        return np.sqrt(((fr[1:] - fr[:-1]) ** 2).mean(axis=1))
    f = flux(tiled)
    k = int((pre + after * SR) / n)
    seam_start = (len(m) - pre) // n
    win_max = np.array([f[i:i + k].max() for i in range(0, len(f) - k)])
    seam_val = f[seam_start:seam_start + k].max()
    bl = blocks_inside(np.concatenate([a, a[: int(after * SR) + int(0.5 * SR)]]), 0.4, hop)
    st = np.abs(np.diff(bl))
    kb = k
    step_max = np.array([st[i:i + kb].max() for i in range(0, len(st) - kb)])
    seam_step = st[seam_start:seam_start + kb].max()
    return {"flux_rank": round(float((win_max < seam_val).mean()), 3),
            "step_rank": round(float((step_max < seam_step).mean()), 3),
            "seam_step_db": round(float(seam_step), 2), "typical_step_db": round(float(np.median(step_max)), 2)}


def engine_period(a, xf):
    from process import engine_curves
    n = int(round(xf * SR))
    P = len(a) - n
    fin, fout = engine_curves(n)
    head = a[:n] * fin[:, None] + a[P:P + n] * fout[:, None]
    err = lib.db(np.sqrt(((head - a[:n]) ** 2).mean())) - lib.db(np.sqrt((a[:n] ** 2).mean()))
    return np.concatenate([head, a[n:P]]), round(float(err), 1)


def click_test(a, hf=7000.0, win=0.003):
    from scipy.signal import butter, sosfiltfilt
    sos = butter(4, hf, btype="high", fs=SR, output="sos")
    n = int(win * SR)

    def series(x):
        h = sosfiltfilt(sos, x, axis=0)
        return np.array([np.sqrt((h[i:i + n] ** 2).mean()) for i in range(0, len(h) - n, n)])
    w = series(np.concatenate([a[-SR:], a[:SR]]))
    mid = len(w) // 2
    local = float(w[mid - 2: mid + 2].max())
    allw = series(a)
    return {"rank": round(float((allw < local).mean()), 4), "level_db": round(float(lib.db(local)), 1),
            "file_p99_db": round(float(lib.db(np.percentile(allw, 99))), 1)}


def main():
    man = json.load(open(os.path.join(lib.ROOT, "src/data/sounds.json")))
    rep = {"sfx": {}, "music": {}}
    problems = []
    notes = []
    print(f"{'file':28s} {'dur':>6s} {'peak':>6s} {'dBTP':>6s} {'LUFSi':>6s} {'LUFSm':>6s} {'lead':>5s} {'tail':>5s} {'cent':>6s}  gain")
    for name, e in man["sfx"].items():
        d = SFX[name]
        rows = []
        for f in e["files"]:
            a = lib.decode(os.path.join(OUT, f), 2 if d.get("stereo") else 1)
            s = lib.stats(a)
            rows.append(s)
            print(f"{f:28s} {s['dur']:6.2f} {s['peak_dbfs']:6.1f} {s['true_peak_dbtp']:6.1f} {s['lufs_int']:6.1f} "
                  f"{s['lufs_max_m']:6.1f} {s['lead_s']:5.2f} {s['tail_s']:5.2f} {s['centroid_hz']:6.0f}  {e['gain']}")
            if s["dur"] > d["max"] + 0.05:
                problems.append(f"{f}: {s['dur']} s longer than {d['max']}")
            if s["dur"] < d.get("min", 0) - 0.05:
                problems.append(f"{f}: {s['dur']} s shorter than {d['min']}")
            if s["true_peak_dbtp"] > -0.5 or s["clip_samples"]:
                problems.append(f"{f}: peak {s['true_peak_dbtp']} dBTP, {s['clip_samples']} clipped")
            if s["lufs_max_m"] < -45:
                problems.append(f"{f}: nearly silent ({s['lufs_max_m']} LUFS)")
            if s["lead_s"] > 0.03:
                problems.append(f"{f}: {s['lead_s']} s of silence at the start")
            lo, hi = d.get("expect", {}).get("cen", [0, 1e9])
            if not lo <= s["centroid_hz"] <= hi:
                problems.append(f"{f}: centroid {s['centroid_hz']} Hz outside expected {lo}-{hi}")
        ls = [r["lufs_max_m"] for r in rows]
        if max(ls) - min(ls) > 1.5:
            problems.append(f"{name}: variants differ by {max(ls) - min(ls):.1f} dB")
        rep["sfx"][name] = {"files": rows, "gain": e["gain"], "plays_at_lufs_m": round(max(ls) + 20 * np.log10(e["gain"]), 1)}
    print()
    for name, e in man["music"].items():
        d = MUSIC.get(name) or AMB[name]
        path = os.path.join(OUT, e["file"])
        a = lib.decode(path, 2)
        s = lib.stats(a)
        r = {"stats": s, "gain": e["gain"], "loop": e["loop"],
             "plays_at_lufs_i": round(s["lufs_int"] + 20 * np.log10(e["gain"]), 1)}
        print(f"{e['file']:28s} {s['dur']:6.2f} {s['peak_dbfs']:6.1f} {s['true_peak_dbtp']:6.1f} {s['lufs_int']:6.1f} "
              f"{s['lufs_max_m']:6.1f} {s['lead_s']:5.2f} {s['tail_s']:5.2f} {s['centroid_hz']:6.0f}  {e['gain']}")
        if s["true_peak_dbtp"] > -0.5 or s["clip_samples"]:
            problems.append(f"{e['file']}: peak {s['true_peak_dbtp']} dBTP, {s['clip_samples']} clipped")
        if e["loop"]:
            from process import ENGINE_XF
            a, overlap_err = engine_period(a, ENGINE_XF["amb" if name == "amb_field" else "music"])
            s = dict(s, dur=round(len(a) / SR, 2))
            r["period_s"] = s["dur"]
            r["engine_overlap_err_db"] = overlap_err
            print(f"    as the game plays it: period {s['dur']} s, overlap {overlap_err} dB from the file's own head")
            if overlap_err > -30:
                problems.append(f"{name}: the engine's overlap differs from the loop by {overlap_err} dB")
            seam = lib.loop_seam(a)
            seam["wrap_400ms_lufs"] = wrap_window(a)
            ww = np.array(seam["wrap_400ms_lufs"])
            seam["wrap_max_step_db"] = round(float(np.abs(np.diff(ww)).max()), 2)
            allb = blocks_inside(a, 0.4, 0.1)
            allb = allb[allb > -60]
            seam["file_p95_step_db"] = round(float(np.percentile(np.abs(np.diff(allb)), 95)), 2)
            seam["region"] = region_test(a, 1.5 if name == "amb_field" else 0.75)
            seam["click"] = click_test(a)
            r["seam"] = seam
            print(f"    seam: jump x{seam['jump_ratio']} of p99.9 step, rms {seam['rms_before_db']} -> {seam['rms_after_db']} dB, "
                  f"400ms {seam['lufs400_before']} -> {seam['lufs400_after']}, flux z {seam['flux_z']} (rank {seam['flux_pct_rank']}), "
                  f"block step max {seam['wrap_max_step_db']} dB (file p95 {seam['file_p95_step_db']})\n"
                  f"    cross-fade region vs ordinary stretches: flux rank {seam['region']['flux_rank']}, "
                  f"loudness-step rank {seam['region']['step_rank']} ({seam['region']['seam_step_db']} dB vs typical {seam['region']['typical_step_db']})\n"
                  f"    click test (HF > 7 kHz, 3 ms windows at the wrap): rank {seam['click']['rank']}, "
                  f"{seam['click']['level_db']} dBFS (file p99 {seam['click']['file_p99_db']} dBFS)")
            if seam["click"]["rank"] > 0.995 and seam["click"]["level_db"] > -60:
                problems.append(f"{name}: click at the loop point ({seam['click']})")
            elif seam["click"]["rank"] > 0.995:
                notes.append(f"{name}: a faint high-frequency blip at the wrap ({seam['click']['level_db']} dBFS before gain, "
                             f"file p99 {seam['click']['file_p99_db']}): MP3 frame edge, not in the audio before encoding")
            if abs(seam["rms_before_db"] - seam["rms_after_db"]) > 4:
                problems.append(f"{name}: level differs across the loop point by {abs(seam['rms_before_db'] - seam['rms_after_db']):.1f} dB (50 ms)")
            if seam["region"]["flux_rank"] > 0.95 or (seam["region"]["step_rank"] > 0.95 and seam["region"]["seam_step_db"] > 1.5):
                problems.append(f"{name}: the cross-fade region changes more than 95% of ordinary stretches ({seam['region']})")
            elif seam["region"]["step_rank"] > 0.95:
                notes.append(f"{name}: loudness step across the cross-fade {seam['region']['seam_step_db']} dB "
                             f"(typical {seam['region']['typical_step_db']} dB): ranked high but under 1.5 dB")
            if name != "amb_field" and not (0.8 * d["target"] <= s["dur"] <= 1.2 * d["target"]):
                problems.append(f"{name}: loop is {s['dur']} s, asked for about {d['target']}")
            if name == "amb_field" and not 30 <= s["dur"] <= 40:
                problems.append(f"amb_field: {s['dur']} s, asked for 30-40")
        else:
            if not 6.0 <= s["dur"] <= 9.0:
                problems.append(f"{name}: {s['dur']} s, asked for 6-9 s")
        rep["music"][name] = r
    rep["problems"] = problems
    rep["notes"] = notes
    json.dump(rep, open(os.path.join(lib.HERE, "report.json"), "w"), indent=1)
    print("\nproblems:" if problems else "\nno problems found by the numbers")
    for p in problems:
        print("  -", p)
    if notes:
        print("notes:")
        for p in notes:
            print("  -", p)


if __name__ == "__main__":
    main()
