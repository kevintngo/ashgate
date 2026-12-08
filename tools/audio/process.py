#!/usr/bin/env python3
import glob
import json
import os
import re
import sys

import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from defs import AMB, CAT, HP, MUSIC, SFX, sfx_brief
from lib import SR
from screen import heard

HERE = lib.HERE
ROOT = lib.ROOT
RAW = os.path.join(ROOT, "art-src/audio")
OUT = os.path.join(ROOT, "public/assets/audio")
SCREEN = os.path.join(HERE, "screen")
PICKS = os.path.join(HERE, "picks.json")
OVERRIDE = os.path.join(HERE, "picks_override.json")
MUSIC_TP = -1.6

ENGINE_XF = {"music": 3.0, "amb": 2.0}


def engine_curves(n):
    k = np.arange(33) / 32
    pos = np.arange(n) / n * 32
    return np.interp(pos, np.arange(33), np.sin(k * np.pi / 2)), np.interp(pos, np.arange(33), np.cos(k * np.pi / 2))


def frame_nudge(total):
    r = total % 1152
    if r == 0 or r >= 48:
        return 0
    return -r if r <= 24 else 48 - r


def engine_tail(loop, xf):
    n = int(round(xf * SR))
    fin, fout = engine_curves(n)
    g = np.where(fout > 1e-6, (1.0 - fin) / np.maximum(fout, 1e-6), 0.0)
    return np.concatenate([loop, loop[:n] * g[:, None]])


def encode_at(b, path, target, kbps, period=None, measure=None):
    measure = measure or lib.loud_whole
    tp = lib.encode_safe(b, path, kbps, ceil_dbtp=MUSIC_TP)
    got = measure(lib.decode(path, b.shape[1])[: period or len(b)])
    if abs(got - target) > 0.1:
        g = 10 ** ((target - got) / 20)
        if lib.true_peak(b * g) < MUSIC_TP - 0.1:
            tp = lib.encode_safe(b * g, path, kbps, ceil_dbtp=MUSIC_TP)
    return tp


def load(path, default):
    try:
        return json.load(open(path))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


TAKE = re.compile(r"^(.*)_([tc])(\d+)$")


def takes_of(kind, name):
    pat = re.compile(re.escape(name) + r"_(t\d+\.mp3|c\d+\.wav)$")
    found = [p for p in glob.glob(os.path.join(RAW, kind, f"{name}_*")) if pat.match(os.path.basename(p))]

    def key(p):
        m = TAKE.match(tname(p))
        return (m.group(2) == "c", int(m.group(3)))
    return sorted(found, key=key)


def take_kind(name, take):
    m = TAKE.match(take.split("@")[0])
    if m.group(2) == "c":
        return "standin"
    k = int(m.group(3))
    if k < SFX[name].get("since", 1):
        return "reused"
    return "reused" if any(first <= k < first + 2 for first, _ in SFX[name].get("prompts", [])) else "current"


def tname(p):
    return os.path.basename(p).rsplit(".", 1)[0]


def hp(a, f=30.0, order=2):
    return sosfilt(butter(order, f, btype="high", fs=SR, output="sos"), a, axis=0)


def sfx_hp(d):
    return d.get("hp", HP[d["cat"]])


def onsets(m, rel_db=-18.0, min_gap=0.28, win=0.005):
    e = lib.env_db(m[:, None] if m.ndim == 1 else m, win)
    top = e.max()
    out = []
    last = -1e9
    for i in range(1, len(e)):
        t = i * win
        prev = e[max(0, i - 8): i].min()
        if e[i] > top + rel_db and e[i] - prev > 12 and t - last >= min_gap:
            out.append(t)
            last = t
    return out


def single_event(a, gap=0.06, rel_db=-14.0):
    ons = onsets(a, rel_db=rel_db, min_gap=gap)
    if len(ons) >= 2:
        end = int((ons[1] - 0.004) * SR)
        a = lib.fade(a[:end], 0, min(0.02, 0.3 * end / SR), "cos")
    return a


