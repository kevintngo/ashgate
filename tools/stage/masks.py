import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stagelib import Camera

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
Image.MAX_IMAGE_PIXELS = None


def b2r(p):
    p = np.asarray(p, dtype=np.float64)
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def poly_mask(cam, pts3, W, H, s=1.0):
    uv, z = cam.project(b2r(np.asarray(pts3)))
    m = Image.new("L", (W, H), 0)
    ImageDraw.Draw(m).polygon([(float(u) * s, float(v) * s) for u, v in uv], fill=255)
    return np.asarray(m).astype(np.float64) / 255.0


def ellipse3(cx, cy, z, rx, ry, n=48):
    return [(cx + rx * math.cos(2 * math.pi * k / n), cy + ry * math.sin(2 * math.pi * k / n), z) for k in range(n)]


FOG = [
    [(1800, 2304), (1800, 2160), (2300, 2090), (2640, 2050), (2720, 1920), (3072, 1860), (3072, 2304)],
]
LEVER_BOX = [(2512, 450), (2612, 450), (2612, 612), (2512, 612)]


def steam_mask(cam, rgb, lum, sat, size, w, h, s, stage_dir, raw):
    import vapour

    plume = ndimage.gaussian_filter(vapour.zones(cam, size, scale=s), 6.0)
    fog = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(fog)
    for poly in FOG:
        d.polygon([(x * s, y * s) for x, y in poly], fill=255)
    fog = ndimage.gaussian_filter(np.asarray(fog).astype(np.float64) / 255.0, 12.0)
    ms, ml = ndimage.uniform_filter(sat, 61), ndimage.uniform_filter(lum, 61)
    greyer = np.clip((ms - sat + 0.02) / 0.12, 0, 1)
    lighter = np.clip((lum - ml + 0.02) / 0.08, 0, 1)
    hf = ndimage.gaussian_filter(np.abs(lum - ndimage.gaussian_filter(lum, 1.0)), 2.0)
    smooth = 1 - np.clip((hf - 0.010) / 0.025, 0, 1)
    haze = ndimage.gaussian_filter(greyer * lighter * smooth, 6.0)
    haze = np.clip(haze / max(np.quantile(haze[plume > 0.5], 0.95), 1e-6), 0, 1)
    smooth2 = 1 - np.clip((hf - 0.008) / 0.02, 0, 1)
    cool = np.clip((rgb[..., 2] - rgb[..., 0] + 0.005) / 0.05, 0, 1)
    fogged = ndimage.gaussian_filter(cool * smooth2, 4.0)
    steam = np.maximum(plume * (0.45 + 0.55 * haze), fog * 0.65 * fogged)
    gl = ndimage.gaussian_filter(lum, 0.8)
    hard = np.clip((np.hypot(ndimage.sobel(gl, 1), ndimage.sobel(gl, 0)) - 0.20) / 0.25, 0, 1)
    solid = ndimage.grey_dilation(hard, size=(3, 3))
    A = np.asarray(Image.open(os.path.join(stage_dir, "occ.png")).convert("RGBA"))[..., 3] > 127
    thin = A & ~ndimage.binary_opening(A, structure=np.ones((11, 11)))
    thin = np.asarray(Image.fromarray((thin * 255).astype(np.uint8)).resize((w, h), Image.BOX)).astype(np.float64) / 255.0
    solid = np.maximum(solid, ndimage.grey_dilation(np.clip(thin * 2.5, 0, 1), size=(3, 3)))
    for n in ("sam_tall_cylindrical_column.png", "sam_large_curved_pipe_elbow.png", "sam_freight_lift_cage.png"):
        p = os.path.join(raw, "occ_work", n)
        if os.path.exists(p):
            m = np.asarray(Image.open(p).convert("L").resize((w, h), Image.BILINEAR)) > 127
            solid = np.maximum(solid, ndimage.binary_dilation(m, iterations=3))
    idm = np.asarray(Image.open(os.path.join(raw, "guide_id.png")).convert("RGB").resize((w, h), Image.NEAREST)).astype(int)
    door = np.abs(idm - np.array([255, 0, 0])).sum(-1) < 40
    solid = np.maximum(solid, ndimage.binary_dilation(door, iterations=6))
    lever = Image.new("L", (w, h), 0)
    ImageDraw.Draw(lever).polygon([(x * s, y * s) for x, y in LEVER_BOX], fill=255)
    solid = np.maximum(solid, np.asarray(lever) > 0)
    steam = steam * (1 - np.clip(solid, 0, 1))
    steam = ndimage.gaussian_filter(steam, 1.0)
    return np.clip(steam / max(steam.max(), 1e-6), 0, 1)


