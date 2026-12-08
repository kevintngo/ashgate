import os
import sys

sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'art-src', 'vfx', 'made')


def fbm(shape, scales=(48, 24, 12, 6, 3), weights=None, seed=0, wrap=True):
    rng = np.random.default_rng(seed)
    weights = weights or [0.5 ** i for i in range(len(scales))]
    acc = np.zeros(shape, np.float64)
    for s, w in zip(scales, weights):
        n = rng.standard_normal(shape)
        n = ndimage.gaussian_filter(n, s / 2.5, mode='wrap' if wrap else 'reflect')
        n /= n.std() + 1e-9
        acc += n * w
    acc -= acc.min()
    acc /= acc.max() + 1e-9
    return acc


def grid(n):
    y, x = np.mgrid[0:n, 0:n].astype(np.float64)
    u = (x + 0.5) / n * 2 - 1
    v = (y + 0.5) / n * 2 - 1
    return u, v


def save(name, rgb, a):
    rgb = np.clip(rgb, 0, 1)
    a = np.clip(a, 0, 1)
    img = np.dstack([rgb, a[..., None]]) if rgb.ndim == 3 else np.dstack([rgb, rgb, rgb, a])
    Image.fromarray((img * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, name + '.png'))
    print('made', name, img.shape)


def ramp(t, stops):
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,))
    ts = [s[0] for s in stops]
    cs = np.array([s[1] for s in stops], np.float64)
    for c in range(3):
        out[..., c] = np.interp(t, ts, cs[:, c])
    return out


FIRE = [(0.0, (0.0, 0.0, 0.0)), (0.18, (0.35, 0.06, 0.01)), (0.4, (0.95, 0.35, 0.06)), (0.65, (1.0, 0.7, 0.3)), (0.85, (1.0, 0.92, 0.72)), (1.0, (1.0, 1.0, 0.97))]


def glow(n=256):
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    a = np.exp(-(r / 0.36) ** 2) * 0.75 + np.exp(-(r / 0.16) ** 2) * 0.25
    a *= np.clip((1 - r) / 0.15, 0, 1)
    save('glow', np.ones((n, n, 3)), a / a.max())


def core(n=256):
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    nz = fbm((n, n), scales=(32, 16, 8), seed=3)
    ang = np.arctan2(v, u)
    rr = r * (1 + 0.1 * (nz - 0.5))
    a = np.exp(-(rr / 0.13) ** 2) * 0.8 + np.exp(-(rr / 0.3) ** 2) * 0.35 + np.exp(-(rr / 0.55) ** 2) * 0.12
    a *= np.clip((1 - r) / 0.12, 0, 1)
    save('core', np.ones((n, n, 3)), a / a.max())


def muzzle_side(seed, n=256, lobes=True):
    rng = np.random.default_rng(seed)
    u, v = grid(n)
    x = (u + 1) / 2
    nz = fbm((n, n), scales=(18, 9, 4.5, 2.2), seed=seed + 10)
    nz2 = fbm((n, n), scales=(36, 14), seed=seed + 20)
    L = rng.uniform(0.62, 0.78)
    t = np.clip(x / L, 0, 1.2)
    w = 0.42 * np.sin(np.clip(t, 0, 1) * np.pi) ** 0.65 * (0.75 + 0.5 * (nz2 - 0.5)) + 0.05 * np.clip(x / 0.03, 0, 1)
    w *= (x < L * 1.02)
    d = np.abs(v + 0.08 * (nz2 - 0.5)) / np.maximum(w, 1e-4)
    shape = np.clip(1 - d, 0, 1) ** 0.55
    if lobes:
        for sgn in (-1, 1):
            ang = np.radians(rng.uniform(40, 62)) * sgn
            ca, sa = np.cos(ang), np.sin(ang)
            px, py = x - 0.05, v
            along = px * ca + py * sa
            across = -px * sa + py * ca
            ll = rng.uniform(0.26, 0.36)
            tt = np.clip(along / ll, 0, 1)
            ww = 0.16 * np.sin(tt * np.pi) ** 0.7
            lobe = np.clip(1 - np.abs(across) / np.maximum(ww, 1e-4), 0, 1) ** 0.6 * (along > 0) * (along < ll)
            shape = np.maximum(shape, lobe * 0.8)
    shape *= 0.45 + 1.0 * nz
    shape = np.clip(shape, 0, 1)
    heat = shape * np.clip(1.3 - x * 1.25, 0, 1)
    heat += 0.5 * np.exp(-((x - 0.06) ** 2 / 0.01 + v ** 2 / 0.012))
    rgb = ramp(np.clip(heat * 1.1, 0, 1), FIRE)
    a = np.clip(shape * 1.25, 0, 1)
    a *= np.clip((1 - np.abs(u)) / 0.04, 0, 1) * np.clip((1 - np.abs(v)) / 0.06, 0, 1)
    return rgb, a


