import os
import sys

sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
import re

import numpy as np
from PIL import Image


def main():
    args = sys.argv[1:]
    out = 'art-src/vfx/preview'
    if '--out' in args:
        i = args.index('--out')
        out = args[i + 1]
        del args[i:i + 2]
    os.makedirs(out, exist_ok=True)
    for path in args:
        name = os.path.splitext(os.path.basename(path))[0]
        m = re.search(r'_(\d+)x(\d+)$', name)
        cols, rows = (int(m.group(1)), int(m.group(2))) if m else (1, 1)
        im = Image.open(path)
        im.load()
        rgba = np.asarray(im.convert('RGBA')).astype(np.float32) / 255.0
        H, W = rgba.shape[:2]
        bg = np.zeros_like(rgba[..., :3])
        bg[...] = (0.09, 0.1, 0.12)
        yy, xx = np.mgrid[0:H, 0:W]
        bg[((xx // 16 + yy // 16) % 2) == 0] = (0.13, 0.14, 0.16)
        a = rgba[..., 3:4]
        mode = im.mode
        comp = rgba[..., :3] * a + bg * (1 - a)
        img = Image.fromarray((np.clip(comp, 0, 1) * 255).astype(np.uint8))
        img.thumbnail((1600, 1600))
        img.save(os.path.join(out, name + '.jpg'), quality=85)
        amax = float(rgba[..., 3].max())
        print(f'{name}: {W}x{H} mode={mode} grid={cols}x{rows} frame={W // cols}x{H // rows} alpha max={amax:.2f}')


if __name__ == '__main__':
    main()
