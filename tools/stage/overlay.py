import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stagelib import Camera, boundary_edges, edge_map, load_stage, meshes_by_kind, weld

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
HERO_H, HERO_W = 1.72, 0.6


def load_occ(path, cam):
    if path.endswith(".npy"):
        z = np.load(path).astype(np.float64)
        return z, (z > 0).astype(np.float64)
    im = np.asarray(Image.open(path).convert("RGBA")).astype(np.float64)
    d16 = im[..., 0] * 256 + im[..., 1]
    z = cam.near + d16 / 65535.0 * (cam.far - cam.near)
    return z, im[..., 3] / 255.0


def main():
    args = sys.argv[1:]
    stage_dir = args[0] if args and not args[0].startswith("--") else os.path.join(ROOT, "public", "assets", "stages", "reactor")

    def opt(k, d=None):
        return args[args.index(k) + 1] if k in args else d

    stage, meshes, _ = load_stage(stage_dir)
    sid = stage["id"]
    raw = os.path.join(ROOT, "art-src", "stages", sid)
    W, H = stage["paint"]["size"]
    cam = Camera(stage["camera"], (W, H))
    img_path = opt("--image", os.path.join(raw, "guide_clay.png"))
    out = opt("--out", os.path.join(raw, "overlay_" + os.path.splitext(os.path.basename(img_path))[0] + ".png"))
    base = Image.open(img_path).convert("RGB")
    s = base.size[0] / W
    if abs(base.size[1] / H - s) > 1e-3:
        sys.exit(f"image {base.size} does not have the paint's aspect {W}x{H}")
    lw = max(1, round(3 * s))
    ov = Image.new("RGBA", base.size, (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    try:
        font = ImageFont.load_default(size=max(10, round(30 * s)))
    except TypeError:
        font = ImageFont.load_default()

    def P(pts):
        uv, z = cam.project(np.asarray(pts, dtype=np.float64))
        return uv * s, z

    if "--no-occ-lines" not in args:
        for name, tris in sorted(meshes_by_kind(meshes, "occ").items()):
            m = Image.new("L", base.size, 0)
            md = ImageDraw.Draw(m)
            uv, z = P(tris.reshape(-1, 3))
            uv = uv.reshape(-1, 3, 2)
            z = z.reshape(-1, 3)
            for t, zz in zip(uv, z):
                if (zz > 0.1).all():
                    md.polygon([tuple(p) for p in t], fill=255)
            edge = m.filter(ImageFilter.FIND_EDGES).point(lambda v: 255 if v > 0 else 0)
            if lw > 1:
                edge = edge.filter(ImageFilter.MaxFilter(3))
            ov.paste((255, 40, 220, 235), (0, 0), edge)

    walk = np.concatenate(list(meshes_by_kind(meshes, "walk").values()))
    verts, faces = weld(walk)
    uvv, _ = P(verts)
    em = edge_map(faces)
    if "--no-interior" not in args:
        for (a, b), fs in em.items():
            if len(fs) > 1:
                dr.line([tuple(uvv[a]), tuple(uvv[b])], fill=(0, 230, 255, 150), width=max(1, lw // 2))
    for a, b in boundary_edges(faces):
        dr.line([tuple(uvv[a]), tuple(uvv[b])], fill=(255, 235, 0, 255), width=lw)

    for k, pts in stage.get("paths", {}).items():
        uv, _ = P(pts)
        dr.line([tuple(p) for p in uv], fill=(255, 140, 0, 255), width=lw)
        for p in uv:
            dr.ellipse([p[0] - 2 * lw, p[1] - 2 * lw, p[0] + 2 * lw, p[1] + 2 * lw], fill=(255, 140, 0, 255))
        dr.text((uv[0][0] + 4 * lw, uv[0][1] + 2 * lw), k, fill=(255, 170, 60, 255), font=font, stroke_width=max(1, lw // 2),
                stroke_fill=(0, 0, 0, 255))
    for z in stage.get("zones", []):
        c = np.array(z["p"])
        ring = [c + np.array([math.cos(a) * z["r"], 0, math.sin(a) * z["r"]]) for a in np.linspace(0, 2 * math.pi, 49)]
        uv, _ = P(ring)
        dr.line([tuple(p) for p in uv], fill=(60, 255, 90, 255), width=lw)
        uc, _ = P([c])
        dr.text((uc[0][0] + 4 * lw, uc[0][1] - 10 * lw), "zone " + z["id"], fill=(60, 255, 90, 255), font=font,
                stroke_width=max(1, lw // 2), stroke_fill=(0, 0, 0, 255))

    named = {k: v["p"] for k, v in stage.get("points", {}).items()}
    extra = opt("--extra")
    if extra:
        for i, t in enumerate(extra.split(";")):
            named[f"x{i + 1}"] = [float(v) for v in t.split(",")]
    hero_rep = {}
    if "--hero" in args:
        occ_path = opt("--occ")
        if not occ_path:
            o = stage.get("occlusion")
            occ_path = os.path.join(stage_dir, o) if isinstance(o, str) else (os.path.join(stage_dir, o["file"]) if isinstance(o, dict) else
                                                                                 os.path.join(raw, "occ_depth.npy"))
        oz, oa = load_occ(occ_path, cam)
        osc = oz.shape[1] / W
        right = cam.rot[:, 0].copy()
        right[1] = 0
        right /= np.linalg.norm(right)
        hidden_layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
        hp = hidden_layer.load()
        vis_layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
        vp = vis_layer.load()
        for k, p in named.items():
            p = np.array(p, dtype=np.float64)
            corners = [p - right * HERO_W / 2, p + right * HERO_W / 2, p + right * HERO_W / 2 + [0, HERO_H, 0],
                       p - right * HERO_W / 2 + [0, HERO_H, 0]]
            uv, zc = cam.project(np.array(corners))
            zh = float(cam.depth(p))
            x0, x1 = int(math.floor(uv[:, 0].min())), int(math.ceil(uv[:, 0].max()))
            y0, y1 = int(math.floor(uv[:, 1].min())), int(math.ceil(uv[:, 1].max()))
            n_all = n_hid = 0
            for yy in range(y0, y1 + 1):
                for xx in range(x0, x1 + 1):
                    if not (0 <= xx < W and 0 <= yy < H):
                        continue
                    ox, oy = min(oz.shape[1] - 1, int(xx * osc)), min(oz.shape[0] - 1, int(yy * osc))
                    hid = oa[oy, ox] > 0.5 and 0 < oz[oy, ox] < zh - 0.05
                    n_all += 1
                    n_hid += hid
                    ix, iy = int(xx * s), int(yy * s)
                    if 0 <= ix < base.size[0] and 0 <= iy < base.size[1]:
                        if hid:
                            hp[ix, iy] = (255, 60, 60, 70)
                        else:
                            vp[ix, iy] = (255, 30, 30, 200)
            hero_rep[k] = {"px_h": round(float(y1 - y0), 1), "hidden_frac": round(n_hid / max(1, n_all), 3)}
            dr.rectangle([x0 * s, y0 * s, x1 * s, y1 * s], outline=(255, 60, 60, 255), width=max(1, lw // 2))
        ov = Image.alpha_composite(Image.alpha_composite(ov, hidden_layer), vis_layer)
        dr = ImageDraw.Draw(ov)

    for k, v in stage.get("points", {}).items():
        uv, _ = P([v["p"]])
        u, vv = uv[0]
        r = 5 * lw
        yaw = v.get("yaw", 0.0)
        tip = np.array(v["p"]) + np.array([-math.sin(yaw), 0, -math.cos(yaw)]) * 0.9
        ut, _ = P([tip])
        dr.line([(u, vv), tuple(ut[0])], fill=(255, 255, 255, 255), width=lw)
        dr.ellipse([u - r, vv - r, u + r, vv + r], fill=(255, 255, 255, 255), outline=(0, 0, 0, 255), width=max(1, lw // 2))
        dr.text((u + r + 2 * lw, vv - r - 6 * lw), k, fill=(255, 255, 255, 255), font=font, stroke_width=max(1, lw // 2),
                stroke_fill=(0, 0, 0, 255))

    res = Image.alpha_composite(base.convert("RGBA"), ov).convert("RGB")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    res.save(out)
    res.resize((res.size[0] // 2, res.size[1] // 2), Image.LANCZOS).save(os.path.splitext(out)[0] + "_half.jpg", quality=88)
    print("wrote", out)
    if hero_rep:
        for k, v in hero_rep.items():
            print(f"  hero at {k}: {v['px_h']:.0f} px tall, {100 * v['hidden_frac']:.0f}% hidden")
        with open(os.path.splitext(out)[0] + "_hero.json", "w") as f:
            json.dump(hero_rep, f, indent=1)


if __name__ == "__main__":
    main()
