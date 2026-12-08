#!/usr/bin/env python3
import sys

import numpy as np
from PIL import Image
from scipy import ndimage


def arg(name, default, cast=str):
    return cast(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default


src, dst = sys.argv[1], sys.argv[2]
check = arg("--check", None)
close = arg("--close", 6, int)
gthr = arg("--grad", 0.05, float)
im = Image.open(src).convert("RGB")
a = np.asarray(im).astype(np.float32) / 255.0
H, W = a.shape[:2]

ground = np.array([0x12, 0x16, 0x1c], np.float32) / 255.0
ref = arg("--ground-from", None)
if ref:
    r = np.asarray(Image.open(ref).convert("RGB").resize((W, H))).astype(np.float32) / 255.0
    k = max(8, W // 16)
    patches = np.concatenate([r[:k, :k].reshape(-1, 3), r[:k, -k:].reshape(-1, 3)])
    ground = np.median(patches, axis=0)

lum = a @ np.array([0.299, 0.587, 0.114], np.float32)
g = np.hypot(ndimage.sobel(ndimage.gaussian_filter(lum, 1.0), 0), ndimage.sobel(ndimage.gaussian_filter(lum, 1.0), 1))
tex = ndimage.uniform_filter(g, 5) > gthr
tex = ndimage.binary_closing(tex, structure=np.ones((3, 3)), iterations=close)
tex = ndimage.binary_fill_holes(tex)
lab, n = ndimage.label(tex)
cy, cx = H // 2, W // 2
seed = lab[cy - H // 8: cy + H // 8, cx - W // 8: cx + W // 8]
ids = [i for i in np.unique(seed) if i]
fg = np.isin(lab, ids)
fg = ndimage.binary_opening(fg, structure=np.ones((3, 3)), iterations=2)
fg = ndimage.binary_erosion(fg, iterations=1)
w = ndimage.gaussian_filter(fg.astype(np.float32), 1.6)[..., None]
yy, xx = np.mgrid[0:H, 0:W]
d = np.hypot((yy - cy) / H, (xx - cx) / W)[..., None]
gr = ground * (1.0 - 0.08 * np.clip(d / 0.7, 0, 1))
out = a * w + gr * (1 - w)
Image.fromarray((out * 255).clip(0, 255).astype(np.uint8)).save(dst)
print(f"{src}: subject {fg.mean() * 100:.1f}% of the frame, ground {np.round(ground * 255).astype(int).tolist()}")
if check:
    c = Image.new("RGB", (W * 2, H))
    c.paste(im, (0, 0))
    c.paste(Image.fromarray((out * 255).clip(0, 255).astype(np.uint8)), (W, 0))
    c.resize((c.width // 2, c.height // 2)).save(check, quality=88)