def thump(a, amount):
    x = a[:, 0] if a.ndim > 1 else a
    pk = np.abs(x).max()
    if pk <= 0:
        return a
    win = int(0.005 * SR)
    env = np.sqrt(np.convolve(x ** 2, np.ones(win) / win, mode="same"))
    i0 = int(np.argmax(env > 0.5 * env.max()))
    n = min(len(x) - i0, int(0.32 * SR))
    if n < int(0.05 * SR):
        return a
    t = np.arange(n) / SR
    f = 120.0 + (330.0 - 120.0) * np.exp(-t / 0.03)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t / 0.06) * (1 - np.exp(-t / 0.002))
    out = a.copy()
    add = amount * pk * body
    if out.ndim > 1:
        out[i0:i0 + n, :] += add[:, None]
    else:
        out[i0:i0 + n] += add
    return out


def drive(a, db):
    pk = np.abs(a).max()
    if db <= 0 or pk <= 0:
        return a
    want = 10 ** (db / 20)
    lo, hi = 1e-4, 10.0
    for _ in range(60):
        g = 0.5 * (lo + hi)
        lo, hi = (g, hi) if g / np.tanh(g) < want else (lo, g)
    return np.tanh(a / pk * g) / np.tanh(g) * pk


def shape_sfx(a, d):
    a = hp(a, sfx_hp(d), 4)
    if d.get("lowpass"):
        a = lib.lowpass(a, d["lowpass"], 2)
    if d.get("shelf_db"):
        a = lib.eq(a, "highshelf", 3500.0, d["shelf_db"], 0.707)
    if d.get("presence_db"):
        a = lib.eq(a, "highshelf", 1800.0, d["presence_db"], 0.707)
    if d.get("thump"):
        a = thump(a, d["thump"])
    if d.get("drive_db"):
        a = drive(a, d["drive_db"])
    if d.get("crack_at") is not None:
        a = lib.trim(a, -200.0, -46.0, pre=0.0, post=0.03)
    else:
        a = lib.trim(a, -36.0, -46.0, pre=0.003, post=0.03)
    if d.get("single"):
        a = single_event(a)
    a = lib.cap(a, d["max"], tail_frac=0.35 if d["max"] > 0.5 else 0.45)
    a = lib.fade(a, 0.0015, min(0.03, 0.2 * len(a) / SR), "cos")
    return a


def slice_steps(a, d):
    m = hp(a, sfx_hp(d), 4)
    ons = onsets(m, rel_db=-24.0, min_gap=0.3)
    out = []
    for i, t in enumerate(ons):
        s = max(0, int((t - 0.012) * SR))
        e = int((ons[i + 1] - 0.02) * SR) if i + 1 < len(ons) else len(m)
        seg = m[s:e]
        seg = lib.trim(seg, -34.0, -42.0, pre=0.003, post=0.02)
        seg = lib.cap(seg, d["max"], tail_frac=0.45)
        seg = lib.fade(seg, 0.001, min(0.03, 0.25 * len(seg) / SR), "cos")
        if len(seg) > int(0.06 * SR):
            out.append((t, seg))
    return out


def screen_of(take):
    return load(os.path.join(SCREEN, "sfx", take + ".json"), None)


def score_take(take, a, d, name, raw_len=None, file_len=None):
    s = 0.0
    kind = take_kind(name, take)
    notes = [kind]
    s += {"current": 10.0, "standin": 3.0, "reused": 0.0}[kind]
    r = screen_of(take.split("@")[0])
    if raw_len is None:
        raw_len = len(lib.trim(a, -40.0, -40.0, pre=0.0, post=0.0)) / SR
    if r and "forbidden" in r and not (heard(r, raw_len) or (file_len and heard(r, file_len))):
        notes.append(f"screen ignored: the model did not hear the clip (said {r.get('sound_length_s')} s)")
        r = None
    if r and "forbidden" in r:
        valid = kind == "current" or r.get("_brief") == sfx_brief(name)
        s += (2.0 if valid else 0.5) * float(r.get("match") or 0)
        if not valid:
            notes.append("screened against an earlier prompt")
        bad = [k for k, v in r["forbidden"].items() if v is True and not (k == "melody_or_music" and "harp" in d["text"])]
        if bad:
            s -= 20
            notes.append("flags:" + ",".join(bad))
    elif kind != "standin":
        notes.append("not screened")
    reach = lib.loud_peak(lib.level_to(a, CAT[d["cat"]], lib.loud_peak, max_limit_db=d.get("limit_db", 6.0)))
    short = d["mix"] - reach
    if short > 0.5:
        s -= 2 * short
        notes.append(f"reaches only {reach:.1f} of {d['mix']} LUFS")
    if "since" in d and kind == "current":
        x = a[:, 0] if a.ndim > 1 else a
        spec = np.abs(np.fft.rfft(x)) ** 2
        fr = np.fft.rfftfreq(len(x), 1 / SR)
        body = spec[(fr >= 150) & (fr < 1200)].sum() / max(spec.sum(), 1e-20)
        crack = spec[(fr >= 1200) & (fr < 6000)].sum() / max(spec.sum(), 1e-20)
        dense = float(np.clip(reach - d["mix"], 0, 6))
        s += 0.3 * dense + 2.0 * float(np.clip(body, 0, 0.6)) + 2.0 * float(np.clip(crack, 0, 0.3))
        notes.append(f"dense {dense:.1f} body {body:.2f} crack {crack:.2f}")
    st = lib.stats(a)
    lo, hi = d.get("expect", {}).get("cen", [0, 1e9])
    if not lo <= st["centroid_hz"] <= hi:
        s -= 3
        notes.append(f"centroid {st['centroid_hz']:.0f} outside {lo}-{hi}")
    if st["lufs_max_m"] < -55:
        s -= 30
        notes.append("near silent")
    return s, notes


