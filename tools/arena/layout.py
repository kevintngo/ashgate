#!/usr/bin/env python3
import math

import numpy as np

PAINT_W, PAINT_H = 3072, 2048
NEAR, FAR = 0.5, 400.0

HERO_H, HERO_W = 1.72, 0.75
FOE_H, FOE_W = 1.8, 0.9
BOSS_H, BOSS_W = 3.4, 2.4
MIN_FOE_GAP = 2.2
LAND_ASPECT = 2.16
HEADROOM = 0.08

HUD_REGIONS = {
    (390, 844): (12, 148, 378, 472),
    (430, 932): (12, 148, 418, 523),
    (375, 667): (12, 148, 363, 369),
    (1440, 900): (43, 142, 1397, 760),
    (844, 390): (25, 136, 819, 250),
}


def arc(hero, radius, axis_deg, offsets_deg):
    out = []
    for o in offsets_deg:
        a = math.radians(axis_deg + o)
        out.append((round(hero[0] + radius * math.cos(a), 3), round(hero[1] + radius * math.sin(a), 3), 0.0))
    return out


def facing(src, dst):
    return (dst[0] - src[0], dst[1] - src[1])


def yaw_from_blender(dx, dy):
    return round(math.atan2(dx, -dy), 4)


def to_runtime(v, nd=4):
    return [round(float(v[0]), nd), round(float(v[2]), nd), round(-float(v[1]), nd) + 0.0]


def cam_basis(yaw_deg, pitch_deg):
    y, p = math.radians(yaw_deg), math.radians(pitch_deg)
    fwd = np.array([math.sin(y) * math.cos(p), math.cos(y) * math.cos(p), -math.sin(p)])
    right = np.cross(fwd, [0.0, 0.0, 1.0])
    right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    return fwd, right, up


class Cam:
    def __init__(self, c):
        self.yaw, self.pitch, self.fov = c["yaw"], c["pitch"], c["fovY"]
        self.fwd, self.right, self.up = cam_basis(self.yaw, self.pitch)
        self.pos = np.array(c["pos"], float)
        self.f = (PAINT_H / 2) / math.tan(math.radians(self.fov) / 2)

    def project(self, p):
        d = np.asarray(p, float) - self.pos
        z = d @ self.fwd
        return np.array([PAINT_W / 2 + self.f * (d @ self.right) / z, PAINT_H / 2 - self.f * (d @ self.up) / z, z])

    def horizon_y(self):
        return PAINT_H / 2 - self.f * math.tan(math.radians(self.pitch))

    def ground_at(self, px, py, z=0.0):
        return self.plane_at(px, py, 2, z)

    def plane_at(self, px, py, axis, value):
        d = self.fwd + self.right * (px - PAINT_W / 2) / self.f - self.up * (py - PAINT_H / 2) / self.f
        t = (value - self.pos[axis]) / d[axis]
        return self.pos + d * t

    def rot_matrix(self):
        return np.stack([self.right, self.up, -self.fwd], axis=1)


def slot_box(cam, p, h, w):
    pts = []
    for dx in (-w / 2, w / 2):
        for dy in (-w / 2, w / 2):
            for dz in (0.0, h):
                pts.append(cam.project((p[0] + dx, p[1] + dy, p[2] + dz)))
    pts = np.array(pts)
    feet = cam.project(p)
    head = cam.project((p[0], p[1], p[2] + h))
    return {"x0": pts[:, 0].min(), "y0": pts[:, 1].min(), "x1": pts[:, 0].max(), "y1": pts[:, 1].max(),
            "fx": feet[0], "fy": feet[1], "hpx": feet[1] - head[1], "z": feet[2]}


DECK = {
    "id": "arena_deck",
    "camera": {"pos": (-1.6, -16.6, 5.0), "yaw": 7.0, "pitch": 12.0, "fovY": 44.0},
    "clear": {"x0": -5.5, "x1": 7.5, "y0": -3.3, "y1": 6.3},
    "floor_z": 0.0,
    "wall_x": -7.6,
    "rail_y": 10.9,
    "rail_x": 12.6,
    "pools": [
        (-4.6, 8.5, 1.0), (-0.4, 8.7, 1.05), (4.0, 8.6, 1.05),
        (9.9, 5.0, 1.0), (9.9, 0.6, 1.0),
    ],
    "pool_rim": 0.24,
}

CORE = {
    "id": "arena_core",
    "camera": {"pos": (-1.4, -16.6, 5.0), "yaw": 5.0, "pitch": 12.0, "fovY": 44.0},
    "clear": {"x0": -6.4, "x1": 7.6, "y0": -3.3, "y1": 6.7},
    "floor_z": 0.0,
    "wall_y": 11.4,
    "door": {"x": 0.2, "r": 3.5, "cz": 3.85, "port_r": 1.2},
    "lever": {"x": 5.9, "y": 10.5},
    "land_top_max": 150,
    "columns": [(-9.6, 7.4, 1.0), (-10.4, 2.6, 1.0), (11.0, 7.2, 1.0), (11.8, 2.4, 1.0)],
    "pools": [],
}

