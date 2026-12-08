import json
import math
import os
import random
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import arena_lib as AL
from arena_lib import L

A = L.DECK
STAGE_ID = A["id"]
RAW = os.path.join(AL.ROOT, "art-src", "stages", STAGE_ID)
OUT = os.path.join(AL.ROOT, "public", "assets", "stages", STAGE_ID)

WALL_X, RAIL_Y, RAIL_X = A["wall_x"], A["rail_y"], A["rail_x"]
FLOODS = [(-2.6, 6.0), (3.6, 6.1), (9.4, 6.0)]
REACTOR = (322.0, 1100.0)


def build(coll):
    M = {
        "deck": AL.material("deck", (0.21, 0.21, 0.215), checker=2.0, roughness=0.32, specular=0.5),
        "kerb": AL.material("kerb", (0.42, 0.33, 0.10), roughness=0.6),
        "wall": AL.material("wall", (0.13, 0.135, 0.145), roughness=0.85),
        "steel": AL.material("steel", (0.26, 0.27, 0.29), roughness=0.45, metallic=0.3),
        "pipe": AL.material("pipe", (0.24, 0.22, 0.20), roughness=0.5, metallic=0.25),
        "rail": AL.material("rail", (0.30, 0.30, 0.31), roughness=0.5, metallic=0.3),
        "valve": AL.material("valve", (0.45, 0.08, 0.06), roughness=0.5),
        "lampbox": AL.material("lampbox", (0.16, 0.16, 0.17), roughness=0.6),
        "city": AL.material("city", (0.018, 0.018, 0.02), roughness=1.0),
        "city_block": AL.material("city_block", (0.03, 0.03, 0.034), roughness=1.0),
        "city_warm": AL.emitter("city_warm", (1.0, 0.62, 0.3), 9.0),
        "city_cold": AL.emitter("city_cold", (0.7, 0.85, 1.0), 7.0),
        "amber_face": AL.emitter("amber_face", AL.AMBER, 60.0),
        "glint": AL.emitter("glint", AL.GLINT, 5.0),
        "glint_far": AL.emitter("glint_far", AL.GLINT, 14.0),
        "red": AL.emitter("red_light", AL.RED, 40.0),
        "reactor": AL.material("reactor_far", (0.05, 0.055, 0.065), roughness=0.9),
    }
    out = {"floor": [], "pool_liquid": [], "glow": [], "steam": [], "rail": [], "wall": []}

    floor = AL.obj("deck_floor", AL.bm_box(WALL_X - 0.2, RAIL_X + 0.6, -60.0, RAIL_Y + 0.6, -1.2, 0.0), coll, M["deck"])
    out["floor"].append(floor)
    kerb = AL.bm_box(WALL_X, RAIL_X, RAIL_Y - 0.34, RAIL_Y - 0.04, 0.0, 0.05)
    AL.bm_box(RAIL_X - 0.34, RAIL_X - 0.04, -60.0, RAIL_Y - 0.34, 0.0, 0.05, kerb)
    out["floor"].append(AL.obj("deck_kerb", kerb, coll, M["kerb"]))
    AL.obj("deck_under", AL.bm_box(WALL_X - 4, RAIL_X - 2.0, -60.0, RAIL_Y - 1.5, -40.0, -1.2), coll, M["wall"])

    wall = AL.obj("wall", AL.bm_box(WALL_X - 6.0, WALL_X, -60.0, RAIL_Y + 3.0, 0.0, 22.0), coll, M["wall"])
    out["wall"].append(wall)
    ribs = None
    for y in (-12.5, -6.5, 0.0, 6.5, 12.0):
        ribs = AL.bm_box(WALL_X, WALL_X + 0.35, y - 0.3, y + 0.3, 0.0, 22.0, ribs)
    AL.obj("wall_ribs", ribs, coll, M["wall"])
    px = WALL_X + 0.75
    pipes = AL.bm_pipe_path([(px - 0.1, -60.0, 5.4), (px - 0.1, RAIL_Y + 0.4, 5.4), (px - 0.1, RAIL_Y + 0.4, 22.0)], 0.6)
    AL.bm_pipe_path([(WALL_X + 0.42, -60.0, 2.7), (WALL_X + 0.42, RAIL_Y + 1.0, 2.7)], 0.3, bm=pipes)
    AL.bm_pipe_path([(WALL_X + 0.32, -60.0, 1.45), (WALL_X + 0.32, RAIL_Y + 1.0, 1.45)], 0.2, bm=pipes)
    AL.bm_pipe_path([(WALL_X + 0.3, -60.0, 3.6), (WALL_X + 0.3, RAIL_Y + 1.0, 3.6)], 0.16, bm=pipes)
    for y in (-6.2, 1.4, 7.6):
        AL.bm_pipe_path([(WALL_X + 0.9, y, 6.5), (WALL_X + 0.9, y, 0.0)], 0.22, bm=pipes)
    for y in (-11.0, -4.0, 3.0, 9.5):
        for z, r in ((2.7, 0.36), (1.45, 0.25)):
            AL.bm_cyl_axis((WALL_X + 0.42, y - 0.06, z), (WALL_X + 0.42, y + 0.06, z), r, 24, pipes)
    AL.smooth(AL.obj("wall_pipes", pipes, coll, M["pipe"]))
    vx = WALL_X + 0.9
    hub = AL.bm_cyl_axis((vx, 1.4, 1.75), (vx + 0.45, 1.4, 1.75), 0.07, 12)
    AL.bm_torus((vx + 0.47, 1.4, 1.75), (1, 0, 0), 0.34, 0.035, 32, 8, hub)
    for k in range(4):
        a = k * math.pi / 2
        AL.bm_cyl_axis((vx + 0.47, 1.4, 1.75), (vx + 0.47, 1.4 + 0.34 * math.cos(a), 1.75 + 0.34 * math.sin(a)), 0.025, 8, hub)
    AL.obj("valve", hub, coll, M["valve"])
    for i, (y, z) in enumerate(FLOODS, 1):
        br = AL.bm_box(WALL_X, WALL_X + 1.0, y - 0.08, y + 0.08, z + 0.25, z + 0.4)
        AL.bm_box(WALL_X, WALL_X + 0.2, y - 0.25, y + 0.25, z - 0.2, z + 0.6, br)
        AL.obj(f"flood_{i}_bracket", br, coll, M["lampbox"])
        hx = WALL_X + 1.15
        box = AL.bm_box(hx - 0.3, hx + 0.3, y - 0.6, y + 0.6, z - 0.22, z + 0.22)
        ob = AL.obj(f"flood_{i}_box", box, coll, M["lampbox"])
        face = AL.obj(f"flood_{i}_face", AL.bm_box(hx - 0.26, hx + 0.26, y - 0.55, y + 0.55, z - 0.24, z - 0.22), coll, M["amber_face"])
        piv = AL.Vector((hx, y, z))
        R = AL.Matrix.Rotation(math.radians(-35), 4, "Y")
        for o in (ob, face):
            o.matrix_world = AL.Matrix.Translation(piv) @ R @ AL.Matrix.Translation(-piv)

    bm, posts_b = AL.railing(WALL_X + 0.2, RAIL_Y, RAIL_X, RAIL_Y)
    bm, posts_r = AL.railing(RAIL_X, RAIL_Y, RAIL_X, -40.0, bm=bm)
    out["rail"].append(AL.obj("railing", bm, coll, M["rail"]))
    reds = None
    for k, (x, y) in enumerate(posts_b[1::3] + posts_r[2::3]):
        reds = AL.bm_box(x - 0.07, x + 0.07, y - 0.07, y + 0.07, 1.13, 1.27, reds)
    AL.obj("rail_reds", reds, coll, M["red"], shadow=False)

    for i, (cx, cy, r) in enumerate(A["pools"], 1):
        rim = AL.bm_cyl(cx, cy, r + 0.14, 0.0, A["pool_rim"], 56)
        out["floor"].append(AL.obj(f"pool_{i}_rim", rim, coll, M["steel"]))
        liq = AL.obj(f"pool_{i}_liquid", AL.bm_cyl(cx, cy, r - 0.02, 0.0, A["pool_rim"] + 0.005, 56), coll, M["glint"], shadow=False)
        out["pool_liquid"].append(liq)
        out["glow"].append(liq)
        out["steam"].append(AL.obj(f"steam_pool_{i}", AL.bm_ellipsoid(cx, cy, 1.4, r * 1.1, r * 1.1, 1.6), coll, M["city"]))

    for nm, e in (("steam_wall_a", (WALL_X + 1.2, -1.0, 3.2, 1.0, 1.6, 2.0)), ("steam_wall_b", (WALL_X + 1.2, 7.6, 4.0, 1.1, 1.6, 2.4))):
        out["steam"].append(AL.obj(nm, AL.bm_ellipsoid(*e), coll, M["city"]))
    rng = random.Random(9)
    for k in range(14):
        x, y = rng.uniform(-160, 360), rng.uniform(60, 700)
        out["steam"].append(AL.obj(f"steam_city_{k}", AL.bm_ellipsoid(x, y, -40, 10, 10, 30), coll, M["city"]))
    for o in out["steam"]:
        o.hide_render = True

    def under_deck(x, y):
        return x < RAIL_X + 6 and y < RAIL_Y + 6

    for o in AL.city(coll, rng, M, (-500.0, 900.0), (16.0, 2600.0), z=-70.0, n=2600, avoid=under_deck):
        o.visible_shadow = False
    rx, ry = REACTOR
    far = AL.bm_cyl(rx, ry, 70.0, -70.0, -14.0, 64)
    AL.bm_ellipsoid(rx, ry, -14.0, 70.0, 70.0, 30.0, far)
    AL.obj("reactor_far", far, coll, M["reactor"], shadow=False)
    ring = AL.bm_torus((rx, ry, 12.0), (0, 0, 1), 26.0, 4.5, 64, 10)
    out["glow"].append(AL.obj("reactor_far_glow", ring, coll, M["glint_far"], shadow=False))
    for k in range(5):
        sx = rx + rng.uniform(-140, 140)
        AL.obj(f"far_stack_{k}", AL.bm_cyl(sx, ry + rng.uniform(-80, 80), 4.0, -70.0, rng.uniform(20, 55), 16), coll, M["city_block"], shadow=False)
    return out