def do_sfx(only=None):
    picks = load(PICKS, {})
    over = load(OVERRIDE, {}).get("sfx", {})
    picks.setdefault("sfx", {})
    for name, d in SFX.items():
        if only and name not in only:
            continue
        paths = takes_of("sfx", name)
        if not paths:
            print(f"  (no takes for {name})")
            continue
        n = d.get("n", 1)
        cands = []
        for p in paths:
            raw = lib.decode(p, 1)
            if d.get("slice"):
                clip_len = len(lib.trim(raw, -40.0, -40.0, pre=0.0, post=0.0)) / SR
                for i, (t, seg) in enumerate(slice_steps(raw, d)):
                    sc, notes = score_take(tname(p), seg, d, name, clip_len)
                    cands.append([sc, f"{tname(p)}@{t:.2f}", seg, notes])
            else:
                a = shape_sfx(raw, d)
                sc, notes = score_take(tname(p), a, d, name, len(lib.trim(raw, -40.0, -40.0, pre=0.0, post=0.0)) / SR,
                                       len(raw) / SR)
                cands.append([sc, tname(p), a, notes])
        if d.get("slice"):
            ls = np.array([lib.loud_peak(c[2]) for c in cands])
            cs = np.array([lib.centroid(c[2]) for c in cands])
            ok = ls > np.median(ls) - 9
            ml, mc = np.median(ls[ok]), np.median(cs[ok])
            for c, l_, c_, k in zip(cands, ls, cs, ok):
                c[0] += -abs(l_ - ml) / 3 - abs(np.log2(max(c_, 1) / mc)) * 2 - (0 if k else 20)
                c[3] = c[3] + [f"L{l_:.1f} C{c_:.0f}"]
        if name in over:
            chosen = [c for lab in over[name] for c in cands if c[1] == lab]
        else:
            chosen = sorted(cands, key=lambda c: -c[0])[:n]
        if len(chosen) < n:
            print(f"  !! {name}: only {len(chosen)} usable of {n}")
        target = CAT[d["cat"]]
        files = []
        tp = d.get("tp", -1.0)
        leveled = [lib.level_to(c[2], target, lib.loud_peak, ceil_dbtp=tp - 0.1, max_limit_db=d.get("limit_db", 6.0)) for c in chosen]
        ls = [lib.loud_peak(a) for a in leveled]
        for i, c in enumerate(chosen):
            a = leveled[i] * 10 ** ((min(ls) - ls[i]) / 20)
            fn = f"{name}_{i + 1}.mp3" if n > 1 else f"{name}.mp3"
            if d.get("stereo"):
                a = pan_sweep(a)
                lib.encode_safe(a, os.path.join(OUT, "sfx", fn), 128, ceil_dbtp=tp)
            else:
                lib.encode_safe(a, os.path.join(OUT, "sfx", fn), 96, ceil_dbtp=tp)
            files.append(fn)
        mine = re.compile(re.escape(name) + r"(_\d+)?\.mp3$")
        for old in glob.glob(os.path.join(OUT, "sfx", f"{name}*.mp3")):
            b = os.path.basename(old)
            if b not in files and mine.match(b):
                os.remove(old)
        picks["sfx"][name] = {"files": files, "chosen": [c[1] for c in chosen],
                              "all": [{"take": c[1], "score": round(c[0], 2), "notes": c[3]} for c in cands]}
        print(f"sfx {name:18s} <- {', '.join(c[1] for c in chosen)}")
    json.dump(picks, open(PICKS, "w"), indent=1)


