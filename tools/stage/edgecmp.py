import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from drift import edges, phase_shift


def strong(e, region, frac=0.10):
    t = np.quantile(e[region], 1.0 - frac)
    peak = e >= ndimage.maximum_filter(e, 3)
    return (e >= t) & peak & region


def main():
    args = sys.argv[1:]
    ref_p, new_p = args[0], args[1]

    def opt(k, d=None):
        return args[args.index(k) + 1] if k in args else d

    prefix = opt("--out", os.path.splitext(new_p)[0])
    R = Image.open(ref_p).convert("RGB")
    N = Image.open(new_p).convert("RGB")
    if N.size != R.size:
        N = N.resize(R.size, Image.LANCZOS)
    W, H = R.size
    region = np.ones((H, W), bool)
    if opt("--mask"):
        idm = np.asarray(Image.open(opt("--mask")).convert("RGB").resize(R.size, Image.NEAREST)).astype(int)
        city = (np.abs(idm - np.array([0, 70, 0])).sum(-1) < 40) | (idm.sum(-1) < 10)
        region = ~ndimage.binary_dilation(city, iterations=8)
    er = ndimage.gaussian_filter(edges(R), 1.0)
    en = ndimage.gaussian_filter(edges(N), 1.0)

    t = 256
    sh = []
    for y0 in range(0, H - t + 1, t // 2):
        for x0 in range(0, W - t + 1, t // 2):
            if region[y0:y0 + t, x0:x0 + t].mean() < 0.5:
                continue
            a, b = er[y0:y0 + t, x0:x0 + t], en[y0:y0 + t, x0:x0 + t]
            if a.std() < 0.05 or b.std() < 0.05:
                continue
            dx, dy, pk = phase_shift(a, b)
            if pk >= 8.0:
                sh.append((x0 + t // 2, y0 + t // 2, dx, dy))
    d = np.array([np.hypot(s[2], s[3]) for s in sh]) if sh else np.zeros(1)
    print(f"shifts: {len(sh)} tiles matched; median {np.median(d):.1f} px, 90th pct {np.percentile(d, 90):.1f} px, "
          f"worst {d.max():.1f} px; {np.mean(d <= 3) * 100:.0f}% within 3 px, {np.mean(d <= 12) * 100:.0f}% within 12 px")
    for x, y, dx, dy in sorted(sh, key=lambda s: -np.hypot(s[2], s[3]))[:5]:
        print(f"  worst tile at ({x}, {y}): ({dx:+d}, {dy:+d}) px")

    sr, sn = strong(er, region), strong(en, region)
    dist_n = ndimage.distance_transform_edt(~sn)
    dist_r = ndimage.distance_transform_edt(~sr)
    a, b = dist_n[sr], dist_r[sn]
    print(f"edges: REF->NEW median {np.median(a):.1f} px, 90th pct {np.percentile(a, 90):.1f} px, {np.mean(a <= 3) * 100:.0f}% within 3 px; "
          f"NEW->REF median {np.median(b):.1f} px, 90th pct {np.percentile(b, 90):.1f} px, {np.mean(b <= 3) * 100:.0f}% within 3 px")

    if opt("--occ"):
        A = np.asarray(Image.open(opt("--occ")).convert("RGBA").resize(R.size, Image.NEAREST))[..., 3] > 127
        ring = (A ^ ndimage.binary_erosion(A, iterations=1)) & region
        on, orf = dist_n[ring], dist_r[ring]
        print(f"occluders: {ring.sum()} outline px; nearest NEW edge median {np.median(on):.1f} px, 90th pct "
              f"{np.percentile(on, 90):.1f} px, {np.mean(on <= 3) * 100:.0f}% within 3 px "
              f"(REF itself: median {np.median(orf):.1f}, 90th pct {np.percentile(orf, 90):.1f}, {np.mean(orf <= 3) * 100:.0f}% within 3 px)")

    vis = np.zeros((H, W, 3), np.uint8)
    rr = ndimage.binary_dilation(sr, iterations=1)
    nn = ndimage.binary_dilation(sn, iterations=1)
    vis[rr & ~nn] = (255, 60, 220)
    vis[nn & ~rr] = (60, 255, 90)
    vis[rr & nn] = (255, 255, 255)
    Image.fromarray(vis).resize((W // 2, H // 2), Image.LANCZOS).save(prefix + "_edges.jpg", quality=88)
    side = Image.new("RGB", (W, H // 2))
    side.paste(R.resize((W // 2, H // 2), Image.LANCZOS), (0, 0))
    side.paste(N.resize((W // 2, H // 2), Image.LANCZOS), (W // 2, 0))
    side.save(prefix + "_side.jpg", quality=90)
    print("wrote", prefix + "_edges.jpg", prefix + "_side.jpg")


if __name__ == "__main__":
    main()
