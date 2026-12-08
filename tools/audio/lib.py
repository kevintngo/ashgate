#!/usr/bin/env python3
import os
import subprocess

import numpy as np
from scipy.signal import lfilter, resample_poly

SR = 44100
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))


def decode(path, ch):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", str(ch), "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, ch).astype(np.float64)


def encode(a, path, kbps):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    a = np.clip(a, -1.0, 1.0)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", str(a.shape[1]), "-ar", str(SR), "-i", "-",
                    "-codec:a", "libmp3lame", "-b:a", f"{kbps}k", "-id3v2_version", "0", "-write_xing", "1", path],
                   input=a.astype(np.float32).tobytes(), check=True)


def encode_safe(a, path, kbps, ceil_dbtp=-1.0):
    for _ in range(4):
        encode(a, path, kbps)
        tp = true_peak(decode(path, a.shape[1]))
        if tp <= ceil_dbtp:
            return tp
        a = a * 10 ** ((ceil_dbtp - 0.1 - tp) / 20)
    return tp


def db(x):
    return 20 * np.log10(max(float(x), 1e-12))


def _kweight_coeffs():
    def norm(b, a_):
        return np.array(b) / a_[0], np.array(a_) / a_[0]
    g, q, fc = 4.0, 1 / np.sqrt(2), 1500.0
    A = 10 ** (g / 40)
    w = 2 * np.pi * fc / SR
    al = np.sin(w) / (2 * q)
    c = np.cos(w)
    b1, a1 = norm([A * ((A + 1) + (A - 1) * c + 2 * np.sqrt(A) * al), -2 * A * ((A - 1) + (A + 1) * c),
                   A * ((A + 1) + (A - 1) * c - 2 * np.sqrt(A) * al)],
                  [(A + 1) - (A - 1) * c + 2 * np.sqrt(A) * al, 2 * ((A - 1) - (A + 1) * c),
                   (A + 1) - (A - 1) * c - 2 * np.sqrt(A) * al])
    w = 2 * np.pi * 38.0 / SR
    al = np.sin(w) / (2 * 0.5)
    c = np.cos(w)
    b2, a2 = norm([(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + al, -2 * c, 1 - al])
    return (b1, a1), (b2, a2)


_KW = _kweight_coeffs()


def kweight(a):
    (b1, a1), (b2, a2) = _KW
    return lfilter(b2, a2, lfilter(b1, a1, a, axis=0), axis=0)


def blocks(a, win=0.4, hop=0.05):
    k = kweight(np.concatenate([a, np.zeros((int(win * SR), a.shape[1]))]))
    p = (k ** 2).sum(axis=1)
    cs = np.concatenate([[0.0], np.cumsum(p)])
    n = int(win * SR)
    h = int(hop * SR)
    idx = np.arange(0, max(1, len(p) - n + 1), h)
    ms = (cs[idx + n] - cs[idx]) / n
    return -0.691 + 10 * np.log10(np.maximum(ms, 1e-12))


def loud_peak(a):
    return float(blocks(a).max())


def loud_whole(a):
    b = blocks(a, 0.4, 0.1)
    b = b[b > -70]
    if len(b) == 0:
        return -70.0
    mean = 10 * np.log10(np.mean(10 ** (b / 10)))
    b = b[b > mean - 10]
    return float(10 * np.log10(np.mean(10 ** (b / 10))))


def true_peak(a):
    up = resample_poly(a, 4, 1, axis=0)
    return db(np.abs(up).max())


def sample_peak(a):
    return db(np.abs(a).max())


def env_db(a, win=0.01):
    m = a.mean(axis=1) if a.ndim == 2 else a
    n = max(1, int(win * SR))
    k = len(m) // n
    if k == 0:
        return np.array([db(np.sqrt((m ** 2).mean()))])
    r = np.sqrt((m[: k * n].reshape(k, n) ** 2).mean(axis=1))
    return 20 * np.log10(np.maximum(r, 1e-9))


def trim(a, head_db=-36.0, tail_db=-46.0, pre=0.004, post=0.03):
    e = env_db(a, 0.005)
    top = e.max()
    hi = np.nonzero(e > top + head_db)[0]
    lo = np.nonzero(e > top + tail_db)[0]
    if len(hi) == 0:
        return a
    n = int(0.005 * SR)
    start = max(0, hi[0] * n - int(pre * SR))
    end = min(len(a), (lo[-1] + 1) * n + int(post * SR))
    return a[start:end]


def fade(a, head, tail, shape="lin"):
    a = a.copy()
    n = len(a)
    h = min(n // 2, int(head * SR))
    t = min(n // 2, int(tail * SR))
    if h:
        a[:h] *= np.linspace(0, 1, h)[:, None]
    if t:
        x = np.linspace(1, 0, t)
        if shape == "cos":
            x = 0.5 - 0.5 * np.cos(np.pi * x)
        a[-t:] *= x[:, None]
    return a


def cap(a, max_s, tail_frac=0.3, min_tail=0.04):
    if len(a) > int(max_s * SR):
        a = a[: int(max_s * SR)]
        return fade(a, 0, max(min_tail, tail_frac * max_s), "cos")
    return a


def limit(a, ceil_db=-1.0, release=0.06, look=0.003):
    c = 10 ** (ceil_db / 20)
    pk = np.abs(a).max(axis=1)
    need = np.minimum(1.0, c / np.maximum(pk, 1e-12))
    la = int(look * SR)
    from scipy.ndimage import minimum_filter1d
    g = minimum_filter1d(need, size=2 * la + 1, mode="nearest")
    r = np.exp(-1.0 / (release * SR))
    out = np.empty_like(g)
    cur = 1.0
    for i in range(len(g)):
        cur = g[i] if g[i] < cur else g[i] + (cur - g[i]) * r
        out[i] = cur
    from scipy.ndimage import uniform_filter1d
    out = np.minimum(out, uniform_filter1d(out, size=la + 1, mode="nearest"))
    return a * out[:, None]


def level_to(a, target_lufs, measure, ceil_dbtp=-1.0, max_limit_db=6.0):
    have = measure(a)
    g = 10 ** ((target_lufs - have) / 20)
    b = a * g
    tp = true_peak(b)
    if tp > ceil_dbtp:
        over = tp - ceil_dbtp
        if over > max_limit_db:
            b = b * 10 ** (-(over - max_limit_db) / 20)
        b = limit(b, ceil_dbtp - 0.3)
        tp = true_peak(b)
        if tp > ceil_dbtp:
            b = b * 10 ** ((ceil_dbtp - tp) / 20)
    return b


def centroid(a):
    m = a.mean(axis=1)
    if len(m) < 256:
        return 0.0
    n = 1 << int(np.ceil(np.log2(min(len(m), 1 << 16))))
    spec = np.zeros(n // 2 + 1)
    hop = n // 2
    cnt = 0
    for s in range(0, max(1, len(m) - n + 1), hop):
        seg = m[s:s + n]
        if len(seg) < n:
            seg = np.pad(seg, (0, n - len(seg)))
        spec += np.abs(np.fft.rfft(seg * np.hanning(n))) ** 2
        cnt += 1
    if len(m) < n:
        seg = np.pad(m, (0, n - len(m)))
        spec = np.abs(np.fft.rfft(seg * np.hanning(n))) ** 2
    f = np.fft.rfftfreq(n, 1 / SR)
    return float((f * spec).sum() / max(spec.sum(), 1e-12))


def silence(a, rel_db=-40.0):
    e = env_db(a, 0.005)
    on = np.nonzero(e > e.max() + rel_db)[0]
    if len(on) == 0:
        return len(a) / SR, len(a) / SR
    return on[0] * 0.005, max(0.0, len(a) / SR - (on[-1] + 1) * 0.005)


def stats(a):
    lead, tail = silence(a)
    return {
        "dur": round(len(a) / SR, 3),
        "ch": int(a.shape[1]),
        "peak_dbfs": round(sample_peak(a), 2),
        "true_peak_dbtp": round(true_peak(a), 2),
        "lufs_int": round(loud_whole(a), 2),
        "lufs_max_m": round(loud_peak(a), 2),
        "lead_s": round(lead, 3),
        "tail_s": round(tail, 3),
        "centroid_hz": round(centroid(a), 0),
        "clip_samples": int((np.abs(a) >= 0.999).sum()),
    }


def loop_seam(a, probe=0.05):
    m = a.mean(axis=1)
    steps = np.abs(np.diff(m))
    p999 = float(np.percentile(steps, 99.9)) or 1e-9
    jump = float(np.max(np.abs(a[0] - a[-1])))
    n = int(probe * SR)
    rms_before = db(np.sqrt((a[-n:] ** 2).mean()))
    rms_after = db(np.sqrt((a[:n] ** 2).mean()))
    w = int(0.4 * SR)
    lb = loud_peak(a[-w:]) if len(a) > w else -70
    la = loud_peak(a[:w]) if len(a) > w else -70
    tiled = np.concatenate([m[-int(2 * SR):], m[: int(2 * SR)]])
    def flux_series(x):
        hop = n
        win = np.hanning(2 * n)
        fr = []
        for s in range(0, len(x) - 2 * n, hop):
            fr.append(np.log1p(np.abs(np.fft.rfft(x[s:s + 2 * n] * win))))
        fr = np.array(fr)
        return np.sqrt(((fr[1:] - fr[:-1]) ** 2).mean(axis=1))
    fl_all = flux_series(m)
    fl_seam = flux_series(tiled)
    mid = len(fl_seam) // 2
    seam_flux = float(fl_seam[mid - 2: mid + 2].max())
    med = float(np.median(fl_all))
    mad = float(np.median(np.abs(fl_all - med))) or 1e-9
    frac_higher = float((fl_all >= seam_flux).mean())
    return {
        "jump_ratio": round(jump / p999, 2),
        "rms_before_db": round(rms_before, 1), "rms_after_db": round(rms_after, 1),
        "lufs400_before": round(lb, 1), "lufs400_after": round(la, 1),
        "flux_z": round((seam_flux - med) / (1.4826 * mad), 2),
        "flux_pct_rank": round(1 - frac_higher, 3),
    }


def _biquad(kind, f0, gain_db, q):
    A = 10 ** (gain_db / 40)
    w0 = 2 * np.pi * f0 / SR
    cw, sw = np.cos(w0), np.sin(w0)
    if kind == "peak":
        al = sw / (2 * q)
        b = [1 + al * A, -2 * cw, 1 - al * A]
        a = [1 + al / A, -2 * cw, 1 - al / A]
    elif kind == "lowshelf":
        al = sw / 2 * np.sqrt((A + 1 / A) * (1 / q - 1) + 2)
        sa = 2 * np.sqrt(A) * al
        b = [A * ((A + 1) - (A - 1) * cw + sa), 2 * A * ((A - 1) - (A + 1) * cw), A * ((A + 1) - (A - 1) * cw - sa)]
        a = [(A + 1) + (A - 1) * cw + sa, -2 * ((A - 1) + (A + 1) * cw), (A + 1) + (A - 1) * cw - sa]
    elif kind == "highshelf":
        al = sw / 2 * np.sqrt((A + 1 / A) * (1 / q - 1) + 2)
        sa = 2 * np.sqrt(A) * al
        b = [A * ((A + 1) + (A - 1) * cw + sa), -2 * A * ((A - 1) + (A + 1) * cw), A * ((A + 1) + (A - 1) * cw - sa)]
        a = [(A + 1) - (A - 1) * cw + sa, 2 * ((A - 1) - (A + 1) * cw), (A + 1) - (A - 1) * cw - sa]
    else:
        raise ValueError(kind)
    return np.array(b) / a[0], np.array(a) / a[0]


def eq(a, kind, f0, gain_db, q=0.707):
    b, a_ = _biquad(kind, f0, gain_db, q)
    return lfilter(b, a_, a, axis=0)


def narrow_peaks(a, lo=2000.0, hi=4000.0, min_db=3.0):
    from scipy.signal import welch
    m = a.mean(axis=1) if a.ndim > 1 else a
    f, p = welch(m, fs=SR, nperseg=16384, noverlap=8192)
    s = 10 * np.log10(p + 1e-20)
    i0, i1 = np.searchsorted(f, lo * 0.8), np.searchsorted(f, hi * 1.25)
    ref = np.full_like(s, np.nan)
    for i in range(i0, i1):
        j0, j1 = np.searchsorted(f, f[i] * 2 ** (-1 / 6)), np.searchsorted(f, f[i] * 2 ** (1 / 6))
        ref[i] = np.median(s[j0:max(j1, j0 + 1)])
    ex = s - ref
    out = []
    i = np.searchsorted(f, lo)
    while i < np.searchsorted(f, hi):
        if ex[i] > min_db and ex[i] == np.nanmax(ex[max(0, i - 8): i + 9]):
            a_, b_ = i, i
            while a_ > i0 and ex[a_] > ex[i] - 3.0:
                a_ -= 1
            while b_ < i1 - 1 and ex[b_] > ex[i] - 3.0:
                b_ += 1
            out.append((float(f[i]), float(ex[i]), float(max(f[b_] - f[a_], f[1]))))
            i += 8
        i += 1
    return sorted(out, key=lambda x: -x[1])


def master_eq(a, shelf_db=-4.0, shelf_hz=3500.0, peak_min_db=6.0, max_cut_db=4.0, max_cuts=3):
    out = eq(a, "highshelf", shelf_hz, shelf_db, 0.707)
    notes = {"shelf": f"{shelf_db:+.1f} dB above {shelf_hz:.0f} Hz", "cuts": []}
    for f0, ex, w in narrow_peaks(out)[:max_cuts]:
        if ex < peak_min_db:
            break
        cut = min(max_cut_db, ex - 3.0)
        q = float(np.clip(f0 / max(w, 1.0), 4.0, 12.0))
        out = eq(out, "peak", f0, -cut, q)
        notes["cuts"].append(f"{f0:.0f} Hz -{cut:.1f} dB Q{q:.0f} (peak +{ex:.1f} dB)")
    return out, notes


def lowpass(a, f0, order=2):
    from scipy.signal import butter, sosfilt
    return sosfilt(butter(order, f0, btype="low", fs=SR, output="sos"), a, axis=0)


def notch_tones(a, lo=1000.0, hi=12000.0, min_db=5.0, max_width=12.0):
    notes = []
    for f0, ex, w in narrow_peaks(a, lo, hi, min_db):
        if w > max_width:
            continue
        cut = min(24.0, ex + 3.0)
        a = eq(a, "peak", f0, -cut, float(min(60.0, f0 / max(w, 8.0))))
        notes.append(f"{f0:.0f} Hz -{cut:.0f} dB")
    return a, notes


def varispeed(a, semitones):
    from fractions import Fraction
    from scipy.signal import resample_poly
    r = Fraction(2 ** (-semitones / 12)).limit_denominator(2000)
    return resample_poly(a, r.numerator, r.denominator, axis=0)
