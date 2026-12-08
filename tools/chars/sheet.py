#!/usr/bin/env python3
import glob
import json
import os
import re
import sys

from PIL import Image, ImageDraw, ImageFont

src, stem = sys.argv[1], sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else src
os.makedirs(out, exist_ok=True)


def font(sz):
    for p in ("/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/Helvetica.ttc"):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                pass
    return ImageFont.load_default()


F = font(18)
rep = {}
rp = os.path.join(src, f"{stem}_report.json")
if os.path.exists(rp):
    rep = json.load(open(rp))

stills = [os.path.join(src, f"{stem}_{t}.png") for t in ("front", "34", "back")]
stills = [Image.open(p).convert("RGB") for p in stills if os.path.exists(p)]
if stills:
    w, h = stills[0].size
    sheet = Image.new("RGB", (w * len(stills), h + 30), (10, 12, 16))
    for i, im in enumerate(stills):
        sheet.paste(im, (i * w, 30))
    d = ImageDraw.Draw(sheet)
    sz = rep.get("bbox_rest", {}).get("size", [0, 0, 0])
    d.text((8, 5), f"{stem}  tris {rep.get('triangles', '?')}  size x{sz[0]:.2f} y{sz[1]:.2f} z{sz[2]:.2f} m   front / 3-4 / back", fill=(230, 220, 200), font=F)
    sheet.save(os.path.join(out, f"{stem}_stills.jpg"), quality=88)

clips = {}
for p in glob.glob(os.path.join(src, f"{stem}_clip_*_*.png")):
    m = re.match(rf"{re.escape(stem)}_clip_(.+)_(\d+)\.png$", os.path.basename(p))
    if m:
        clips.setdefault(m.group(1), {})[int(m.group(2))] = p
if clips:
    names = sorted(clips)
    th = 260
    rows = []
    for n in names:
        frames = [Image.open(clips[n][k]).convert("RGB") for k in sorted(clips[n])]
        frames = [f.resize((int(f.width * th / f.height), th)) for f in frames]
        row = Image.new("RGB", (sum(f.width for f in frames), th + 26), (10, 12, 16))
        x = 0
        for f in frames:
            row.paste(f, (x, 26))
            x += f.width
        info = rep.get("clips", {}).get(n, {})
        lows = " ".join(f"{s['min_z']:+.2f}" for s in info.get("samples", []))
        d = ImageDraw.Draw(row)
        d.text((6, 3), f"{n}  {info.get('duration', '?')} s  loop-pop {info.get('loop_pop', '?')}  lowest z: {lows}", fill=(230, 220, 200), font=F)
        for k, s in enumerate(info.get("samples", [])):
            d.text((k * frames[0].width + 6, th + 2), f"t={s['t']:.2f}", fill=(160, 200, 255), font=F)
        rows.append(row)
    W = max(r.width for r in rows)
    sheet = Image.new("RGB", (W, sum(r.height for r in rows)), (10, 12, 16))
    y = 0
    for r in rows:
        sheet.paste(r, (0, y))
        y += r.height
    sheet.save(os.path.join(out, f"{stem}_clips.jpg"), quality=86)
print("sheets written for", stem)
