import json
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stagelib import Camera, boundary_edges, components, edge_map, load_stage, locate, meshes_by_kind, weld

REQUIRED_POINTS = ["spawn_start", "cache_1", "cache_2", "cache_3", "font", "sign_1", "sign_2", "sign_3", "boss_stand", "lever",
                   "enc_1", "enc_2", "enc_3", "enc_4"]
REQUIRED_PATHS = ["patrol_1", "patrol_2", "patrol_3", "patrol_4"]
REQUIRED_ZONES = ["gate"]
INSET = 0.3


def t_junctions(verts, faces):
    out = []
    bnd = boundary_edges(faces)
    P = verts
    for (a, b) in bnd:
        A, B = P[a], P[b]
        AB = B - A
        L2 = AB @ AB
        if L2 < 1e-10:
            continue
        t = ((P - A) @ AB) / L2
        inside = (t > 1e-4) & (t < 1 - 1e-4)
        d = np.linalg.norm(P - (A + np.outer(t, AB)), axis=1)
        hits = np.where(inside & (d < 2e-3))[0]
        for h in hits:
            if h not in (a, b):
                out.append((int(h), (int(a), int(b))))
    return out


def seg_dist(p, a, b):
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
    return float(np.linalg.norm(p - (a + t * ab)))


def main():
    args = sys.argv[1:]
    stage_dir = args[0] if args and not args[0].startswith("--") else "public/assets/stages/reactor"
    depth_path = args[args.index("--depth") + 1] if "--depth" in args else None
    stage, meshes, cams = load_stage(stage_dir)
    W, H = stage["paint"]["size"]
    cam = Camera(stage["camera"], (W, H))
    ok = True
    rep = {}

    walk = np.concatenate(list(meshes_by_kind(meshes, "walk").values()))
    verts, faces = weld(walk)
    comp = components(faces)
    ncomp = len(set(comp.tolist()))
    area = 0.0
    for a, b, c in faces:
        area += 0.5 * np.linalg.norm(np.cross(verts[b] - verts[a], verts[c] - verts[a]))
    tj = t_junctions(verts, faces)
    print(f"walkmesh: {len(faces)} triangles, {len(verts)} vertices, {area:.1f} m2, {ncomp} connected piece(s), {len(tj)} T-junction(s)")
    if ncomp != 1 or tj:
        ok = False
        print("  FAIL: the walkmesh must be one piece without T-junctions")
    rep["walk"] = {"triangles": len(faces), "area_m2": round(area, 1), "pieces": ncomp, "t_junctions": len(tj)}
    occ = meshes_by_kind(meshes, "occ")
    catch = meshes_by_kind(meshes, "catch")
    print(f"occluders: {len(occ)} meshes ({sum(len(t) for t in occ.values())} tris); catchers: {len(catch)} meshes")

    def on(p):
        f, h = locate(verts, faces, p)
        return f is not None, (None if h is None else h - p[1])

    pts = stage.get("points", {})
    missing = [k for k in REQUIRED_POINTS if k not in pts] + [k for k in REQUIRED_PATHS if k not in stage.get("paths", {})] + \
              [k for k in REQUIRED_ZONES if k not in [z["id"] for z in stage.get("zones", [])]]
    if missing:
        ok = False
        print("  FAIL: missing names:", missing)
    bad = []
    for k, v in pts.items():
        good, dh = on(v["p"])
        if not good:
            bad.append(k)
    for k, v in stage.get("paths", {}).items():
        for i, p in enumerate(v):
            if not on(p)[0]:
                bad.append(f"{k}[{i}]")
    for z in stage.get("zones", []):
        if not on(z["p"])[0]:
            bad.append("zone " + z["id"])
    print(f"named points {len(pts)}, paths {len(stage.get('paths', {}))}, zones {len(stage.get('zones', []))}: "
          + ("all on the walkmesh" if not bad else f"OFF the walkmesh: {bad}"))
    if bad:
        ok = False
    fs, _ = locate(verts, faces, pts["spawn_start"]["p"])
    fb, _ = locate(verts, faces, pts["boss_stand"]["p"])
    if fs is None or fb is None or comp[fs] != comp[fb]:
        ok = False
        print("  FAIL: spawn_start and boss_stand are not connected")

    if cams:
        name, c = next(iter(cams.items()))
        m = c["matrix"]
        pos = m[:3, 3]
        R = m[:3, :3] / np.linalg.norm(m[:3, :3], axis=0)
        dpos = float(np.linalg.norm(pos - cam.pos))
        dang = math.degrees(math.acos(np.clip((np.trace(R.T @ cam.rot) - 1) / 2, -1, 1)))
        yfov = math.degrees(c["camera"].get("perspective", {}).get("yfov", 0.0))
        aspect = c["camera"].get("perspective", {}).get("aspectRatio")
        print(f"camera: GLB '{name}' vs stage.json: position off by {dpos * 1000:.1f} mm, orientation off by {dang:.4f} deg, "
              f"yfov {yfov:.3f} vs {cam.fov_y:.3f} deg (GLB aspect {aspect})")
        if dpos > 0.01 or dang > 0.05 or abs(yfov - cam.fov_y) > 0.05:
            ok = False
            print("  FAIL: the cameras disagree")
    fwd = cam.forward
    pitch = math.degrees(math.asin(-fwd[1]))
    yaw = math.degrees(math.atan2(fwd[0], -fwd[2]))
    print(f"camera: position {np.round(cam.pos, 3).tolist()}, pitch {pitch:.2f} deg down, yaw {yaw:.2f} deg, vertical FOV {cam.fov_y:.2f} deg, "
          f"focal {cam.fy:.1f} px")
    rep["camera"] = {"position": np.round(cam.pos, 3).tolist(), "pitch_deg": round(pitch, 2), "yaw_deg": round(yaw, 2),
                     "vfov_deg": cam.fov_y, "focal_px": round(cam.fy, 1)}

    rng = np.random.default_rng(1)
    S = []
    for a, b, c in faces:
        A, B, C = verts[a], verts[b], verts[c]
        n = max(3, int(0.5 * np.linalg.norm(np.cross(B - A, C - A)) * 16))
        r1, r2 = rng.random(n), rng.random(n)
        s = np.sqrt(r1)
        S.append((1 - s)[:, None] * A + (s * (1 - r2))[:, None] * B + (s * r2)[:, None] * C)
    S = np.concatenate(S + [verts])
    uv, z = cam.project(S)
    hp = cam.hero_px(S)
    mu, mv = 0.12 * W, 0.12 * H
    print(f"framing: walkmesh spans u {uv[:, 0].min():.0f}..{uv[:, 0].max():.0f}, v {uv[:, 1].min():.0f}..{uv[:, 1].max():.0f} "
          f"(12% box: u {mu:.0f}..{W - mu:.0f}, v {mv:.0f}..{H - mv:.0f})")
    inside = (uv[:, 0] >= mu - 1) & (uv[:, 0] <= W - mu + 1) & (uv[:, 1] >= mv - 1) & (uv[:, 1] <= H - mv + 1)
    if not inside.all():
        print(f"  WARN: {np.sum(~inside)} of {len(S)} walk samples outside the 12% box")
    print(f"hero 1.72 m: {hp.min():.1f}..{hp.max():.1f} px (ratio {hp.max() / hp.min():.2f}); view depth {z.min():.1f}..{z.max():.1f} m")
    if hp.min() < 85:
        ok = False
        print("  FAIL: hero smaller than 85 px somewhere on the walkmesh")
    i0, i1 = int(np.argmin(hp)), int(np.argmax(hp))
    far_pt, near_pt = S[i0], S[i1]
    rep["hero_px"] = {"min": round(float(hp.min()), 1), "max": round(float(hp.max()), 1), "ratio": round(float(hp.max() / hp.min()), 2),
                      "min_at": np.round(far_pt, 2).tolist(), "max_at": np.round(near_pt, 2).tolist()}
    ppm = {k: round(float(cam.px_per_m(v["p"])), 1) for k, v in pts.items()}
    vr = stage.get("views", {}).get("ref")
    print("paint px per metre (f / view depth): " + ", ".join(f"{k} {v}" for k, v in sorted(ppm.items(), key=lambda kv: kv[1])))
    if vr:
        print(f"view ref {vr}: {cam.px_per_m(vr):.1f} px/m, hero {cam.hero_px([vr])[0]:.1f} px")
    rep["px_per_m"] = ppm
    rep["px_per_m_range"] = [round(float(cam.fy / z.max()), 1), round(float(cam.fy / z.min()), 1)]

    em = edge_map(faces)
    bnd = [e for e, fs in em.items() if len(fs) == 1]
    bp = np.array(pts["boss_stand"]["p"])
    lvl = [e for e in bnd if abs(verts[e[0]][1] - bp[1]) < 0.3 and abs(verts[e[1]][1] - bp[1]) < 0.3]
    dmin = min(seg_dist(bp[[0, 2]], verts[a][[0, 2]], verts[b][[0, 2]]) for a, b in lvl)
    print(f"boss_stand: nearest walkmesh edge {dmin:.2f} m, so about {dmin + INSET:.2f} m to the nearest wall/railing")
    rep["boss_clear_m"] = round(dmin + INSET, 2)

    if depth_path and os.path.exists(depth_path):
        D = np.load(depth_path)
        sh, sw = D.shape
        sc = sw / W
        u = np.round(uv[:, 0] * sc - 0.5).astype(int)
        v = np.round(uv[:, 1] * sc - 0.5).astype(int)
        good = (u >= 0) & (u < sw) & (v >= 0) & (v < sh)
        d_r = np.full(len(S), np.nan)
        d_r[good] = D[v[good], u[good]]
        dz = d_r - z
        vis = good & (np.abs(dz) < 0.5)
        print(f"guide depth: {np.sum(vis)} of {len(S)} walk samples see the floor; median |dz| {np.nanmedian(np.abs(dz[vis])) * 100:.1f} cm, "
              f"95th pct {np.nanpercentile(np.abs(dz[vis]), 95) * 100:.1f} cm (walk ramps on stairs differ by up to half a riser)")
        rep["depth_agreement_cm"] = {"median": round(float(np.nanmedian(np.abs(dz[vis]))) * 100, 2),
                                     "p95": round(float(np.nanpercentile(np.abs(dz[vis]), 95)) * 100, 2), "visible_frac": round(float(np.mean(vis)), 3)}

    print("RESULT:", "ok" if ok else "FAILED")
    root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    with open(os.path.join(root, "art-src", "stages", stage["id"], "check.json"), "w") as f:
        json.dump(rep, f, indent=1)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