def pan_sweep(m):
    x = m[:, 0]
    env = np.cumsum(x ** 2)
    pos = env / (env[-1] or 1.0)
    th = (0.12 + 0.76 * pos) * np.pi / 2
    return np.stack([x * np.cos(th), x * np.sin(th)], axis=1)


def stft_mag(m, n=2048, hop=512):
    w = np.hanning(n)
    frames = 1 + (len(m) - n) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(frames)[:, None]
    return np.abs(np.fft.rfft(m[idx] * w, axis=1)), hop


def features(m):
    mag, hop = stft_mag(m)
    f = np.fft.rfftfreq(2048, 1 / SR)
    edges = np.geomspace(40, 16000, 49)
    bands = np.stack([mag[:, (f >= lo) & (f < hi)].sum(axis=1) for lo, hi in zip(edges[:-1], edges[1:])], axis=1)
    lb = np.log1p(bands * 10)
    sel = (f > 70) & (f < 5000)
    pc = np.round(12 * np.log2(f[sel] / 440.0)).astype(int) % 12
    chroma = np.zeros((mag.shape[0], 12))
    for k in range(12):
        chroma[:, k] = (mag[:, sel][:, pc == k] ** 2).sum(axis=1)
    chroma = np.sqrt(chroma)

    def nrm(x):
        x = x - x.mean(axis=0)
        return x / (np.linalg.norm(x, axis=1, keepdims=True) + 1e-9)
    onset = np.maximum(0, np.diff(np.log1p(mag), axis=0)).sum(axis=1)
    onset = np.concatenate([[0], onset])
    rms = 20 * np.log10(np.sqrt((mag ** 2).mean(axis=1)) + 1e-9)
    return nrm(lb), nrm(chroma), onset, rms, hop


