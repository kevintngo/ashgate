import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stagelib import Camera

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
HERO_H, HERO_W = 1.72, 0.6
USABLE = ("cache_1", "cache_2", "cache_3", "sign_1", "sign_2", "sign_3", "font", "lever")
PLUME = {"pool": 3.0, "vent": 3.0, "drift": 2.0}

SOURCES = [
    ("pool_1", "pool", (3.3, 3.25, 2.5), 1.2, 0.6, (0, 0, 1)),
    ("pool_2", "pool", (7.8, 3.25, 2.5), 1.2, 0.6, (0, 0, 1)),
    ("pool_3", "pool", (12.3, 3.25, 2.5), 1.2, 0.6, (0, 0, 1)),
    ("pool_4", "pool", (3.3, 7.75, 2.5), 1.2, 0.6, (0, 0, 1)),
    ("pool_5", "pool", (7.8, 7.75, 2.5), 1.2, 0.6, (0, 0, 1)),
    ("pool_6", "pool", (12.3, 7.75, 2.5), 1.2, 0.6, (0, 0, 1)),
    ("gallery_trench_l", "drift", (4.7, 12.4, 2.0), 0.8, 0.4, (-0.3, 0, 0.95)),
    ("gallery_back_l", "drift", (5.2, 16.1, 3.6), 0.7, 0.35, (0.2, 0, 0.98)),
    ("gallery_trench_r", "drift", (10.3, 12.4, 2.0), 0.7, 0.35, (-0.3, 0, 0.95)),
    ("gallery_ramp", "drift", (12.6, 12.6, 2.0), 0.7, 0.35, (0.25, 0, 0.97)),
    ("core_vent", "vent", (32.86, 20.36, 9.01), 0.9, 0.7, (-0.15, 0, 0.99)),
    ("lever_leak", "drift", (31.26, 21.36, 9.01), 0.5, 0.4, (0.9, 0, 0.4)),
]


def b2r(v):
    return [v[0], v[2], -v[1]]


def entries():
    out = []
    for _, kind, p, size, rate, d in SOURCES:
        n = math.sqrt(sum(c * c for c in d))
        out.append({"p": [round(c, 3) for c in b2r(p)], "kind": kind, "size": size, "rate": rate,
                    "dir": [round(c / n, 3) for c in b2r(d)]})
    return out


def plume_points(e, n_t=14, n_a=16):
    p, d = np.array(e["p"], float), np.array(e["dir"], float)
    a = np.cross(d, [0.0, 0.0, 1.0])
    if np.linalg.norm(a) < 1e-6:
        a = np.cross(d, [1.0, 0.0, 0.0])
    a /= np.linalg.norm(a)
    b = np.cross(d, a)
    pts = []
    for t in np.linspace(0, 1, n_t):
        c = p + d * PLUME[e["kind"]] * t
        r = e["size"] / 2 * (1 + t)
        for k in range(n_a):
            ang = 2 * math.pi * k / n_a
            pts.append(c + r * (math.cos(ang) * a + math.sin(ang) * b))
        pts.append(c)
    return np.array(pts)


def hull(P):
    P = sorted(map(tuple, P))
    if len(P) < 3:
        return P

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for q in P:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], q) <= 0:
            lo.pop()
        lo.append(q)
    for q in reversed(P):
        while len(up) >= 2 and cross(up[-2], up[-1], q) <= 0:
            up.pop()
        up.append(q)
    return lo[:-1] + up[:-1]


GROW = {"pool": (1.2, 1.2), "vent": (1.5, 1.5), "drift": (1.6, 1.5)}


def zones(cam, size, scale=0.5):
    w, h = int(size[0] * scale), int(size[1] * scale)
    m = Image.new("L", (w, h), 0)
    dr = ImageDraw.Draw(m)
    for e in entries():
        grow_size, grow_rise = GROW[e["kind"]]
        e2 = dict(e, size=e["size"] * grow_size)
        pts = plume_points(e2)
        p0 = np.array(e2["p"], float)
        d = np.array(e2["dir"], float)
        along = (pts - p0) @ d
        pts2 = pts + np.outer(along * (grow_rise - 1.0), d)
        uv, _ = cam.project(pts2)
        dr.polygon([(u * scale, v * scale) for u, v in hull(uv)], fill=255)
    return np.asarray(m).astype(np.float64) / 255.0


