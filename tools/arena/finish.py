#!/usr/bin/env python3
import json
import os

import sys

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import layout as L
import steam as S

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
Image.MAX_IMAGE_PIXELS = None

LOOK = {
    "arena_deck": {
        "light": {"sunColor": "#ffc98a", "sunIntensity": 1.4, "skyColor": "#2c4860", "groundColor": "#3a3028",
                  "ambientIntensity": 0.7, "shadowOpacity": 0.5, "shadowTint": "#060d16"},
        "reflect": {"y": 0.0, "strength": 0.4},
        "wet": 0.45,
        "step": "step_stone",
    },
    "arena_core": {
        "light": {"sunColor": "#c8e2ff", "sunIntensity": 1.5, "skyColor": "#22384c", "groundColor": "#2a2622",
                  "ambientIntensity": 0.6, "shadowOpacity": 0.55, "shadowTint": "#050b14"},
        "reflect": {"y": 0.0, "strength": 0.35},
        "wet": 0.42,
        "step": "step_metal",
    },
}


def load_mask(path, size):
    m = Image.open(path).convert("L")
    if m.size != size:
        m = m.resize(size, Image.BILINEAR)
    return np.asarray(m, dtype=np.float32) / 255.0


def glow_mask(paint_half, bo_glow, dilate=18):
    rgb = np.asarray(paint_half, dtype=np.float32) / 255.0
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    cold = np.clip((b - r) * 4.0 + 0.35, 0.0, 1.0)
    white = np.clip((np.minimum(np.minimum(r, g), b) - 0.72) / 0.15, 0.0, 1.0)
    cold = np.maximum(cold, white)
    bright = np.clip((lum - 0.30) / 0.40, 0.0, 1.0)
    near = ndi.binary_dilation(bo_glow > 0.5, iterations=dilate)
    m = bright * cold * near
    m = ndi.gaussian_filter(m, 1.2)
    return np.clip(m * 1.4, 0.0, 1.0)


def main():
    sid, pick = sys.argv[1], sys.argv[2]
    A = next(a for a in L.ARENAS.values() if a["id"] == sid)
    raw = os.path.join(ROOT, "art-src", "stages", sid)
    out = os.path.join(ROOT, "public", "assets", "stages", sid)
    os.makedirs(out, exist_ok=True)
    info = json.load(open(os.path.join(raw, "blockout.json")))
    look = LOOK[sid]
    W, H = L.PAINT_W, L.PAINT_H
    hw, hh = W // 2, H // 2

    src = os.path.join(raw, pick + ".png")
    paint = Image.open(src).convert("RGB")
    if paint.size != (W, H):
        print(f"[finish] {src} is {paint.size}, resizing to {(W, H)}", file=sys.stderr)
        paint = paint.resize((W, H), Image.LANCZOS)
    paint.save(os.path.join(raw, "paint.png"))
    paint.save(os.path.join(out, "paint.webp"), "WEBP", quality=90, method=6)
    half = paint.resize((hw, hh), Image.LANCZOS)
    half.save(os.path.join(out, "paint@half.webp"), "WEBP", quality=88, method=6)

    floor = load_mask(os.path.join(raw, "bo_floor.png"), (hw, hh))
    bo_glow = load_mask(os.path.join(raw, "bo_glow.png"), (hw, hh))
    glow = glow_mask(half, bo_glow)
    pools = np.zeros_like(floor)
    if os.path.exists(os.path.join(raw, "bo_pools.png")):
        bp = load_mask(os.path.join(raw, "bo_pools.png"), (hw, hh)) > 0.5
        near = ndi.binary_dilation(bp, iterations=14)
        pools = ndi.binary_fill_holes(ndi.binary_closing((glow > 0.25) & near, iterations=3)).astype(np.float32)
        pools = np.maximum(pools, ndi.binary_erosion(bp, iterations=2).astype(np.float32))
        pools = ndi.gaussian_filter(pools, 1.0)
    water = np.clip(np.maximum(floor * look["wet"], pools), 0.0, 1.0)
    water = ndi.gaussian_filter(water, 0.8)
    steam = S.make(sid, half)
    for name, m in (("water", water), ("glow", glow), ("steam", steam)):
        im = Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8))
        im.save(os.path.join(raw, f"mask_{name}.png"))
        im.save(os.path.join(out, f"mask_{name}.webp"), "WEBP", quality=88, method=6)
    for extra in ("rail", "floor"):
        p = os.path.join(raw, f"bo_{extra}.png")
        if os.path.exists(p):
            Image.open(p).convert("L").save(os.path.join(raw, f"mask_{extra}.png"))

    F = L.formations(A)
    fr = L.frames(A)
    old_path = os.path.join(out, "stage.json")
    old = json.load(open(old_path)) if os.path.exists(old_path) else {}
    vapour = L.stage_vapour(A) or old.get("vapour", [])
    stage = {
        "id": sid,
        "kind": "arena",
        "paint": {"file": "paint.webp", "half": "paint@half.webp", "size": [W, H]},
        "geometry": "stage.glb",
        "camera": info["camera"],
        "light": {"sunDir": info["key"]["dir"], **look["light"]},
        "lamps": info["lamps"],
        "masks": {"water": "mask_water.webp", "glow": "mask_glow.webp", "steam": "mask_steam.webp"},
        "reflect": look["reflect"],
        "step": look["step"],
        "formations": {k: L.stage_formation(v) for k, v in F.items()},
        "frames": fr,
        "points": {
            "center": {"p": L.to_runtime(((A["clear"]["x0"] + A["clear"]["x1"]) / 2, (A["clear"]["y0"] + A["clear"]["y1"]) / 2, 0.0)), "yaw": 0.0},
        },
    }
    if vapour:
        stage["vapour"] = vapour
    for k, v in old.items():
        stage.setdefault(k, v)
    with open(os.path.join(out, "stage.json"), "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")
    with open(os.path.join(raw, "chosen.txt"), "w") as f:
        f.write(pick + "\n")
    print(f"[finish] {sid}: {pick} -> {out}")
    for k in ("paint.webp", "paint@half.webp", "mask_water.webp", "mask_glow.webp", "mask_steam.webp", "stage.json", "stage.glb"):
        p = os.path.join(out, k)
        print(f"   {k:18s} {os.path.getsize(p) / 1024:8.1f} KB" if os.path.exists(p) else f"   {k} MISSING")


if __name__ == "__main__":
    main()
