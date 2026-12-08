import json
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB, OUTDIR = argv[0], argv[1]
opts = {"frames": 6, "res": 640, "clips": None, "stills_only": False, "weapon": None, "attach": None, "raw": None, "focus": None, "views": None, "clip_yaw": 35.0, "tag": ""}
i = 2
while i < len(argv):
    a = argv[i]
    if a == "--frames":
        opts["frames"] = int(argv[i + 1]); i += 2
    elif a == "--res":
        opts["res"] = int(argv[i + 1]); i += 2
    elif a == "--clips":
        opts["clips"] = argv[i + 1].split(","); i += 2
    elif a == "--stills-only":
        opts["stills_only"] = True; i += 1
    elif a == "--weapon":
        opts["weapon"] = argv[i + 1]; i += 2
    elif a == "--attach":
        opts["attach"] = json.loads(argv[i + 1]); i += 2
    elif a == "--focus":
        opts["focus"] = [float(x) for x in argv[i + 1].split(",")]; i += 2
    elif a == "--clip-yaw":
        opts["clip_yaw"] = float(argv[i + 1]); i += 2
    elif a == "--tag":
        opts["tag"] = argv[i + 1]; i += 2
    elif a == "--views":
        opts["views"] = [(v.split(":")[0], float(v.split(":")[1]), float(v.split(":")[2])) for v in argv[i + 1].split(",")]; i += 2
    elif a == "--raw":
        opts["raw"] = float(argv[i + 1]); i += 2
    else:
        i += 1
os.makedirs(OUTDIR, exist_ok=True)
STEM = os.path.splitext(os.path.basename(GLB))[0] + (("_" + opts["tag"]) if opts["tag"] else "")

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in [o for o in new if o.type == "MESH" and o.parent is None and not o.data.materials and o.name.startswith("Icosphere")]:
        new.remove(o)
        bpy.data.objects.remove(o)
    return new


objs = import_glb(GLB)
meshes = [o for o in objs if o.type == "MESH"]
arm = next((o for o in objs if o.type == "ARMATURE"), None)
actions = list(bpy.data.actions)
if opts["raw"] is not None:
    holder = bpy.data.objects.new("raw_holder", None)
    sc.collection.objects.link(holder)
    for o in objs:
        if o.parent is None:
            o.parent = holder
    holder.rotation_euler = (0, 0, math.radians(opts["raw"]))
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    zmin = min((o.evaluated_get(dg).matrix_world @ v.co).z for o in meshes for v in o.evaluated_get(dg).to_mesh().vertices)
    holder.location.z = -zmin
    bpy.context.view_layer.update()
if arm and arm.animation_data:
    for t in arm.animation_data.nla_tracks:
        t.mute = True

weapon_root = None
if opts["weapon"] and arm:
    wobjs = import_glb(opts["weapon"])
    for a in list(bpy.data.actions):
        if a not in actions:
            bpy.data.actions.remove(a)
    weapon_root = bpy.data.objects.new("weapon_root", None)
    sc.collection.objects.link(weapon_root)
    for o in wobjs:
        if o.parent is None:
            o.parent = weapon_root
    at = opts["attach"] or {"bone": "", "p": [0, 0, 0], "r": [0, 0, 0], "s": 1}
    bone = at["bone"]
    names = {b.name: b for b in arm.pose.bones}
    pb = names.get(bone) or next((b for b in arm.pose.bones if b.name.replace(":", "").replace(".", "") == bone), None)
    if pb is None:
        raise SystemExit(f"bone {bone} not in {list(names)[:60]}")
    weapon_root.parent = arm
    weapon_root.parent_type = "BONE"
    weapon_root.parent_bone = pb.name
    p = Vector(at.get("p", [0, 0, 0]))
    r = at.get("r", [0, 0, 0])
    s = at.get("s", 1)
    m_attach = Matrix.Translation(p) @ Euler(r, "ZYX").to_matrix().to_4x4() @ Matrix.Scale(s, 4)
    gltf_from_blender = Matrix.Rotation(math.radians(-90), 4, "X")
    weapon_root.matrix_parent_inverse = Matrix.Translation((0, -pb.bone.length, 0))
    weapon_root.matrix_basis = m_attach @ gltf_from_blender
    meshes += [o for o in wobjs if o.type == "MESH"]


def world_bbox(frame=None):
    if frame is not None:
        sc.frame_set(frame)
    dg = bpy.context.evaluated_depsgraph_get()
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in meshes:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        for v in me.vertices:
            w = mw @ v.co
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
        ev.to_mesh_clear()
    return lo, hi


def tri_count():
    n = 0
    for o in meshes:
        for p in o.data.polygons:
            n += len(p.vertices) - 2
    return n


def set_action(act):
    if not arm:
        return
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    try:
        if act.slots and ad.action_slot is None:
            ad.action_slot = act.slots[0]
    except AttributeError:
        pass
    fr = act.frame_range
    sc.frame_start, sc.frame_end = int(math.floor(fr[0])), int(math.ceil(fr[1]))


def pose_snapshot(frame):
    sc.frame_set(frame)
    return {b.name: (b.matrix.copy()) for b in arm.pose.bones}


def pose_diff(a, b):
    worst = 0.0
    for k in a:
        d = a[k].to_translation() - b[k].to_translation()
        q = a[k].to_quaternion().rotation_difference(b[k].to_quaternion())
        worst = max(worst, d.length * 10 + abs(q.angle))
    return worst


report = {"file": GLB, "triangles": tri_count(), "clips": {}}
fps = sc.render.fps
idle = next((a for a in actions if a.name.lower().startswith("idle")), actions[0] if actions else None)
if idle:
    set_action(idle)
lo, hi = world_bbox(sc.frame_start if idle else None)
report["bbox_rest"] = {"min": list(lo), "max": list(hi), "size": list(hi - lo)}