def find_loop(a, target, s_range, xfade, tol=0.12):
    m = a.mean(axis=1)
    tim, chm, ons, rms, hop = features(m)
    fr = SR / hop
    nF = len(tim)
    W = int(2.5 * fr)
    X = int(xfade * fr)
    mom = lib.blocks(a, 0.4, hop / SR)[:nF]
    live = np.nonzero(mom > lib.loud_whole(a) - 12)[0]
    first_ok, last_ok = int(live[0]), int(live[-1] - 1.0 * fr)
    s_lo = max(int(s_range[0] * fr), W + first_ok, X + int(0.2 * fr))
    s_hi = int(s_range[1] * fr)
    L_lo, L_hi = int(target * (1 - tol) * fr), int(target * (1 + tol) * fr)
    lv3 = int(3.0 * fr)
    cs_m = np.concatenate([[0], np.cumsum(10 ** (mom / 10))])

    def lev_db(i, j):
        i, j = max(0, i), min(nF, j)
        return 10 * np.log10(max((cs_m[j] - cs_m[i]) / max(1, j - i), 1e-12))
    best = None
    ons_n = (ons - ons.mean()) / (ons.std() + 1e-9)
    t_idx = np.arange(s_lo - W, s_hi + W)
    for L in range(L_lo, L_hi + 1):
        valid = t_idx + L < nF
        ti = t_idx[valid]
        if len(ti) < 2 * W + 2:
            continue
        sim = (tim[ti] * tim[ti + L]).sum(axis=1) + (chm[ti] * chm[ti + L]).sum(axis=1)
        oc = ons_n[ti] * ons_n[ti + L]
        cs = np.concatenate([[0], np.cumsum(sim)])
        co = np.concatenate([[0], np.cumsum(oc)])
        starts = np.arange(0, len(ti) - 2 * W)
        s_frames = ti[starts] + W
        keep = (s_frames >= s_lo) & (s_frames <= s_hi) & (s_frames + L <= last_ok) & (s_frames + L + W < nF)
        if not keep.any():
            continue
        win_sim = (cs[starts + 2 * W + 1] - cs[starts]) / (2 * W + 1) / 2.0
        win_on = (co[starts + 2 * W + 1] - co[starts]) / (2 * W + 1)
        lev = np.array([abs(lev_db(s, s + lv3) - lev_db(s + L - X - lv3, s + L - X)) for s in s_frames])
        score = win_sim + 0.25 * np.clip(win_on, -1, 1) - 0.06 * lev - 0.3 * abs(L / fr - target) / target
        score[~keep] = -9
        i = int(np.argmax(score))
        if best is None or score[i] > best[0]:
            best = (float(score[i]), int(s_frames[i]), L, float(win_sim[i]), float(win_on[i]), float(lev[i]))
    sc, s, L, ws, wo, lv = best
    s_samp, e_samp = s * hop, (s + L) * hop
    fine_hop = 128
    def onset_fine(x):
        mag, _ = stft_mag(x, 1024, fine_hop)
        o = np.maximum(0, np.diff(np.log1p(mag), axis=0)).sum(axis=1)
        return (o - o.mean()) / (o.std() + 1e-9)
    span = int(1.5 * SR)
    ref = onset_fine(m[s_samp - span: s_samp + span])
    best_d, best_c = 0, -1e9
    for dd in range(-int(0.025 * SR), int(0.025 * SR) + 1, fine_hop):
        seg = m[e_samp + dd - span: e_samp + dd + span]
        if len(seg) < 2 * span:
            continue
        o = onset_fine(seg)
        c = float((ref[:len(o)] * o[:len(ref)]).mean())
        if c > best_c:
            best_c, best_d = c, dd
    e_samp += best_d
    lp = butter(4, 900, btype="low", fs=SR, output="sos")
    half = int(0.4 * SR)
    r0 = sosfiltfilt(lp, m[s_samp - half: s_samp + half])
    best_d2, best_c2 = 0, -1e9
    for dd in range(-int(0.004 * SR), int(0.004 * SR) + 1):
        r1 = sosfiltfilt(lp, m[e_samp + dd - half: e_samp + dd + half])
        c = float((r0 * r1).sum() / (np.linalg.norm(r0) * np.linalg.norm(r1) + 1e-12))
        if c > best_c2:
            best_c2, best_d2 = c, dd
    e_samp += best_d2
    return {"start": s_samp, "end": e_samp, "score": round(sc, 3), "sim": round(ws, 3), "onset_corr": round(wo, 3),
            "level_diff_db": round(lv, 2), "onset_refine_ms": round(1000 * best_d / SR, 1),
            "wave_refine_ms": round(1000 * best_d2 / SR, 2), "wave_corr": round(best_c2, 3)}


def xfade_loop(a, s, e, X):
    out = a[s:e].copy()
    A = a[e - X:e]
    B = a[s - X:s]
    rho = float((A * B).sum() / (np.sqrt((A ** 2).sum() * (B ** 2).sum()) + 1e-12))
    rho = min(max(rho, 0.0), 1.0)
    t = (np.arange(X) + 0.5) / X
    gi, go = np.sin(np.pi * t / 2), np.cos(np.pi * t / 2)
    norm = np.sqrt(1 + rho * np.sin(np.pi * t))
    out[-X:] = (A * go[:, None] + B * gi[:, None]) / norm[:, None]
    return out, rho


