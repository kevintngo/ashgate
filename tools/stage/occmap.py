import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stagelib import Camera, load_stage, meshes_by_kind

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
Image.MAX_IMAGE_PIXELS = None


def b2r(p):
    p = np.asarray(p, dtype=np.float64)
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def raster(cam, tris, W, H, zbuf=None):
    if zbuf is None:
        zbuf = np.full((H, W), np.inf)
    uv, z = cam.project(tris.reshape(-1, 3))
    uv = uv.reshape(-1, 3, 2)
    z = z.reshape(-1, 3)
    for t, zz in zip(uv, z):
        if (zz <= 0.1).any():
            continue
        x0, x1 = int(max(0, math.floor(t[:, 0].min()))), int(min(W - 1, math.ceil(t[:, 0].max())))
        y0, y1 = int(max(0, math.floor(t[:, 1].min()))), int(min(H - 1, math.ceil(t[:, 1].max())))
        if x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = t
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-9:
            continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / d
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / d
        l3 = 1 - l1 - l2
        inside = (l1 >= -1e-6) & (l2 >= -1e-6) & (l3 >= -1e-6)
        if not inside.any():
            continue
        iz = l1 / zz[0] + l2 / zz[1] + l3 / zz[2]
        zp = 1.0 / np.maximum(iz, 1e-9)
        sub = zbuf[y0:y1 + 1, x0:x1 + 1]
        upd = inside & (zp < sub)
        sub[upd] = zp[upd]
    return zbuf


def sample(img, pts):
    return ndimage.map_coordinates(img, [pts[:, 1] - 0.5, pts[:, 0] - 0.5], order=1, mode="nearest")


def fit_line(Y, a, b, w0, search=14):
    L = float(np.hypot(*(b - a)))
    if L < 4:
        return []
    u = (b - a) / L
    n = np.array([u[1], -u[0]])
    if n[1] > 0 or (abs(n[1]) < 1e-6 and n[0] < 0):
        n = -n
    nch = max(1, int(round(L / 110.0)))
    out = []
    ds = np.arange(-search - 6, search + 7)
    for c in range(nch):
        t0, t1 = c / nch, (c + 1) / nch
        ts = np.linspace(t0, t1, max(8, int(L / nch)))
        base = a[None, :] + (b - a)[None, :] * ts[:, None]
        prof = np.array([sample(Y, base + n[None, :] * d).mean() for d in ds])
        best = (0.0, 0, w0)
        for w in (3, 4, 5, 6, 8):
            k = max(2, int(math.ceil(w * 0.75)) + 1)
            for i, d in enumerate(ds):
                if abs(d) > search or i - k < 0 or i + k >= len(ds):
                    continue
                c_ = prof[i] - 0.5 * (prof[i - k] + prof[i + k])
                sc = abs(c_) - 0.0008 * abs(d)
                if sc > best[0]:
                    best = (sc, d, w)
        out.append([t0, t1, best[1], best[2], best[0]])
    s = np.array([o[4] for o in out])
    thr = max(0.006, np.median(s) * 0.35) if len(s) else 0.006
    for o in out:
        if o[4] < thr:
            o[2], o[3] = 0, w0
    if len(out) >= 3:
        d = np.array([o[2] for o in out], dtype=np.float64)
        dm = ndimage.median_filter(d, size=3, mode="nearest")
        for o, v in zip(out, dm):
            o[2] = float(v)
    return out, n


def find_posts(Y, foot_a, foot_b, top_a, top_b, spacing_px):
    L = float(np.hypot(*(foot_b - foot_a)))
    if L < 8:
        return []
    m = max(16, int(L))
    ts = np.linspace(0, 1, m)
    u = (foot_b - foot_a) / L
    resp = np.zeros(m)
    hs = np.linspace(0.12, 0.92, 12)
    for j, h in enumerate(hs):
        a = foot_a + (top_a - foot_a) * h
        b = foot_b + (top_b - foot_b) * h
        pts = a[None, :] + (b - a)[None, :] * ts[:, None]
        v0 = sample(Y, pts)
        vl = sample(Y, pts - u[None, :] * 4.5)
        vr = sample(Y, pts + u[None, :] * 4.5)
        resp += v0 - 0.5 * (vl + vr)
    resp = np.abs(resp / len(hs))
    resp = ndimage.gaussian_filter1d(resp, 0.8)
    med = np.median(resp)
    mad = np.median(np.abs(resp - med)) + 1e-6
    thr = med + 4.0 * mad
    sep = max(6, int(spacing_px * 0.45))
    peaks = []
    order = np.argsort(-resp)
    taken = np.zeros(m, bool)
    for i in order:
        if resp[i] < thr:
            break
        if taken[max(0, i - sep):i + sep + 1].any():
            continue
        taken[i] = True
        peaks.append(ts[i])
    return sorted(peaks)


