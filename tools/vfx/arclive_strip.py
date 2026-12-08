import os
import sys

sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
from PIL import Image, ImageDraw, ImageFont

MARKS = [0.01, 0.05, 0.09, 0.13, 0.17, 0.21, 0.26, 0.35, 0.5, 0.8, 1.3]
d, case, out = sys.argv[1], sys.argv[2], sys.argv[3]
imgs = [Image.open(os.path.join(d, f'{case}_{i}.jpg')).convert('RGB') for i in range(len(MARKS))]
w, h = imgs[0].size
portrait = h > w
cols = int(sys.argv[4]) if len(sys.argv) > 4 else (11 if portrait else 4)
rows = (len(imgs) + cols - 1) // cols
tw = 390 if portrait else 844
th = round(h * tw / w)
gap = 6
band = 38
sheet = Image.new('RGB', (cols * tw + (cols - 1) * gap, rows * (th + band) + (rows - 1) * gap), (6, 8, 13))
try:
    font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 26)
except OSError:
    font = ImageFont.load_default()
for i, im in enumerate(imgs):
    x, y = (i % cols) * (tw + gap), (i // cols) * (th + band + gap)
    sheet.paste(im.resize((tw, th), Image.LANCZOS), (x, y))
    dr = ImageDraw.Draw(sheet)
    label = f'+{MARKS[i]:.2f} s'
    dr.text((x + 10, y + th + 5), label, font=font, fill=(235, 235, 240))
sheet.save(out, quality=86)
print(out, sheet.size)