def lights(coll):
    lamps = []
    for i, (y, z) in enumerate(FLOODS, 1):
        pos = (WALL_X + 1.3, y, z - 0.4)
        aim = (-1.0, y + 1.0, 0.0)
        lo = AL.spot_lamp(coll, f"lamp_flood_{i}", pos, aim, AL.AMBER, 2600.0, angle=72, blend=0.55, size=0.5,
                          hexcol="#ffb45a", inten=3.0, radius=15.0)
        lamps.append(lo)
    for i, (cx, cy, r) in enumerate(A["pools"], 1):
        lamps.append(AL.point_lamp(coll, f"lamp_pool_{i}", (cx, cy, 0.7), AL.GLINT, 150.0, "#bfe4ff", 1.8, 4.5, size=r))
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
    AL.night_world(scene, zenith=(0.003, 0.004, 0.007), horizon=(0.11, 0.05, 0.022), below=(0.008, 0.008, 0.01), strength=0.6)
    parts = build(coll)
    lamps = lights(coll)
    cam = AL.paint_camera(coll, scene, A)
    W, H = L.PAINT_W, L.PAINT_H
    AL.render_setup(scene, samples, W // 2 if draft else W, H // 2 if draft else H)
    bpy.context.view_layer.update()

    c = A["clear"]
    walk = AL.grid_walk("walk_clear", coll, c["x0"], c["x1"], c["y0"], c["y1"], A["floor_z"], 0.75)
    wb = AL.WalkBuilder()
    outline = [(WALL_X, -14.0, 0.0), (RAIL_X, -14.0, 0.0), (RAIL_X, RAIL_Y, 0.0), (WALL_X, RAIL_Y, 0.0)]
    holes = [[(cx + (r + 0.14) * math.cos(2 * math.pi * k / 40), cy + (r + 0.14) * math.sin(2 * math.pi * k / 40), 0.0) for k in range(40)]
             for (cx, cy, r) in A["pools"]]
    wb.piece(outline, holes)
    catch_floor = wb.build("catch_floor", coll)
    me = bpy.data.meshes.new("catch_wall")
    me.from_pydata([(WALL_X, -14.0, 0.0), (WALL_X, RAIL_Y, 0.0), (WALL_X, RAIL_Y, 8.0), (WALL_X, -14.0, 8.0)], [], [(0, 3, 2), (0, 2, 1)])
    catch_wall = bpy.data.objects.new("catch_wall", me)
    coll.objects.link(catch_wall)
    for o in (walk, catch_floor, catch_wall):
        o.hide_render = True

    tag = "_draft" if draft else ""
    AL.render_still(scene, os.path.join(RAW, f"guide{tag}.png"))
    if not draft:
        AL.render_mask(scene, os.path.join(RAW, "bo_floor.png"), parts["floor"])
        AL.render_mask(scene, os.path.join(RAW, "bo_pools.png"), parts["pool_liquid"])
        AL.render_mask(scene, os.path.join(RAW, "bo_glow.png"), parts["glow"])
        AL.render_mask(scene, os.path.join(RAW, "bo_rail.png"), parts["rail"])
        AL.render_mask(scene, os.path.join(RAW, "bo_wall.png"), parts["wall"])
        AL.render_mask(scene, os.path.join(RAW, "bo_steam.png"), parts["steam"], scale=0.25, show=parts["steam"])
        AL.export_stage_glb(os.path.join(OUT, "stage.glb"), [walk, catch_floor, catch_wall, cam])

    key = (-6.3, 3.6, 5.7)
    mid = (0.8, 1.5, 1.0)
    d = [key[i] - mid[i] for i in range(3)]
    n = math.sqrt(sum(v * v for v in d))
    info = {
        "id": STAGE_ID,
        "camera": AL.camera_json(cam, scene, L.NEAR, L.FAR),
        "key": {"dir": AL.to_runtime([v / n for v in d], 5), "color": "#ffc98a", "intensity": 1.6},
        "lamps": [AL.lamp_json(o) for o in lamps],
        "clear": c,
        "pools": A["pools"],
    }
    with open(os.path.join(RAW, "blockout.json"), "w") as f:
        json.dump(info, f, indent=1)
    if not draft:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(RAW, "arena_deck.blend"))
    print("[arena_deck] done", RAW)


main()
