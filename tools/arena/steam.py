#!/usr/bin/env python3
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
Image.MAX_IMAGE_PIXELS = None

REGIONS = {
    "arena_deck": [
        ("ellipse", 0.95, (915, 880, 95, 125)),
        ("ellipse", 0.95, (1348, 875, 95, 130)),
        ("ellipse", 0.95, (1778, 865, 95, 130)),
        ("ellipse", 0.90, (2470, 930, 105, 110)),
        ("poly", 0.90, [(2690, 1150), (2730, 1010), (2800, 950), (2930, 960), (2990, 1060), (2900, 1150)]),
        ("poly", 0.80, [(728, 395), (800, 410), (885, 520), (940, 690), (975, 860), (880, 960), (775, 935),
                        (735, 760), (728, 560)]),
        ("poly", 0.90, [(2290, 330), (2430, 330), (2500, 210), (2490, 40), (2290, 20), (2230, 170)]),
        ("poly", 0.75, [(1025, 505), (1080, 505), (1215, 395), (1225, 190), (1095, 170), (1000, 300)]),
        ("poly", 0.75, [(2750, 505), (2810, 505), (2880, 380), (2870, 240), (2735, 220), (2690, 330)]),
        ("ellipse", 0.65, (1575, 430, 55, 85)),
        ("ellipse", 0.60, (2592, 525, 48, 65)),
        ("ellipse", 0.60, (2382, 642, 62, 55)),
        ("ellipse", 0.50, (2470, 480, 40, 50)),
        ("ellipse", 0.50, (3040, 535, 45, 45)),
        ("poly", 0.32, [(728, 0), (3072, 0), (3072, 470), (728, 520)]),
        ("poly", 0.16, [(728, 520), (3072, 470), (3072, 840), (728, 860)]),
    ],
    "arena_core": [
        ("poly", 0.75, [(505, 380), (690, 380), (690, 1005), (505, 1005)]),
        ("poly", 0.60, [(505, 800), (1240, 815), (1330, 1000), (505, 1012)]),
        ("poly", 0.55, [(1660, 815), (2520, 815), (2520, 998), (1660, 998)]),
        ("poly", 0.80, [(1125, 335), (1180, 335), (1305, 180), (1310, 30), (1180, 30), (1115, 200)]),
        ("poly", 0.90, [(2225, 240), (2300, 265), (2420, 205), (2495, 90), (2485, 0), (2355, 0), (2285, 110)]),
        ("poly", 0.35, [(900, 215), (1060, 215), (1110, 700), (860, 700)]),
        ("poly", 0.35, [(1930, 125), (2070, 125), (2150, 600), (1880, 600)]),
        ("poly", 0.35, [(2340, 260), (2470, 260), (2470, 995), (2340, 995)]),
        ("poly", 0.50, [(2690, 460), (2870, 460), (2870, 720), (2690, 720)]),
    ],
}

SOLIDS = {
    "arena_deck": {
        "masks": ["bo_rail"],
        "shapes": [
            ("poly", 0.0, [(0, 0), (728, 0), (728, 1025), (545, 1215), (0, 1760)]),
            ("poly", 0.0, [(665, 330), (775, 330), (775, 425), (665, 425)]),
            ("ellipse", 0.0, (2390, 432, 130, 108)),
            ("ring", 0.25, (920, 992, 128, 33, 104, 22)),
            ("ring", 0.25, (1351, 985, 126, 33, 102, 22)),
            ("ring", 0.25, (1776, 978, 125, 31, 101, 21)),
            ("ring", 0.25, (2468, 1030, 149, 37, 122, 25)),
            ("ring", 0.25, (2782, 1153, 186, 52, 156, 37)),
            ("ellipse", 0.0, (1432, 832, 16, 22)),
            ("ellipse", 0.0, (1961, 828, 16, 22)),
            ("ellipse", 0.0, (2470, 822, 16, 22)),
            ("ellipse", 0.0, (2665, 874, 16, 22)),
        ],
    },
    "arena_core": {
        "masks": ["bo_rail", "bo_door", "bo_lever", "bo_columns"],
        "shapes": [
            ("poly", 0.15, [(680, 180), (852, 180), (852, 945), (680, 945)]),
            ("poly", 0.0, [(685, 35), (1188, 35), (1188, 198), (685, 198)]),
            ("poly", 0.0, [(1045, 0), (1190, 0), (1190, 60), (1045, 60)]),
            ("poly", 0.0, [(940, 175), (1085, 175), (1085, 232), (940, 232)]),
            ("poly", 0.0, [(1915, 20), (2080, 20), (2080, 135), (1915, 135)]),
            ("poly", 0.0, [(1795, 0), (1905, 0), (1905, 310), (1795, 310)]),
            ("poly", 0.0, [(1795, 190), (2150, 190), (2150, 318), (1795, 318)]),
            ("poly", 0.0, [(2150, 198), (2232, 207), (2262, 228), (2278, 262), (2280, 318), (2150, 318)]),
            ("poly", 0.15, [(2140, 300), (2302, 300), (2302, 930), (2140, 930)]),
            ("poly", 0.2, [(2240, 95), (2340, 95), (2340, 140), (2240, 140)]),
            ("poly", 0.2, [(2240, 285), (2340, 285), (2340, 820), (2240, 820)]),
            ("poly", 0.4, [(535, 80), (645, 80), (645, 1000), (535, 1000)]),
            ("poly", 0.0, [(1915, 825), (2068, 825), (2068, 980), (1915, 980)]),
        ],
    },
}

