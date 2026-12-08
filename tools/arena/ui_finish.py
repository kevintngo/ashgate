import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW = os.path.join(ROOT, "art-src", "ui")
OUT = os.path.join(ROOT, "public", "assets", "ui")

PICKS = {
    "core_fire": "core_fire_h1",
    "core_wind": "core_wind_h1",
    "core_frost": "core_frost_h1",
    "core_mend": "core_mend_h1",
    "core_volt": "core_volt_h1",
    "item_tonic": "item_tonic_h1",
    "title_wide": "title_wide_h1",
    "title_tall": "title_tall_h1",
}
TITLE_SIZE = {"title_wide": (3840, 1920), "title_tall": (1920, 3840)}
ICON, FIT = 256, 240


def icon(src):
    im = Image.open(src).convert("RGBA")
    a = np.asarray(im.getchannel("A")).copy()
    a[a < 8] = 0
    im.putalpha(Image.fromarray(a))
    ys, xs = np.where(a > 16)
    pad = 4
    box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(im.width, xs.max() + 1 + pad), min(im.height, ys.max() + 1 + pad))
    c = im.crop(box)
    s = FIT / max(c.size)
    c = c.resize((max(1, round(c.width * s)), max(1, round(c.height * s))), Image.LANCZOS)
    canvas = Image.new("RGBA", (ICON, ICON), (0, 0, 0, 0))
    canvas.alpha_composite(c, ((ICON - c.width) // 2, (ICON - c.height) // 2))
    return canvas


def cores_sheet():
    import colorsys
    from verify import font
    from PIL import ImageDraw
    names = [n for n in ("core_fire", "core_wind", "core_frost", "core_mend", "core_volt")
             if os.path.exists(os.path.join(OUT, n + ".webp"))]
    glass = (20, 26, 34, 255)
    col = 280
    sheet = Image.new("RGBA", (col * len(names) + 20, 256 + 64 + 32 + 128 + 110), glass)
    d = ImageDraw.Draw(sheet)
    for i, n in enumerate(names):
        im = Image.open(os.path.join(OUT, n + ".webp")).convert("RGBA")
        x = 20 + i * col
        d.text((x, 8), n, fill=(241, 236, 228), font=font(22))
        sheet.alpha_composite(im, (x, 40))
        y = 40 + 256 + 20
        d.text((x, y), "64 px", fill=(135, 146, 162), font=font(16))
        sheet.alpha_composite(im.resize((64, 64), Image.LANCZOS), (x + 30, y + 22))
        s32 = im.resize((32, 32), Image.LANCZOS)
        sheet.alpha_composite(s32, (x + 140, y + 38))
        d.text((x + 140, y), "32 px", fill=(135, 146, 162), font=font(16))
        y += 110
        d.text((x, y), "32 px, 4x", fill=(135, 146, 162), font=font(16))
        flat = Image.new("RGBA", (32, 32), glass)
        flat.alpha_composite(s32)
        sheet.alpha_composite(flat.resize((128, 128), Image.NEAREST), (x + 30, y + 24))
        a = np.asarray(s32).astype(np.float32) / 255.0
        m = a[..., 3] > 0.8
        rgb = a[..., :3][m]
        sat = rgb.max(1) - rgb.min(1)
        c = rgb[sat > 0.25].mean(0)
        h, l, s = colorsys.rgb_to_hls(*c)
        print(f"{n:11s} crystal at 32 px: rgb {tuple(int(v * 255) for v in c)}  hue {h * 360:5.1f} deg")
    path = os.path.join(RAW, "cores_sheet.png")
    sheet.convert("RGB").save(path)
    print("wrote", path)


def main():
    os.makedirs(OUT, exist_ok=True)
    if sys.argv[1:] == ["--sheet"]:
        return cores_sheet()
    want = sys.argv[1:] or list(PICKS)
    for name in want:
        src = os.path.join(RAW, PICKS[name] + ".png")
        if not os.path.exists(src):
            print(f"skip  {name:11s} (no {os.path.relpath(src, ROOT)})")
            continue
        dst = os.path.join(OUT, name + ".webp")
        if name in TITLE_SIZE:
            im = Image.open(src).convert("RGB")
            if im.size != TITLE_SIZE[name]:
                print(f"      {name}: raw is {im.size}, resizing to {TITLE_SIZE[name]}")
                im = im.resize(TITLE_SIZE[name], Image.LANCZOS)
            im.save(dst, "WEBP", quality=90, method=6)
        else:
            icon(src).save(dst, "WEBP", quality=90, alpha_quality=100, method=6)
        im = Image.open(dst)
        print(f"ok    {name:11s} {im.size[0]}x{im.size[1]} {im.mode}  {os.path.getsize(dst) / 1024:7.1f} KB  <- {PICKS[name]}")


if __name__ == "__main__":
    main()