ARENAS = {"deck": DECK, "core": CORE}

VAPOUR = {
    "arena_deck": [
        {"kind": "pool", "p": (-4.6, 8.5, 0.25), "size": 1.6, "rate": 0.7, "dir": (0, 0, 1)},
        {"kind": "pool", "p": (-0.4, 8.7, 0.25), "size": 1.6, "rate": 0.7, "dir": (0, 0, 1)},
        {"kind": "pool", "p": (4.0, 8.6, 0.25), "size": 1.6, "rate": 0.7, "dir": (0, 0, 1)},
        {"kind": "pool", "p": (9.9, 5.0, 0.25), "size": 1.6, "rate": 0.6, "dir": (-0.15, 0.1, 1)},
        {"kind": "pool", "p": (9.9, 0.6, 0.25), "size": 1.6, "rate": 0.6, "dir": (0.1, 0.25, 1)},
        {"kind": "vent", "px": (735, 560), "plane": ("y", 13.0), "size": 1.4, "rate": 0.55, "dir": (0.6, 0, 0.8)},
        {"kind": "drift", "p": (2.0, 7.8, 0.15), "size": 2.8, "rate": 0.3, "dir": (-1, 0, 0)},
        {"kind": "drift", "p": (8.8, 2.8, 0.15), "size": 2.6, "rate": 0.3, "dir": (0, 1, 0)},
    ],
    "arena_core": [
        {"kind": "vent", "px": (2247, 224), "plane": ("y", 10.6), "size": 0.8, "rate": 0.85, "dir": (0.9, -0.1, 0.4)},
        {"kind": "vent", "px": (1152, 328), "plane": ("y", 11.0), "size": 1.0, "rate": 0.6, "dir": (0.25, 0, 1)},
        {"kind": "vent", "px": (600, 982), "plane": ("z", 0.05), "size": 1.5, "rate": 0.55, "dir": (0.1, 0, 1)},
        {"kind": "vent", "px": (2330, 972), "plane": ("z", 0.05), "size": 1.2, "rate": 0.45, "dir": (-0.3, 0, 1)},
        {"kind": "drift", "p": (-4.5, 8.6, 0.15), "size": 3.0, "rate": 0.3, "dir": (1, 0, 0)},
        {"kind": "drift", "p": (5.0, 8.4, 0.15), "size": 3.0, "rate": 0.3, "dir": (-1, 0, 0)},
        {"kind": "drift", "p": (-8.3, 4.6, 0.15), "size": 2.4, "rate": 0.25, "dir": (0, 1, 0)},
    ],
}


def vapour(A):
    cam = Cam(A["camera"])
    out = []
    for v in VAPOUR.get(A["id"], []):
        if "px" in v:
            axis = "xyz".index(v["plane"][0])
            p = cam.plane_at(v["px"][0], v["px"][1], axis, v["plane"][1])
        else:
            p = np.array(v["p"], float)
        d = np.array(v["dir"], float)
        out.append({"kind": v["kind"], "p": p, "size": v["size"], "rate": v["rate"], "dir": d / np.linalg.norm(d)})
    return out


def stage_vapour(A):
    return [{"p": to_runtime(v["p"], 3), "kind": v["kind"], "size": v["size"], "rate": v["rate"],
             "dir": to_runtime(v["dir"], 3)} for v in vapour(A)]


def rel(A, u, v):
    c = A["camera"]
    y = math.radians(c["yaw"])
    x0, y0 = c["pos"][0], c["pos"][1]
    return (round(x0 + u * math.cos(y) + v * math.sin(y), 3), round(y0 - u * math.sin(y) + v * math.cos(y), 3), A["floor_z"])


SLOTS = {
    "arena_deck": {
        "landscape": {"hero": (-3.7, 17.0), "foes": [(0.0, 22.3), (3.4, 16.9), (1.9, 19.5)], "boss": (2.1, 20.9)},
        "portrait": {"hero": (-1.9, 18.0), "foes": [(3.0, 19.4), (-1.0, 22.0), (0.9, 20.8)], "boss": (1.1, 21.6)},
    },
    "arena_core": {
        "landscape": {"hero": (-3.7, 17.0), "foes": [(0.0, 22.3), (3.4, 16.9), (1.9, 19.5)], "boss": (2.1, 20.9)},
        "portrait": {"hero": (-1.9, 18.4), "foes": [(3.0, 19.4), (-1.1, 22.6), (0.9, 20.8)], "boss": (1.1, 21.8)},
    },
}


