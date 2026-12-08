import json
import math
import os
import random
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import arena_lib as AL
from arena_lib import L

A = L.CORE
STAGE_ID = A["id"]
RAW = os.path.join(AL.ROOT, "art-src", "stages", STAGE_ID)
OUT = os.path.join(AL.ROOT, "public", "assets", "stages", STAGE_ID)
WALL_Y = A["wall_y"]
D = A["door"]
SIDE_L, RAIL_R = -15.0, 15.2
FLOODS = [(-5.0, 9.0), (5.6, 9.0)]


def build(coll):
    M = {
        "deck": AL.material("deck", (0.17, 0.175, 0.185), checker=2.0, roughness=0.3, specular=0.5, metallic=0.2),
        "stripe": AL.material("stripe", (0.40, 0.31, 0.08), roughness=0.6),
        "wall": AL.material("wall", (0.11, 0.115, 0.125), roughness=0.8),
        "door": AL.material("door", (0.20, 0.205, 0.215), roughness=0.45, metallic=0.5),
        "ring": AL.material("ring", (0.26, 0.26, 0.27), roughness=0.4, metallic=0.5),
        "steel": AL.material("steel", (0.24, 0.25, 0.27), roughness=0.45, metallic=0.4),
        "pipe": AL.material("pipe", (0.22, 0.20, 0.19), roughness=0.5, metallic=0.3),
        "rail": AL.material("rail", (0.30, 0.30, 0.31), roughness=0.5, metallic=0.3),
        "lever": AL.material("lever", (0.32, 0.30, 0.28), roughness=0.4, metallic=0.5),
        "handle": AL.material("handle", (0.55, 0.07, 0.05), roughness=0.5),
        "lampbox": AL.material("lampbox", (0.15, 0.15, 0.16), roughness=0.6),
        "city": AL.material("city", (0.015, 0.015, 0.018), roughness=1.0),
        "city_block": AL.material("city_block", (0.026, 0.026, 0.03), roughness=1.0),
        "city_warm": AL.emitter("city_warm", (1.0, 0.62, 0.3), 7.0),
        "city_cold": AL.emitter("city_cold", (0.7, 0.85, 1.0), 6.0),
        "port": AL.emitter("port", AL.GLINT, 22.0),
        "slit": AL.emitter("slit", AL.GLINT, 3.0),
        "amber_face": AL.emitter("amber_face", AL.AMBER, 60.0),
        "red": AL.emitter("red_light", AL.RED, 40.0),
    }
    out = {"floor": [], "glow": [], "steam": [], "rail": [], "door": [], "lever": [], "columns": []}

    out["floor"].append(AL.obj("deck_floor", AL.bm_box(SIDE_L, RAIL_R + 0.6, -60.0, WALL_Y, -1.2, 0.0), coll, M["deck"]))
    st = AL.bm_box(D["x"] - 4.6, D["x"] + 4.6, WALL_Y - 1.5, WALL_Y - 1.1, 0.0, 0.02)
    AL.bm_box(D["x"] - 4.6, D["x"] + 4.6, WALL_Y - 0.5, WALL_Y, 0.0, 0.02, st)
    out["floor"].append(AL.obj("deck_stripes", st, coll, M["stripe"]))
    AL.obj("deck_under", AL.bm_box(SIDE_L - 4, RAIL_R - 2.0, -60.0, WALL_Y - 1.0, -40.0, -1.2), coll, M["wall"])
    wall = AL.bm_box(-60.0, 60.0, WALL_Y, WALL_Y + 6.0, -40.0, 40.0)
    AL.obj("wall", wall, coll, M["wall"])
    AL.obj("side_wall", AL.bm_box(SIDE_L - 5.0, SIDE_L, -60.0, WALL_Y, 0.0, 40.0), coll, M["wall"])
    ribs = AL.bm_box(-30.0, 30.0, WALL_Y - 0.4, WALL_Y, 9.4, 10.0)
    for x in (-12.5, -8.0, 9.0, 13.5):
        AL.bm_box(x - 0.35, x + 0.35, WALL_Y - 0.45, WALL_Y, 0.0, 30.0, ribs)
    AL.obj("wall_ribs", ribs, coll, M["wall"])

    cx, cz, R = D["x"], D["cz"], D["r"]
    yf = WALL_Y
    frame = AL.bm_torus((cx, yf - 0.15, cz), (0, 1, 0), R + 0.42, 0.42, 96, 14)
    out["door"].append(AL.smooth(AL.obj("door_frame", frame, coll, M["ring"])))
    leaf = AL.bm_cyl_axis((cx, yf - 0.55, cz), (cx, yf, cz), R, 96)
    AL.bm_torus((cx, yf - 0.62, cz), (0, 1, 0), D["port_r"] + 0.22, 0.2, 64, 10, leaf)
    AL.bm_torus((cx, yf - 0.6, cz), (0, 1, 0), R * 0.72, 0.08, 96, 8, leaf)
    for k in range(24):
        a = 2 * math.pi * k / 24
        AL.bm_cyl_axis((cx + (R - 0.25) * math.cos(a), yf - 0.62, cz + (R - 0.25) * math.sin(a)),
                       (cx + (R - 0.25) * math.cos(a), yf - 0.5, cz + (R - 0.25) * math.sin(a)), 0.09, 10, leaf)
    for z in (cz - 1.7, cz + 1.7):
        AL.bm_box(cx + 0.9, cx + R + 0.9, yf - 0.8, yf - 0.55, z - 0.16, z + 0.16, leaf)
    for z in (cz - 2.0, cz + 2.0):
        AL.bm_box(cx - R - 0.9, cx - R + 0.6, yf - 0.85, yf - 0.4, z - 0.32, z + 0.32, leaf)
    out["door"].append(AL.obj("door_leaf", leaf, coll, M["door"]))
    port = AL.obj("door_port", AL.bm_cyl_axis((cx, yf - 0.6, cz), (cx, yf - 0.5, cz), D["port_r"], 64), coll, M["port"], shadow=False)
    out["glow"].append(port)
    out["door"].append(port)

    lx, ly = A["lever"]["x"], A["lever"]["y"]
    lev = AL.bm_box(lx - 0.45, lx + 0.45, ly - 0.35, ly + 0.35, 0.0, 1.05)
    AL.bm_box(lx - 0.12, lx + 0.12, ly - 0.42, ly + 0.42, 1.05, 1.35, lev)
    AL.bm_cyl_axis((lx, ly - 0.05, 1.2), (lx, ly - 0.35, 2.25), 0.06, 12, lev)
    AL.bm_box(lx + 0.45, lx + 0.85, ly - 0.2, ly + 0.2, 0.0, 0.5, lev)
    out["lever"].append(AL.obj("lever", lev, coll, M["lever"]))
    out["lever"].append(AL.obj("lever_grip", AL.bm_cyl_axis((lx - 0.2, ly - 0.36, 2.25), (lx + 0.2, ly - 0.36, 2.25), 0.08, 12), coll, M["handle"]))
    AL.obj("lever_conduit", AL.bm_pipe_path([(lx + 0.65, ly, 0.3), (lx + 0.65, WALL_Y - 0.3, 0.3), (lx + 0.65, WALL_Y - 0.3, 4.0)], 0.12), coll, M["pipe"])

    pipes = AL.bm_pipe_path([(-6.4, WALL_Y - 0.9, 0.0), (-6.4, WALL_Y - 0.9, 8.6), (-3.2, WALL_Y - 0.9, 8.6), (-3.2, WALL_Y - 0.9, 30.0)], 0.7)
    AL.bm_pipe_path([(8.0, WALL_Y - 0.8, 0.0), (8.0, WALL_Y - 0.8, 7.4), (4.6, WALL_Y - 0.8, 7.4), (4.6, WALL_Y - 0.8, 30.0)], 0.55, bm=pipes)
    AL.bm_pipe_path([(-30.0, WALL_Y - 0.6, 12.6), (30.0, WALL_Y - 0.6, 12.6)], 0.9, bm=pipes)
    AL.bm_pipe_path([(-11.0, WALL_Y - 0.5, 0.0), (-11.0, WALL_Y - 0.5, 30.0)], 0.4, bm=pipes)
    AL.bm_pipe_path([(11.4, WALL_Y - 0.5, 0.0), (11.4, WALL_Y - 0.5, 30.0)], 0.4, bm=pipes)
    AL.bm_pipe_path([(SIDE_L + 0.8, -40.0, 3.2), (SIDE_L + 0.8, WALL_Y - 0.8, 3.2)], 0.5, bm=pipes)
    AL.bm_pipe_path([(SIDE_L + 0.6, -40.0, 1.4), (SIDE_L + 0.6, WALL_Y - 0.6, 1.4)], 0.3, bm=pipes)
    for x, y, z in ((-6.4, WALL_Y - 0.9, 3.0), (-6.4, WALL_Y - 0.9, 6.0), (8.0, WALL_Y - 0.8, 3.0), (8.0, WALL_Y - 0.8, 5.6)):
        AL.bm_cyl_axis((x, y, z - 0.1), (x, y, z + 0.1), 0.85 if x < 0 else 0.7, 28, pipes)
    AL.smooth(AL.obj("pipes", pipes, coll, M["pipe"]))

    for i, (x, y, r) in enumerate(A["columns"], 1):
        col = AL.bm_cyl(x, y, r, 0.0, 16.0, 48)
        AL.bm_cyl(x, y, r + 0.18, 0.0, 0.5, 48, col)
        for z in (3.2, 6.4, 9.6):
            AL.bm_cyl(x, y, r + 0.08, z - 0.12, z + 0.12, 48, col)
        out["columns"].append(AL.smooth(AL.obj(f"column_{i}", col, coll, M["steel"])))
        a = math.atan2(A["camera"]["pos"][1] - y, A["camera"]["pos"][0] - x)
        sx, sy = x + (r + 0.02) * math.cos(a), y + (r + 0.02) * math.sin(a)
        slit = AL.obj(f"column_{i}_slit", AL.bm_box(sx - 0.09, sx + 0.09, sy - 0.09, sy + 0.09, 1.6, 7.6), coll, M["slit"], shadow=False)
        out["glow"].append(slit)
        out["steam"].append(AL.obj(f"steam_col_{i}", AL.bm_ellipsoid(x, y - 0.5, 9.0, 1.6, 1.6, 4.0), coll, M["city"]))

    bm, posts = AL.railing(RAIL_R, WALL_Y, RAIL_R, -40.0)
    out["rail"].append(AL.obj("railing", bm, coll, M["rail"]))
    reds = None
    for x, y in posts[1::3]:
        reds = AL.bm_box(x - 0.07, x + 0.07, y - 0.07, y + 0.07, 1.13, 1.27, reds)
    AL.obj("rail_reds", reds, coll, M["red"], shadow=False)
    rng = random.Random(11)
    for o in AL.city(coll, rng, M, (40.0, 900.0), (-400.0, 1200.0), z=-80.0, n=1600, avoid=lambda x, y: x < RAIL_R + 8):
        o.visible_shadow = False

    for i, (x, z) in enumerate(FLOODS, 1):
        br = AL.bm_box(x - 0.1, x + 0.1, WALL_Y - 1.1, WALL_Y, z + 0.3, z + 0.45)
        AL.bm_box(x - 0.3, x + 0.3, WALL_Y - 0.25, WALL_Y, z - 0.2, z + 0.6, br)
        AL.obj(f"flood_{i}_bracket", br, coll, M["lampbox"])
        hy = WALL_Y - 1.25
        box = AL.obj(f"flood_{i}_box", AL.bm_box(x - 0.65, x + 0.65, hy - 0.32, hy + 0.32, z - 0.24, z + 0.24), coll, M["lampbox"])
        face = AL.obj(f"flood_{i}_face", AL.bm_box(x - 0.6, x + 0.6, hy - 0.28, hy + 0.28, z - 0.26, z - 0.24), coll, M["amber_face"])
        piv = AL.Vector((x, hy, z))
        Rm = AL.Matrix.Rotation(math.radians(40), 4, "X")
        for o in (box, face):
            o.matrix_world = AL.Matrix.Translation(piv) @ Rm @ AL.Matrix.Translation(-piv)

    for nm, e in (("steam_door_l", (cx - 3.6, WALL_Y - 1.0, 1.0, 2.2, 1.2, 1.6)), ("steam_door_r", (cx + 3.4, WALL_Y - 1.0, 1.2, 2.0, 1.2, 1.8)),
                  ("steam_vent_l", (-6.4, WALL_Y - 1.6, 5.0, 1.6, 1.4, 3.0)), ("steam_vent_r", (8.0, WALL_Y - 1.6, 4.4, 1.5, 1.4, 2.8)),
                  ("steam_back", (cx, WALL_Y - 3.5, 0.8, 9.0, 2.2, 1.0)), ("steam_city", (60.0, 120.0, -40.0, 40.0, 60.0, 40.0))):
        out["steam"].append(AL.obj(nm, AL.bm_ellipsoid(*e), coll, M["city"]))
    for o in out["steam"]:
        o.hide_render = True
    return out


