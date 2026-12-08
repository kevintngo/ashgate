import json
import math
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
STAGE_ID = "reactor"
OUT = os.path.join(ROOT, "public", "assets", "stages", STAGE_ID)
RAW = os.path.join(ROOT, "art-src", "stages", STAGE_ID)
PAINT_W, PAINT_H = 3072, 2304

try:
    import bmesh
    import bpy
    from mathutils import Matrix, Vector
    from mathutils.bvhtree import BVHTree
    from mathutils.geometry import tessellate_polygon
except ImportError:
    bpy = None

import numpy as np

T = {
    "inset": 0.3,
    "rail_h": 1.1,
    "h": {"dock": 0.0, "deck": 2.4, "gallery": 3.6, "cond": 6.0, "core": 7.8},
    "dock": {"x0": -11.1, "x1": -3.6, "y0": 1.0, "y1": 7.0},
    "cage": {"x0": -14.3, "x1": -11.1, "y0": 2.4, "y1": 5.6, "h": 3.2, "head": 12.0},
    "dockhouse": {"x0": -11.7, "x1": 0.0, "y0": 7.0, "y1": 11.0, "h": 3.8},
    "flight1": {"x0": -3.6, "x1": 0.0, "y0": 2.2, "y1": 5.2, "risers": 12},
    "deck": {"x0": 0.0, "x1": 15.0, "y0": 0.0, "y1": 11.0},
    "pools": {"r": 1.25, "xs": [3.3, 7.8, 12.3], "ys": [3.25, 7.75]},
    "nook": {"x1": 16.6, "y0": 3.0, "y1": 8.0},
    "trench": {"x0": -9.6, "x1": 15.0, "y0": 11.0, "y1": 13.5, "floor": -9.0},
    "ramp": {"x0": 12.0, "x1": 15.0, "y0": 10.0, "y1": 13.5},
    "gallery": {"x0": -4.0, "x1": 15.0, "y0": 13.5, "y1": 16.0},
    "elbow": {"x": 7.3, "r": 1.1, "yf": 12.25, "yb": 17.25, "zc": 4.7, "z_bottom": -9.0},
    "landing": {"x0": -9.0, "x1": -4.0, "y0": 13.5, "y1": 18.5},
    "alcove": {"x0": -9.0, "x1": -4.0, "y0": 18.5, "y1": 23.5, "wall_h": 4.6,
               "bench": {"y0": 20.0, "y1": 22.6, "d": 0.5}, "lockers": {"y0": 19.3, "y1": 23.5, "d": 0.5},
               "aid_x": -6.7},
    "flight2": {"x0": -4.0, "x1": -0.4, "y0": 16.0, "y1": 18.5, "risers": 12},
    "band": {"y0": 16.0, "y1": 18.5, "landing_x1": 0.8},
    "cond": {"x0": -0.4, "x1": 18.5, "y0": 18.5, "y1": 22.5},
    "columns": {"r": 1.0, "h": 7.0, "y": 17.25, "xs": [2.4, 11.2, 15.2]},
    "cond_wall_h": 8.6,
    "stair3": {"x0": 18.5, "x1": 21.2, "y0": 19.0, "y1": 22.0, "risers": 9},
    "core": {"x0": 21.2, "x1": 29.7, "y0": 14.5, "y1": 22.5},
    "door": {"x": 25.6, "r": 3.5, "frame": 4.1, "sill": 0.25, "port": 1.05},
    "lever": {"x": 29.1},
    "drum": {"r": 24.0, "z1": 64.0},
    "city": {"z": -60.0, "x0": -900.0, "x1": 900.0, "y0": -260.0, "y1": 1300.0, "cell": 12.0, "seed": 9},
    "camera": {"pitch": 27.0, "yaw": 15.0, "vfov": 31.0, "margin": 0.12, "door_top_min": 0.10, "near": 0.5, "far": 400.0,
               "clip_end": 4000.0},
}

POINTS = {
    "spawn_start": ((-9.9, 4.0), (1, 0)),
    "cache_1": ((15.45, 3.7), (-1, 0)),
    "sign_1": ((1.6, 10.2), (0, 1)),
    "enc_1": ((8.6, 5.5), (-1, 0)),
    "sign_2": ((11.2, 15.35), (0, 1)),
    "enc_2": ((3.2, 14.75), (1, 0)),
    "font": ((-6.7, 22.6), (0, 1)),
    "cache_2": ((-7.7, 20.4), (1, 0)),
    "sign_3": ((19.9, 21.55), (0, 1)),
    "enc_3": ((5.2, 20.4), (-1, 0)),
    "cache_3": ((14.0, 21.7), (1, 0)),
    "enc_4": ((17.9, 20.2), (-1, 0)),
    "lever": ((T["lever"]["x"], 21.85), (0, 1)),
    "boss_stand": ((25.45, 18.5), (0, -1)),
}
PATHS = {
    "patrol_1": [(2.6, 5.5), (13.0, 5.5)],
    "patrol_2": [(1.0, 14.75), (11.2, 14.75)],
    "patrol_3": [(4.4, 20.4), (10.4, 20.4)],
    "patrol_4": [(13.8, 19.8), (17.9, 19.6), (17.9, 20.6)],
}
ZONES = {"gate": ((21.9, 20.5), 1.6)}
VIEW_REF = (5.0, 14.75)
ROUTE = [(-9.9, 4.0), (-3.8, 3.7), (0.0, 3.7), (1.0, 5.5), (13.0, 5.5), (13.5, 9.6), (13.5, 13.5), (13.0, 14.75),
         (-4.0, 14.75), (-4.2, 17.25), (-0.5, 17.25), (0.0, 20.4), (18.4, 20.4), (21.2, 20.5), (25.45, 17.0)]


def stair_td(s):
    return (s["x1"] - s["x0"]) / s["risers"]


def walk_pieces():
    I = T["inset"]
    H = T["h"]
    d, f1, dk, nk, rp = T["dock"], T["flight1"], T["deck"], T["nook"], T["ramp"]
    g, ld, al, f2, bd, cd, s3, co = T["gallery"], T["landing"], T["alcove"], T["flight2"], T["band"], T["cond"], T["stair3"], T["core"]
    out = []

    t1 = stair_td(f1)
    fa, fb = f1["y0"] + I, f1["y1"] - I
    foot1, top1 = f1["x0"] - t1 / 2, f1["x1"] - t1 / 2
    z = H["dock"]
    out.append(("dock", [(d["x0"] + I, d["y0"] + I, z), (d["x1"] - I, d["y0"] + I, z), (d["x1"] - I, fa, z), (foot1, fa, z),
                         (foot1, fb, z), (d["x1"] - I, fb, z), (d["x1"] - I, d["y1"] - I, z), (d["x0"] + I, d["y1"] - I, z)], []))
    out.append(("flight1", [(foot1, fa, H["dock"]), (top1, fa, H["deck"]), (top1, fb, H["deck"]), (foot1, fb, H["dock"])], []))

    z = H["deck"]
    rx0, rx1 = rp["x0"] + I, rp["x1"] - I
    outline = [(dk["x0"] + I, dk["y0"] + I), (dk["x1"] - I, dk["y0"] + I), (dk["x1"] - I, nk["y0"] + I), (nk["x1"] - I, nk["y0"] + I),
               (nk["x1"] - I, nk["y1"] - I), (dk["x1"] - I, nk["y1"] - I), (rx1, rp["y0"]), (rx0, rp["y0"]), (rp["x0"] - I, rp["y0"]),
               (rp["x0"] - I, dk["y1"] - I), (dk["x0"] + I, dk["y1"] - I), (dk["x0"] + I, fb), (top1, fb), (top1, fa), (dk["x0"] + I, fa)]
    assert abs(rx1 - (dk["x1"] - I)) < 1e-9, "the ramp is flush with the deck's right wall"
    pr = T["pools"]["r"] + I
    holes = [[(cx + pr * math.cos(2 * math.pi * k / 24), cy + pr * math.sin(2 * math.pi * k / 24), z) for k in range(24)]
             for cy in T["pools"]["ys"] for cx in T["pools"]["xs"]]
    out.append(("deck", [(x, y, z) for x, y in outline], holes))

    out.append(("ramp", [(rx0, rp["y0"], H["deck"]), (rx1, rp["y0"], H["deck"]), (rx1, rp["y1"], H["gallery"]), (rx0, rp["y1"], H["gallery"])], []))

    z = H["gallery"]
    assert abs(rx1 - (g["x1"] - I)) < 1e-9, "the ramp is flush with the gallery's right end"
    out.append(("gallery", [(g["x0"], g["y0"] + I, z), (rx0, g["y0"] + I, z), (rx0, g["y0"], z), (rx1, g["y0"], z),
                            (rx1, g["y1"] - I, z), (g["x0"], g["y1"] - I, z)], []))

    t2 = stair_td(f2)
    foot2, top2 = f2["x0"] - t2 / 2, f2["x1"] - t2 / 2
    ga, gb = g["y0"] + I, g["y1"] - I
    fa2, fb2 = f2["y0"] + I, f2["y1"] - I
    be, lk = al["bench"], al["lockers"]
    out.append(("landing", [(ld["x0"] + I, ld["y0"] + I, z), (ld["x1"], ga, z), (ld["x1"], gb, z), (ld["x1"] - I, gb, z),
                            (ld["x1"] - I, fa2, z), (foot2, fa2, z), (foot2, fb2, z), (al["x1"] - I, fb2, z),
                            (al["x1"] - I, lk["y0"] - I, z), (al["x1"] - lk["d"] - I, lk["y0"] - I, z),
                            (al["x1"] - lk["d"] - I, al["y1"] - I, z), (al["x0"] + I, al["y1"] - I, z),
                            (al["x0"] + I, be["y1"] + I, z), (al["x0"] + be["d"] + I, be["y1"] + I, z),
                            (al["x0"] + be["d"] + I, be["y0"] - I, z), (al["x0"] + I, be["y0"] - I, z)], []))
    assert abs((ld["y0"] + I) - ga) < 1e-9

    out.append(("flight2", [(foot2, fa2, H["gallery"]), (top2, fa2, H["cond"]), (top2, fb2, H["cond"]), (foot2, fb2, H["gallery"])], []))

    z = H["cond"]
    t3 = stair_td(s3)
    foot3, top3 = s3["x0"] - t3 / 2, s3["x1"] - t3 / 2
    sa, sb = s3["y0"] + I, s3["y1"] - I
    out.append(("cond", [(top2, fa2, z), (bd["landing_x1"] - I, fa2, z), (bd["landing_x1"] - I, cd["y0"] + I, z),
                         (cd["x1"] - I, cd["y0"] + I, z), (cd["x1"] - I, sa, z), (foot3, sa, z), (foot3, sb, z),
                         (cd["x1"] - I, sb, z), (cd["x1"] - I, cd["y1"] - I, z), (cd["x0"] + I, cd["y1"] - I, z),
                         (cd["x0"] + I, fb2, z), (top2, fb2, z)], []))

    out.append(("stair3", [(foot3, sa, H["cond"]), (top3, sa, H["core"]), (top3, sb, H["core"]), (foot3, sb, H["cond"])], []))

    z = H["core"]
    out.append(("core", [(co["x0"] + I, co["y0"] + I, z), (co["x1"] - I, co["y0"] + I, z), (co["x1"] - I, co["y1"] - I, z),
                         (co["x0"] + I, co["y1"] - I, z), (co["x0"] + I, sb, z), (top3, sb, z), (top3, sa, z), (co["x0"] + I, sa, z)], []))
    return out


def door_center():
    co, dr = T["core"], T["door"]
    return (dr["x"], co["y1"], T["h"]["core"] + dr["sill"] + dr["r"])


def cam_basis(pitch, yaw):
    th, ps = math.radians(pitch), math.radians(yaw)
    fwd = np.array([math.sin(ps) * math.cos(th), math.cos(ps) * math.cos(th), -math.sin(th)])
    right = np.array([math.cos(ps), -math.sin(ps), 0.0])
    up = np.cross(right, fwd)
    return fwd, right, up