def muzzle_front(seed, n=256):
    rng = np.random.default_rng(seed)
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    ang = np.arctan2(v, u)
    nz = fbm((n, n), scales=(16, 8, 4, 2), seed=seed + 30)
    k = int(rng.integers(4, 6))
    phase = rng.uniform(0, 6.28)
    rad = np.full_like(r, 0.34)
    for i in range(k):
        a0 = phase + i * 6.283 / k + rng.uniform(-0.4, 0.4)
        da = np.angle(np.exp(1j * (ang - a0)))
        rad = rad + rng.uniform(0.1, 0.22) * np.exp(-(da / 0.42) ** 2)
    rad = rad * (0.85 + 0.3 * nz)
    shape = np.clip(1 - r / rad, 0, 1) ** 0.5
    shape = np.clip(shape * (0.55 + 0.8 * nz), 0, 1)
    heat = np.clip(shape * (1.35 - r * 1.3), 0, 1)
    rgb = ramp(heat, FIRE)
    a = np.clip(shape * 1.3, 0, 1) * np.clip((1 - r) / 0.1, 0, 1)
    return rgb, a


def scorch(n=512, seed=7):
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    ang = np.arctan2(v, u)
    nz = fbm((n, n), scales=(80, 40, 20, 10, 5), seed=seed, wrap=False)
    rays = fbm((n, n), scales=(6, 3), seed=seed + 1, wrap=False)
    a_idx = ((ang + np.pi) / (2 * np.pi) * 360).astype(int) % 360
    ray1d = ndimage.gaussian_filter1d(np.random.default_rng(seed + 2).standard_normal(360), 1.2, mode='wrap')
    ray1d = (ray1d - ray1d.min()) / (ray1d.max() - ray1d.min())
    streak = ray1d[a_idx] ** 2.5
    edge = 0.55 + 0.35 * (nz - 0.5)
    body = np.clip(1 - r / edge, 0, 1) ** 0.7
    streaks = streak * np.clip(1 - r / 0.95, 0, 1) * np.clip(r / 0.2, 0, 1) * 0.6
    a = np.clip(body * (0.55 + 0.6 * nz) + streaks * (0.4 + 0.6 * rays), 0, 1) * 0.92
    a *= np.clip((1 - r) / 0.08, 0, 1)
    rgb = np.dstack([np.full_like(r, 0.05), np.full_like(r, 0.04), np.full_like(r, 0.035)])
    rgb += np.dstack([0.08, 0.05, 0.03]) * np.clip((r - 0.25) / 0.3, 0, 1)[..., None] * (1 - body)[..., None]
    return rgb, a


def embers_decal(n=512, seed=8):
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    nz = fbm((n, n), scales=(24, 12, 6, 3), seed=seed, wrap=False)
    ridge = 1 - np.abs(nz * 2 - 1)
    cracks = np.clip((ridge - 0.86) / 0.14, 0, 1) ** 1.5
    specks = np.clip((fbm((n, n), scales=(3, 1.5), seed=seed + 5, wrap=False) - 0.78) / 0.22, 0, 1)
    heat = (cracks * 0.9 + specks * 0.6) * np.clip(1 - r / 0.62, 0, 1) ** 0.8
    heat += 0.35 * np.clip(1 - r / 0.35, 0, 1) ** 2 * nz
    rgb = ramp(np.clip(heat * 1.1, 0, 1), [(0, (0, 0, 0)), (0.3, (0.5, 0.08, 0.01)), (0.7, (1.0, 0.42, 0.08)), (1.0, (1.0, 0.8, 0.45))])
    return rgb, np.clip(heat, 0, 1)


