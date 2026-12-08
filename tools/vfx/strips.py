import os
import re
import sys

sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FRAMES = os.path.join(ROOT, 'art-src', 'vfx', 'shots', 'frames')
OUT = os.path.join(ROOT, 'art-src', 'vfx', 'shots')

pat = re.compile(r'^(.+)_(\d)_(\d+x\d+)\.png$')
groups = {}
for f in sorted(os.listdir(FRAMES)):
    m = pat.match(f)
    if m:
        groups.setdefault((m.group(1), m.group(3)), {})[int(m.group(2))] = os.path.join(FRAMES, f)

want = set(sys.argv[1:])
for (name, size), frames in sorted(groups.items()):
    if want and name not in want:
        continue
    imgs = [Image.open(frames[i]).convert('RGB') for i in sorted(frames)]
    w, h = imgs[0].size
    portrait = h > w
    cols = len(imgs) if portrait else (4 if len(imgs) % 4 == 0 else 3)
    rows = (len(imgs) + cols - 1) // cols
    tw = 330 if portrait else 700
    th = round(h * tw / w)
    gap = 6
    strip = Image.new('RGB', (cols * tw + (cols - 1) * gap, rows * th + (rows - 1) * gap), (6, 8, 13))
    for i, im in enumerate(imgs):
        strip.paste(im.resize((tw, th), Image.LANCZOS), ((i % cols) * (tw + gap), (i // cols) * (th + gap)))
    out = os.path.join(OUT, f'{name}_{size}.jpg')
    strip.save(out, quality=86)
    print(out, strip.size)