def project_plan(P, C, pitch, yaw, vfov):
    fwd, right, up = cam_basis(pitch, yaw)
    f = (PAINT_H / 2) / math.tan(math.radians(vfov) / 2)
    dd = np.asarray(P, dtype=np.float64) - C
    z = dd @ fwd
    return np.stack([PAINT_W / 2 + f * (dd @ right) / z, PAINT_H / 2 - f * (dd @ up) / z], -1), z


def fit_camera(walk_pts):
    c = T["camera"]
    pitch, yaw, vfov, M = c["pitch"], c["yaw"], c["vfov"], c["margin"]
    fwd, right, up = cam_basis(pitch, yaw)
    dx, dy, dz = door_center()
    door_top = np.array([[dx, dy, dz + T["door"]["frame"]], [dx - 2.5, dy, dz + 3.2], [dx + 2.5, dy, dz + 3.2]])
    P = np.asarray(walk_pts, dtype=np.float64)
    f = (PAINT_H / 2) / math.tan(math.radians(vfov) / 2)
    c0 = P.mean(0)
    dist, off = 70.0, np.zeros(2)
    for _ in range(200):
        C = c0 - fwd * dist + right * off[0] + up * off[1]
        uv, z = project_plan(P, C, pitch, yaw, vfov)
        dv, _ = project_plan(door_top, C, pitch, yaw, vfov)
        u0, u1 = uv[:, 0].min(), uv[:, 0].max()
        v0 = min(uv[:, 1].min(), dv[:, 1].min() + PAINT_H * (M - c["door_top_min"]))
        v1 = uv[:, 1].max()
        zm = float(np.median(z))
        off[0] += ((u0 + u1) / 2 - PAINT_W / 2) * zm / f * 0.7
        off[1] -= ((v0 + v1) / 2 - PAINT_H / 2) * zm / f * 0.7
        s = max((u1 - u0) / (PAINT_W * (1 - 2 * M)), (v1 - v0) / (PAINT_H * (1 - 2 * M)))
        dist *= s ** 0.6
    C = c0 - fwd * dist + right * off[0] + up * off[1]
    return np.round(C, 4)


def plan_report():
    pts = [p for _, o, hs in walk_pieces() for p in o + [q for h in hs for q in h]]
    C = fit_camera(pts)
    c = T["camera"]
    uv, z = project_plan(pts, C, c["pitch"], c["yaw"], c["vfov"])
    P = np.asarray(pts)
    head, _ = project_plan(P + [0, 0, 1.72], C, c["pitch"], c["yaw"], c["vfov"])
    hp = np.hypot(*(uv - head).T)
    dx, dy, dz = door_center()
    dt, _ = project_plan([[dx, dy, dz + T["door"]["frame"]]], C, c["pitch"], c["yaw"], c["vfov"])
    print(f"[plan] camera {C.tolist()} pitch {c['pitch']} yaw {c['yaw']} vfov {c['vfov']}")
    print(f"[plan] walk u {uv[:,0].min():.0f}..{uv[:,0].max():.0f}  v {uv[:,1].min():.0f}..{uv[:,1].max():.0f}"
          f"  (box {PAINT_W*c['margin']:.0f}..{PAINT_W*(1-c['margin']):.0f}, {PAINT_H*c['margin']:.0f}..{PAINT_H*(1-c['margin']):.0f})")
    print(f"[plan] hero px {hp.min():.1f}..{hp.max():.1f} ratio {hp.max()/hp.min():.2f}; depth {z.min():.1f}..{z.max():.1f} m;"
          f" door frame top at v {dt[0,1]:.0f}")
    L = 0.0
    for a, b in zip(ROUTE[:-1], ROUTE[1:]):
        L += math.hypot(b[0] - a[0], b[1] - a[1])
    print(f"[plan] route length (plan) about {L:.1f} m")
    return C


CLS = {
    "floor": (128, 128, 128), "stair": (255, 204, 0), "railing": (255, 0, 255), "pipe": (0, 255, 255),
    "column": (0, 110, 255), "wall": (140, 70, 20), "pool": (0, 255, 120), "door": (255, 0, 0),
    "city": (0, 70, 0), "prop": (255, 255, 255), "light": (255, 140, 0), "sky": (0, 0, 0),
}

MATS = {}


def _principled(m):
    nt = m.node_tree
    return nt.nodes.get("Principled BSDF")


def mat(name, rgb, rough=0.7, metal=0.0, emit=None, strength=0.0, spec=0.5, coat=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    b = _principled(m)
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Specular IOR Level"].default_value = spec
    if coat:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.08
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = strength
    MATS[name] = m
    return m


def fog_mat(name, rgb, emit=None, strength=0.0, fog=(0.42, 0.20, 0.08), fog_strength=0.2, fog_len=380.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    if emit:
        surf = nt.nodes.new("ShaderNodeEmission")
        surf.inputs["Color"].default_value = (*emit, 1)
        surf.inputs["Strength"].default_value = strength
    else:
        surf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        surf.inputs["Base Color"].default_value = (*rgb, 1)
        surf.inputs["Roughness"].default_value = 0.85
    fogn = nt.nodes.new("ShaderNodeEmission")
    fogn.inputs["Color"].default_value = (*fog, 1)
    fogn.inputs["Strength"].default_value = fog_strength
    cam = nt.nodes.new("ShaderNodeCameraData")
    m1 = nt.nodes.new("ShaderNodeMath")
    m1.operation = "DIVIDE"
    m1.inputs[1].default_value = -fog_len
    m2 = nt.nodes.new("ShaderNodeMath")
    m2.operation = "EXPONENT"
    m3 = nt.nodes.new("ShaderNodeMath")
    m3.operation = "SUBTRACT"
    m3.inputs[0].default_value = 1.0
    nt.links.new(cam.outputs["View Distance"], m1.inputs[0])
    nt.links.new(m1.outputs[0], m2.inputs[0])
    nt.links.new(m2.outputs[0], m3.inputs[1])
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(m3.outputs[0], mix.inputs[0])
    nt.links.new(surf.outputs[0], mix.inputs[1])
    nt.links.new(fogn.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])
    MATS[name] = m
    return m


def emission_mat(name, rgb, strength=1.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (*rgb, 1)
    em.inputs["Strength"].default_value = strength
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


class Builder:
    def __init__(self, coll):
        self.coll = coll
        self.objs = {}

    def add(self, name, bm, material, cls, catch=False, occ=False, glow=False, water=False, steam=False):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(35.0))
        mats = material if isinstance(material, (list, tuple)) else [material]
        for m in mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name, me)
        self.coll.objects.link(ob)
        ob["cls"] = cls
        ob["catch"] = bool(catch)
        ob["occ"] = bool(occ)
        ob["glow"] = bool(glow)
        ob["water"] = bool(water)
        ob["steam"] = bool(steam)
        self.objs[name] = ob
        return ob


def bm_box(bm, x0, x1, y0, y1, z0, z1):
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    if z1 < z0:
        z0, z1 = z1, z0
    v = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))]
    for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
        bm.faces.new([v[i] for i in f])
    return bm


def bm_obox(bm, p0, p1, w, za0, za1, zb0, zb1):
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / L * w / 2, dx / L * w / 2
    pts = [(p0[0] - nx, p0[1] - ny, za0), (p0[0] + nx, p0[1] + ny, za0), (p1[0] + nx, p1[1] + ny, zb0), (p1[0] - nx, p1[1] - ny, zb0),
           (p0[0] - nx, p0[1] - ny, za1), (p0[0] + nx, p0[1] + ny, za1), (p1[0] + nx, p1[1] + ny, zb1), (p1[0] - nx, p1[1] - ny, zb1)]
    v = [bm.verts.new(p) for p in pts]
    for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
        bm.faces.new([v[i] for i in f])
    return bm


def bm_cyl(bm, cx, cy, r, z0, z1, segs=32, r1=None):
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r if r1 is None else r1, depth=z1 - z0,
                          matrix=Matrix.Translation((cx, cy, (z0 + z1) / 2)))
    return bm


def bm_cyl_axis(bm, center, axis, r, length, segs=24):
    rot = Matrix.Rotation(math.pi / 2, 4, "Y") if axis == "x" else Matrix.Rotation(math.pi / 2, 4, "X")
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=length, matrix=Matrix.Translation(center) @ rot)
    return bm


def bm_ring_y(bm, cx, cz, y0, y1, r_in, r_out, segs=64):
    rings = []
    for (y, r) in ((y0, r_out), (y0, r_in), (y1, r_in), (y1, r_out)):
        rings.append([bm.verts.new((cx + r * math.cos(2 * math.pi * k / segs), y, cz + r * math.sin(2 * math.pi * k / segs)))
                      for k in range(segs)])
    for a in range(4):
        b = (a + 1) % 4
        for k in range(segs):
            j = (k + 1) % segs
            bm.faces.new([rings[a][k], rings[a][j], rings[b][j], rings[b][k]])
    return bm


def bm_tube(bm, path, r, segs=28, normal_hint=(1, 0, 0)):
    P = [Vector(p) for p in path]
    rings = []
    hint = Vector(normal_hint)
    for i, p in enumerate(P):
        t = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
        a = hint - t * hint.dot(t)
        a.normalize()
        b = t.cross(a)
        rings.append([bm.verts.new(p + (a * math.cos(2 * math.pi * k / segs) + b * math.sin(2 * math.pi * k / segs)) * r) for k in range(segs)])
    for i in range(len(rings) - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new([rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]])
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return bm


def bm_prism(bm, outline, z0, z1):
    a = [bm.verts.new((x, y, z0)) for x, y in outline]
    b = [bm.verts.new((x, y, z1)) for x, y in outline]
    for t in tessellate_polygon([[(x, y, 0) for x, y in outline]]):
        bm.faces.new([a[i] for i in t])
        bm.faces.new([b[i] for i in reversed(t)])
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], a[j], b[j], b[i]])
    return bm


def railing(bm, pts, zs, h=None, posts=1.2, light_every=0.0, lights=None, kick=True):
    h = h or T["rail_h"]
    for (p0, z0), (p1, z1) in zip(zip(pts[:-1], zs[:-1]), zip(pts[1:], zs[1:])):
        L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        if L < 1e-6:
            continue
        bm_obox(bm, p0, p1, 0.07, z0 + h - 0.07, z0 + h, z1 + h - 0.07, z1 + h)
        bm_obox(bm, p0, p1, 0.05, z0 + h * 0.5 - 0.025, z0 + h * 0.5 + 0.025, z1 + h * 0.5 - 0.025, z1 + h * 0.5 + 0.025)
        if kick:
            bm_obox(bm, p0, p1, 0.025, z0, z0 + 0.1, z1, z1 + 0.1)
        n = max(1, int(math.ceil(L / posts)))
        for k in range(n + 1):
            t = k / n
            x, y = p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t
            zb = z0 + (z1 - z0) * t
            bm_box(bm, x - 0.035, x + 0.035, y - 0.035, y + 0.035, zb, zb + h)
            if lights is not None and light_every and (k % max(1, int(round(light_every / posts))) == 0):
                lights.append((x, y, zb + h + 0.06))


def steps(bm, s, axis, z0, z1, width_lo, width_hi):
    n = s["risers"]
    a0, a1 = (s["x0"], s["x1"])
    td = (a1 - a0) / n
    rh = (z1 - z0) / n
    for i in range(n):
        lo = a0 + i * td
        top = z0 + (i + 1) * rh
        if axis == "x":
            bm_box(bm, lo, lo + td, width_lo, width_hi, top - rh - 0.12, top)
        else:
            bm_box(bm, width_lo, width_hi, lo, lo + td, top - rh - 0.12, top)
    return bm


