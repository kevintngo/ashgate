import json
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB, OUT = argv[0], argv[1]
o = {"hand": "RightHand", "clip": "idle", "t": "0", "weapon": None, "attach": None, "views": "palm,back,down",
     "tag": "", "res": 560, "dist": 0.32, "palm": "0.01,0.07,0.025", "haft-r": "auto", "lens": 85, "grip": None, "near": None}
i = 2
while i < len(argv):
    k = argv[i][2:]
    o[k] = argv[i + 1]
    i += 2
os.makedirs(OUT, exist_ok=True)
STEM = os.path.splitext(os.path.basename(GLB))[0] + (f"_{o['tag']}" if o["tag"] else "")

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [ob for ob in bpy.data.objects if ob not in before]
    for ob in [ob for ob in new if ob.type == "MESH" and ob.parent is None and not ob.data.materials and ob.name.startswith("Icosphere")]:
        new.remove(ob)
        bpy.data.objects.remove(ob)
    return new


objs = import_glb(GLB)
arm = next(ob for ob in objs if ob.type == "ARMATURE")
body = [ob for ob in objs if ob.type == "MESH"]
if o["grip"]:
    sys.dont_write_bytecode = True
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import grip as _grip
    gpath, _, gid = o["grip"].partition(":")
    gspec = json.load(open(gpath))
    gspec = gspec[gid]["grips"] if gid else gspec
    _grip.apply_blender(body, arm, gspec, log=lambda *a: print("[grip]", *a))
actions = list(bpy.data.actions)
for t in arm.animation_data.nla_tracks:
    t.mute = True
pb = arm.pose.bones[o["hand"]]

weapon_root = None
wmeshes = []
if o["weapon"]:
    wobjs = import_glb(o["weapon"])
    for a in list(bpy.data.actions):
        if a not in actions:
            bpy.data.actions.remove(a)
    weapon_root = bpy.data.objects.new("weapon_root", None)
    sc.collection.objects.link(weapon_root)
    for ob in wobjs:
        if ob.parent is None:
            ob.parent = weapon_root
    at = json.loads(o["attach"])
    wb = arm.pose.bones[at["bone"]]
    weapon_root.parent = arm
    weapon_root.parent_type = "BONE"
    weapon_root.parent_bone = wb.name
    m_attach = Matrix.Translation(Vector(at["p"])) @ Euler(at["r"], "ZYX").to_matrix().to_4x4() @ Matrix.Scale(at.get("s", 1), 4)
    weapon_root.matrix_parent_inverse = Matrix.Translation((0, -wb.bone.length, 0))
    weapon_root.matrix_basis = m_attach @ Matrix.Rotation(math.radians(-90), 4, "X")
    wmeshes = [ob for ob in wobjs if ob.type == "MESH"]


def set_time(clip, t):
    if clip == "rest":
        arm.animation_data.action = None
        for b in arm.pose.bones:
            b.matrix_basis = Matrix.Identity(4)
        sc.frame_set(0)
    else:
        act = bpy.data.actions[clip]
        arm.animation_data.action = act
        try:
            arm.animation_data.action_slot = act.slots[0]
        except (AttributeError, IndexError):
            pass
        f0, f1 = act.frame_range
        f = min(f1, f0 + t * sc.render.fps / sc.render.fps_base)
        sc.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
    bpy.context.view_layer.update()


def hand_matrix():
    H = arm.matrix_world @ pb.matrix
    return Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None)


gi = {}
hand_vs = {}
for m in body:
    gi = {g.index: g.name for g in m.vertex_groups}
    hand_vs[m.name] = [v.index for v in m.data.vertices if any(gi[g.group] == o["hand"] and g.weight > 0.3 for g in v.groups)]


def hand_points():
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for m in body:
        ev = m.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        pts += [mw @ me.vertices[k].co for k in hand_vs[m.name]]
        ev.to_mesh_clear()
    return pts


def haft_axis():
    W = weapon_root.matrix_world @ Matrix.Rotation(math.radians(90), 4, "X")
    p0 = W @ Vector((0, 0, 0))
    d = (W.to_3x3() @ Vector((0, 1, 0))).normalized()
    return p0, d


haft_r = None
if wmeshes and o["haft-r"] != "auto":
    haft_r = float(o["haft-r"])


