import json
import os
import sys

from PIL import Image

Image.MAX_IMAGE_PIXELS = None


def main():
    args = sys.argv[1:]
    stage_dir, master = args[0], args[1]
    sj = os.path.join(stage_dir, "stage.json")
    stage = json.load(open(sj))
    W, H = stage["paint"]["size"]
    im = Image.open(master).convert("RGB")
    base = im if im.size == (W, H) else im.resize((W, H), Image.LANCZOS)
    if "--dawn" in args:
        base.save(os.path.join(stage_dir, "paint_dawn.webp"), "WEBP", quality=90, method=6)
        base.resize((W // 2, H // 2), Image.LANCZOS).save(os.path.join(stage_dir, "paint_dawn@half.webp"), "WEBP", quality=88, method=6)
        stage["paint"].update({"dawn": "paint_dawn.webp", "dawnHalf": "paint_dawn@half.webp"})
        with open(sj, "w") as f:
            json.dump(stage, f, indent=2)
            f.write("\n")
        for fn in ("paint_dawn.webp", "paint_dawn@half.webp"):
            q = os.path.join(stage_dir, fn)
            print(f"  {fn}: {Image.open(q).size}, {os.path.getsize(q) / 1e6:.2f} MB")
        return
    base.save(os.path.join(stage_dir, "paint.webp"), "WEBP", quality=90, method=6)
    base.resize((W // 2, H // 2), Image.LANCZOS).save(os.path.join(stage_dir, "paint@half.webp"), "WEBP", quality=88, method=6)
    paint = {"file": "paint.webp", "half": "paint@half.webp", "size": [W, H]}
    paint.update({k: v for k, v in stage["paint"].items() if k in ("dawn", "dawnHalf")})
    if im.size == (2 * W, 2 * H) and "--no-tiles" not in args:
        cols, rows = 3, 3
        tw, th = 2 * W // cols, 2 * H // rows
        os.makedirs(os.path.join(stage_dir, "tiles"), exist_ok=True)
        for r in range(rows):
            for c in range(cols):
                im.crop((c * tw, r * th, (c + 1) * tw, (r + 1) * th)).save(
                    os.path.join(stage_dir, "tiles", f"paint_{c}_{r}.webp"), "WEBP", quality=88, method=6)
        paint["tiles"] = {"scale": 2, "cols": cols, "rows": rows, "pattern": "tiles/paint_{col}_{row}.webp"}
        print(f"tiles: {cols} x {rows} of {tw} x {th}")
    stage["paint"] = paint
    with open(sj, "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")
    for fn in ["paint.webp", "paint@half.webp"] + ([f"tiles/paint_{c}_{r}.webp" for r in range(3) for c in range(3)] if "tiles" in paint else []):
        p = os.path.join(stage_dir, fn)
        print(f"  {fn}: {Image.open(p).size}, {os.path.getsize(p) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