COL = {
    "steel_floor": (0.11, 0.115, 0.12), "concrete": (0.17, 0.165, 0.155), "grate": (0.085, 0.09, 0.095),
    "wall": (0.11, 0.105, 0.10), "wall_dark": (0.06, 0.06, 0.065), "steel": (0.14, 0.145, 0.15), "steel_dark": (0.06, 0.063, 0.068),
    "rust": (0.19, 0.095, 0.045), "rail": (0.13, 0.13, 0.135), "hazard": (0.45, 0.32, 0.02), "tile": (0.42, 0.42, 0.38),
    "pipe": (0.13, 0.13, 0.135), "pipe_rust": (0.17, 0.10, 0.06), "column": (0.17, 0.175, 0.18), "door": (0.075, 0.078, 0.085),
    "door_frame": (0.12, 0.12, 0.125), "puddle": (0.02, 0.022, 0.025), "locker": (0.10, 0.17, 0.18), "white": (0.6, 0.6, 0.58),
}
AMBER = (1.0, 0.56, 0.22)
COLD = (0.78, 0.88, 1.0)
GLINT = (0.62, 0.86, 1.0)
POOLBLUE = (0.30, 0.66, 1.0)
RED = (1.0, 0.04, 0.02)
WARM = (1.0, 0.66, 0.36)

LAMPS = [
    ("lamp_dock", "flood", (-7.4, 6.85, 3.3), (-7.4, 3.6, 0.0), "#ffb45a", 3.2, 8.0, (0, 1)),
    ("lamp_deck_a", "flood", (14.75, 1.8, 5.6), (8.0, 3.6, 2.4), "#ffb45a", 3.0, 10.0, (1, 0)),
    ("lamp_deck_b", "flood", (14.75, 9.6, 5.6), (7.0, 7.4, 2.4), "#ffb45a", 3.0, 10.0, (1, 0)),
    ("lamp_gallery_a", "flood", (2.4, 16.0, 8.4), (2.4, 14.2, 3.6), "#ffb45a", 2.6, 7.0, (0, 1)),
    ("lamp_gallery_b", "flood", (11.2, 16.0, 8.4), (11.2, 14.2, 3.6), "#ffb45a", 2.6, 7.0, (0, 1)),
    ("lamp_landing", "flood", (-6.4, 18.3, 7.1), (-6.4, 15.0, 3.6), "#ffb45a", 2.4, 7.0, (0, 1)),
    ("lamp_alcove", "warm", (-6.6, 22.6, 6.7), None, "#ffc27a", 2.6, 6.0, None),
    ("lamp_cond_a", "flood", (3.4, 22.35, 11.2), (3.4, 19.5, 6.0), "#ffb45a", 2.8, 8.0, (0, 1)),
    ("lamp_cond_b", "flood", (11.2, 22.35, 11.2), (11.2, 19.5, 6.0), "#ffb45a", 2.8, 8.0, (0, 1)),
    ("lamp_cond_c", "flood", (17.6, 22.35, 11.2), (18.0, 19.5, 6.0), "#ffb45a", 2.6, 8.0, (0, 1)),
    ("lamp_core_a", "flood", (21.9, 22.9, 13.0), (24.5, 17.5, 7.8), "#ffb45a", 2.8, 10.0, (0, 1)),
    ("lamp_core_b", "flood", (29.3, 22.9, 13.0), (26.7, 17.5, 7.8), "#ffb45a", 2.8, 10.0, (0, 1)),
    ("lamp_door", "glow", (25.6, 21.9, 11.55), None, "#bfe4ff", 2.6, 7.0, None),
]
POOL_LAMP = ("#bfe4ff", 1.8, 4.5)
DOCK_PUDDLES = [(-8.6, 2.7, 1.4, 0.7), (-6.0, 5.5, 1.1, 0.6), (-6.4, 2.0, 0.7, 0.35)]
DECK_PUDDLES = [(2.2, 1.0, 1.6, 0.5), (9.8, 5.6, 1.4, 0.45), (6.0, 9.9, 1.8, 0.5), (13.6, 1.2, 0.9, 0.4)]


