import os
import sys

sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
import json

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
UL = os.path.join(ROOT, 'art-src', 'vfx', 'downloads', 'unity-labs')
MADE = os.path.join(ROOT, 'art-src', 'vfx', 'made')
OUT = os.path.join(ROOT, 'public', 'assets', 'vfx')

SHEETS = [
    dict(id='explosion_big', src=('atlas', 'flipbooks/Explosion02HD_5x5.tga', 5, 5), take=None, grid=(5, 5), cell=(408, 408),
         fps=7.5, blend='premul', loop=False, source='unity-labs/Explosion02HD',
         note='A big fire explosion: white core, rolling fire, black smoke. Blaze, the Overload, the Warden dying.'),
    dict(id='explosion_fire', src=('seq', 'seq/Explosion00/explosion00-frame{:03d}.tga', 100), take=(1, 100), grid=(6, 6), cell=(340, 340),
         fps=10.9, blend='premul', loop=False, source='unity-labs/Explosion00',
         note='A fiery burst with little smoke: secondary blasts, machine deaths, shells of fire.'),
    dict(id='explosion_smoky', src=('atlas', 'flipbooks/Explosion01_5x5.tga', 5, 5), take=None, grid=(5, 5), cell=(204, 204),
         fps=7.5, blend='premul', loop=False, source='unity-labs/Explosion01',
         note='A dirty explosion that turns quickly into dark smoke.'),
    dict(id='smoke_burst', src=('atlas', 'flipbooks/Explosion01-nofire_5x5.tga', 5, 5), take=None, grid=(5, 5), cell=(204, 204),
         fps=7.5, blend='premul', loop=False, source='unity-labs/Explosion01-nofire',
         note='Black billowing smoke thrown out by a blast (no fire).'),
    dict(id='fire_loop', src=('atlas', 'flipbooks/FireBall02_8x8.tga', 8, 8), take=None, grid=(8, 8), cell=(128, 128),
         fps=30, blend='add', loop=True, source='unity-labs/FireBall02',
         note='A churning ball of flame, loopable: flame jets, burning, gathering fire.'),
    dict(id='flame', src=('atlas', 'flipbooks/Flame02_16x4.tga', 16, 4), take=None, grid=(16, 4), cell=(96, 192),
         fps=30, blend='premul', loop=True, source='unity-labs/Flame02',
         note='A standing flame, loopable: fire left burning on the deck, a burn on a fighter.'),
    dict(id='wisp', src=('atlas', 'flipbooks/WispySmoke01_8x8.tga', 8, 8), take=None, grid=(8, 8), cell=(128, 128),
         fps=30, blend='premul', loop=True, source='unity-labs/WispySmoke01',
         note='Thin curling smoke, loopable: steam, vapour, frost mist, smoke trails.'),
    dict(id='cloud', src=('atlas', 'flipbooks/Cloud01_8x8.tga', 8, 8), take=None, grid=(8, 8), cell=(128, 128),
         fps=30, blend='premul', loop=True, source='unity-labs/Cloud01',
         note='A dense rolling puff, loopable: dust, cold fog, steam billows.'),
    dict(id='misc', src=('made', ['glow', 'core', 'muzzle_side0', 'muzzle_side1', 'muzzle_side2', 'muzzle_front', 'dust_ring',
                                  'scorch', 'embers', 'frost', 'crack']), take=None, grid=(4, 3), cell=(256, 256),
         fps=0, blend='premul', loop=False, source='ashgate/procedural',
         note='Our own: glows, muzzle flashes, the dust ring, floor decals (scorch, embers, frost, cracks).'),
]


def load_rgba(path):
    im = Image.open(path)
    im.load()
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255.0
    if im.mode == 'RGB':
        a[..., 3] = np.clip(a[..., :3].max(axis=2) * 1.5, 0, 1)
    return a


