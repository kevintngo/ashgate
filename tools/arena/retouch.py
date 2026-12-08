#!/usr/bin/env python3
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def warm_region(img, box, strength=1.0, dim=0.6, whites=0.0):
    a = np.asarray(img, dtype=np.float32) / 255.0
    x0, y0, x1, y1 = box
    sub = a[y0:y1, x0:x1].copy()
    r, g, b = sub[..., 0], sub[..., 1], sub[..., 2]
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    cold = np.clip((b - r) * 3.0, 0.0, 1.0)
    if whites:
        cold = np.maximum(cold, np.clip((lum - 0.4) / 0.3, 0.0, 1.0) * whites)
    warm = np.stack([lum * 1.1, lum * 0.8, lum * 0.55], axis=-1) * dim
    h, w = lum.shape
    yy, xx = np.mgrid[0:h, 0:w]
    edge = np.minimum.reduce([xx, yy, w - 1 - xx, h - 1 - yy]).astype(np.float32)
    feather = np.clip(edge / 10.0, 0.0, 1.0)
    wgt = (cold * feather * strength)[..., None]
    wgt = ndi.gaussian_filter(wgt, (1.0, 1.0, 0))
    sub = sub * (1 - wgt) + np.clip(warm, 0, 1) * wgt
    a[y0:y1, x0:x1] = sub
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))


def main():
    job = sys.argv[1]
    if job == "deck_tank":
        raw = os.path.join(ROOT, "art-src", "stages", "arena_deck")
        img = Image.open(os.path.join(raw, "paint_h1.png")).convert("RGB")
        img = warm_region(img, (1862, 418, 2048, 486), dim=0.5)
        img = warm_region(img, (1880, 452, 2030, 478), dim=0.55, whites=1.0)
        img.save(os.path.join(raw, "paint_h1r.png"))
        print("wrote", os.path.join(raw, "paint_h1r.png"))
    else:
        raise SystemExit(f"unknown retouch {job}")


if __name__ == "__main__":
    main()