def build_scene(B, warn_lights):
    H, I = T["h"], T["inset"]
    M = {k: mat(k, v, rough=0.75) for k, v in COL.items()}
    M["steel_floor"] = mat("steel_floor_wet", COL["steel_floor"], rough=0.22, metal=0.3, spec=0.6, coat=0.4)
    M["concrete"] = mat("concrete_wet", COL["concrete"], rough=0.38, spec=0.5, coat=0.25)
    M["grate"] = mat("grate_wet", COL["grate"], rough=0.35, metal=0.5)
    M["puddle"] = mat("puddle", COL["puddle"], rough=0.03, spec=0.8)
    M["steel"] = mat("steel_m", COL["steel"], rough=0.45, metal=0.6)
    M["pipe"] = mat("pipe_m", COL["pipe"], rough=0.4, metal=0.7)
    M["column"] = mat("column_m", COL["column"], rough=0.35, metal=0.7)
    M["door"] = mat("door_m", COL["door"], rough=0.35, metal=0.8)
    M["rail"] = mat("rail_m", COL["rail"], rough=0.5, metal=0.3)
    M["pool"] = mat("pool_glow", POOLBLUE, emit=POOLBLUE, strength=0.75)
    M["port"] = mat("port_glow", POOLBLUE, emit=POOLBLUE, strength=2.6)
    M["amber_lamp"] = mat("amber_lamp", AMBER, emit=AMBER, strength=30.0)
    M["cold_lamp"] = mat("cold_lamp", COLD, emit=COLD, strength=80.0)
    M["red_lamp"] = mat("red_lamp", RED, emit=RED, strength=14.0)
    M["warm_lamp"] = mat("warm_lamp", WARM, emit=WARM, strength=25.0)
    M["aid"] = mat("aid_box", COL["white"], emit=(0.6, 0.95, 0.9), strength=0.6)
    M["notice"] = mat("notice_board", (0.34, 0.36, 0.30), rough=0.6)

    floors, walls = [], []

    def slab(name, outline_or_box, z, thick, material, cls="floor", catch=True, occ_front=False):
        bm = bmesh.new()
        if len(outline_or_box) == 4 and not isinstance(outline_or_box[0], tuple):
            x0, x1, y0, y1 = outline_or_box
            bm_box(bm, x0, x1, y0, y1, z - thick, z)
        else:
            bm_prism(bm, outline_or_box, z - thick, z)
        ob = B.add(name, bm, material, cls, catch=catch)
        floors.append(ob)
        return ob

    def solid(name, box, material, cls="wall", catch=False):
        bm = bmesh.new()
        bm_box(bm, *box)
        ob = B.add(name, bm, material, cls, catch=catch)
        if catch:
            walls.append(ob)
        return ob

    d, cg, dh = T["dock"], T["cage"], T["dockhouse"]
    slab("dock_floor", (d["x0"], d["x1"], d["y0"], d["y1"]), H["dock"], 0.5, M["steel_floor"])
    bm = bmesh.new()
    bm_box(bm, d["x0"], d["x1"], d["y0"], d["y0"] + 0.18, H["dock"], H["dock"] + 0.06)
    B.add("dock_kerb", bm, M["hazard"], "prop")
    bm = bmesh.new()
    for (cx, cy, rx, ry) in DOCK_PUDDLES:
        bmesh.ops.create_circle(bm, cap_ends=True, segments=24, radius=1.0,
                                matrix=Matrix.Translation((cx, cy, H["dock"] + 0.006)) @ Matrix.Diagonal((rx, ry, 1, 1)))
    B.add("dock_puddles", bm, M["puddle"], "floor", water=True)
    bm = bmesh.new()
    x0, x1, y0, y1, ch = cg["x0"] + 0.15, cg["x1"] - 0.1, cg["y0"], cg["y1"], cg["h"]
    bm_box(bm, x0, x1, y0, y1, -0.25, 0.0)
    bm_box(bm, x0, x1, y0, y1, ch, ch + 0.15)
    for (x, y) in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
        bm_box(bm, x - 0.07, x + 0.07, y - 0.07, y + 0.07, 0.0, ch)
    for k in range(1, 12):
        y = y0 + (y1 - y0) * k / 12
        bm_box(bm, x0 - 0.02, x0 + 0.02, y - 0.02, y + 0.02, 0, ch)
    for k in range(1, 12):
        x = x0 + (x1 - x0) * k / 12
        bm_box(bm, x - 0.02, x + 0.02, y0 - 0.02, y0 + 0.02, 0, ch)
        bm_box(bm, x - 0.02, x + 0.02, y1 - 0.02, y1 + 0.02, 0, ch)
    for z in (1.1, 2.2):
        bm_box(bm, x0, x0 + 0.05, y0, y1, z, z + 0.05)
        bm_box(bm, x0, x1, y0, y0 + 0.05, z, z + 0.05)
        bm_box(bm, x0, x1, y1 - 0.05, y1, z, z + 0.05)
    B.add("lift_cage", bm, M["steel"], "prop")
    bm = bmesh.new()
    hx0, hx1 = cg["x0"] - 0.4, cg["x1"] + 0.2
    for y in (cg["y0"] - 0.5, cg["y1"] + 0.5):
        bm_box(bm, hx0, hx0 + 0.35, y - 0.18, y + 0.18, -8.0, cg["head"])
    bm_box(bm, hx0, hx0 + 0.35, cg["y0"] - 0.7, cg["y1"] + 0.7, cg["head"] - 0.6, cg["head"])
    bm_box(bm, hx0, hx1, (cg["y0"] + cg["y1"]) / 2 - 0.25, (cg["y0"] + cg["y1"]) / 2 + 0.25, cg["head"] - 0.5, cg["head"] + 0.1)
    bm_box(bm, hx1 - 1.2, hx1, cg["y0"] + 0.3, cg["y1"] - 0.3, cg["head"] - 1.4, cg["head"] - 0.5)
    for (x, y) in ((cg["x0"] + 0.8, cg["y0"] + 1.0), (cg["x0"] + 0.8, cg["y1"] - 1.0), (cg["x1"] - 0.7, cg["y0"] + 1.0), (cg["x1"] - 0.7, cg["y1"] - 1.0)):
        bm_box(bm, x - 0.025, x + 0.025, y - 0.025, y + 0.025, cg["h"] + 0.15, cg["head"] - 1.4)
        bm_box(bm, x - 0.025, x + 0.025, y - 0.025, y + 0.025, -40.0, -0.25)
    B.add("lift_headframe", bm, M["steel_dark"], "prop")
    warn_lights.append((hx1, (cg["y0"] + cg["y1"]) / 2, cg["head"] + 0.25))
    solid("dockhouse", (dh["x0"], dh["x1"], dh["y0"], dh["y1"], -6.0, dh["h"]), M["wall"], catch=True)
    bm = bmesh.new()
    bm_box(bm, -9.6, -5.4, dh["y0"] - 0.08, dh["y0"], 0.0, 2.6)
    for k in range(10):
        bm_box(bm, -9.6, -5.4, dh["y0"] - 0.11, dh["y0"] - 0.08, 0.2 + k * 0.25, 0.23 + k * 0.25)
    B.add("dock_shutter", bm, M["steel"], "wall")
    bm = bmesh.new()
    bm_box(bm, -11.0, -9.3, 7.8, 9.4, dh["h"], dh["h"] + 0.9)
    bm_box(bm, -4.5, -2.6, 8.4, 9.9, dh["h"], dh["h"] + 0.7)
    bm_cyl_axis(bm, (-6.0, 10.3, dh["h"] + 0.35), "x", 0.3, 11.5)
    B.add("dockhouse_roof", bm, M["steel_dark"], "pipe")

    f1 = T["flight1"]
    bm = bmesh.new()
    steps(bm, f1, "x", H["dock"], H["deck"], f1["y0"], f1["y1"])
    B.add("flight1_steps", bm, M["grate"], "stair", catch=True)
    floors.append(B.objs["flight1_steps"])
    bm = bmesh.new()
    for y in (f1["y0"] - 0.08, f1["y1"]):
        bm_obox(bm, (f1["x0"] - 0.3, y + 0.04), (f1["x1"], y + 0.04), 0.08, H["dock"] - 0.3, H["dock"] + 0.25, H["deck"] - 0.3, H["deck"] + 0.25)
    B.add("flight1_stringers", bm, M["steel"], "stair")

    dk, pl, nk = T["deck"], T["pools"], T["nook"]
    bm = bmesh.new()
    bm_box(bm, dk["x0"], dk["x1"], dk["y0"], dk["y1"], H["deck"] - 0.6, H["deck"])
    B.add("deck_floor", bm, M["concrete"], "floor", catch=True)
    floors.append(B.objs["deck_floor"])
    bm = bmesh.new()
    for cy in pl["ys"]:
        for cx in pl["xs"]:
            bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=pl["r"] + 0.22, radius2=pl["r"] + 0.22, depth=0.16,
                                  matrix=Matrix.Translation((cx, cy, H["deck"] + 0.08)))
    B.add("pool_rims", bm, M["steel"], "prop")
    bm = bmesh.new()
    for cy in pl["ys"]:
        for cx in pl["xs"]:
            bmesh.ops.create_circle(bm, cap_ends=True, segments=48, radius=pl["r"], matrix=Matrix.Translation((cx, cy, H["deck"] + 0.17)))
    B.add("pools", bm, M["pool"], "pool", glow=True, water=True)
    bm = bmesh.new()
    for (cx, cy, rx, ry) in DECK_PUDDLES:
        bmesh.ops.create_circle(bm, cap_ends=True, segments=24, radius=1.0,
                                matrix=Matrix.Translation((cx, cy, H["deck"] + 0.004)) @ Matrix.Diagonal((rx, ry, 1, 1)))
    B.add("deck_puddles", bm, M["puddle"], "floor", water=True)
    bm = bmesh.new()
    bm_box(bm, dk["x0"], dk["x1"], dk["y0"], dk["y0"] + 0.2, H["deck"], H["deck"] + 0.05)
    B.add("deck_kerb", bm, M["hazard"], "prop")
    bm = bmesh.new()
    bm_box(bm, dk["x1"], 21.2, -1.0, nk["y0"], -6.0, 6.2)
    bm_box(bm, nk["x1"], 21.2, nk["y0"], nk["y1"], -6.0, 6.2)
    bm_box(bm, dk["x1"], 21.2, nk["y1"], 13.0, -6.0, 6.2)
    bm_box(bm, dk["x1"], nk["x1"], nk["y0"], nk["y1"], 4.6, 6.2)
    B.add("right_block", bm, M["wall"], "wall", catch=True)
    walls.append(B.objs["right_block"])
    slab("nook_floor", (dk["x1"], nk["x1"], nk["y0"], nk["y1"]), H["deck"], 0.6, M["concrete"])
    bm = bmesh.new()
    bm_cyl(bm, 18.0, 2.4, 2.0, 6.2, 11.0, 40)
    bm_cyl(bm, 18.0, 2.4, 1.6, 11.0, 11.6, 40)
    bm_cyl(bm, 18.4, 8.6, 1.7, 6.2, 10.0, 40)
    bm_cyl(bm, 18.4, 8.6, 1.3, 10.0, 10.4, 40)
    for k, z in enumerate((6.6, 7.3, 8.0)):
        bm_cyl_axis(bm, (16.2, 6.2, z), "y", 0.28, 12.0)
    B.add("right_tanks", bm, M["pipe"], "pipe")

    tr = T["trench"]
    solid("trench_floor", (tr["x0"], tr["x1"], tr["y0"], tr["y1"], tr["floor"] - 1.0, tr["floor"]), M["wall_dark"])
    solid("trench_front", (tr["x0"], dk["x0"], tr["y0"] - 0.6, tr["y0"], tr["floor"], dh["h"]), M["wall"])
    solid("trench_frontwall", (dk["x0"], dk["x1"], tr["y0"] - 0.6, tr["y0"], tr["floor"], H["deck"] - 0.6), M["wall"])
    solid("trench_back", (tr["x0"], tr["x1"], tr["y1"], tr["y1"] + 0.6, tr["floor"], H["gallery"] - 0.25), M["wall"])
    bm = bmesh.new()
    for (y, z, r) in ((11.45, -2.0, 0.4), (12.1, -1.0, 0.35), (12.9, -2.6, 0.45), (11.4, 0.6, 0.22), (13.1, 1.4, 0.25)):
        bm_cyl_axis(bm, ((tr["x0"] + tr["x1"]) / 2, y, z), "x", r, tr["x1"] - tr["x0"])
    B.add("trench_pipes", bm, M["pipe_rust"], "pipe")

    rp = T["ramp"]
    bm = bmesh.new()
    a = [bm.verts.new(p) for p in ((rp["x0"], rp["y0"], H["deck"]), (rp["x1"], rp["y0"], H["deck"]), (rp["x1"], rp["y1"], H["gallery"]),
                                   (rp["x0"], rp["y1"], H["gallery"]))]
    b = [bm.verts.new((v.co.x, v.co.y, v.co.z - 0.25)) for v in a]
    bm.faces.new(a)
    bm.faces.new(list(reversed(b)))
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new([a[j], a[i], b[i], b[j]])
    B.add("ramp", bm, M["grate"], "stair", catch=True)
    floors.append(B.objs["ramp"])

    g = T["gallery"]
    slab("gallery_floor", (g["x0"], g["x1"], g["y0"], g["y1"]), H["gallery"], 0.25, M["grate"])
    bm = bmesh.new()
    bm_cyl_axis(bm, ((g["x0"] + 0.0 + g["x1"]) / 2 + 1.8, 16.25, 4.35), "x", 0.22, g["x1"] - g["x0"] - 3.6)
    bm_cyl_axis(bm, ((g["x0"] + g["x1"]) / 2 + 1.8, 16.3, 5.0), "x", 0.3, g["x1"] - g["x0"] - 3.6)
    for x in (1.6, 4.6, 10.4, 13.6):
        bm_box(bm, x - 0.04, x + 0.04, 15.85, 16.05, 4.35, 4.95)
        bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.22, radius2=0.22, depth=0.04,
                              matrix=Matrix.Translation((x, 15.84, 4.95)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
    B.add("gallery_pipes", bm, M["pipe_rust"], "pipe")

    bd, cd, cl = T["band"], T["cond"], T["columns"]
    solid("cond_terrace", (cd["x0"], cd["x1"], bd["y0"], cd["y1"], H["gallery"] - 0.25, H["cond"] - 0.3), M["wall"], catch=True)
    slab("band_floor", (cd["x0"], cd["x1"], bd["y0"], bd["y1"]), H["cond"], 0.3, M["steel_floor"])
    slab("cond_floor", (cd["x0"], cd["x1"], cd["y0"], cd["y1"]), H["cond"], 0.3, M["grate"])
    solid("cond_wall", (cd["x0"] - 4.0, T["core"]["x0"], cd["y1"], cd["y1"] + 14.0, H["cond"], H["cond"] + T["cond_wall_h"]), M["wall"], catch=True)
    bm = bmesh.new()
    bm_cyl_axis(bm, ((cd["x0"] + cd["x1"]) / 2, cd["y1"] - 0.35, H["cond"] + 2.8), "x", 0.32, cd["x1"] - cd["x0"])
    bm_cyl_axis(bm, ((cd["x0"] + cd["x1"]) / 2, cd["y1"] - 0.3, H["cond"] + 3.6), "x", 0.22, cd["x1"] - cd["x0"])
    for x in (2.4, 7.3, 14.6):
        bm_cyl(bm, x, cd["y1"] - 0.4, 0.3, H["cond"] + 0.4, H["cond"] + T["cond_wall_h"], 20)
    B.add("cond_wall_pipes", bm, M["pipe"], "pipe")
    bm = bmesh.new()
    for x in cl["xs"]:
        bm_cyl(bm, x, cl["y"], cl["r"], H["cond"], H["cond"] + cl["h"], 48)
        bm_cyl(bm, x, cl["y"], cl["r"] + 0.12, H["cond"], H["cond"] + 0.45, 48)
        for zz in (2.2, 4.4, 6.2):
            bm_cyl(bm, x, cl["y"], cl["r"] + 0.06, H["cond"] + zz, H["cond"] + zz + 0.14, 48)
        bm_cyl(bm, x, cl["y"], cl["r"], H["cond"] + cl["h"], H["cond"] + cl["h"] + 0.35, 48, r1=cl["r"] * 0.55)
        zp = H["cond"] + cl["h"] + 0.9
        bm_tube(bm, [(x, cl["y"], H["cond"] + cl["h"] + 0.2), (x, cl["y"], zp - 0.3), (x, cl["y"] + 0.9, zp), (x, cd["y1"] + 0.5, zp)], 0.3, 16)
    B.add("columns", bm, M["column"], "column")
    bm = bmesh.new()
    bm_cyl_axis(bm, ((bd["landing_x1"] + cd["x1"]) / 2, bd["y0"] + 0.5, H["cond"] + 0.3), "x", 0.25, cd["x1"] - bd["landing_x1"])
    B.add("band_pipes", bm, M["pipe_rust"], "pipe")

    e = T["elbow"]
    yc, ra = (e["yf"] + e["yb"]) / 2, (e["yb"] - e["yf"]) / 2
    path = [(e["x"], e["yf"], e["z_bottom"]), (e["x"], e["yf"], e["zc"] - 2.0)]
    for k in range(0, 37):
        a = math.pi - math.pi * k / 36
        path.append((e["x"], yc + ra * math.cos(a), e["zc"] + ra * math.sin(a)))
    path += [(e["x"], e["yb"], e["zc"] - 1.0), (e["x"], e["yb"], H["gallery"] - 1.0)]
    bm = bmesh.new()
    bm_tube(bm, path, e["r"], 48)
    B.add("elbow", bm, M["pipe"], "pipe", occ=True)
    bm = bmesh.new()
    for (y, z) in ((e["yf"], H["deck"] - 0.2), (e["yf"], e["zc"] - 0.4), (e["yb"], H["cond"] + 0.25)):
        bm_cyl(bm, e["x"], y, e["r"] + 0.16, z - 0.18, z + 0.18, 48)
    B.add("elbow_flanges", bm, M["steel_dark"], "pipe")

    f2, ld, al = T["flight2"], T["landing"], T["alcove"]
    bm = bmesh.new()
    steps(bm, f2, "x", H["gallery"], H["cond"], f2["y0"], f2["y1"])
    B.add("flight2_steps", bm, M["grate"], "stair", catch=True)
    floors.append(B.objs["flight2_steps"])
    bm = bmesh.new()
    bm_obox(bm, (f2["x0"] - 0.3, f2["y0"] + 0.04), (f2["x1"], f2["y0"] + 0.04), 0.08, H["gallery"] - 0.3, H["gallery"] + 0.25, H["cond"] - 0.3, H["cond"] + 0.25)
    B.add("flight2_stringer", bm, M["steel"], "stair")
    solid("flight2_block", (f2["x0"], cd["x0"], f2["y1"], cd["y1"], H["gallery"] - 0.25, H["cond"] + 1.0), M["wall"], catch=True)
    slab("landing_floor", (ld["x0"], ld["x1"], ld["y0"], ld["y1"]), H["gallery"], 0.4, M["steel_floor"])
    solid("landing_under", (ld["x0"], ld["x1"], ld["y0"], al["y1"], -9.0, H["gallery"] - 0.4), M["wall"])
    slab("alcove_floor", (al["x0"], al["x1"], al["y0"], al["y1"]), H["gallery"], 0.4, M["tile"])
    zt = H["gallery"] + al["wall_h"]
    solid("alcove_back", (al["x0"] - 0.4, al["x1"], al["y1"], al["y1"] + 0.6, H["gallery"], zt), M["tile"], catch=True)
    solid("alcove_left", (al["x0"] - 0.4, al["x0"], al["y0"], al["y1"], H["gallery"], zt), M["tile"], catch=True)
    solid("alcove_mass", (al["x0"] - 0.4, cd["x0"], al["y1"] + 0.6, cd["y1"] + 14.0, H["gallery"], H["cond"] + 2.6), M["wall"])
    bm = bmesh.new()
    bm_box(bm, al["x0"], al["x1"], al["y1"] - 1.1, al["y1"], zt - 1.6, zt - 1.45)
    bm_box(bm, al["x0"], al["x0"] + al["bench"]["d"], al["bench"]["y0"], al["bench"]["y1"], H["gallery"] + 0.42, H["gallery"] + 0.5)
    for y in (al["bench"]["y0"] + 0.2, al["bench"]["y1"] - 0.2):
        bm_box(bm, al["x0"] + 0.05, al["x0"] + 0.45, y - 0.05, y + 0.05, H["gallery"], H["gallery"] + 0.42)
    B.add("alcove_fittings", bm, M["steel"], "prop")
    bm = bmesh.new()
    lk = al["lockers"]
    n = 6
    for k in range(n):
        y0 = lk["y0"] + (lk["y1"] - lk["y0"]) * k / n
        bm_box(bm, al["x1"] - lk["d"], al["x1"], y0 + 0.02, y0 + (lk["y1"] - lk["y0"]) / n - 0.02, H["gallery"], H["gallery"] + 1.9)
    B.add("lockers", bm, M["locker"], "prop")
    bm = bmesh.new()
    bm_box(bm, al["aid_x"] - 0.55, al["aid_x"] + 0.55, al["y1"] - 0.25, al["y1"], H["gallery"] + 1.0, H["gallery"] + 1.9)
    B.add("first_aid", bm, M["aid"], "prop")
    bm = bmesh.new()
    bm_box(bm, al["x0"] + 0.4, al["x1"] - 0.6, al["y1"] - 0.6, al["y1"] - 0.45, zt - 1.68, zt - 1.6)
    B.add("alcove_strip", bm, M["warm_lamp"], "light")
    solid("alcove_lintel", (al["x0"] - 0.4, al["x1"], al["y0"], al["y0"] + 0.45, H["cond"] + 1.0, H["cond"] + 1.8), M["steel_dark"])

    s3, co, dr = T["stair3"], T["core"], T["door"]
    bm = bmesh.new()
    steps(bm, s3, "x", H["cond"], H["core"], s3["y0"], s3["y1"])
    B.add("stair3_steps", bm, M["grate"], "stair", catch=True)
    floors.append(B.objs["stair3_steps"])
    solid("stair3_side", (cd["x1"], co["x0"], cd["y0"], s3["y0"], H["gallery"] - 0.25, H["cond"] - 0.3), M["wall"])
    solid("stair3_back", (cd["x1"], co["x0"], s3["y1"], cd["y1"] + 14.0, H["cond"], H["core"] + 3.0), M["wall"])
    slab("core_floor", (co["x0"], co["x1"], co["y0"], co["y1"] + 1.5), H["core"], 0.6, M["steel_floor"])
    solid("core_pier", (co["x0"], co["x1"] + 12.0, co["y0"] + 0.6, co["y1"] + 4.0, -30.0, H["core"] - 0.6), M["wall"])
    solid("core_pier_right", (co["x1"], co["x1"] + 12.0, co["y0"] - 2.0, co["y1"] + 4.0, -30.0, H["core"] + 1.2), M["wall"])
    bm = bmesh.new()
    bm_box(bm, co["x0"], co["x1"], co["y0"], co["y0"] + 0.22, H["core"], H["core"] + 0.05)
    B.add("core_kerb", bm, M["hazard"], "prop")
    dx, dy, dz = door_center()
    bm = bmesh.new()
    bm_ring_y(bm, dx, dz, dy, dy + 1.0, dr["r"] - 0.05, dr["frame"], 96)
    B.add("door_frame", bm, M["door_frame"], "door", catch=True)
    bm = bmesh.new()
    bm_cyl_axis(bm, (dx, dy + 0.4, dz), "y", dr["r"] - 0.05, 0.5, 96)
    for k in range(12):
        a = 2 * math.pi * k / 12 + math.pi / 12
        rr = dr["r"] - 0.4
        bm_box(bm, dx + math.cos(a) * rr - 0.2, dx + math.cos(a) * rr + 0.2, dy + 0.05, dy + 0.2,
               dz + math.sin(a) * rr - 0.2, dz + math.sin(a) * rr + 0.2)
    bm_cyl_axis(bm, (dx, dy + 0.1, dz), "y", dr["port"] + 0.3, 0.2, 48)
    B.add("door_leaf", bm, M["door"], "door")
    bm = bmesh.new()
    bm_cyl_axis(bm, (dx, dy + 0.02, dz), "y", dr["port"], 0.06, 48)
    B.add("door_port", bm, M["port"], "door", glow=True)
    bm = bmesh.new()
    lx = T["lever"]["x"]
    bm_box(bm, lx - 0.3, lx + 0.3, co["y1"] - 0.05, co["y1"] + 0.6, H["core"], H["core"] + 1.3)
    bm_obox(bm, (lx, co["y1"] + 0.1), (lx, co["y1"] - 0.2), 0.08, H["core"] + 1.2, H["core"] + 1.3, H["core"] + 2.15, H["core"] + 2.25)
    bm_box(bm, lx - 0.09, lx + 0.09, co["y1"] - 0.29, co["y1"] - 0.11, H["core"] + 2.15, H["core"] + 2.4)
    B.add("lever_box", bm, M["steel"], "prop")
    warn_lights.append((lx + 0.22, co["y1"] - 0.08, H["core"] + 1.36))
    dm = T["drum"]
    cy = co["y1"] + dm["r"] + 0.4
    bm = bmesh.new()
    bm_cyl(bm, dx, cy, dm["r"], -60.0, dm["z1"], 128)
    for zz in (H["core"] + 9.0, H["core"] + 17.0, H["core"] + 25.0):
        bm_cyl(bm, dx, cy, dm["r"] + 0.25, zz, zz + 0.5, 128)
    B.add("drum", bm, M["wall"], "wall", catch=True)
    bm = bmesh.new()
    for k, adeg in enumerate((-55, -42, -30, 28, 40, 52)):
        a = math.radians(-90 + adeg)
        px, py = dx + (dm["r"] + 0.6) * math.cos(a), cy + (dm["r"] + 0.6) * math.sin(a)
        bm_cyl(bm, px, py, 0.45 if k % 2 else 0.32, H["core"] - 2.0, dm["z1"], 20)
    B.add("drum_pipes", bm, M["pipe"], "pipe")
    bm = bmesh.new()
    a = math.radians(-90 + 34)
    bx, by = dx + (dm["r"] + 0.4) * math.cos(a), cy + (dm["r"] + 0.4) * math.sin(a)
    for k in range(4):
        bm_box(bm, bx - 2.4 + k * 1.25, bx - 1.45 + k * 1.25, by - 0.3, by + 0.2, 30.0, 30.7)
    B.add("key_bank", bm, M["cold_lamp"], "light")
    bm = bmesh.new()
    bm_box(bm, bx - 2.7, bx + 2.7, by - 0.2, by + 0.6, 29.6, 31.0)
    B.add("key_bank_frame", bm, M["steel_dark"], "prop")

    bm = bmesh.new()
    for k, (yb, mount) in (("sign_1", (dk["y1"] - 0.05, "posts")), ("sign_2", (g["y1"], "wall")), ("sign_3", (s3["y1"], "wall"))):
        (sx, sy), _ = POINTS[k]
        zf = {"sign_1": H["deck"], "sign_2": H["gallery"], "sign_3": H["core"]}[k]
        if k == "sign_3":
            bm_box(bm, sx - 0.8, sx + 0.8, yb - 0.1, yb - 0.04, zf + 0.9, zf + 2.7)
            continue
        bm_box(bm, sx - 0.5, sx + 0.5, yb - 0.1, yb - 0.04, zf + 1.0, zf + 1.75)
        if mount == "posts":
            for px in (sx - 0.42, sx + 0.42):
                bm_box(bm, px - 0.03, px + 0.03, yb - 0.04, yb + 0.02, zf, zf + 1.75)
    B.add("notices", bm, M["notice"], "prop")

    bm = bmesh.new()
    top, bot = -0.6, T["city"]["z"]
    outline_top = [(-11.7, 6.0), (0.0, 6.0), (15.0, 3.0), (21.2, 0.0), (44.0, 0.0), (44.0, 70.0), (-12.6, 70.0)]
    a = [bm.verts.new((x, y, top)) for x, y in outline_top]
    sc = 1.0
    b = [bm.verts.new((x + (x - 15.0) * 0.25 * sc, y - (8.0 if y < 10 else -8.0), bot)) for x, y in outline_top]
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    n = len(a)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], a[j], b[j], b[i]])
    B.add("reactor_base", bm, M["wall_dark"], "wall")
    bm = bmesh.new()
    for x in (-10.4, -6.6):
        bm_obox(bm, (x, 1.3), (x, 6.0), 0.35, -0.6, -0.1, -5.0, -0.4)
    for x in (2.0, 6.0, 10.0, 14.0):
        bm_obox(bm, (x, 0.3), (x, 3.0), 0.35, H["deck"] - 0.6, H["deck"] - 0.2, -3.0, H["deck"] - 0.6)
    B.add("brackets", bm, M["steel_dark"], "wall")
    bm = bmesh.new()
    for x, r in ((-2.0, 0.7), (-0.6, 0.45), (16.5, 0.8), (18.6, 0.55)):
        bm_cyl(bm, x, 5.3 if x < 0 else 2.3, r, -50.0, -0.6, 28)
    B.add("base_pipes", bm, M["pipe_rust"], "pipe")

    return floors, walls