def lights(coll):
    lamps = []
    cx, cz = D["x"], D["cz"]
    AL.area_lamp(coll, "port_light", (cx, WALL_Y - 0.8, cz), (cx - 1.0, -8.0, 0.0), AL.GLINT, 1300.0, size=2.3, spread=110)
    lamps.append(AL.point_lamp(coll, "lamp_port", (cx, WALL_Y - 1.6, cz), AL.GLINT, 0.0, "#c4e6ff", 3.2, 16.0))
    for i, (x, z) in enumerate(FLOODS, 1):
        pos = (x, WALL_Y - 1.6, z - 0.4)
        lo = AL.spot_lamp(coll, f"lamp_flood_{i}", pos, (x * 0.6, 2.5, 0.0), AL.AMBER, 3200.0, angle=50, blend=0.5, size=0.5,
                          hexcol="#ffad55", inten=2.6, radius=16.0)
        lamps.append(lo)
    for i, (x, y, r) in enumerate(A["columns"], 1):
        lamps.append(AL.point_lamp(coll, f"lamp_col_{i}", (x * 0.92, y - 1.2, 3.5), AL.GLINT, 40.0, "#bfe4ff", 1.2, 5.0, size=0.4))
    return lamps


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    draft = "--draft" in args
    samples = int(args[args.index("--samples") + 1]) if "--samples" in args else (24 if draft else 96)
    os.makedirs(RAW, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    coll = scene.collection
    AL.night_world(scene, zenith=(0.002, 0.003, 0.005), horizon=(0.06, 0.035, 0.02), below=(0.006, 0.006, 0.008), strength=0.5)
    parts = build(coll)
    lamps = lights(coll)
    cam = AL.paint_camera(coll, scene, A)
    W, H = L.PAINT_W, L.PAINT_H
    AL.render_setup(scene, samples, W // 2 if draft else W, H // 2 if draft else H)
    bpy.context.view_layer.update()

    c = A["clear"]
    walk = AL.grid_walk("walk_clear", coll, c["x0"], c["x1"], c["y0"], c["y1"], A["floor_z"], 0.75)
    wb = AL.WalkBuilder()
    holes = [[(x + (r + 0.2) * math.cos(2 * math.pi * k / 32), y + (r + 0.2) * math.sin(2 * math.pi * k / 32), 0.0) for k in range(32)]
             for (x, y, r) in A["columns"]]
    wb.piece([(SIDE_L, -14.0, 0.0), (RAIL_R, -14.0, 0.0), (RAIL_R, WALL_Y, 0.0), (SIDE_L, WALL_Y, 0.0)], holes)
    catch_floor = wb.build("catch_floor", coll)
    for o in (walk, catch_floor):
        o.hide_render = True

    tag = "_draft" if draft else ""
    AL.render_still(scene, os.path.join(RAW, f"guide{tag}.png"))
    if not draft:
        AL.render_mask(scene, os.path.join(RAW, "bo_floor.png"), parts["floor"])
        AL.render_mask(scene, os.path.join(RAW, "bo_glow.png"), parts["glow"])
        AL.render_mask(scene, os.path.join(RAW, "bo_rail.png"), parts["rail"])
        AL.render_mask(scene, os.path.join(RAW, "bo_door.png"), parts["door"])
        AL.render_mask(scene, os.path.join(RAW, "bo_lever.png"), parts["lever"])
        AL.render_mask(scene, os.path.join(RAW, "bo_columns.png"), parts["columns"])
        AL.render_mask(scene, os.path.join(RAW, "bo_steam.png"), parts["steam"], scale=0.25, show=parts["steam"])
        AL.export_stage_glb(os.path.join(OUT, "stage.glb"), [walk, catch_floor, cam])

    key = (D["x"], WALL_Y - 0.8, D["cz"] + 2.4)
    mid = (0.8, 2.0, 1.0)
    d = [key[i] - mid[i] for i in range(3)]
    n = math.sqrt(sum(v * v for v in d))
    info = {
        "id": STAGE_ID,
        "camera": AL.camera_json(cam, scene, L.NEAR, L.FAR),
        "key": {"dir": AL.to_runtime([v / n for v in d], 5), "color": "#c8e2ff", "intensity": 1.5},
        "lamps": [AL.lamp_json(o) for o in lamps],
        "clear": c,
        "pools": [],
    }
    with open(os.path.join(RAW, "blockout.json"), "w") as f:
        json.dump(info, f, indent=1)
    if not draft:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(RAW, "arena_core.blend"))
    print("[arena_core] done", RAW)


main()