def hero_rect(cam, p):
    p = np.array(p, float)
    right = cam.rot[:, 0].copy()
    right[1] = 0
    right /= np.linalg.norm(right)
    c = [p - right * HERO_W / 2, p + right * HERO_W / 2, p + right * HERO_W / 2 + [0, HERO_H, 0], p - right * HERO_W / 2 + [0, HERO_H, 0]]
    uv, _ = cam.project(np.array(c))
    return uv[:, 0].min(), uv[:, 1].min(), uv[:, 0].max(), uv[:, 1].max(), float(cam.depth(p))


def main():
    args = sys.argv[1:]
    stage_dir = args[0] if args and not args[0].startswith("--") else os.path.join(ROOT, "public", "assets", "stages", "reactor")
    sj = os.path.join(stage_dir, "stage.json")
    stage = json.load(open(sj))
    W, H = stage["paint"]["size"]
    cam = Camera(stage["camera"], (W, H))
    raw = os.path.join(ROOT, "art-src", "stages", stage["id"])
    img = args[args.index("--image") + 1] if "--image" in args else os.path.join(stage_dir, stage["paint"]["file"])
    vap = entries()

    polys = []
    for (name, *_), e in zip(SOURCES, vap):
        uv, z = cam.project(plume_points(e))
        polys.append((name, e, hull(uv), uv, z))
    worst = []
    for k in USABLE:
        x0, y0, x1, y1, zh = hero_rect(cam, stage["points"][k]["p"])
        best = (1e9, None)
        for name, e, hp, uv, z in polys:
            dx = np.maximum(0, np.maximum(x0 - uv[:, 0], uv[:, 0] - x1))
            dy = np.maximum(0, np.maximum(y0 - uv[:, 1], uv[:, 1] - y1))
            dd = float(np.hypot(dx, dy).min())
            if dd < best[0]:
                best = (dd, name)
        worst.append((k, best[0], best[1]))
        print(f"  {k}: nearest plume {best[1]}, {best[0]:.0f} px clear of Neri's box")
    bad = [w for w in worst if w[1] < 8]
    print("clearance:", "ok" if not bad else f"TOO CLOSE: {bad}")

    base = Image.open(img).convert("RGB")
    if base.size != (W, H):
        base = base.resize((W, H), Image.LANCZOS)
    vis = Image.blend(base, Image.new("RGB", (W, H)), 0.35)
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    try:
        font = ImageFont.load_default(size=26)
    except TypeError:
        font = ImageFont.load_default()
    col = {"pool": (80, 220, 255), "vent": (255, 170, 40), "drift": (120, 255, 120)}
    for name, e, hp, uv, z in polys:
        c = col[e["kind"]]
        dr.polygon([tuple(q) for q in hp], outline=c + (230,), width=3)
        puv, _ = cam.project(np.array([e["p"]]))
        u, v = float(puv[0, 0]), float(puv[0, 1])
        dr.ellipse([u - 9, v - 9, u + 9, v + 9], fill=c + (255,), outline=(0, 0, 0, 255), width=2)
        dr.text((u + 12, v - 2), name, fill=c + (255,), font=font, stroke_width=3, stroke_fill=(0, 0, 0, 255))
    for k in USABLE:
        x0, y0, x1, y1, _ = hero_rect(cam, stage["points"][k]["p"])
        dr.rectangle([x0, y0, x1, y1], outline=(255, 60, 60, 255), width=3)
        dr.text((x0, y1 + 4), k, fill=(255, 90, 90, 255), font=font, stroke_width=3, stroke_fill=(0, 0, 0, 255))
    vis = Image.alpha_composite(vis.convert("RGBA"), ov).convert("RGB")
    vis.resize((W // 2, H // 2), Image.LANCZOS).save(os.path.join(raw, "vapour_overlay.jpg"), quality=88)
    crops = [(1050, 900, 2250, 1700), (2300, 250, 3072, 750), (950, 850, 2050, 1350)]
    tiles = [vis.crop(c) for c in crops]
    hh = max(t.size[1] for t in tiles[:2])
    zoom = Image.new("RGB", (tiles[0].size[0] + tiles[1].size[0], hh + tiles[2].size[1]), (0, 0, 0))
    zoom.paste(tiles[0], (0, 0))
    zoom.paste(tiles[1], (tiles[0].size[0], 0))
    zoom.paste(tiles[2], (0, hh))
    zoom.save(os.path.join(raw, "vapour_overlay_zoom.jpg"), quality=88)

    stage["vapour"] = vap
    with open(sj, "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")
    print(f"wrote {len(vap)} vapour entries to {sj}; pictures art-src/stages/{stage['id']}/vapour_overlay.jpg, vapour_overlay_zoom.jpg")


if __name__ == "__main__":
    main()