def build_railings(B, warn_lights):
    H = T["h"]
    d, f1, dk, rp, g, ld, f2, bd, cd, s3, co, al = (T[k] for k in ("dock", "flight1", "deck", "ramp", "gallery", "landing", "flight2",
                                                                  "band", "cond", "stair3", "core", "alcove"))
    runs = []
    z = H["dock"]
    runs.append(("rail_dock_front", [(d["x0"], d["y0"] + 0.1), (d["x1"], d["y0"] + 0.1), (d["x1"], f1["y0"])], [z, z, z]))
    runs.append(("rail_dock_left_a", [(d["x0"] + 0.1, d["y0"] + 0.1), (d["x0"] + 0.1, T["cage"]["y0"])], [z, z]))
    runs.append(("rail_dock_left_b", [(d["x0"] + 0.1, T["cage"]["y1"]), (d["x0"] + 0.1, d["y1"])], [z, z]))
    runs.append(("rail_dock_right", [(d["x1"], f1["y1"]), (d["x1"], d["y1"])], [z, z]))
    t1 = stair_td(f1)
    runs.append(("rail_flight1_front", [(f1["x0"] - 0.3, f1["y0"] + 0.05), (f1["x1"] - t1 / 2, f1["y0"] + 0.05)], [H["dock"], H["deck"]]))
    runs.append(("rail_flight1_back", [(f1["x0"] - 0.3, f1["y1"] - 0.05), (f1["x1"] - t1 / 2, f1["y1"] - 0.05)], [H["dock"], H["deck"]]))
    z = H["deck"]
    runs.append(("rail_deck_front", [(dk["x0"] + 0.1, f1["y0"]), (dk["x0"] + 0.1, dk["y0"] + 0.1), (dk["x1"] - 0.1, dk["y0"] + 0.1)], [z, z, z]))
    runs.append(("rail_deck_left", [(dk["x0"] + 0.1, f1["y1"]), (dk["x0"] + 0.1, dk["y1"] - 0.1)], [z, z]))
    runs.append(("rail_deck_back", [(dk["x0"] + 0.1, dk["y1"] - 0.1), (rp["x0"] - 0.05, dk["y1"] - 0.1)], [z, z]))
    runs.append(("rail_ramp_left", [(rp["x0"] + 0.05, dk["y1"]), (rp["x0"] + 0.05, rp["y1"])],
                 [H["deck"] + (H["gallery"] - H["deck"]) * (dk["y1"] - rp["y0"]) / (rp["y1"] - rp["y0"]), H["gallery"]]))
    z = H["gallery"]
    runs.append(("rail_gallery_front", [(ld["x0"] + 0.1, g["y0"] + 0.1), (rp["x0"], g["y0"] + 0.1)], [z, z]))
    runs.append(("rail_gallery_right", [(g["x1"] - 0.1, rp["y1"]), (g["x1"] - 0.1, g["y1"])], [z, z]))
    runs.append(("rail_landing_left", [(ld["x0"] + 0.1, g["y0"] + 0.1), (ld["x0"] + 0.1, ld["y1"])], [z, z]))
    t2 = stair_td(f2)
    runs.append(("rail_flight2_front", [(f2["x0"] - 0.2, f2["y0"] + 0.1), (f2["x1"] - t2 / 2, f2["y0"] + 0.1)], [H["gallery"], H["cond"]]))
    z = H["cond"]
    runs.append(("rail_band_landing", [(f2["x1"], bd["y0"] + 0.1), (bd["landing_x1"], bd["y0"] + 0.1), (bd["landing_x1"], bd["y1"])], [z, z, z]))
    runs.append(("rail_cond_front", [(bd["landing_x1"], cd["y0"] + 0.05), (cd["x1"], cd["y0"] + 0.05), (cd["x1"], s3["y0"])], [z, z, z]))
    t3 = stair_td(s3)
    runs.append(("rail_stair3_front", [(s3["x0"] - 0.2, s3["y0"] + 0.05), (s3["x1"] - t3 / 2, s3["y0"] + 0.05)], [H["cond"], H["core"]]))
    z = H["core"]
    runs.append(("rail_core_left", [(co["x0"] + 0.1, s3["y0"]), (co["x0"] + 0.1, co["y0"] + 0.1)], [z, z]))
    runs.append(("rail_core_front", [(co["x0"] + 0.1, co["y0"] + 0.1), (co["x1"] - 0.1, co["y0"] + 0.1), (co["x1"] - 0.1, co["y1"])], [z, z, z]))
    for name, pts, zs in runs:
        bm = bmesh.new()
        railing(bm, pts, zs, lights=warn_lights, light_every=3.6)
        B.add(name, bm, MATS["rail_m"], "railing")
    return runs