def frost_decal(n=512, seed=11):
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    nz = fbm((n, n), scales=(60, 30, 15), seed=seed, wrap=False)
    fine = fbm((n, n), scales=(4, 2, 1), seed=seed + 1, wrap=False)
    ridge = 1 - np.abs(fbm((n, n), scales=(9, 4.5, 2.2), seed=seed + 2, wrap=False) * 2 - 1)
    edge = 0.62 + 0.3 * (nz - 0.5)
    body = np.clip(1 - r / edge, 0, 1) ** 0.5
    feather = np.clip((ridge - 0.78) / 0.22, 0, 1)
    a = np.clip(body * (0.35 + 0.45 * fine) + feather * body * 0.6, 0, 1) * 0.85
    a *= np.clip((1 - r) / 0.08, 0, 1)
    rgb = ramp(np.clip(0.4 + feather * 0.6 + fine * 0.2, 0, 1), [(0, (0.55, 0.7, 0.82)), (0.6, (0.8, 0.9, 0.97)), (1.0, (0.97, 0.99, 1.0))])
    return rgb, a


def dust_ring(n=512, seed=13):
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    nz = fbm((n, n), scales=(30, 15, 8, 4), seed=seed, wrap=False)
    ring = np.exp(-((r - 0.78) / (0.09 + 0.05 * nz)) ** 2)
    inner = np.exp(-((r - 0.6) / 0.22) ** 2) * 0.3
    a = np.clip((ring + inner) * (0.4 + 0.9 * nz), 0, 1) * np.clip((1 - r) / 0.05, 0, 1)
    rgb = np.dstack([np.full_like(r, 0.62), np.full_like(r, 0.6), np.full_like(r, 0.58)])
    return rgb, a


def crack_decal(n=512, seed=17):
    from PIL import ImageDraw
    rng = np.random.default_rng(seed)
    S = n * 2
    im = Image.new('L', (S, S), 0)
    dr = ImageDraw.Draw(im)

    def branch(x, y, ang, length, width, depth):
        while length > 0 and width > 0.6:
            seg = rng.uniform(0.03, 0.07) * S
            ang += rng.uniform(-0.45, 0.45)
            nx, ny = x + np.cos(ang) * seg, y + np.sin(ang) * seg
            dr.line([(x, y), (nx, ny)], fill=255, width=max(1, int(round(width))))
            x, y = nx, ny
            length -= seg
            width *= 0.86
            if depth < 2 and rng.random() < 0.22:
                branch(x, y, ang + rng.choice([-1, 1]) * rng.uniform(0.5, 1.0), length * 0.5, width * 0.8, depth + 1)

    for i in range(int(rng.integers(6, 9))):
        a0 = i * 6.283 / 7 + rng.uniform(-0.3, 0.3)
        branch(S / 2, S / 2, a0, rng.uniform(0.25, 0.42) * S, rng.uniform(5, 8), 0)
    m = np.asarray(im.resize((n, n), Image.LANCZOS)).astype(np.float64) / 255
    m = np.maximum(m, ndimage.gaussian_filter(m, 3) * 0.6)
    u, v = grid(n)
    r = np.sqrt(u * u + v * v)
    a = np.clip(m * 1.2, 0, 1) * 0.85 + np.clip(1 - r / 0.16, 0, 1) ** 1.5 * 0.5
    a *= np.clip((1 - r) / 0.08, 0, 1)
    rgb = np.zeros((n, n, 3)) + 0.03
    return rgb, np.clip(a, 0, 1)


def noise_tile(n=256):
    chans = [fbm((n, n), scales=(64, 32, 16), seed=101), fbm((n, n), scales=(32, 16, 8), seed=102),
             fbm((n, n), scales=(16, 8, 4), seed=103), fbm((n, n), scales=(8, 4, 2), seed=104)]
    img = np.dstack(chans)
    Image.fromarray((img * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, 'noise.png'))
    print('made noise', img.shape)


def main():
    os.makedirs(OUT, exist_ok=True)
    glow()
    core()
    for i in range(3):
        rgb, a = muzzle_side(40 + i, lobes=(i != 2))
        save(f'muzzle_side{i}', rgb, a)
    rgb, a = muzzle_front(60)
    save('muzzle_front', rgb, a)
    save('scorch', *scorch())
    save('embers', *embers_decal())
    save('frost', *frost_decal())
    save('dust_ring', *dust_ring())
    save('crack', *crack_decal())
    noise_tile()


if __name__ == '__main__':
    main()