def formations(A):
    out = {}
    for shape, d in SLOTS[A["id"]].items():
        out[shape] = {"hero": rel(A, *d["hero"]), "foes": [rel(A, *f) for f in d["foes"]], "boss": rel(A, *d["boss"])}
    return out


def fighters(form):
    out = [("hero", form["hero"], HERO_H, HERO_W)]
    for i, p in enumerate(form["foes"]):
        out.append((f"foe{i}", p, FOE_H, FOE_W))
    out.append(("boss", form["boss"], BOSS_H, BOSS_W))
    return out


def stage_formation(form):
    hero, foes, boss = form["hero"], form["foes"], form["boss"]
    mid = np.mean(np.array(foes), axis=0)
    return {
        "hero": {"p": to_runtime(hero), "yaw": yaw_from_blender(*facing(hero, mid))},
        "foes": [{"p": to_runtime(f), "yaw": yaw_from_blender(*facing(f, hero))} for f in foes],
        "boss": {"p": to_runtime(boss), "yaw": yaw_from_blender(*facing(boss, hero))},
    }


def frame_target(A, shape):
    if A["id"] == "arena_core":
        return ("boss", 0.36)
    return ("hero", 0.22)


def auto_frame(A, cam, form, shape, frac_override=None, bias=0.0):
    boxes = {n: slot_box(cam, p, h, w) for n, p, h, w in fighters(form)}
    if shape == "portrait":
        x0 = min(b["x0"] for b in boxes.values())
        x1 = max(b["x1"] for b in boxes.values())
        y0 = min(b["y0"] for b in boxes.values())
        y1 = max(b["y1"] for b in boxes.values())
        H = (y1 - y0) / (1.0 - HEADROOM - 0.04)
        W = (x1 - x0) * 1.06
        fx, fy = math.floor((x0 + x1) / 2 - W / 2), math.floor(y0 - HEADROOM * (H + 4))
        return [fx, fy, math.ceil((x0 + x1) / 2 + W / 2) - fx, math.ceil(y1 + 0.04 * H) - fy]
    aspect = LAND_ASPECT
    ref, frac = frame_target(A, shape)
    if frac_override:
        frac = frac_override
    hpx = boxes[ref]["hpx"]
    H = hpx / frac
    W = H * aspect
    x0 = min(b["x0"] for b in boxes.values())
    x1 = max(b["x1"] for b in boxes.values())
    top = min(b["y0"] for b in boxes.values()) - HEADROOM * H
    bot = max(b["y1"] for b in boxes.values())
    cx = (x0 + x1) / 2 + bias * W
    lo, hi = bot + 0.04 * H - H, top
    if shape == "landscape":
        y = min(cam.horizon_y() - 0.2 * H, A.get("land_top_max", 1e9))
    else:
        y = bot + 0.09 * H - H
    y = min(max(y, lo), hi)
    x = cx - W / 2
    return [int(round(x)), int(round(y)), int(round(W)), int(round(H))]


def check_frame(A, cam, form, rect):
    x, y, w, h = rect
    probs = []
    for n, p, hh, ww in fighters(form):
        b = slot_box(cam, p, hh, ww)
        if b["x0"] < x or b["x1"] > x + w or b["y0"] - HEADROOM * h < y or b["y1"] > y + h:
            probs.append(f"{n} outside the frame")
    room = {"left": x, "top": y, "right": PAINT_W - (x + w), "bottom": PAINT_H - (y + h)}
    for k, v in room.items():
        if v < 0.04 * min(w, h) + 24:
            probs.append(f"little room at the {k} ({v:.0f} px)")
    return probs, room


def frames(A):
    cam = Cam(A["camera"])
    F = formations(A)
    return {
        "landscape": {"wide": auto_frame(A, cam, F["landscape"], "landscape")},
        "portrait": {"wide": auto_frame(A, cam, F["portrait"], "portrait")},
    }


def gaps(form):
    foes = [np.array(f[:2]) for f in form["foes"]]
    ff = min(np.linalg.norm(a - b) for i, a in enumerate(foes) for b in foes[i + 1:])
    bf = min(np.linalg.norm(np.array(form["boss"][:2]) - f) for f in foes[:2])
    hf = [float(np.linalg.norm(np.array(form["hero"][:2]) - f)) for f in foes]
    return ff, bf, hf


def pool_clearance(A, p, w):
    best = 99.0
    for (cx, cy, r) in A.get("pools", []):
        best = min(best, math.hypot(p[0] - cx, p[1] - cy) - r - w / 2)
    return best