size = hi - lo
H = max(size.z, 0.3)
cx, cy = (lo.x + hi.x) / 2, (lo.y + hi.y) / 2
R = max(size.x, size.y, size.z)

bpy.ops.mesh.primitive_plane_add(size=max(40, R * 20), location=(cx, cy, 0))
ground = bpy.context.active_object
gm = bpy.data.materials.new("ground")
gm.use_nodes = True
bs = gm.node_tree.nodes["Principled BSDF"]
bs.inputs["Base Color"].default_value = (0.035, 0.04, 0.05, 1)
bs.inputs["Roughness"].default_value = 0.55
ground.data.materials.append(gm)

world = bpy.data.worlds.new("w")
sc.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.012, 0.016, 0.024, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0


def light(name, kind, color, energy, loc, target, size_=1.0):
    ld = bpy.data.lights.new(name, kind)
    ld.color = color
    ld.energy = energy
    if kind == "AREA":
        ld.size = size_
    o = bpy.data.objects.new(name, ld)
    sc.collection.objects.link(o)
    o.location = loc
    d = Vector(target) - Vector(loc)
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return o


tgt = (cx, cy, H * 0.55)
light("key", "AREA", (0.74, 0.84, 1.0), 900 * (H / 1.7) ** 2, (cx - 2.2 * H, cy - 2.6 * H, 2.4 * H), tgt, H * 1.2)
light("rim", "AREA", (1.0, 0.66, 0.32), 1100 * (H / 1.7) ** 2, (cx + 2.0 * H, cy + 2.4 * H, 1.6 * H), tgt, H * 0.8)
light("fill", "AREA", (0.5, 0.6, 0.75), 120 * (H / 1.7) ** 2, (cx + 2.5 * H, cy - 1.5 * H, 0.8 * H), tgt, H * 2)

cam_d = bpy.data.cameras.new("cam")
cam_d.lens = 70
cam = bpy.data.objects.new("cam", cam_d)
sc.collection.objects.link(cam)
sc.camera = cam

res = opts["res"]
sc.render.resolution_x = res
sc.render.resolution_y = res
for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        sc.render.engine = eng
        break
    except TypeError:
        continue
try:
    sc.eevee.taa_render_samples = 24
except AttributeError:
    pass
sc.view_settings.view_transform = "AgX" if "AgX" in [v for v in ("AgX",)] else "Standard"
sc.render.film_transparent = False
sc.render.image_settings.file_format = "PNG"


def place_cam(yaw_deg, extent_lo, extent_hi, elev=0.12):
    c = (extent_lo + extent_hi) / 2
    sz = extent_hi - extent_lo
    half = max(sz.z, max(sz.x, sz.y) * 0.9) * 0.62
    dist = half / math.tan(math.atan(18 / cam_d.lens)) * 1.05
    yaw = math.radians(yaw_deg)
    d = Vector((math.sin(yaw), -math.cos(yaw), elev)).normalized()
    cam.location = c + d * dist
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()


def render(path):
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


flo, fhi = lo.copy(), hi.copy()
if opts["focus"]:
    z0, z1 = opts["focus"]
    flo.z, fhi.z = lo.z + (hi.z - lo.z) * z0, lo.z + (hi.z - lo.z) * z1
    w = (fhi.z - flo.z) * 0.5
    flo.x, fhi.x = (lo.x + hi.x) / 2 - w, (lo.x + hi.x) / 2 + w
    flo.y, fhi.y = (lo.y + hi.y) / 2 - w, (lo.y + hi.y) / 2 + w
    STEM = STEM + f"_focus{int(z0*100)}"
for tag, yaw, el in (opts["views"] or [("front", 0, 0.12), ("34", 35, 0.12), ("back", 180, 0.12)]):
    place_cam(yaw, flo, fhi, elev=0.0 if opts["focus"] else el)
    render(os.path.join(OUTDIR, f"{STEM}_{tag}.png"))

if arm and actions and not opts["stills_only"]:
    for act in actions:
        if opts["clips"] and act.name not in opts["clips"]:
            continue
        set_action(act)
        f0, f1 = sc.frame_start, sc.frame_end
        n = opts["frames"]
        frames = [round(f0 + (f1 - f0) * k / (n - 1)) for k in range(n)] if n > 1 else [f0]
        boxes = [world_bbox(f) for f in frames]
        ulo = Vector((min(b[0].x for b in boxes), min(b[0].y for b in boxes), 0))
        uhi = Vector((max(b[1].x for b in boxes), max(b[1].y for b in boxes), max(b[1].z for b in boxes)))
        place_cam(opts["clip_yaw"], ulo, uhi)
        info = {"duration": round((f1 - f0) / fps, 3), "frames": [f0, f1], "samples": []}
        root = arm.pose.bones[0]
        for k, f in enumerate(frames):
            blo, bhi = boxes[k]
            sc.frame_set(f)
            hips = arm.matrix_world @ root.head
            info["samples"].append({"frame": f, "t": round((f - f0) / fps, 3), "min_z": round(blo.z, 4), "max_z": round(bhi.z, 4),
                                    "root": [round(hips.x, 3), round(hips.y, 3), round(hips.z, 3)]})
            render(os.path.join(OUTDIR, f"{STEM}_clip_{act.name}_{k}.png"))
        info["loop_pop"] = round(pose_diff(pose_snapshot(f0), pose_snapshot(f1)), 4)
        report["clips"][act.name] = info

with open(os.path.join(OUTDIR, f"{STEM}_report.json"), "w") as f:
    json.dump(report, f, indent=1)
print("RENDER-DONE", json.dumps({"tris": report["triangles"], "size": report["bbox_rest"]["size"], "clips": list(report["clips"])}))