FULL = (3072, 2048)
HALF = (1536, 1024)


def _draw(shapes, size, base, scale=0.5):
    canvas = np.full((size[1], size[0]), base, np.float32)
    for kind, val, g in shapes:
        im = Image.new("L", size, 0)
        d = ImageDraw.Draw(im)
        if kind == "poly":
            d.polygon([(x * scale, y * scale) for x, y in g], fill=255)
        elif kind == "ellipse":
            cx, cy, rx, ry = (v * scale for v in g)
            d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=255)
        elif kind == "ring":
            cx, cy, rx, ry, irx, iry = (v * scale for v in g)
            d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=255)
            d.ellipse([cx - irx, cy - iry, cx + irx, cy + iry], fill=0)
        m = np.asarray(im, np.float32) / 255.0
        if base == 0.0:
            canvas = np.maximum(canvas, m * val)
        else:
            canvas = np.minimum(canvas, 1.0 - m * (1.0 - val))
    return canvas


def make(sid, paint_half=None):
    raw = os.path.join(ROOT, "art-src", "stages", sid)
    if paint_half is None:
        paint_half = Image.open(os.path.join(raw, "paint.png")).convert("RGB").resize(HALF, Image.LANCZOS)
    rgb = np.asarray(paint_half, np.float32) / 255.0
    L = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]

    Ls = ndi.gaussian_filter(L, 1.5)
    bg = ndi.gaussian_filter(ndi.grey_opening(Ls, size=(45, 45)), 20.0)
    dens = np.clip((Ls - bg) / 0.09, 0.0, 1.0) ** 0.8
    st = ndi.gaussian_filter(ndi.gaussian_gradient_magnitude(L, 1.0), 2.0)
    loose = 1.0 - np.clip((st - 0.018) / (0.05 - 0.018), 0.0, 1.0)

    region = ndi.gaussian_filter(_draw(REGIONS[sid], HALF, 0.0), 10.0)
    m = region * (0.33 + 0.67 * dens) * loose
    m = ndi.gaussian_filter(m, 3.0)

    keep = _draw(SOLIDS[sid]["shapes"], HALF, 1.0)
    for name in SOLIDS[sid]["masks"]:
        p = os.path.join(raw, name + ".png")
        if os.path.exists(p):
            s = np.asarray(Image.open(p).convert("L").resize(HALF, Image.BILINEAR), np.float32) / 255.0
            keep = np.minimum(keep, 1.0 - (s > 0.5))
    solid = ndi.grey_dilation(1.0 - keep, size=(11, 11))
    keep = 1.0 - ndi.gaussian_filter(solid, 2.5)
    return np.clip(m * keep, 0.0, 1.0)


def proof(sid, m):
    raw = os.path.join(ROOT, "art-src", "stages", sid)
    pdir = os.path.join(raw, "proof")
    os.makedirs(pdir, exist_ok=True)
    paint = Image.open(os.path.join(raw, "paint.png")).convert("RGB").resize(HALF, Image.LANCZOS)
    old_p = os.path.join(pdir, "mask_steam_before.png")
    old = Image.open(old_p).convert("L").resize(HALF) if os.path.exists(old_p) else Image.new("L", HALF, 0)
    new = Image.fromarray((m * 255).astype(np.uint8))
    w, h = 1024, 683
    sheet = Image.new("RGB", (w * 3 + 40, h + 50), (18, 20, 24))
    from verify import font
    d = ImageDraw.Draw(sheet)
    for i, (label, im) in enumerate((("painting", paint), ("steam mask before", old), ("steam mask now", new))):
        sheet.paste(im.convert("RGB").resize((w, h), Image.LANCZOS), (i * (w + 20), 40))
        d.text((i * (w + 20) + 6, 8), f"{sid}: {label}", fill=(240, 240, 240), font=font(22))
    sheet.save(os.path.join(pdir, "steam_compare.png"))
    a = np.asarray(paint, np.float32)
    tint = np.array([60, 230, 255], np.float32)
    ov = a * (1 - 0.6 * m[..., None]) + tint * 0.6 * m[..., None]
    Image.fromarray(np.clip(ov, 0, 255).astype(np.uint8)).save(os.path.join(pdir, "steam_overlay.png"))


def main():
    sid = sys.argv[1]
    m = make(sid)
    out = os.path.join(ROOT, "art-src", "stages", sid, "mask_steam.png")
    Image.fromarray((m * 255).astype(np.uint8)).save(out)
    proof(sid, m)
    print(f"{sid}: steam mask -> {out}  mean {m.mean():.3f}  max {m.max():.2f}  covered(>0.05) {100 * (m > 0.05).mean():.1f}%")


if __name__ == "__main__":
    main()