def main():
    args = sys.argv[1:]
    stage_dir, paint_path = args[0], args[1]
    sj = os.path.join(stage_dir, "stage.json")
    stage = json.load(open(sj))
    sid = stage["id"]
    raw = os.path.join(ROOT, "art-src", "stages", sid)
    blk = json.load(open(os.path.join(raw, "blockout.json")))
    shapes = blk["shapes"]
    W, H = stage["paint"]["size"]
    w, h = W // 2, H // 2
    s = 0.5
    cam = Camera(stage["camera"], (W, H))
    paint = Image.open(paint_path).convert("RGB").resize((w, h), Image.LANCZOS)
    rgb = np.asarray(paint).astype(np.float64) / 255.0
    with np.errstate(all="ignore"):
        lum = rgb @ np.array([0.299, 0.587, 0.114])
    mx, mn = rgb.max(-1), rgb.min(-1)
    sat = (mx - mn) / (mx + 1e-6)
    blueish = (rgb[..., 2] > rgb[..., 0] + 0.05) | ((sat < 0.25) & (lum > 0.75))

    shape = np.zeros((h, w))
    for cx, cy, z, r in shapes["pools"]:
        shape = np.maximum(shape, poly_mask(cam, ellipse3(cx, cy, z, r + 0.15, r + 0.15), w, h, s))
    px, py, pz, pr = shapes["port"]
    port = [(px + pr * 1.1 * math.cos(a), py - 0.05, pz + pr * 1.1 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 64)]
    shape = np.maximum(shape, poly_mask(cam, port, w, h, s))
    region = ndimage.binary_dilation(shape > 0.5, iterations=6)
    bright = np.clip((lum - 0.30) / 0.35, 0, 1) * blueish
    glow = np.maximum(shape * 0.55, bright) * region
    city = np.zeros((h, w), bool)
    city[: h // 4, : w // 3] = True
    dome = (np.clip((lum - 0.55) / 0.3, 0, 1) * blueish) * city
    glow = np.maximum(glow, ndimage.gaussian_filter(dome, 2.0))
    glow = np.clip(ndimage.gaussian_filter(glow, 1.5) * 1.15, 0, 1)

    hd = 2.4
    deck = poly_mask(cam, [(0.0, 0.0, hd), (15.0, 0.0, hd), (15.0, 11.0, hd), (0.0, 11.0, hd)], w, h, s)
    water = deck * 0.5
    for cx, cy, rx, ry in blk["shapes"]["puddles_deck"]:
        water = np.maximum(water, poly_mask(cam, ellipse3(cx, cy, hd, rx * 1.15, ry * 1.15), w, h, s) * 0.95)
    water = np.maximum(water, shape)
    sheen = np.clip((lum - ndimage.uniform_filter(lum, 25) - 0.03) / 0.12, 0, 1) * deck
    water = np.clip(np.maximum(water, 0.5 + 0.45 * sheen * deck), 0, 1) * np.maximum(deck, water > 0.6)
    water = ndimage.gaussian_filter(water, 1.0)

    steam = steam_mask(cam, rgb, lum, sat, (W, H), w, h, s, stage_dir, raw)

    for name, m in (("water", water), ("glow", glow), ("steam", steam)):
        Image.fromarray(np.clip(np.round(m * 255), 0, 255).astype(np.uint8)).save(os.path.join(stage_dir, f"mask_{name}.webp"),
                                                                                       "WEBP", quality=90, method=6)
        print(f"mask_{name}.webp: {w}x{h}, mean {m.mean():.3f}, area > 0.5: {np.mean(m > 0.5) * 100:.1f}%")

    hsv_v = rgb.max(-1)
    warm = (rgb[..., 0] > 0.75) & (rgb[..., 0] > rgb[..., 2] + 0.15)
    cold = blueish & (hsv_v > 0.7)
    lamps = stage.get("lamps", [])
    rep = []
    for i, L in enumerate(lamps):
        uv, _ = cam.project(np.array([L["p"]]))
        u, v = uv[0] * s
        cr, cb = int(L["color"][1:3], 16), int(L["color"][5:7], 16)
        src = cold if cb > cr else warm
        ys, xs = np.nonzero(src[max(0, int(v) - 40):int(v) + 41, max(0, int(u) - 40):int(u) + 41])
        if len(xs):
            dx = xs + max(0, int(u) - 40) - u
            dy = ys + max(0, int(v) - 40) - v
            dist = float(np.min(np.hypot(dx, dy))) * 2
        else:
            dist = float("nan")
        y0, x0 = max(0, int(v) - 12), max(0, int(u) - 12)
        patch = rgb[y0:int(v) + 13, x0:int(u) + 13].reshape(-1, 3)
        top = patch[np.argsort(patch.max(-1))[-max(5, len(patch) // 10):]] if len(patch) else np.zeros((1, 3))
        col = top.mean(0)
        rep.append((i, L["color"], "#%02x%02x%02x" % tuple(int(c * 255) for c in col), dist, uv[0]))
    for i, c, pc, d, uv in rep:
        print(f"  lamp {i}: stage colour {c}, painted (brightest pixels near it) {pc}, nearest painted light {d:.0f} px at {np.round(uv).astype(int).tolist()}")

    vis = rgb * 0.6
    vis[..., 2] = np.maximum(vis[..., 2], water * 0.9)
    vis[..., 1] = np.maximum(vis[..., 1], glow * 0.95)
    vis[..., 0] = np.maximum(vis[..., 0], steam * 0.8)
    Image.fromarray((np.clip(vis, 0, 1) * 255).astype(np.uint8)).save(os.path.join(raw, "masks_check.jpg"), quality=88)

    stage["masks"] = {"water": "mask_water.webp", "glow": "mask_glow.webp", "steam": "mask_steam.webp"}
    with open(sj, "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