def build_lights_and_masts(B, scene, warn_lights):
    H = T["h"]
    lamp_objs = []
    bm_fix, bm_arm = bmesh.new(), bmesh.new()
    for name, kind, pos, aim, hexcol, inten, rad, arm in LAMPS:
        if kind == "flood":
            ld = bpy.data.lights.new(name, "SPOT")
            ld.color = AMBER
            ld.energy = 900.0 * inten
            ld.spot_size = math.radians(105)
            ld.spot_blend = 0.6
            ld.shadow_soft_size = 0.35
            lo = bpy.data.objects.new(name, ld)
            lo.location = pos
            lo.rotation_euler = (Vector(aim) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
            px, py, pz = pos
            wx, wy = (0.25, 0.45) if arm[0] else (0.45, 0.25)
            bm_box(bm_fix, px - wx, px + wx, py - wy, py + wy, pz + 0.05, pz + 0.4)
            bm_obox(bm_arm, (px, py), (px + arm[0] * 0.7, py + arm[1] * 0.7), 0.1, pz + 0.12, pz + 0.26, pz + 0.12, pz + 0.26)
        else:
            ld = bpy.data.lights.new(name, "POINT")
            ld.color = GLINT if kind == "glow" else WARM
            ld.energy = (500.0 if kind == "glow" else 260.0) * inten
            ld.shadow_soft_size = 0.6
            lo = bpy.data.objects.new(name, ld)
            lo.location = pos
        lo["lamp_color"], lo["lamp_intensity"], lo["lamp_radius"] = hexcol, inten, rad
        scene.collection.objects.link(lo)
        lamp_objs.append(lo)
    for (x, y, z) in ((3.0, -0.05, H["deck"] - 0.75), (8.0, -0.05, H["deck"] - 0.75), (12.5, -0.05, H["deck"] - 0.75),
                      (-8.5, 0.95, H["dock"] - 0.75), (-5.5, 0.95, H["dock"] - 0.75),
                      (23.0, T["core"]["y0"] - 0.05, H["core"] - 0.75), (27.5, T["core"]["y0"] - 0.05, H["core"] - 0.75)):
        bm_box(bm_fix, x - 0.7, x + 0.7, y - 0.08, y, z - 0.08, z)
    B.add("floodlights", bm_fix, MATS["amber_lamp"], "light")
    B.add("flood_brackets", bm_arm, MATS["steel_dark"], "prop")
    k = 0
    for cy in T["pools"]["ys"]:
        for cx in T["pools"]["xs"]:
            k += 1
            ld = bpy.data.lights.new(f"lamp_pool_{k}", "POINT")
            ld.color = GLINT
            ld.energy = 140.0
            ld.shadow_soft_size = 1.0
            lo = bpy.data.objects.new(f"lamp_pool_{k}", ld)
            lo.location = (cx, cy, H["deck"] + 0.6)
            lo["lamp_color"], lo["lamp_intensity"], lo["lamp_radius"] = POOL_LAMP
            scene.collection.objects.link(lo)
            lamp_objs.append(lo)
    bm = bmesh.new()
    for (x, y, z) in warn_lights:
        bm_box(bm, x - 0.06, x + 0.06, y - 0.06, y + 0.06, z - 0.06, z + 0.08)
    B.add("warning_lights", bm, MATS["red_lamp"], "light")
    return lamp_objs


def build_city(coll):
    c = T["city"]
    rng = np.random.default_rng(c["seed"])
    ground = fog_mat("city_ground", (0.012, 0.012, 0.012))
    roofs = fog_mat("city_roofs", (0.024, 0.023, 0.023))
    warm = fog_mat("city_warm", None, emit=(1.0, 0.62, 0.3), strength=12.0, fog_len=800.0)
    cold = fog_mat("city_cold", None, emit=(0.75, 0.88, 1.0), strength=9.0, fog_len=800.0)
    neon_p = fog_mat("city_neon_pink", None, emit=(1.0, 0.18, 0.55), strength=18.0, fog_len=900.0)
    neon_c = fog_mat("city_neon_cyan", None, emit=(0.2, 0.85, 1.0), strength=18.0, fog_len=900.0)
    farglow = fog_mat("far_reactor_glow", None, emit=GLINT, strength=30.0, fog_strength=0.3, fog_len=2200.0)
    z0 = c["z"]
    objs = []

    def mesh_from(name, verts, faces, material, cls="city"):
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        me.materials.append(material)
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        ob["cls"] = cls
        objs.append(ob)
        return ob

    bm = bmesh.new()
    bm_box(bm, c["x0"], c["x1"], c["y0"], c["y1"], z0 - 1.0, z0)
    me = bpy.data.meshes.new("city_ground")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(ground)
    ob = bpy.data.objects.new("city_ground", me)
    coll.objects.link(ob)
    ob["cls"] = "city"
    objs.append(ob)

    V, F, LV, LF, CV, CF, NPV, NPF, NCV, NCF = [], [], [], [], [], [], [], [], [], []

    def box(x0, x1, y0, y1, za, zb, verts=V, faces=F):
        b = len(verts)
        verts += [(x0, y0, za), (x1, y0, za), (x1, y1, za), (x0, y1, za), (x0, y0, zb), (x1, y0, zb), (x1, y1, zb), (x0, y1, zb)]
        faces += [(b + 0, b + 3, b + 2, b + 1), (b + 4, b + 5, b + 6, b + 7), (b + 0, b + 1, b + 5, b + 4), (b + 1, b + 2, b + 6, b + 5),
                  (b + 2, b + 3, b + 7, b + 6), (b + 3, b + 0, b + 4, b + 7)]

    def cyl(cx, cy, r, za, zb, n=12, verts=V, faces=F):
        b = len(verts)
        for k in range(n):
            a = 2 * math.pi * k / n
            verts.append((cx + r * math.cos(a), cy + r * math.sin(a), za))
            verts.append((cx + r * math.cos(a), cy + r * math.sin(a), zb))
        for k in range(n):
            k2 = (k + 1) % n
            faces.append((b + 2 * k, b + 2 * k2, b + 2 * k2 + 1, b + 2 * k + 1))
        faces.append(tuple(b + 2 * k + 1 for k in range(n)))

    cell = c["cell"]
    xs = np.arange(c["x0"], c["x1"], cell)
    ys = np.arange(c["y0"], c["y1"], cell)
    for x in xs:
        for y in ys:
            if -40 < x < 70 and -30 < y < 95:
                continue
            r = rng.random()
            if (int((x - c["x0"]) / cell) % 7 == 0) or (int((y - c["y0"]) / cell) % 6 == 0):
                if rng.random() < 0.5:
                    LV_ = (x + rng.random() * cell, y + rng.random() * cell)
                    box(LV_[0] - 0.4, LV_[0] + 0.4, LV_[1] - 0.4, LV_[1] + 0.4, z0 + 0.5, z0 + 1.3, LV, LF)
                continue
            w, dpt = cell * (0.55 + 0.35 * rng.random()), cell * (0.55 + 0.35 * rng.random())
            ox, oy = x + (cell - w) * rng.random(), y + (cell - dpt) * rng.random()
            if r < 0.80:
                h = 3.0 + rng.gamma(2.0, 2.5)
                h = min(h, 18.0)
                box(ox, ox + w, oy, oy + dpt, z0, z0 + h)
                if rng.random() < 0.35:
                    box(ox, ox + w * 0.5, oy, oy + dpt, z0 + h, z0 + h + 2.5)
                for _ in range(rng.integers(2, 8)):
                    lx = ox + w * rng.random()
                    side = rng.random()
                    lz = z0 + 1.5 + (h - 2.0) * rng.random()
                    tgt = (LV, LF) if rng.random() < 0.72 else (CV, CF)
                    if side < 0.5:
                        box(lx - 0.45, lx + 0.45, oy - 0.15, oy - 0.05, lz - 0.3, lz + 0.3, *tgt)
                    else:
                        box(lx - 0.35, lx + 0.35, oy + dpt * rng.random() - 0.35, oy + dpt * rng.random() + 0.35, z0 + h + 0.05, z0 + h + 0.4, *tgt)
                if rng.random() < 0.025:
                    tgt = (NPV, NPF) if rng.random() < 0.55 else (NCV, NCF)
                    if rng.random() < 0.5:
                        box(ox + w * 0.2, ox + w * 0.8, oy - 0.3, oy - 0.1, z0 + h - 2.0, z0 + h - 1.2, *tgt)
                    else:
                        box(ox + w * 0.45, ox + w * 0.55, oy - 0.3, oy - 0.1, z0 + h * 0.3, z0 + h - 1.0, *tgt)
            elif r < 0.88:
                for _ in range(rng.integers(1, 3)):
                    rr = 3.0 + 4.0 * rng.random()
                    cyl(ox + w / 2 + rng.normal() * 2, oy + dpt / 2 + rng.normal() * 2, rr, z0, z0 + rr * (0.8 + 0.6 * rng.random()), 14)
            elif r < 0.93:
                rr = 1.0 + 1.6 * rng.random()
                hh = 25.0 + 40.0 * rng.random()
                cyl(ox + w / 2, oy + dpt / 2, rr, z0, z0 + hh, 10)
                box(ox + w / 2 - 0.25, ox + w / 2 + 0.25, oy + dpt / 2 - rr - 0.12, oy + dpt / 2 - rr, z0 + hh - 1.0, z0 + hh - 0.5, CV, CF)
            elif r < 0.955:
                mx, my = ox + w / 2, oy + dpt / 2
                hh = 30.0 + 18.0 * rng.random()
                box(mx - 0.8, mx + 0.8, my - 0.8, my + 0.8, z0, z0 + hh)
                a = rng.random() * math.pi
                L1, L2 = 22.0 + 10 * rng.random(), 8.0
                ex, ey = math.cos(a), math.sin(a)
                for (Lx, s) in ((L1, 1), (L2, -1)):
                    px, py = mx + ex * Lx * s, my + ey * Lx * s
                    box(min(mx, px) - 0.4, max(mx, px) + 0.4, min(my, py) - 0.4, max(my, py) + 0.4, z0 + hh - 1.0, z0 + hh)
            else:
                hh = 9.0 + 8.0 * rng.random()
                box(x, x + cell, oy + 3, oy + 4.2, z0 + hh, z0 + hh + 1.2)
                for px in (x + 1, x + cell - 1):
                    box(px - 0.3, px + 0.3, oy + 3.3, oy + 3.9, z0, z0 + hh)
    mesh_from("city_blocks", V, F, roofs)
    mesh_from("city_lights_warm", LV, LF, warm)
    mesh_from("city_lights_cold", CV, CF, cold)
    mesh_from("city_neon_pink", NPV, NPF, neon_p)
    mesh_from("city_neon_cyan", NCV, NCF, neon_c)
    return objs, farglow


def place_far_reactor(coll, cam_obj, scene, farglow):
    c = T["camera"]
    fwd, right, up = cam_basis(c["pitch"], c["yaw"])
    f = (PAINT_H / 2) / math.tan(math.radians(c["vfov"]) / 2)
    u, v = PAINT_W * 0.16, PAINT_H * 0.06
    dvec = fwd + right * ((u - PAINT_W / 2) / f) + up * (-(v - PAINT_H / 2) / f)
    C = np.array(cam_obj.location)
    t = (T["city"]["z"] - C[2]) / dvec[2]
    p = C + dvec * t * 1.15
    dome = bpy.data.materials.get("city_roofs")
    bm = bmesh.new()
    bm_cyl(bm, p[0], p[1], 70.0, T["city"]["z"], T["city"]["z"] + 22.0, 48)
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=16, radius=64.0, matrix=Matrix.Translation((p[0], p[1], T["city"]["z"] + 22.0)))
    me = bpy.data.meshes.new("far_reactor")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(dome)
    ob = bpy.data.objects.new("far_reactor", me)
    coll.objects.link(ob)
    ob["cls"] = "city"
    bm = bmesh.new()
    bm_cyl(bm, p[0], p[1], 72.0, T["city"]["z"] + 20.0, T["city"]["z"] + 23.0, 64)
    bm_cyl(bm, p[0], p[1], 14.0, T["city"]["z"] + 84.0, T["city"]["z"] + 88.0, 32)
    me = bpy.data.meshes.new("far_reactor_glow")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(farglow)
    ob2 = bpy.data.objects.new("far_reactor_glow", me)
    coll.objects.link(ob2)
    ob2["cls"] = "city"
    ld = bpy.data.lights.new("far_reactor_light", "POINT")
    ld.color = GLINT
    ld.energy = 3.0e5
    ld.shadow_soft_size = 30.0
    lo = bpy.data.objects.new("far_reactor_light", ld)
    lo.location = (p[0], p[1], T["city"]["z"] + 70.0)
    coll.objects.link(lo)
    return [ob, ob2], p