def frames_of(spec):
    kind = spec['src'][0]
    if kind == 'atlas':
        _, rel, cols, rows = spec['src']
        img = load_rgba(os.path.join(UL, rel))
        H, W = img.shape[:2]
        cw, ch = W // cols, H // rows
        return [img[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw] for r in range(rows) for c in range(cols)]
    if kind == 'seq':
        _, pattern, total = spec['src']
        a, b = spec['take']
        n = spec['grid'][0] * spec['grid'][1]
        idx = np.round(np.linspace(a, b, n)).astype(int)
        return [load_rgba(os.path.join(UL, pattern.format(i))) for i in idx]
    if kind == 'made':
        return [load_rgba(os.path.join(MADE, name + '.png')) for name in spec['src'][1]]
    raise ValueError(kind)


def edge_fade(h, w, px=3):
    y = np.minimum(np.arange(h), np.arange(h)[::-1]).astype(np.float32)
    x = np.minimum(np.arange(w), np.arange(w)[::-1]).astype(np.float32)
    return np.clip(np.minimum(y[:, None], x[None, :]) / px, 0, 1)


def resize(fr, cw, ch):
    pm = fr.copy()
    pm[..., :3] *= pm[..., 3:4]
    out = np.zeros((ch, cw, 4), np.float32)
    for c in range(4):
        im = Image.fromarray(pm[..., c], 'F').resize((cw, ch), Image.LANCZOS)
        out[..., c] = np.asarray(im)
    return np.clip(out, 0, 1)


def pack(spec, q):
    frames = frames_of(spec)
    cols, rows = spec['grid']
    cw, ch = spec['cell']
    n = min(len(frames), cols * rows)
    atlas = np.zeros((rows * ch, cols * cw, 4), np.float32)
    fade = edge_fade(ch, cw)[..., None]
    for i in range(n):
        pm = resize(frames[i], cw, ch) * fade
        r, c = divmod(i, cols)
        atlas[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw] = pm
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, spec['id'] + '.webp')
    u8 = (np.clip(atlas, 0, 1) * 255 + 0.5).astype(np.uint8)
    if spec['blend'] == 'add':
        Image.fromarray(u8[..., :3]).save(path, 'WEBP', quality=q, method=6)
    else:
        Image.fromarray(u8).save(path, 'WEBP', quality=q, method=6, alpha_quality=90, exact=True)
    size = os.path.getsize(path)
    entry = {
        'file': spec['id'] + '.webp', 'size': [cols * cw, rows * ch], 'grid': [cols, rows], 'frames': n, 'fps': spec['fps'],
        'blend': spec['blend'], 'loop': spec['loop'], 'alpha': 'premultiplied', 'source': spec['source'], 'bytes': size,
        'note': spec['note'],
    }
    if spec['src'][0] == 'made':
        entry['cells'] = {name: i for i, name in enumerate(spec['src'][1][:n])}
    print(f"{spec['id']:16s} {cols * cw}x{rows * ch} {n:3d} frames {size / 1024:7.0f} KB")
    return entry


def main():
    args = sys.argv[1:]
    only = None
    q = 82
    if '--only' in args:
        only = set(args[args.index('--only') + 1].split(','))
    if '--q' in args:
        q = int(args[args.index('--q') + 1])
    man_path = os.path.join(OUT, 'manifest.json')
    manifest = {'version': 1, 'sheets': {}}
    if os.path.exists(man_path):
        with open(man_path) as f:
            manifest = json.load(f)
    for spec in SHEETS:
        if only and spec['id'] not in only:
            continue
        manifest['sheets'][spec['id']] = pack(spec, q)
    order = [s['id'] for s in SHEETS]
    manifest['sheets'] = {k: manifest['sheets'][k] for k in order if k in manifest['sheets']}
    noise_src = os.path.join(MADE, 'noise.png')
    Image.open(noise_src).save(os.path.join(OUT, 'noise.webp'), 'WEBP', lossless=True)
    manifest['noise'] = {'file': 'noise.webp', 'size': [256, 256], 'bytes': os.path.getsize(os.path.join(OUT, 'noise.webp')),
                         'note': 'Tileable fractal noise, four octave sets in r, g, b, a (not premultiplied).'}
    total = sum(s['bytes'] for s in manifest['sheets'].values()) + manifest['noise']['bytes']
    manifest['totalBytes'] = total
    with open(man_path, 'w') as f:
        json.dump(manifest, f, indent=2)
    print(f'total {total / 1024 / 1024:.2f} MB -> {man_path}')


if __name__ == '__main__':
    main()