def crop_for(F, W, H):
    r = HUD_REGIONS[(W, H)]
    A = W / H
    rx = max(0.2, (r[2] - r[0]) / W)
    ry = max(0.2, (r[3] - r[1]) / H)
    rcx, rcy = (r[0] + r[2]) / 2 / W, (r[1] + r[3]) / 2 / H
    x, y, w, h = F
    ch = min(max(h / ry, w / (rx * A)), min(PAINT_H, PAINT_W / A))
    cw = ch * A
    cx = x + w / 2 - (rcx - 0.5) * cw
    cy = y + h / 2 - (rcy - 0.5) * ch
    c = [cx - cw / 2, cy - ch / 2, cw, ch]
    c[0] = min(max(c[0], 0.0), PAINT_W - cw)
    c[1] = min(max(c[1], 0.0), PAINT_H - ch)
    return c, r


def screens(A, fr=None, form=None):
    cam = Cam(A["camera"])
    fr = fr or frames(A)
    form = form or formations(A)
    out = {}
    for (W, H) in HUD_REGIONS:
        shape = "portrait" if H >= W else "landscape"
        c, r = crop_for(fr[shape]["wide"], W, H)
        s = W / c[2]
        rows = []
        for n, p, hh, ww in fighters(form[shape]):
            b = slot_box(cam, p, hh, ww)
            x0, x1 = (b["x0"] - c[0]) * s, (b["x1"] - c[0]) * s
            y0, y1 = (b["y0"] - c[1]) * s, (b["y1"] - c[1]) * s
            ok = x0 >= r[0] - 6 and x1 <= r[2] + 6 and y0 >= r[1] - 6 and y1 <= r[3] + 6
            rows.append((n, round(y1 - y0), ok, tuple(round(v) for v in (x0, y0, x1, y1))))
        out[(W, H)] = rows
    return out


def report(A):
    cam = Cam(A["camera"])
    F = formations(A)
    fr = frames(A)
    print(f"=== {A['id']}  camera pos {np.round(cam.pos, 2)}  height {cam.pos[2]:.2f} m  horizon y {cam.horizon_y():.0f}")
    for shape in ("landscape", "portrait"):
        form = F[shape]
        rect = fr[shape]["wide"]
        x, y, w, h = rect
        print(f"  {shape}: frame {rect} (aspect {w / h:.2f})")
        for n, p, hh, ww in fighters(form):
            b = slot_box(cam, p, hh, ww)
            c = A["clear"]
            inside = c["x0"] <= p[0] <= c["x1"] and c["y0"] <= p[1] <= c["y1"]
            print(f"    {n:5s} {tuple(round(v, 2) for v in p[:2])}  feet px ({b['fx']:.0f},{b['fy']:.0f}) depth {b['z']:.1f} m"
                  f"  {b['hpx']:.0f} px = {100 * b['hpx'] / h:.1f}% of frame  pool gap {pool_clearance(A, p, ww):.2f} m"
                  f"{'' if inside else '  OFF THE CLEAR FLOOR'}")
        bx = {n: slot_box(cam, p, hh, ww) for n, p, hh, ww in fighters(form)}
        ov = []
        names = list(bx)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                A_, B_ = bx[a], bx[b]
                ix = max(0.0, min(A_["x1"], B_["x1"]) - max(A_["x0"], B_["x0"]))
                iy = max(0.0, min(A_["y1"], B_["y1"]) - max(A_["y0"], B_["y0"]))
                small = min((A_["x1"] - A_["x0"]) * (A_["y1"] - A_["y0"]), (B_["x1"] - B_["x0"]) * (B_["y1"] - B_["y0"]))
                if ix * iy > 0.02 * small and not ({a, b} == {"boss", "foe2"}):
                    ov.append(f"{a}/{b} {100 * ix * iy / small:.0f}%")
        print("    screen overlaps: " + (", ".join(ov) if ov else "none"))
        ff, bf, hf = gaps(form)
        print(f"    foe-foe min {ff:.2f} m, boss-foe(0,1) min {bf:.2f} m, hero-foes {', '.join(f'{v:.1f}' for v in hf)} m")
        probs, room = check_frame(A, cam, form, rect)
        print(f"    room: " + ", ".join(f"{k} {v:.0f}" for k, v in room.items()) + ("   PROBLEMS: " + "; ".join(probs) if probs else "   ok"))
    print("  on the battle screen (fighter heights in CSS px; region = the HUD's fight region):")
    for (W, H), rows in screens(A).items():
        out = [n for n, _, ok, _ in rows if not ok]
        print(f"    {W}x{H}: " + ", ".join(f"{n} {hp}" for n, hp, _, _ in rows) + ("   OUTSIDE THE REGION: " + ", ".join(out) if out else "   all inside"))


if __name__ == "__main__":
    for A in ARENAS.values():
        report(A)
