#!/usr/bin/env python3
import io
import json
import os
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))


def read_glb(path):
    data = open(path, "rb").read()
    magic, ver, length = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67
    off = 12
    js, binc = None, None
    while off < length:
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8: off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk)
        elif ctype == 0x004E4942:
            binc = chunk
        off += 8 + clen
    return js, binc


CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def accessor(js, binc, i):
    a = js["accessors"][i]
    bv = js["bufferViews"][a["bufferView"]]
    dt = CT[a["componentType"]]
    n = NC[a["type"]]
    start = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride", 0)
    itemsize = np.dtype(dt).itemsize * n
    if stride and stride != itemsize:
        raw = np.frombuffer(binc, dtype=np.uint8, count=stride * a["count"], offset=start).reshape(a["count"], stride)[:, :itemsize]
        arr = np.frombuffer(raw.tobytes(), dtype=dt).reshape(a["count"], n)
    else:
        arr = np.frombuffer(binc, dtype=dt, count=a["count"] * n, offset=start).reshape(a["count"], n)
    if a.get("normalized") and dt != np.float32:
        arr = arr.astype(np.float32) / np.iinfo(dt).max
    return arr


def image_of(js, binc, tex_index):
    src = js["textures"][tex_index]["source"]
    img = js["images"][src]
    bv = js["bufferViews"][img["bufferView"]]
    b = binc[bv.get("byteOffset", 0): bv.get("byteOffset", 0) + bv["byteLength"]]
    return Image.open(io.BytesIO(b)).convert("RGB")


def hsv(rgb):
    r, g, b = [rgb[..., i] for i in range(3)]
    mx = np.max(rgb, axis=-1)
    mn = np.min(rgb, axis=-1)
    d = mx - mn
    h = np.zeros_like(mx)
    m = d > 1e-6
    rm = m & (mx == r)
    gm = m & (mx == g) & ~rm
    bm = m & ~rm & ~gm
    h[rm] = ((g - b)[rm] / d[rm]) % 6
    h[gm] = ((b - r)[gm] / d[gm]) + 2
    h[bm] = ((r - g)[bm] / d[bm]) + 4
    h = h * 60.0
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return h, s, mx


def main():
    cid = sys.argv[1]
    cfg = json.load(open(os.path.join(HERE, "chars.json")))[cid]
    rules = cfg["glow_rules"]
    js, binc = read_glb(os.path.join(ROOT, cfg.get("glow_src", cfg["rig"])))
    prim = js["meshes"][0]["primitives"][0]
    mat = js["materials"][prim["material"]]
    base = image_of(js, binc, mat["pbrMetallicRoughness"]["baseColorTexture"]["index"])
    W, H = base.size
    pos = accessor(js, binc, prim["attributes"]["POSITION"]).astype(np.float64)
    uv = accessor(js, binc, prim["attributes"]["TEXCOORD_0"]).astype(np.float64)
    idx = accessor(js, binc, prim["indices"]).reshape(-1, 3).astype(np.int64)
    lo, hi = pos.min(0), pos.max(0)
    fr = (pos - lo) / np.maximum(hi - lo, 1e-9)
    rgb = np.asarray(base, dtype=np.float32) / 255.0
    h, s, v = hsv(rgb)
    total = np.zeros((H, W), dtype=np.float32)
    for rule in rules:
        h0, h1 = rule.get("hue", [0, 360])
        hm = (h >= h0) & (h <= h1) if h0 <= h1 else (h >= h0) | (h <= h1)
        sm = (s >= rule.get("sat", [0, 1])[0]) & (s <= rule.get("sat", [0, 1])[1])
        vm = (v >= rule.get("val", [0, 1])[0]) & (v <= rule.get("val", [0, 1])[1])
        cm = hm & sm & vm
        if rule.get("box"):
            b0, b1 = np.array(rule["box"][0]), np.array(rule["box"][1])
            c = fr[idx].mean(axis=1)
            inside = np.all((c >= b0) & (c <= b1), axis=1)
            reg = Image.new("L", (W, H), 0)
            d = ImageDraw.Draw(reg)
            for tri in idx[inside]:
                pts = [(uv[k, 0] * W, uv[k, 1] * H) for k in tri]
                d.polygon(pts, fill=255)
            reg = reg.filter(ImageFilter.MaxFilter(5))
            cm = cm & (np.asarray(reg) > 0)
        print(f"rule {rule}: {int(cm.sum())} texels")
        total = np.maximum(total, cm.astype(np.float32))
    m = Image.fromarray((total * 255).astype(np.uint8))
    k = cfg.get("glow_close", 0)
    if k:
        m = m.filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k))
    m = m.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(1.5))
    mask = np.asarray(m, dtype=np.float32) / 255.0
    gain = cfg.get("glow_gain", 1.0)
    em = np.clip(rgb * mask[..., None] * gain, 0, 1)
    out_dir = os.path.join(ROOT, "art-src", "chars", "glow")
    os.makedirs(out_dir, exist_ok=True)
    Image.fromarray((em * 255).astype(np.uint8)).save(os.path.join(out_dir, f"{cid}_emissive.png"))
    if "--show" in sys.argv:
        a = base.resize((1024, 1024))
        b = Image.fromarray((em * 255).astype(np.uint8)).resize((1024, 1024))
        c = Image.new("RGB", (2048, 1024))
        c.paste(a, (0, 0))
        c.paste(b, (1024, 0))
        c.save(os.path.join(out_dir, f"{cid}_mask_check.jpg"), quality=85)
    print(f"glow coverage {100 * mask.mean():.3f}% of the texture")


if __name__ == "__main__":
    main()
