#!/usr/bin/env python3
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import layout as L

Image.MAX_IMAGE_PIXELS = None


def main():
    sid, src = sys.argv[1], sys.argv[2]
    out = sys.argv[3] if len(sys.argv) > 3 else os.path.splitext(src)[0] + "_align.jpg"
    A = next(a for a in L.ARENAS.values() if a["id"] == sid)
    cam = L.Cam(A["camera"])
    im = Image.open(src).convert("RGB").resize((L.PAINT_W, L.PAINT_H), Image.LANCZOS)
    d = ImageDraw.Draw(im, "RGBA")

    def line3(p0, p1, col, w=2, n=40):
        pts = []
        for k in range(n + 1):
            t = k / n
            p = [p0[i] + (p1[i] - p0[i]) * t for i in range(3)]
            q = cam.project(p)
            if q[2] > 0.5:
                pts.append((q[0], q[1]))
        if len(pts) > 1:
            d.line(pts, fill=col, width=w)

    def circle3(cx, cy, z, r, col, w=3):
        pts = [cam.project((cx + r * math.cos(2 * math.pi * k / 64), cy + r * math.sin(2 * math.pi * k / 64), z)) for k in range(65)]
        d.line([(p[0], p[1]) for p in pts], fill=col, width=w)

    y_far = A.get("rail_y", A.get("wall_y", 12))
    x_l = A.get("wall_x", -15)
    x_r = A.get("rail_x", 15)
    for gx in np.arange(math.ceil(x_l / 2) * 2, x_r + 0.01, 2.0):
        line3((gx, -14.0, 0.0), (gx, y_far, 0.0), (0, 255, 120, 150))
    for gy in np.arange(-14.0, y_far + 0.01, 2.0):
        line3((x_l, gy, 0.0), (x_r, gy, 0.0), (0, 255, 120, 150))
    for (cx, cy, r) in A.get("pools", []):
        circle3(cx, cy, 0.0, r + 0.14, (255, 60, 255, 230))
        circle3(cx, cy, A.get("pool_rim", 0.24), r + 0.14, (255, 60, 255, 120), 2)
    if "rail_y" in A:
        line3((x_l, A["rail_y"], 0.0), (x_r, A["rail_y"], 0.0), (255, 230, 0, 230), 3)
        line3((x_l, A["rail_y"], 1.1), (x_r, A["rail_y"], 1.1), (255, 230, 0, 150), 2)
        line3((x_r, A["rail_y"], 0.0), (x_r, -14.0, 0.0), (255, 230, 0, 230), 3)
        line3((x_r, A["rail_y"], 1.1), (x_r, -14.0, 1.1), (255, 230, 0, 150), 2)
    if "wall_x" in A:
        line3((x_l, -14.0, 0.0), (x_l, A["rail_y"], 0.0), (255, 230, 0, 230), 3)
    if "door" in A:
        D = A["door"]
        for r in (D["r"], D["port_r"]):
            pts = [cam.project((D["x"] + r * math.cos(2 * math.pi * k / 96), A["wall_y"] - 0.55, D["cz"] + r * math.sin(2 * math.pi * k / 96))) for k in range(97)]
            d.line([(p[0], p[1]) for p in pts], fill=(255, 60, 255, 230), width=3)
        line3((-15.0, A["wall_y"], 0.0), (15.0, A["wall_y"], 0.0), (255, 230, 0, 230), 3)
        for (cx, cy, r) in A.get("columns", []):
            circle3(cx, cy, 0.0, r + 0.18, (255, 60, 255, 230))
        lx, ly = A["lever"]["x"], A["lever"]["y"]
        line3((lx - 0.45, ly - 0.35, 0.0), (lx + 0.45, ly - 0.35, 0.0), (255, 60, 255, 230), 3)
    c = A["clear"]
    for a, b in (((c["x0"], c["y0"]), (c["x1"], c["y0"])), ((c["x1"], c["y0"]), (c["x1"], c["y1"])),
                 ((c["x1"], c["y1"]), (c["x0"], c["y1"])), ((c["x0"], c["y1"]), (c["x0"], c["y0"]))):
        line3((a[0], a[1], 0.0), (b[0], b[1], 0.0), (255, 255, 255, 220), 3)
    hy = cam.horizon_y()
    d.line([(0, hy), (L.PAINT_W, hy)], fill=(0, 200, 255, 200), width=2)
    im.resize((L.PAINT_W // 2, L.PAINT_H // 2), Image.LANCZOS).save(out, quality=88)
    print("wrote", out)


if __name__ == "__main__":
    main()