def build_walk(coll):
    verts, tris = [], []
    for name, outline, holes in walk_pieces():
        loops = [outline] + holes
        flat = [v for loop in loops for v in loop]
        base = len(verts)
        verts.extend(flat)
        for t in tessellate_polygon([[(v[0], v[1], 0.0) for v in loop] for loop in loops]):
            a, b, c = (Vector(flat[i]) for i in t)
            if (b - a).cross(c - a).z < 0:
                t = (t[0], t[2], t[1])
            tris.append(tuple(base + i for i in t))
    me = bpy.data.meshes.new("walk_main")
    me.from_pydata([tuple(v) for v in verts], [], tris)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("walk_main", me)
    coll.objects.link(ob)
    return ob


def walk_bvh(walk_obj):
    me = walk_obj.data
    return BVHTree.FromPolygons([walk_obj.matrix_world @ v.co for v in me.vertices], [p.vertices[:] for p in me.polygons])


def on_walk(bvh, x, y, z_hint=60.0):
    hit = bvh.ray_cast(Vector((x, y, z_hint)), Vector((0, 0, -1)))
    if hit[0] is None:
        raise ValueError(f"point ({x}, {y}) is not on the walkmesh")
    return hit[0].z


def build_occ(coll, rail_runs):
    H = T["h"]
    out = []

    def add(name, bm):
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        out.append(ob)
        return ob

    cl = T["columns"]
    for i, x in enumerate(cl["xs"]):
        bm = bmesh.new()
        bm_cyl(bm, x, cl["y"], cl["r"] + 0.05, H["cond"] - 0.05, H["cond"] + cl["h"] + 0.35, 32)
        add(f"occ_column_{i + 1}", bm)
    e = T["elbow"]
    yc, ra = (e["yf"] + e["yb"]) / 2, (e["yb"] - e["yf"]) / 2
    path = [(e["x"], e["yf"], H["deck"] - 1.0), (e["x"], e["yf"], e["zc"] - 2.0)]
    for k in range(0, 25):
        a = math.pi - math.pi * k / 24
        path.append((e["x"], yc + ra * math.cos(a), e["zc"] + ra * math.sin(a)))
    path += [(e["x"], e["yb"], H["cond"] - 0.5)]
    bm = bmesh.new()
    bm_tube(bm, path, e["r"] + 0.08, 24)
    add("occ_elbow", bm)
    for name, pts, zs in rail_runs:
        bm = bmesh.new()
        railing(bm, pts, zs, posts=1.2)
        add("occ_" + name, bm)
    dk, g, bd, cd, co, ld = T["deck"], T["gallery"], T["band"], T["cond"], T["core"], T["landing"]
    for name, box in (("occ_face_deck", (dk["x0"], dk["x1"], dk["y0"], dk["y0"] + 0.3, H["deck"] - 3.0, H["deck"] - 0.05)),
                      ("occ_face_gallery", (ld["x0"], g["x1"], g["y0"], g["y0"] + 0.3, H["gallery"] - 3.0, H["gallery"] - 0.05)),
                      ("occ_face_cond", (cd["x0"], cd["x1"], bd["y0"], bd["y0"] + 0.3, H["gallery"], H["cond"] - 0.05)),
                      ("occ_face_core", (co["x0"], co["x1"], co["y0"], co["y0"] + 0.3, H["core"] - 3.0, H["core"] - 0.05)),
                      ("occ_face_core_left", (co["x0"], co["x0"] + 0.3, co["y0"], T["stair3"]["y0"], H["core"] - 3.0, H["core"] - 0.05))):
        bm = bmesh.new()
        bm_box(bm, *box)
        add(name, bm)
    bm = bmesh.new()
    cg = T["cage"]
    bm_box(bm, cg["x0"] + 0.1, cg["x1"] - 0.1, cg["y0"], cg["y1"], 0.0, cg["h"] + 0.15)
    add("occ_cage", bm)
    bm = bmesh.new()
    bm_cyl_axis(bm, ((bd["landing_x1"] + cd["x1"]) / 2, bd["y0"] + 0.5, H["cond"] + 0.3), "x", 0.27, cd["x1"] - bd["landing_x1"])
    add("occ_band_pipe", bm)
    return out


def catch_copy(ob, coll):
    o = bpy.data.objects.new("catch_" + ob.name, ob.data)
    coll.objects.link(o)
    return o


if bpy:
    B2R = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))


def to_runtime(v, nd=4):
    return [round(v[0], nd), round(v[2], nd), round(-v[1], nd) + 0.0]


def yaw_from_blender(dx, dy):
    return round(math.atan2(dx, -dy), 4)


def camera_json(cam_obj, scene, near, far):
    cam = cam_obj.data
    assert cam.type == "PERSP" and abs(cam.shift_x) < 1e-6 and abs(cam.shift_y) < 1e-6
    r = scene.render
    w, h = PAINT_W, PAINT_H
    fit = cam.sensor_fit
    if fit == "AUTO":
        tan_half_w = (cam.sensor_width / 2) / cam.lens if w >= h else (cam.sensor_width / 2) / cam.lens * w / h
    elif fit == "HORIZONTAL":
        tan_half_w = (cam.sensor_width / 2) / cam.lens
    else:
        tan_half_w = (cam.sensor_height / 2) / cam.lens * w / h
    fov_y = math.degrees(2 * math.atan(tan_half_w * h / w))
    mw = cam_obj.matrix_world
    q = (B2R @ mw.to_3x3().normalized()).to_quaternion()
    return {"position": to_runtime(mw.translation), "quaternion": [round(q.x, 6), round(q.y, 6), round(q.z, 6), round(q.w, 6)],
            "fovY": round(fov_y, 5), "near": near, "far": far}


def lamp_json(lo):
    return {"p": to_runtime(lo.matrix_world.translation, 3), "color": lo["lamp_color"], "intensity": float(lo["lamp_intensity"]),
            "radius": float(lo["lamp_radius"])}


def render_setup(scene, samples, scale):
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for dv in prefs.devices:
            dv.use = True
        scene.cycles.device = "GPU"
    except Exception:
        scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.max_bounces = 6
    scene.render.resolution_x = int(PAINT_W * scale)
    scene.render.resolution_y = int(PAINT_H * scale)
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
    scene.render.film_transparent = False
    try:
        scene.view_settings.view_transform = "AgX"
        for look in ("AgX - Medium High Contrast", "Medium High Contrast", "AgX - Base Contrast", "None"):
            try:
                scene.view_settings.look = look
                break
            except TypeError:
                continue
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.0
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"