def measure_haft_radius(grip_world):
    p0, d = haft_axis()
    dg = bpy.context.evaluated_depsgraph_get()
    rs = []
    for m in wmeshes:
        ev = m.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        for v in me.vertices:
            w = mw @ v.co
            s = (w - p0).dot(d)
            g = (grip_world - p0).dot(d)
            if abs(s - g) < 0.06:
                rs.append(((w - p0) - d * s).length)
        ev.to_mesh_clear()
    rs.sort()
    return rs[len(rs) // 2] if rs else 0.02


world = bpy.data.worlds.new("w")
sc.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.05, 0.055, 0.065, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0
cam_d = bpy.data.cameras.new("cam")
cam_d.lens = float(o["lens"])
cam_d.clip_start = 0.01
cam = bpy.data.objects.new("cam", cam_d)
sc.collection.objects.link(cam)
sc.camera = cam
lights = []
for name, col, e in (("key", (1.0, 0.95, 0.9), 60), ("fill", (0.7, 0.8, 1.0), 25), ("rim", (1.0, 0.75, 0.5), 40)):
    ld = bpy.data.lights.new(name, "AREA")
    ld.color = col
    ld.energy = e
    ld.size = 0.4
    ob = bpy.data.objects.new(name, ld)
    sc.collection.objects.link(ob)
    lights.append(ob)
sc.render.engine = "BLENDER_EEVEE" if "BLENDER_EEVEE" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE_NEXT"
sc.view_settings.view_transform = "Standard"
sc.render.resolution_x = sc.render.resolution_y = int(o["res"])
sc.render.image_settings.file_format = "PNG"

flip = -1.0 if o["hand"].startswith("Left") else 1.0
VIEWS = {
    "palm": ((0, 0, 1), (flip, 0, 0)),
    "back": ((0, 0, -1), (flip, 0, 0)),
    "down": ((flip, 0.35, 0.45), (0, 0, 1)),
    "front": ((0, 1, 0.3), (flip, 0, 0)),
    "palm34": ((0.45 * flip, 0.35, 1), (flip, 0, 0)),
    "back34": ((0.45 * flip, 0.35, -1), (flip, 0, 0)),
}
WORLD_VIEWS = {
    "wfront": ((0.25, -1, 0.3), (0, 0, 1)),
    "wright": ((1, -0.35, 0.25), (0, 0, 1)),
    "wleft": ((-1, -0.35, 0.25), (0, 0, 1)),
    "thumb": ((flip, 0, 0.15), (0, 0, 1)),
    "side": ((-flip, 0, 0.15), (0, 0, 1)),
}
palm = Vector([float(x) for x in o["palm"].split(",")])
times = [float(x) for x in o["t"].split(",")]
out_names = []
for t in times:
    set_time(o["clip"], t)
    H = hand_matrix()
    R = H.to_3x3()
    target = H @ (palm if o["hand"].startswith("Right") else Vector((-palm.x, palm.y, palm.z)))
    if wmeshes:
        if haft_r is None:
            haft_r = measure_haft_radius(target)
        p0, d = haft_axis()
        pts = hand_points()
        inside, gap_palm = 0.0, 1e9
        n_in = 0
        for p in pts:
            q = p - p0
            r = (q - d * q.dot(d)).length
            if r < haft_r:
                inside = max(inside, haft_r - r)
                n_in += 1
            gap_palm = min(gap_palm, r - haft_r)
        Ri = R.inverted()
        sect = {}
        for p in pts:
            q = p - p0
            along = q.dot(d)
            rv = q - d * along
            if abs((p0 + d * along - target).dot(d)) > 0.06:
                continue
            lv = Ri @ rv
            ang = math.degrees(math.atan2(lv.z, lv.y))
            k = int((ang + 180) // 45) * 45 - 180
            sect[k] = min(sect.get(k, 1e9), rv.length - haft_r)
        stxt = " ".join(f"{k}:{sect[k] * 1000:.1f}" if k in sect else f"{k}:-" for k in range(-180, 180, 45))
        print(f"CONTACT {o['clip']} t={t:.2f} haft_r {haft_r:.4f} deepest_inside {inside * 1000:.1f} mm "
              f"verts_inside {n_in}/{len(pts)} nearest_surface_gap {gap_palm * 1000:.1f} mm sectors_mm {stxt}")
    for vn in [v for v in o["views"].split(",") if v]:
        if vn in WORLD_VIEWS:
            dl, ul = WORLD_VIEWS[vn]
            dirw = Vector(dl).normalized()
            up = Vector(ul)
        else:
            dl, ul = VIEWS[vn]
            dirw = (R @ Vector(dl)).normalized()
            up = (R @ Vector(ul)).normalized()
        dist = float(o["dist"])
        cam.location = target + dirw * dist
        z = -dirw
        x = z.cross(up).normalized()
        y = x.cross(z).normalized()
        cam.matrix_world = Matrix((x, y, -z)).transposed().to_4x4()
        cam.matrix_world.translation = target + dirw * dist
        if o["near"]:
            cam_d.clip_start = max(0.01, dist - float(o["near"]))
        for ob, off in zip(lights, ((0.3, 0.4, 0.5), (-0.5, -0.2, 0.2), (0.0, -0.6, -0.3))):
            ob.location = target + (x * off[0] + y * off[1] + dirw * (0.5 + off[2])) * 1.2
            ob.rotation_euler = (target - ob.location).to_track_quat("-Z", "Y").to_euler()
        path = os.path.join(OUT, f"{STEM}_{o['clip']}_{t:.2f}_{vn}.png")
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        out_names.append(path)
print("CLOSEUP-DONE", len(out_names))
