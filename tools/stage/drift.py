import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


def edges(im):
    g = np.asarray(im.convert("L")).astype(np.float64) / 255.0
    g = np.sqrt(g)
    mu = ndimage.uniform_filter(g, 41)
    sd = np.sqrt(np.maximum(ndimage.uniform_filter(g * g, 41) - mu * mu, 1e-6))
    n = (g - mu) / (sd + 0.03)
    gx = ndimage.sobel(n, 1)
    gy = ndimage.sobel(n, 0)
    return np.hypot(gx, gy)


def phase_shift(a, b):
    h, w = a.shape
    win = np.outer(np.hanning(h), np.hanning(w))
    A = np.fft.fft2((a - a.mean()) * win)
    B = np.fft.fft2((b - b.mean()) * win)
    R = B * np.conj(A)
    R /= np.abs(R) + 1e-9
    r = np.real(np.fft.ifft2(R))
    r = ndimage.gaussian_filter(r, 0.7, mode="wrap")
    iy, ix = np.unravel_index(np.argmax(r), r.shape)
    side = np.roll(np.roll(r, -iy, 0), -ix, 1).copy()
    side[:6, :6] = side[:6, -6:] = side[-6:, :6] = side[-6:, -6:] = np.nan
    peak = (r[iy, ix] - np.nanmean(side)) / (np.nanstd(side) + 1e-12)
    dy = iy if iy <= h // 2 else iy - h
    dx = ix if ix <= w // 2 else ix - w
    return dx, dy, float(peak)


def main():
    args = sys.argv[1:]
    guide, paint = args[0], args[1]
    tile = int(args[args.index("--tile") + 1]) if "--tile" in args else 384
    out = args[args.index("--out") + 1] if "--out" in args else os.path.splitext(paint)[0] + "_drift.jpg"
    mask = args[args.index("--mask") + 1] if "--mask" in args else None
    P = Image.open(paint).convert("RGB")
    G = Image.open(guide).convert("RGB").resize(P.size, Image.LANCZOS)
    k = 2
    small = (P.size[0] // k, P.size[1] // k)
    eg = ndimage.gaussian_filter(edges(G.resize(small, Image.LANCZOS)), 1.2)
    ep = ndimage.gaussian_filter(edges(P.resize(small, Image.LANCZOS)), 1.2)
    city = None
    if mask:
        idm = np.asarray(Image.open(mask).convert("RGB").resize(P.size, Image.NEAREST)).astype(int)
        city = (np.abs(idm - np.array([0, 70, 0])).sum(-1) < 40) | (idm.sum(-1) < 10)
    W, H = P.size
    res = []
    t = tile // k
    for y0 in range(0, H // k - t + 1, t // 2):
        for x0 in range(0, W // k - t + 1, t // 2):
            if city is not None and city[y0 * k:(y0 + t) * k, x0 * k:(x0 + t) * k].mean() > 0.5:
                continue
            a = eg[y0:y0 + t, x0:x0 + t]
            b = ep[y0:y0 + t, x0:x0 + t]
            if a.std() < 0.05 or b.std() < 0.05:
                continue
            dx, dy, pk = phase_shift(a, b)
            if pk < 8.0:
                continue
            res.append((x0 * k, y0 * k, dx * k, dy * k, pk))
    if not res:
        print("no matching tiles")
        return
    d = np.array([np.hypot(r[2], r[3]) for r in res])
    print(f"{len(res)} tiles matched; shift median {np.median(d):.1f} px, 90th pct {np.percentile(d, 90):.1f} px, max {d.max():.1f} px; "
          f"{np.mean(d <= 12) * 100:.0f}% within 12 px")
    worst = sorted(res, key=lambda r: -np.hypot(r[2], r[3]))[:12]
    for x0, y0, dx, dy, pk in worst:
        print(f"  tile at ({x0 + tile // 2}, {y0 + tile // 2}): shift ({dx:+d}, {dy:+d}) px, match {pk:.1f}")
    vis = Image.blend(P, Image.new("RGB", P.size, (0, 0, 0)), 0.45)
    dr = ImageDraw.Draw(vis)
    for x0, y0, dx, dy, pk in res:
        cx, cy = x0 + tile // 2, y0 + tile // 2
        L = np.hypot(dx, dy)
        col = (60, 255, 90) if L <= 12 else (255, 190, 40) if L <= 24 else (255, 50, 50)
        dr.line([(cx, cy), (cx + dx * 5, cy + dy * 5)], fill=col, width=5)
        dr.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=col)
    vis.resize((W // 2, H // 2), Image.LANCZOS).save(out, quality=88)
    print("wrote", out)


if __name__ == "__main__":
    main()