def render_still(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def _flat_pass(scene, scale):
    r, c, s, v = scene.render, scene.cycles, scene.render.image_settings, scene.view_settings
    saved = (r.resolution_x, r.resolution_y, c.samples, c.use_denoising, c.use_adaptive_sampling, c.filter_width, c.pixel_filter_type,
             s.file_format, s.color_mode, s.color_depth, v.view_transform, v.look, r.dither_intensity)
    r.resolution_x, r.resolution_y = int(PAINT_W * scale), int(PAINT_H * scale)
    c.samples, c.use_denoising, c.use_adaptive_sampling = 1, False, False
    c.filter_width, c.pixel_filter_type = 0.01, "BOX"
    v.view_transform = "Standard"
    v.look = "None"
    r.dither_intensity = 0.0

    def restore():
        (r.resolution_x, r.resolution_y, c.samples, c.use_denoising, c.use_adaptive_sampling, c.filter_width, c.pixel_filter_type,
         s.file_format, s.color_mode, s.color_depth, v.view_transform, v.look, r.dither_intensity) = saved

    return restore


def _depth_material():
    m = bpy.data.materials.get("_view_z") or bpy.data.materials.new("_view_z")
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    cd = nt.nodes.new("ShaderNodeCameraData")
    em = nt.nodes.new("ShaderNodeEmission")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(cd.outputs["View Z Depth"], em.inputs["Color"])
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def render_depth(scene, path_exr, show, scale):
    vl = scene.view_layers[0]
    changed = []
    for ob in scene.objects:
        want = ob in show
        if ob.type in ("MESH", "LIGHT") and ob.hide_render == want:
            changed.append((ob, ob.hide_render))
            ob.hide_render = not want
    vl.material_override = _depth_material()
    bg = scene.world.node_tree.nodes["Background"].inputs["Strength"]
    ws, bg.default_value = bg.default_value, 0.0
    restore = _flat_pass(scene, scale)
    s = scene.render.image_settings
    s.file_format, s.color_mode, s.color_depth = "OPEN_EXR", "RGB", "32"
    render_still(scene, path_exr)
    restore()
    bg.default_value = ws
    vl.material_override = None
    for ob, was in changed:
        ob.hide_render = was
    img = bpy.data.images.load(path_exr, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[::-1, :, 0].copy()


def render_ids(scene, path_png, scale):
    saved = {}
    cls_mats = {k: emission_mat(f"_id_{k}", tuple((c / 255.0) ** 2.2 for c in rgb)) for k, rgb in CLS.items()}
    for ob in scene.objects:
        if ob.type != "MESH" or ob.hide_render:
            continue
        saved[ob.name] = list(ob.data.materials)
        cls = ob.get("cls", "prop")
        ob.data.materials.clear()
        ob.data.materials.append(cls_mats.get(cls, cls_mats["prop"]))
    hidden_lights = [o for o in scene.objects if o.type == "LIGHT" and not o.hide_render]
    for o in hidden_lights:
        o.hide_render = True
    bg = scene.world.node_tree.nodes["Background"].inputs["Strength"]
    ws, bg.default_value = bg.default_value, 0.0
    restore = _flat_pass(scene, scale)
    render_still(scene, path_png)
    restore()
    bg.default_value = ws
    for o in hidden_lights:
        o.hide_render = False
    for name, mats in saved.items():
        me = scene.objects[name].data
        me.materials.clear()
        for m in mats:
            me.materials.append(m)


def visibility_samples(scene, cam_obj, walk, blockers, step=0.25):
    deps = bpy.context.evaluated_depsgraph_get()
    verts, polys = [], []
    for ob in blockers:
        me = ob.evaluated_get(deps).to_mesh()
        base = len(verts)
        mw = ob.matrix_world
        verts.extend(mw @ v.co for v in me.vertices)
        polys.extend([base + i for i in p.vertices] for p in me.polygons)
        ob.evaluated_get(deps).to_mesh_clear()
    bvh = BVHTree.FromPolygons(verts, polys)
    wb = walk_bvh(walk)
    cam = cam_obj.matrix_world.translation
    xs = [v.co.x for v in walk.data.vertices]
    ys = [v.co.y for v in walk.data.vertices]
    out = []
    x = math.floor(min(xs) / step) * step
    while x <= max(xs):
        y = math.floor(min(ys) / step) * step
        while y <= max(ys):
            hit = wb.ray_cast(Vector((x, y, 60.0)), Vector((0, 0, -1)))
            if hit[0] is not None:
                p = hit[0]
                res = []
                for dz in (0.3, 1.6):
                    q = p + Vector((0, 0, dz))
                    d = q - cam
                    L = d.length
                    h2 = bvh.ray_cast(cam, d / L, L - 0.06)
                    res.append(h2[0] is None)
                out.append((round(x, 3), round(y, 3), round(p.z, 3), res[0], res[1]))
            y += step
        x += step
    return out


def hidden_stretches(samples, step=0.25, whole=False):
    hid = {(round(s[0] / step), round(s[1] / step)): s for s in samples if not s[3] and (not whole or not s[4])}
    seen, comps = set(), []
    for k in hid:
        if k in seen:
            continue
        stack, comp = [k], []
        seen.add(k)
        while stack:
            a = stack.pop()
            comp.append(hid[a])
            for dxy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                b = (a[0] + dxy[0], a[1] + dxy[1])
                if b in hid and b not in seen and abs(hid[b][2] - hid[a][2]) < 0.6:
                    seen.add(b)
                    stack.append(b)
        xs = [c[0] for c in comp]
        ys = [c[1] for c in comp]
        comps.append({"n": len(comp), "x": [min(xs), max(xs)], "y": [min(ys), max(ys)], "z": round(comp[0][2], 2),
                      "dx": round(max(xs) - min(xs) + step, 2), "dy": round(max(ys) - min(ys) + step, 2)})
    comps.sort(key=lambda c: -c["n"])
    return comps


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    samples = int(args[args.index("--samples") + 1]) if "--samples" in args else 96
    scale = float(args[args.index("--scale") + 1]) if "--scale" in args else 1.0
    only = set(args[args.index("--only") + 1].split(",")) if "--only" in args else {"clay", "depth", "id", "occ"}
    no_render = "--no-render" in args
    clay_paint = "--clay-paint" in args or not os.path.exists(os.path.join(OUT, "paint.webp"))
    os.makedirs(RAW, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    coll = scene.collection
    B = Builder(coll)
    warn = []
    floors, walls = build_scene(B, warn)
    rail_runs = build_railings(B, warn)

    world = bpy.data.worlds.new("night")
    if bpy.app.version < (5, 0, 0):
        world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.010, 0.020, 0.030, 1)
    bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    key_data = bpy.data.lights.new("Key", "SUN")
    key_data.energy = 1.4
    key_data.color = COLD
    key_data.angle = math.radians(3.0)
    key = bpy.data.objects.new("Key", key_data)
    coll.objects.link(key)
    to_key = Vector((0.55, 0.45, 0.70)).normalized()
    key.rotation_euler = to_key.to_track_quat("Z", "Y").to_euler()

    lamp_objs = build_lights_and_masts(B, scene, warn)
    city_objs, farglow = build_city(coll)

    walk = build_walk(coll)
    walk.hide_render = True
    bvh = walk_bvh(walk)
    pts = [tuple(walk.matrix_world @ v.co) for v in walk.data.vertices]
    C = fit_camera(pts)
    c = T["camera"]
    cam_data = bpy.data.cameras.new("PaintCam")
    cam_data.sensor_fit = "AUTO"
    cam_data.sensor_width = 36.0
    cam_data.lens = (cam_data.sensor_width / 2) / (math.tan(math.radians(c["vfov"]) / 2) * PAINT_W / PAINT_H)
    cam_data.clip_start, cam_data.clip_end = c["near"], c["clip_end"]
    cam = bpy.data.objects.new("PaintCam", cam_data)
    coll.objects.link(cam)
    cam.location = Vector(C.tolist())
    fwd, _, _ = cam_basis(c["pitch"], c["yaw"])
    cam.rotation_euler = Vector(fwd.tolist()).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    render_setup(scene, samples, scale)
    bpy.context.view_layer.update()
    far_objs, far_pos = place_far_reactor(coll, cam, scene, farglow)

    occ = build_occ(coll, rail_runs)
    catch = [catch_copy(o, coll) for o in B.objs.values() if o.get("catch")]
    for o in occ + catch:
        o.hide_render = True

    bm = bmesh.new()
    bm.from_mesh(walk.data)
    bm.faces.ensure_lookup_table()
    islands, seen = 0, set()
    for f in bm.faces:
        if f.index in seen:
            continue
        islands += 1
        stack = [f]
        seen.add(f.index)
        while stack:
            g = stack.pop()
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index)
                        stack.append(h)
    nfaces = len(bm.faces)
    area = sum(f.calc_area() for f in bm.faces)
    bm.free()
    print(f"[reactor] walkmesh: {nfaces} triangles, {area:.1f} m2, {islands} connected piece(s)")
    assert islands == 1, "the walkmesh must be one connected piece"

    def pt(xy, face=(0, 1)):
        zz = on_walk(bvh, *xy)
        return {"p": to_runtime((xy[0], xy[1], zz)), "yaw": yaw_from_blender(*face)}

    points = {k: pt(xy, face) for k, (xy, face) in POINTS.items()}
    paths = {k: [pt(xy)["p"] for xy in v] for k, v in PATHS.items()}
    zones = [{"id": k, "p": pt(xy)["p"], "r": r} for k, (xy, r) in ZONES.items()]

    blockers = [o for o in B.objs.values() if not o.hide_render and o.get("cls") not in ("city", "pool", "railing", "light")]
    vis = visibility_samples(scene, cam, walk, blockers)
    comps = hidden_stretches(vis)
    nh = sum(1 for s in vis if not s[3])
    print(f"[reactor] floor samples {len(vis)}, hidden {nh} ({100.0 * nh / max(1, len(vis)):.1f}%)")
    for cpt in comps[:12]:
        print(f"[reactor]   hidden run: {cpt['n']} samples, x {cpt['x']} y {cpt['y']} z {cpt['z']} size {cpt['dx']} x {cpt['dy']} m")
    comps_whole = hidden_stretches(vis, whole=True)
    for cpt in comps_whole[:12]:
        print(f"[reactor]   hero fully hidden: {cpt['n']} samples, x {cpt['x']} y {cpt['y']} z {cpt['z']} size {cpt['dx']} x {cpt['dy']} m")

    camj = camera_json(cam, scene, c["near"], c["far"])
    if not no_render:
        if "clay" in only:
            render_still(scene, os.path.join(RAW, "guide_clay.png"))
        if "depth" in only:
            shown = [o for o in scene.objects if o.type == "MESH" and not o.hide_render]
            z = render_depth(scene, os.path.join(RAW, "guide_depth.exr"), shown, scale)
            np.save(os.path.join(RAW, "guide_depth.npy"), z.astype(np.float32))
        if "id" in only:
            render_ids(scene, os.path.join(RAW, "guide_id.png"), scale)
            with open(os.path.join(RAW, "guide_id.json"), "w") as f:
                json.dump({k: "#%02x%02x%02x" % v for k, v in CLS.items()}, f, indent=1)
        if "occ" in only:
            z = render_depth(scene, os.path.join(RAW, "occ_depth.exr"), occ, scale)
            np.save(os.path.join(RAW, "occ_depth.npy"), z.astype(np.float32))

    bpy.ops.object.select_all(action="DESELECT")
    export = [walk] + occ + catch + [cam]
    for o in export:
        assert o.name.startswith(("walk", "occ", "catch", "PaintCam")), o.name
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = walk
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "stage.glb"), export_format="GLB", use_selection=True, export_yup=True,
                              export_apply=True, export_materials="NONE", export_normals=True, export_texcoords=False,
                              export_cameras=True, export_lights=False)

    sj = os.path.join(OUT, "stage.json")
    old = {}
    if os.path.exists(sj):
        with open(sj) as f:
            old = json.load(f)
    kd = (key.matrix_world.to_3x3() @ Vector((0, 0, 1))).normalized()
    stage = {
        "id": STAGE_ID,
        "kind": "field",
        "paint": old.get("paint", {"file": "paint.webp", "half": "paint@half.webp", "size": [PAINT_W, PAINT_H]}),
        "geometry": "stage.glb",
        "camera": camj,
        "light": old.get("light", {"sunDir": to_runtime(kd, 5), "sunColor": "#cfe2ff", "sunIntensity": 1.5, "skyColor": "#3a5f78",
                                   "groundColor": "#2a2622", "ambientIntensity": 0.7, "shadowOpacity": 0.45, "shadowTint": "#060d16"}),
        "lamps": [lamp_json(o) for o in lamp_objs],
    }
    for k in ("masks", "overlays", "occlusion", "reflect", "vapour", "caustics", "step"):
        if k in old:
            stage[k] = old[k]
    stage.update({
        "points": points,
        "paths": paths,
        "zones": zones,
        "views": {"landscape": {"heroFrac": 0.24}, "portrait": {"heroFrac": 0.15}, "desktop": {"heroFrac": 0.16}, "ref": pt(VIEW_REF)["p"]},
    })
    with open(sj, "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")

    L = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(ROUTE[:-1], ROUTE[1:]))
    rep = {
        "camera_blender": {"location": [round(v, 4) for v in cam.location], "pitch_deg": c["pitch"], "yaw_deg": c["yaw"], "vfov_deg": c["vfov"],
                           "lens_mm": round(cam_data.lens, 4), "sensor_width_mm": cam_data.sensor_width},
        "camera_runtime": camj,
        "walk": {"triangles": nfaces, "area_m2": round(area, 1), "pieces": islands},
        "route_length_m": round(L, 1),
        "floor_samples": len(vis), "floor_hidden": nh, "hidden_runs": comps, "hero_hidden_runs": comps_whole,
        "vis_samples_runtime": [[s[0], s[2], -s[1], int(s[3]), int(s[4])] for s in vis],
        "far_reactor": [round(float(v), 1) for v in far_pos],
        "rails": [{"name": n, "pts": [list(map(float, q)) for q in pts], "zs": [float(z) for z in zs], "h": T["rail_h"]}
                  for n, pts, zs in rail_runs],
        "shapes": {"pools": [[cx, cy, T["h"]["deck"] + 0.17, T["pools"]["r"]] for cy in T["pools"]["ys"] for cx in T["pools"]["xs"]],
                   "port": [*door_center(), T["door"]["port"]],
                   "puddles_dock": DOCK_PUDDLES, "puddles_deck": DECK_PUDDLES},
    }
    with open(os.path.join(RAW, "blockout.json"), "w") as f:
        json.dump(rep, f)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(RAW, "reactor_blockout.blend"))

    clay = os.path.join(RAW, "guide_clay.png")
    if clay_paint and os.path.exists(clay):
        code = ("from PIL import Image;im=Image.open(%r).convert('RGB');im=im.resize((%d,%d),Image.LANCZOS) if im.size!=(%d,%d) else im;"
                "im.save(%r,'WEBP',quality=90,method=6);im.resize((%d,%d),Image.LANCZOS).save(%r,'WEBP',quality=88,method=6)"
                % (clay, PAINT_W, PAINT_H, PAINT_W, PAINT_H, os.path.join(OUT, "paint.webp"), PAINT_W // 2, PAINT_H // 2,
                   os.path.join(OUT, "paint@half.webp")))
        subprocess.run(["python3", "-c", code], check=True)
    print("[reactor] wrote", OUT)


if __name__ == "__main__":
    if bpy is None or "--plan" in sys.argv:
        plan_report()
    else:
        main()