def do_music(only=None):
    picks = load(PICKS, {})
    over = load(OVERRIDE, {}).get("music", {})
    picks.setdefault("music", {})
    for name, d in MUSIC.items():
        if only and name not in only:
            continue
        paths = takes_of("music", name)
        if not paths:
            continue
        take = over.get(name) or choose_music_take(name, paths)
        p = os.path.join(RAW, "music", take + ".mp3")
        a = hp(lib.decode(p, 2), 25.0)
        if d.get("varispeed"):
            a = lib.varispeed(a, d["varispeed"])
        a, eqn = lib.master_eq(a)
        soft = a
        lpf = d.get("lowpass_for", {}).get(take) or d.get("lowpass")
        if lpf:
            soft = lib.lowpass(soft, lpf)
            eqn["lowpass"] = f"2nd-order low-pass at {lpf:.0f} Hz"
        if d.get("lowshelf"):
            f0, g = d["lowshelf"]
            soft = lib.eq(soft, "lowshelf", f0, g, 0.707)
            eqn["lowshelf"] = f"{g:+.1f} dB below {f0:.0f} Hz"
        info = {"take": take, "eq": eqn}
        if d["loop"]:
            X = int(0.75 * SR)
            lo = load(OVERRIDE, {}).get("loop", {}).get(name, {})
            lp = find_loop(a, lo.get("target", d["target"]), lo.get("search", d["search"]), 0.75,
                           lo.get("tol", d.get("tol", 0.12)))
            if lo:
                info["loop_override"] = lo
            k = frame_nudge(lp["end"] - lp["start"] + int(round(ENGINE_XF["music"] * SR)))
            lp["end"] += k
            lp["frame_nudge"] = k
            b, rho = xfade_loop(soft, lp["start"], lp["end"], X)
            info.update(lp)
            info["xfade_rho"] = round(rho, 3)
            info["loop_s"] = round(len(b) / SR, 3)
            info["start_s"] = round(lp["start"] / SR, 3)
            info["end_s"] = round(lp["end"] / SR, 3)
        else:
            b = lib.trim(soft, -45.0, -52.0, pre=0.01, post=0.05)
            if len(b) > int(9.0 * SR):
                b = b[: int(9.0 * SR)]
            b = lib.fade(b, 0.008, min(1.6, 0.25 * len(b) / SR), "cos")
            info["dur"] = round(len(b) / SR, 3)
        target = d.get("lufs", CAT["music"])
        b = lib.level_to(b, target, lib.loud_whole, ceil_dbtp=MUSIC_TP - 0.2, max_limit_db=3.0)
        period = len(b)
        if d["loop"]:
            b = engine_tail(b, ENGINE_XF["music"])
            info["engine_xf_s"] = ENGINE_XF["music"]
            info["file_s"] = round(len(b) / SR, 3)
        info["true_peak"] = round(encode_at(b, os.path.join(OUT, "music", f"{name}.mp3"), target, d.get("kbps", 160), period), 2)
        picks["music"][name] = info
        print(f"music {name:8s} {json.dumps(info)}")
    json.dump(picks, open(PICKS, "w"), indent=1)


def choose_music_take(name, paths):
    from screen_focus import votes
    best, best_key = None, None
    for p in paths:
        r = load(os.path.join(SCREEN, "music", tname(p) + ".json"), {})
        g = r.get("gemini", {})
        flags = sum(1 for k in ("piano", "cello", "bells", "chimes") if isinstance(g.get(k), dict) and g[k].get("present"))
        v = votes(p)
        banned = sum(1 for q in ("piano", "bells", "cello") for o in v[q] if o and o.get("present"))
        melody = sum(1 for o in v["melody"] if o and o.get("resembles_known_piece"))
        key = (banned, melody, flags, -(g.get("matches_brief") or 0))
        if best_key is None or key < best_key:
            best, best_key = tname(p), key
    return best