def rails_layer(cam, Y, runs, W, H, k=2):
    prims = []
    log = []
    for run in runs:
        pts, zs, h = run["pts"], run["zs"], run["h"]
        for (p0, z0), (p1, z1) in zip(zip(pts[:-1], zs[:-1]), zip(pts[1:], zs[1:])):
            P0 = np.array([p0[0], p0[1], z0])
            P1 = np.array([p1[0], p1[1], z1])
            seg_len = float(np.linalg.norm(P1[:2] - P0[:2]))
            if seg_len < 0.05:
                continue

            def proj(hh):
                a, _ = cam.project(b2r(P0 + [0, 0, hh])[None])
                b, _ = cam.project(b2r(P1 + [0, 0, hh])[None])
                return a[0], b[0]

            mid = b2r((P0 + P1) / 2 + [0, 0, h / 2])
            ppm = cam.px_per_m(mid)
            lines = {"top": (h - 0.035, max(3, 0.07 * ppm)), "mid": (h * 0.5, max(2, 0.05 * ppm)), "kick": (0.05, max(3, 0.1 * ppm))}
            fitted = {}
            for nm, (hh, w0) in lines.items():
                a, b = proj(hh)
                res = fit_line(Y, a, b, w0)
                if not res:
                    continue
                chunks, n = res
                fitted[nm] = (a, b, chunks, n)
                for t0, t1, d, w, s in chunks:
                    if nm == "kick":
                        w = w0
                    q0 = a + (b - a) * t0 + n * d
                    q1 = a + (b - a) * t1 + n * d
                    hw = w / 2.0
                    poly = [q0 + n * hw, q1 + n * hw, q1 - n * hw, q0 - n * hw]
                    Pm = b2r(P0 + (P1 - P0) * ((t0 + t1) / 2) + [0, 0, hh])
                    prims.append((float(cam.depth(Pm)), poly))
                log.append((run["name"], nm, [round(c[2], 1) for c in chunks]))
            if "top" in fitted:
                fa, fb = proj(0.0)
                ta, tb, tch, tn = fitted["top"]
                dtop = np.mean([c[2] for c in tch])
                ta2, tb2 = ta + tn * dtop, tb + tn * dtop
                spacing = 1.2 * ppm
                for t in find_posts(Y, fa, fb, ta2, tb2, spacing):
                    f = fa + (fb - fa) * t
                    tp = ta2 + (tb2 - ta2) * t
                    w = max(3.0, 0.07 * ppm)
                    dirv = tp - f
                    nn = np.array([dirv[1], -dirv[0]]) / (np.hypot(*dirv) + 1e-9)
                    poly = [f + nn * w / 2, tp + nn * w / 2, tp - nn * w / 2, f - nn * w / 2]
                    Pm = b2r(P0 + (P1 - P0) * t + [0, 0, h / 2])
                    prims.append((float(cam.depth(Pm)), poly))
    prims.sort(key=lambda q: -q[0])
    A = Image.new("L", (W * k, H * k), 0)
    ID = Image.new("I", (W, H), 0)
    da, di = ImageDraw.Draw(A), ImageDraw.Draw(ID)
    depths = [np.inf]
    for z, poly in prims:
        depths.append(z)
        da.polygon([(float(x) * k, float(y) * k) for x, y in poly], fill=255)
        c = np.mean(poly, axis=0)
        fat = [c + (np.asarray(p) - c) * 1.0 + (np.asarray(p) - c) / (np.linalg.norm(np.asarray(p) - c) + 1e-9) * 1.5 for p in poly]
        di.polygon([(float(x), float(y)) for x, y in fat], fill=len(depths) - 1)
    a = np.asarray(A.resize((W, H), Image.BOX)).astype(np.float64) / 255.0
    ids = np.asarray(ID).astype(np.int64)
    z = np.asarray(depths)[ids]
    return a, z, log


