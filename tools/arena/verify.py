#!/usr/bin/env python3
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
Image.MAX_IMAGE_PIXELS = None

SIZES = {"hero": (1.72, 0.75), "foe": (1.8, 0.9), "boss": (3.4, 2.4)}


def quat_matrix(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


class RuntimeCam:
    def __init__(self, cam, size):
        self.p = np.array(cam["position"], float)
        self.R = quat_matrix(cam["quaternion"])
        self.W, self.H = size
        self.f = (self.H / 2) / math.tan(math.radians(cam["fovY"]) / 2)

    def project(self, X):
        l = self.R.T @ (np.asarray(X, float) - self.p)
        return np.array([self.W / 2 + self.f * l[0] / -l[2], self.H / 2 - self.f * l[1] / -l[2], -l[2]])


def slot_px(cam, p, h, w):
    pts = []
    for dx in (-w / 2, w / 2):
        for dz in (-w / 2, w / 2):
            for dy in (0.0, h):
                pts.append(cam.project((p[0] + dx, p[1] + dy, p[2] + dz)))
    pts = np.array(pts)
    feet = cam.project(p)
    head = cam.project((p[0], p[1] + h, p[2]))
    return pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max(), feet, head


def footprint(cam, p, w, n=24):
    return [tuple(cam.project((p[0] + w / 2 * math.cos(2 * math.pi * k / n), p[1], p[2] + w / 2 * math.sin(2 * math.pi * k / n)))[:2]) for k in range(n)]


def load(stage_id, blockout):
    raw = os.path.join(ROOT, "art-src", "stages", stage_id)
    if blockout:
        import layout as L
        A = next(a for a in L.ARENAS.values() if a["id"] == stage_id)
        info = json.load(open(os.path.join(raw, "blockout.json")))
        F = L.formations(A)
        st = {
            "camera": info["camera"],
            "paint": {"size": [L.PAINT_W, L.PAINT_H]},
            "formations": {k: L.stage_formation(v) for k, v in F.items()},
            "frames": L.frames(A),
            "clear": info["clear"],
        }
        return st, raw
    st = json.load(open(os.path.join(ROOT, "public", "assets", "stages", stage_id, "stage.json")))
    return st, raw


def mask(raw, out_dir, name, size):
    for p in (os.path.join(out_dir, f"mask_{name}.webp"), os.path.join(raw, f"mask_{name}.png")):
        if os.path.exists(p):
            return np.asarray(Image.open(p).convert("L").resize(size, Image.BILINEAR), dtype=np.float32) / 255.0
    return None


def font(sz):
    for f in ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc"):
        if os.path.exists(f):
            return ImageFont.truetype(f, sz)
    return ImageFont.load_default()


def main():
    args = sys.argv[1:]
    stage_id = args[0]
    blockout = "--blockout" in args
    st, raw = load(stage_id, blockout)
    out_dir = os.path.join(ROOT, "public", "assets", "stages", stage_id)
    img_path = args[args.index("--image") + 1] if "--image" in args else (
        os.path.join(raw, "paint.png") if os.path.exists(os.path.join(raw, "paint.png")) else os.path.join(raw, "guide.png"))
    W, H = st["paint"]["size"]
    base = Image.open(img_path).convert("RGB")
    if base.size != (W, H):
        base = base.resize((W, H), Image.LANCZOS)
    cam = RuntimeCam(st["camera"], (W, H))
    proof = os.path.join(raw, "proof" + ("_blockout" if blockout else ""))
    os.makedirs(proof, exist_ok=True)
    glow = mask(raw, out_dir, "glow", (W, H))
    rail = mask(raw, out_dir, "rail", (W, H))
    floor = mask(raw, out_dir, "floor", (W, H))
    F12 = font(30)

    full = base.copy()
    d = ImageDraw.Draw(full, "RGBA")
    clear = st.get("clear")
    if clear:
        c = clear
        corners = [(c["x0"], c["y0"]), (c["x1"], c["y0"]), (c["x1"], c["y1"]), (c["x0"], c["y1"])]
        poly = [tuple(cam.project((x, 0.0, -y))[:2]) for x, y in corners]
        d.line(poly + [poly[0]], fill=(255, 255, 255, 160), width=3)
    colors = {"landscape": (255, 150, 40, 255), "portrait": (60, 220, 255, 255)}
    problems = []
    for shape in ("landscape", "portrait"):
        form = st["formations"][shape]
        rect = st["frames"][shape]["wide"]
        x, y, w, h = rect
        col = colors[shape]
        d.rectangle([x, y, x + w, y + h], outline=col, width=6)
        d.text((x + 12, y + 8), f"{shape} wide {w}x{h}", fill=col, font=F12)
        slots = [("hero", form["hero"], "hero")] + [(f"foe{i}", f, "foe") for i, f in enumerate(form["foes"])] + [("boss", form["boss"], "boss")]
        crop = base.crop((x, y, x + w, y + h)).convert("RGB")
        dc = ImageDraw.Draw(crop, "RGBA")
        print(f"{stage_id} {shape} frame {rect}")
        for name, s, kind in slots:
            hh, ww = SIZES[kind]
            p = s["p"]
            x0, y0, x1, y1, feet, head = slot_px(cam, p, hh, ww)
            frac = (feet[1] - head[1]) / h
            inside = x0 >= x and x1 <= x + w and y0 - 0.08 * h >= y and y1 <= y + h
            fp = footprint(cam, p, ww)
            under = []
            for m, nm in ((glow, "glow"), (rail, "rail")):
                if m is None:
                    continue
                pm = Image.new("L", (W, H), 0)
                ImageDraw.Draw(pm).polygon(fp, fill=255)
                a = np.asarray(pm) > 0
                v = float(m[a].max()) if a.any() else 0.0
                under.append(f"{nm} {v:.2f}")
                if v > 0.35:
                    problems.append(f"{shape} {name}: {nm} under the feet ({v:.2f})")
            if floor is not None:
                pm = Image.new("L", (W, H), 0)
                ImageDraw.Draw(pm).polygon(fp, fill=255)
                a = np.asarray(pm) > 0
                v = float(floor[a].min()) if a.any() else 0.0
                under.append(f"floor {v:.2f}")
                if v < 0.9:
                    problems.append(f"{shape} {name}: not all on the floor ({v:.2f})")
            if not inside:
                problems.append(f"{shape} {name}: outside the frame (with 8% headroom)")
            print(f"  {name:5s} {100 * frac:5.1f}% of frame  {'inside' if inside else 'OUTSIDE'}  feet px ({feet[0]:.0f},{feet[1]:.0f})  " + "  ".join(under))
            for dd, ox, oy in ((d, 0, 0), (dc, x, y)):
                b = [x0 - ox, y0 - oy, x1 - ox, y1 - oy]
                dd.rectangle(b, outline=col, width=4)
                dd.polygon([(u - ox, v - oy) for u, v in fp], outline=(255, 255, 255, 255), fill=col[:3] + (70,))
                dd.line([(feet[0] - ox, feet[1] - oy), (head[0] - ox, head[1] - oy)], fill=col, width=2)
                dd.text((x0 - ox + 4, y0 - oy - 34), f"{name} {hh} m", fill=col, font=F12)
            r = int(max(90, (x1 - x0) * 0.9))
            fx, fy = int(feet[0]), int(feet[1])
            close = base.crop((fx - r, fy - r, fx + r, fy + int(r * 0.6)))
            dcl = ImageDraw.Draw(close, "RGBA")
            dcl.polygon([(u - fx + r, v - fy + r) for u, v in fp], outline=(255, 255, 255, 230), fill=col[:3] + (50,))
            dcl.line([(feet[0] - fx + r, feet[1] - fy + r), (feet[0] - fx + r, max(0, head[1] - fy + r))], fill=col, width=2)
            close.resize((close.width * 2, close.height * 2), Image.LANCZOS).save(os.path.join(proof, f"feet_{shape}_{name}.png"))
        crop.save(os.path.join(proof, f"{shape}_wide.png"))
    full.resize((W // 2, H // 2), Image.LANCZOS).save(os.path.join(proof, "full.png"))
    print("problems:", "; ".join(problems) if problems else "none")
    print("wrote", proof)


if __name__ == "__main__":
    main()
