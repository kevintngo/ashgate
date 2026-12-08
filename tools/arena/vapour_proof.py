#!/usr/bin/env python3
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import verify as V

ROOT = V.ROOT
COL = {"pool": (90, 230, 255), "vent": (255, 120, 220), "drift": (170, 255, 120)}
SLOT_COL = {"landscape": (255, 150, 40), "portrait": (60, 220, 255)}
RISE = 1.5


def ring(cam, p, r, flat, n=40):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        if flat:
            q = (p[0] + r * math.cos(a), p[1], p[2] + r * math.sin(a))
        else:
            q = np.asarray(p, float) + cam.R[:, 0] * r * math.cos(a) + cam.R[:, 1] * r * math.sin(a)
        pts.append(tuple(cam.project(q)[:2]))
    return pts


def volume(cam, v):
    p, d, s = np.array(v["p"], float), np.array(v["dir"], float), v["size"]
    pts, depth = [], []
    for t in np.linspace(0, RISE * s, 7):
        c = p + d * t
        r = s / 2 * (1 + 0.5 * t / (RISE * s))
        for q in ring(cam, c, r, flat=False, n=16):
            pts.append(q)
        depth.append(cam.project(c)[2])
    return np.array(pts), min(depth)


def slots(st):
    for shape, F in st["formations"].items():
        yield shape, "hero", F["hero"], V.SIZES["hero"]
        for i, f in enumerate(F["foes"]):
            yield shape, f"foe{i}", f, V.SIZES["foe"]
        yield shape, "boss", F["boss"], V.SIZES["boss"]


def main():
    sid = sys.argv[1]
    st, raw = V.load(sid, False)
    W, H = st["paint"]["size"]
    base = Image.open(os.path.join(raw, "paint.png")).convert("RGB")
    cam = V.RuntimeCam(st["camera"], (W, H))
    steam = V.mask(raw, os.path.join(ROOT, "public", "assets", "stages", sid), "steam", (W, H))
    vap = st.get("vapour", [])
    out = base.copy()
    d = ImageDraw.Draw(out, "RGBA")
    F = V.font(30)
    Fs = V.font(24)

    for shape, fr in st["frames"].items():
        x, y, w, h = fr["wide"]
        d.rectangle((x, y, x + w, y + h), outline=SLOT_COL[shape] + (150,), width=2)
    boxes = []
    for shape, name, f, (h, w) in slots(st):
        x0, y0, x1, y1, feet, head = V.slot_px(cam, f["p"], h, w)
        boxes.append((shape, name, f["p"], w, (x0, y0, x1, y1), feet[2]))
        d.rectangle((x0, y0, x1, y1), outline=SLOT_COL[shape] + (230,), width=3)
        d.polygon(V.footprint(cam, f["p"], w), outline=SLOT_COL[shape] + (230,))
        d.text((x0 + 4, y0 + 2), f"{shape[0]} {name}", font=Fs, fill=SLOT_COL[shape] + (255,), stroke_width=2,
               stroke_fill=(0, 0, 0))

    problems = []
    print(f"[vapour] {sid}: {len(vap)} emitters")
    for i, v in enumerate(vap, 1):
        c = COL.get(v["kind"], (255, 255, 255))
        p = np.array(v["p"], float)
        sx, sy, dep = cam.project(p)
        flat = v["kind"] in ("pool", "drift")
        pts, vdep = volume(cam, v)
        vx0, vy0 = pts.min(0)
        vx1, vy1 = pts.max(0)
        d.rectangle((vx0, vy0, vx1, vy1), outline=c + (110,), width=2)
        for k in range(0, 7 * 16, 3):
            d.ellipse((pts[k][0] - 2, pts[k][1] - 2, pts[k][0] + 2, pts[k][1] + 2), fill=c + (140,))
        d.polygon(ring(cam, p, v["size"] / 2, flat), outline=c + (255,), width=4)
        tip = cam.project(p + np.array(v["dir"], float) * v["size"])[:2]
        d.line((sx, sy, tip[0], tip[1]), fill=c + (255,), width=5)
        ang = math.atan2(tip[1] - sy, tip[0] - sx)
        for da in (2.6, -2.6):
            d.line((tip[0], tip[1], tip[0] + 22 * math.cos(ang + da), tip[1] + 22 * math.sin(ang + da)), fill=c + (255,), width=5)
        d.ellipse((sx - 9, sy - 9, sx + 9, sy + 9), fill=c + (255,), outline=(0, 0, 0, 255), width=2)
        d.text((sx + 14, sy + 8), f"{i} {v['kind']} {v['size']:g}m r{v['rate']:g}", font=F, fill=c + (255,),
               stroke_width=3, stroke_fill=(0, 0, 0))
        under = float("nan")
        if steam is not None:
            line = [cam.project(p + np.array(v["dir"], float) * t)[:2] for t in np.linspace(0, RISE * v["size"], 12)]
            under = max(float(steam[int(np.clip(y, 0, H - 1)), int(np.clip(x, 0, W - 1))]) for x, y in line)
        print(f"  {i} {v['kind']:5s} src px ({sx:5.0f},{sy:5.0f})  depth {dep:5.1f} m  steam mask along it {under:.2f}")
        for shape, name, fp, w, (x0, y0, x1, y1), fdep in boxes:
            gap = math.hypot(p[0] - fp[0], p[2] - fp[2]) - v["size"] / 2 - w / 2
            if flat and gap < 0.3:
                problems.append(f"{i} {v['kind']} ON SPOT {shape} {name} (gap {gap:.2f} m)")
            over = not (vx1 < x0 or vx0 > x1 or vy1 < y0 or vy0 > y1)
            if over and vdep < fdep:
                problems.append(f"{i} {v['kind']} IN FRONT of {shape} {name} (emitter {vdep:.1f} m, fighter {fdep:.1f} m)")
            elif over:
                print(f"      behind {shape} {name} ({vdep:.1f} m vs {fdep:.1f} m): fine")
    path = os.path.join(raw, "proof", "vapour_overlay.png")
    out.save(path)
    print("problems:", "none" if not problems else "")
    for p in problems:
        print("  ", p)
    print("wrote", path)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