def sam_masks(paint_path, work, prompts):
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import fal

    os.makedirs(work, exist_ok=True)
    im = Image.open(paint_path).convert("RGB")
    W, H = im.size
    small = os.path.join(work, "sam_in.jpg")
    url = None
    out = {}
    for prompt in prompts:
        key = prompt.replace(" ", "_")
        cached = os.path.join(work, f"sam_{key}.png")
        if not os.path.exists(cached):
            if url is None:
                im.resize((W // 2, H // 2), Image.LANCZOS).save(small, quality=92)
                url = fal.upload(small)
            res = fal.run("fal-ai/sam-3/image", {"image_url": url, "prompt": prompt, "apply_mask": False, "output_format": "png",
                                                 "return_multiple_masks": True, "max_masks": 12, "include_boxes": True,
                                                 "include_scores": True}, label="sam " + prompt)
            acc = np.zeros((H // 2, W // 2), bool)
            for i, m in enumerate(res.get("masks") or []):
                sc = (res.get("scores") or [0] * 99)[i]
                if sc is not None and sc < 0.45:
                    continue
                tmp = os.path.join(work, "_tmp.png")
                fal.download(m["url"], tmp)
                acc |= np.asarray(Image.open(tmp).convert("L").resize((W // 2, H // 2), Image.NEAREST)) > 127
                os.remove(tmp)
            Image.fromarray((acc * 255).astype(np.uint8)).save(cached)
        m = Image.open(cached).convert("L").resize((W, H), Image.BILINEAR)
        out[prompt] = np.asarray(m).astype(np.float64) / 255.0
    return out


def main():
    args = sys.argv[1:]
    stage_dir = args[0]
    paint_path = args[1]
    use_sam = "--no-sam" not in args
    stage, meshes, _ = load_stage(stage_dir)
    sid = stage["id"]
    raw = os.path.join(ROOT, "art-src", "stages", sid)
    work = os.path.join(raw, "occ_work")
    os.makedirs(work, exist_ok=True)
    W, H = stage["paint"]["size"]
    cam = Camera(stage["camera"], (W, H))
    near, far = cam.near, cam.far
    paint = Image.open(paint_path).convert("RGB")
    if paint.size != (W, H):
        paint = paint.resize((W, H), Image.LANCZOS)
    rgb = np.asarray(paint).astype(np.float64) / 255.0
    Y = np.sqrt(np.clip(rgb @ np.array([0.299, 0.587, 0.114]), 0, 1))
    blk = json.load(open(os.path.join(raw, "blockout.json")))

    occ = meshes_by_kind(meshes, "occ")
    groups = {"column": [k for k in occ if k.startswith("occ_column")], "elbow": [k for k in occ if k.startswith("occ_elbow")],
              "cage": [k for k in occ if k.startswith("occ_cage")],
              "face": [k for k in occ if k.startswith("occ_face") or k.startswith("occ_band")]}
    geo = {}
    for g, names in groups.items():
        if names:
            geo[g] = raster(cam, np.concatenate([occ[k] for k in names]), W, H)
            print(f"blockout {g}: {len(names)} mesh(es), {np.isfinite(geo[g]).mean() * 100:.2f}% of the picture")

    A = np.zeros((H, W))
    Z = np.full((H, W), np.inf)
    prompts = {"column": ["tall cylindrical column"], "elbow": ["large curved pipe elbow"], "cage": ["freight lift cage"]}
    sam = sam_masks(paint_path, work, sorted({p for v in prompts.values() for p in v})) if use_sam else {}
    for g in ("cage", "column", "elbow", "face"):
        if g not in geo:
            continue
        gm = np.isfinite(geo[g])
        a = None
        if g in prompts and sam:
            s = np.zeros((H, W))
            for p in prompts[g]:
                s = np.maximum(s, sam.get(p, 0))
            near_geo = ndimage.binary_dilation(gm, iterations=28)
            a = s * near_geo
            cover = (a > 0.5)[gm].mean() if gm.any() else 0
            print(f"  {g}: SAM covers {cover * 100:.0f}% of the blockout silhouette, adds {((a > 0.5) & ~gm).sum()} px outside it")
            if cover < 0.5:
                a = None
        if a is None:
            a = ndimage.gaussian_filter(gm.astype(np.float64), 0.7)
        _, (iy, ix) = ndimage.distance_transform_edt(~gm, return_indices=True)
        zg = geo[g][iy, ix]
        take = (a > 0.02) & (zg < Z)
        A[take] = np.maximum(A[take], a[take])
        Z[take] = zg[take]

    ra, rz, log = rails_layer(cam, Y, blk["rails"], W, H)
    for name, nm, offs in log:
        if nm != "kick":
            print(f"  {name} {nm}: offsets {offs}")
    take = (ra > 0.02) & (rz < Z + 0.5)
    A[take] = np.maximum(A[take], ra[take])
    Z[take] = np.minimum(Z[take], rz[take])

    A8 = np.clip(np.round(A * 255), 0, 255).astype(np.uint8)
    zz = np.where(np.isfinite(Z), Z, far)
    d16 = np.clip(np.round(65535 * (zz - near) / (far - near)), 0, 65535).astype(np.uint32)
    d16[A8 == 0] = 0
    out = np.zeros((H, W, 4), np.uint8)
    out[..., 0] = (d16 >> 8).astype(np.uint8)
    out[..., 1] = (d16 & 255).astype(np.uint8)
    out[..., 3] = A8
    Image.fromarray(out, "RGBA").save(os.path.join(stage_dir, "occ.png"), optimize=True)
    print(f"wrote {os.path.join(stage_dir, 'occ.png')}: {np.mean(A8 > 0) * 100:.2f}% of pixels occlude, depth {zz[A8 > 0].min():.1f}..{zz[A8 > 0].max():.1f} m")

    vis = (rgb * 0.55 * 255).astype(np.float64)
    zn = np.clip((zz - 50) / 35.0, 0, 1)
    col = np.stack([255 * (1 - zn), 40 + 0 * zn, 255 * zn], -1)
    vis = vis * (1 - A[..., None] * 0.75) + col * (A[..., None] * 0.75)
    Image.fromarray(vis.astype(np.uint8)).save(os.path.join(raw, "occ_check.png"))
    Image.fromarray(vis.astype(np.uint8)).resize((W // 2, H // 2), Image.LANCZOS).save(os.path.join(raw, "occ_check_half.jpg"), quality=88)


if __name__ == "__main__":
    main()