def do_amb():
    picks = load(PICKS, {})
    over = load(OVERRIDE, {}).get("amb", {})
    for name, d in AMB.items():
        paths = takes_of("amb", name)
        if not paths:
            continue
        rows = []
        for p in paths:
            a = hp(lib.decode(p, 2), 25.0)
            if d.get("lowpass"):
                a = lib.lowpass(a, d["lowpass"])
            if d.get("notch_tones"):
                a, tones = lib.notch_tones(a)
                print(f"  {tname(p)}: notched {', '.join(tones) or 'nothing'}")
            seam = lib.loop_seam(a)
            r = load(os.path.join(SCREEN, "amb", tname(p) + ".json"), {})
            bad = [k for k, v in (r.get("forbidden") or {}).items() if v is True]
            k = int(TAKE.match(tname(p)).group(3))
            reused = any(first <= k < first + 2 for first, _ in d.get("prompts", []))
            rows.append((int(reused) * 100 + len(bad), abs(seam["flux_z"]) + 3 * seam["jump_ratio"], tname(p), a, seam, bad))
        rows.sort(key=lambda r: (r[0], r[1]))
        if over.get(name):
            rows = [r for r in rows if r[2] == over[name]] + rows
        _, _, take, a, seam, bad = rows[0]
        Y = int(1.5 * SR)
        t = (np.arange(Y) + 0.5) / Y
        fi, fo = np.sin(np.pi * t / 2)[:, None], np.cos(np.pi * t / 2)[:, None]
        if len(rows) > 1:
            other = rows[1][3] * 10 ** ((lib.loud_whole(a) - lib.loud_whole(rows[1][3])) / 20)
            s0 = int(8.0 * SR)
            seg = other[s0: s0 + int(11.0 * SR)]
            body = np.concatenate([a[:-Y], a[-Y:] * fo + seg[:Y] * fi, seg[Y:]])
            src = f"{take} + 11 s of {rows[1][2]} (from 8 s), level-matched"
            join_s = (len(a) - Y) / SR
        else:
            body, src, join_s = a, take, None
        k = frame_nudge(len(body) - Y + int(round(ENGINE_XF["amb"] * SR)))
        if k:
            body = body[: len(body) + k - (1152 if k > 0 else 0)]
        out = body[:-Y].copy()
        out[:Y] = body[:Y] * fi + body[-Y:] * fo
        eqd, eqn = lib.master_eq(np.concatenate([out, out]))
        out = eqd[len(out):]
        out = lib.level_to(out, CAT["amb"], lib.loud_whole, ceil_dbtp=MUSIC_TP - 0.2, max_limit_db=2.0)
        period = len(out)
        out = engine_tail(out, ENGINE_XF["amb"])
        encode_at(out, os.path.join(OUT, "music", f"{name}.mp3"), CAT["amb"], 160, period)
        picks.setdefault("amb", {})[name] = {"source": src, "raw_seam": seam, "flags": bad, "period_s": round(period / SR, 3),
                                             "file_s": round(len(out) / SR, 3), "engine_xf_s": ENGINE_XF["amb"],
                                             "eq": dict(eqn, lowpass=d.get("lowpass")), "inner_join_s": join_s}
        print(f"amb {name} <- {src}  {len(out) / SR:.1f} s")
    json.dump(picks, open(PICKS, "w"), indent=1)


def do_manifest():
    data = {"sfx": {}, "music": {}}
    rows = []
    for name, d in SFX.items():
        n = d.get("n", 1)
        files = [f"sfx/{name}_{i + 1}.mp3" for i in range(n)] if n > 1 else [f"sfx/{name}.mp3"]
        files = [f for f in files if os.path.exists(os.path.join(OUT, f))]
        if not files:
            print(f"  (missing sfx {name})")
            continue
        ch = 2 if d.get("stereo") else 1
        have = max(lib.loud_peak(lib.decode(os.path.join(OUT, f), ch)) for f in files)
        g = min(1.0, 10 ** ((d["mix"] - have) / 20))
        data["sfx"][name] = {"files": files, "gain": round(g, 3)}
        rows.append(("sfx", name, have, d["mix"], g))
    for name, d in list(MUSIC.items()) + list(AMB.items()):
        f = f"music/{name}.mp3"
        if not os.path.exists(os.path.join(OUT, f)):
            print(f"  (missing music {name})")
            continue
        have = lib.loud_whole(lib.decode(os.path.join(OUT, f), 2))
        g = min(1.0, 10 ** ((d["mix"] - have) / 20))
        data["music"][name] = {"file": f, "gain": round(g, 3), "loop": bool(d["loop"])}
        rows.append(("music", name, have, d["mix"], g))
    text = json.dumps(data, indent=2) + "\n"
    os.makedirs(os.path.join(ROOT, "src/data"), exist_ok=True)
    open(os.path.join(ROOT, "src/data/sounds.json"), "w").write(text)
    open(os.path.join(HERE, "sounds.final.json"), "w").write(text)
    for kind, name, have, want, g in rows:
        flag = "  (cannot reach: plays at full level)" if 10 ** ((want - have) / 20) > 1 else ""
        print(f"mix {kind:5s} {name:18s} file {have:6.1f}  plays at {min(want, have):6.1f} LUFS  gain {g:.3f}{flag}")


def main():
    argv = sys.argv[1:]
    only = None
    if "--only" in argv:
        i = argv.index("--only")
        only = set(argv[i + 1].split(","))
        argv = argv[:i] + argv[i + 2:]
    args = [a for a in argv if not a.startswith("--")]
    what = set(args) or {"sfx", "amb", "music", "manifest"}
    if "sfx" in what:
        do_sfx(only)
    if "amb" in what:
        do_amb()
    if "music" in what:
        do_music(only)
    if "manifest" in what:
        do_manifest()


if __name__ == "__main__":
    main()
