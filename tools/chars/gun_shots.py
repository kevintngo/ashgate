import json
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB, OUTDIR, TAG = argv[0], argv[1], argv[2]
o = {"weapon": None, "attach": None, "clip": None, "times": None, "frames": 6, "views": "q34:35:0.15", "frame": "body",
     "pad": 0.15, "res": 640, "lens": 70.0, "marker": None, "hide_weapon": False, "isolate": None, "contact": None,
     "hand_views": None, "collide": False, "no_render": False, "no_floor": False}
i = 3
while i < len(argv):
    k = argv[i][2:].replace("-", "_")
    if k in ("hide_weapon", "collide", "no_render", "no_floor"):
        o[k] = True
        i += 1
        continue
    v = argv[i + 1]
    if k in ("attach", "marker"):
        o[k] = json.loads(v)
    elif k == "times":
        o[k] = [float(x) for x in v.split(",")]
    elif k in ("frames", "res"):
        o[k] = int(v)
    elif k in ("pad", "lens"):
        o[k] = float(v)
    else:
        o[k] = v
    i += 2
os.makedirs(OUTDIR, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
FPS = 30
sc.render.fps = FPS


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [x for x in bpy.data.objects if x not in before]
    for x in [x for x in new if x.type == "MESH" and x.parent is None and not x.data.materials and x.name.startswith("Icosphere")]:
        new.remove(x)
        bpy.data.objects.remove(x)
    return new


objs = import_glb(GLB)
meshes = [x for x in objs if x.type == "MESH"]
arm = next((x for x in objs if x.type == "ARMATURE"), None)
model_actions = set(bpy.data.actions)
if o["isolate"]:
    import bmesh
    keep = o["isolate"].split(",")
    for me_o in [x for x in meshes if x.vertex_groups]:
        gids = {me_o.vertex_groups[b].index for b in keep if b in me_o.vertex_groups}
        bm = bmesh.new()
        bm.from_mesh(me_o.data)
        dl = bm.verts.layers.deform.active
        drop = [f for f in bm.faces if not any(max((v[dl].get(g, 0.0) for g in gids), default=0.0) > 0.3 for v in f.verts)]
        bmesh.ops.delete(bm, geom=drop, context="FACES")
        bm.to_mesh(me_o.data)
        bm.free()

dur = 0.0
if o["clip"]:
    act = bpy.data.actions.get(o["clip"]) or next((a for a in bpy.data.actions if a.name.split(".")[0] == o["clip"]), None)
    anim_objs = [x for x in objs if x.animation_data]
    found = False
    for ob in anim_objs:
        ad = ob.animation_data
        for t in ad.nla_tracks:
            t.mute = True
        hit = next((t for t in ad.nla_tracks if t.name.split(".")[0] == o["clip"]), None)
        if hit is not None and hit.strips:
            a = hit.strips[0].action
            ad.action = a
            try:
                ad.action_slot = hit.strips[0].action_slot
            except AttributeError:
                pass
            found = True
            f0, f1 = a.frame_range
            dur = max(dur, (f1 - f0) / FPS)
        else:
            ad.action = None
    if not found and act is not None and arm:
        ad = arm.animation_data or arm.animation_data_create()
        ad.action = act
        try:
            ad.action_slot = act.slots[0]
        except (AttributeError, IndexError):
            pass
        f0, f1 = act.frame_range
        dur = (f1 - f0) / FPS
        found = True
    if not found:
        raise SystemExit(f"no clip {o['clip']}")
times = o["times"] if o["times"] is not None else ([dur * k / (o["frames"] - 1) for k in range(o["frames"])] if o["frames"] > 1 else [0.0])

weapon_root = None
wmeshes = []
GLTF_FROM_BLENDER = Matrix.Rotation(math.radians(-90), 4, "X")
if o["weapon"]:
    wobjs = import_glb(o["weapon"])
    for a in list(bpy.data.actions):
        if a not in model_actions:
            bpy.data.actions.remove(a)
    weapon_root = bpy.data.objects.new("weapon_root", None)
    sc.collection.objects.link(weapon_root)
    for x in wobjs:
        if x.parent is None:
            x.parent = weapon_root
    at = o["attach"]
    pb = arm.pose.bones[at["bone"]]
    weapon_root.parent = arm
    weapon_root.parent_type = "BONE"
    weapon_root.parent_bone = pb.name
    weapon_root.matrix_parent_inverse = Matrix.Translation((0, -pb.bone.length, 0))
    weapon_root.matrix_basis = (Matrix.Translation(Vector(at["p"])) @ Euler(at["r"], "ZYX").to_matrix().to_4x4()
                                @ Matrix.Scale(at.get("s", 1), 4) @ GLTF_FROM_BLENDER)
    wmeshes = [x for x in wobjs if x.type == "MESH"]
    if o["hide_weapon"]:
        for x in wmeshes:
            x.hide_render = True

marker = None
if o["marker"]:
    mk = o["marker"]
    holder = bpy.data.objects.new("marker_root", None)
    sc.collection.objects.link(holder)
    if mk["on"] == "weapon":
        holder.parent = weapon_root
    else:
        node = next(x for x in objs if x.name.split(".")[0] == mk["on"].split(":", 1)[1])
        holder.parent = node
        holder.matrix_parent_inverse = Matrix.Identity(4)
        holder.matrix_basis = Matrix.Identity(4)
    p = Vector(mk["p"])
    d = Vector(mk["dir"]).normalized()
    p = Vector((p.x, -p.z, p.y))
    d = Vector((d.x, -d.z, d.y))
    red = bpy.data.materials.new("marker")
    red.use_nodes = True
    bsdf = red.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1.0, 0.05, 0.02, 1)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.08, 0.02, 1)
    bsdf.inputs["Emission Strength"].default_value = 6.0
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.012, segments=12, ring_count=8, location=(0, 0, 0))
    ball = bpy.context.active_object
    ball.data.materials.append(red)
    ball.parent = holder
    ball.location = p
    L = 0.32
    bpy.ops.mesh.primitive_cylinder_add(radius=0.0035, depth=L, vertices=8, location=(0, 0, 0))
    rod = bpy.context.active_object
    rod.data.materials.append(red)
    rod.parent = holder
    rod.rotation_mode = "QUATERNION"
    rod.rotation_quaternion = d.to_track_quat("Z", "Y")
    rod.location = p + d * (L / 2)
    marker = (holder, p, d)


def at_time(t):
    f = t * FPS
    fi = int(math.floor(f))
    sc.frame_set(fi, subframe=f - fi)
    bpy.context.view_layer.update()


def world_pts(objs_):
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for x in objs_:
        ev = x.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        pts += [mw @ v.co for v in me.vertices]
        ev.to_mesh_clear()
    return pts


def bbox(pts):
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def contact(bone):
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    vs, fs = [], []
    for x in wmeshes:
        ev = x.evaluated_get(dg)
        me = ev.to_mesh()
        base = len(vs)
        vs += [ev.matrix_world @ v.co for v in me.vertices]
        fs += [[base + i for i in poly.vertices] for poly in me.polygons]
        ev.to_mesh_clear()
    tree = BVHTree.FromPolygons(vs, fs)
    inside, near, gap = [], 0, 1e9
    deep = []
    for me_o in [x for x in meshes if x.vertex_groups and bone in x.vertex_groups]:
        gi = me_o.vertex_groups[bone].index
        idx = [v.index for v in me_o.data.vertices if any(g.group == gi and g.weight > 0.5 for g in v.groups)]
        ev = me_o.evaluated_get(dg)
        me = ev.to_mesh()
        for k in idx:
            pw = ev.matrix_world @ me.vertices[k].co
            loc, nrm, _, dist = tree.find_nearest(pw, 0.2)
            if loc is None:
                continue
            sd = dist if (pw - loc).dot(nrm) >= 0 else -dist
            if sd < 0:
                inside.append(-sd)
                if -sd > 0.004:
                    wl = wmeshes[0].matrix_world.inverted() @ loc
                    hb_ = arm.pose.bones[bone]
                    hl = (arm.matrix_world @ hb_.matrix).inverted() @ pw
                    deep.append((round(-sd * 1000, 1), [round(x, 3) for x in wl], [round(x, 3) for x in hl], k))
            if abs(sd) < 0.004:
                near += 1
            if sd >= 0:
                gap = min(gap, sd)
        ev.to_mesh_clear()
    inside.sort()
    return {"hand_verts_inside": len(inside), "max_inside_mm": round(1000 * (inside[-1] if inside else 0.0), 1),
            "p95_inside_mm": round(1000 * (inside[int(0.95 * (len(inside) - 1))] if inside else 0.0), 1),
            "touching_verts": near, "nearest_gap_mm": round(1000 * gap, 1) if gap < 1e9 else None,
            "deepest": sorted(deep, reverse=True)[:6]}


DOM = {}


def dominant(me_o):
    if me_o.name not in DOM:
        names = {g.index: g.name for g in me_o.vertex_groups}
        DOM[me_o.name] = [names[max(v.groups, key=lambda g: g.weight).group] if v.groups else "" for v in me_o.data.vertices]
    return DOM[me_o.name]


HANDS = ("RightHand", "LeftHand")


def collide():
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    gv, gf = [], []
    for x in wmeshes:
        ev = x.evaluated_get(dg)
        me = ev.to_mesh()
        base = len(gv)
        gv += [ev.matrix_world @ v.co for v in me.vertices]
        gf += [[base + i for i in poly.vertices] for poly in me.polygons]
        ev.to_mesh_clear()
    gtree = BVHTree.FromPolygons(gv, gf)
    gpts = list(gv) + [sum((gv[i] for i in f), Vector()) / len(f) for f in gf]
    glo = Vector((min(p.x for p in gv), min(p.y for p in gv), min(p.z for p in gv))) - Vector((0.05,) * 3)
    ghi = Vector((max(p.x for p in gv), max(p.y for p in gv), max(p.z for p in gv))) + Vector((0.05,) * 3)
    worst_in_body, worst_in_gun = (0.0, ""), (0.0, "")
    n_in_body = n_in_gun = 0
    for me_o in [x for x in meshes if x.vertex_groups]:
        dom = dominant(me_o)
        ev = me_o.evaluated_get(dg)
        me = ev.to_mesh()
        bv = [ev.matrix_world @ v.co for v in me.vertices]
        bf = [list(poly.vertices) for poly in me.polygons]
        ev.to_mesh_clear()
        btree = BVHTree.FromPolygons(bv, bf)
        for p in gpts:
            loc, nrm, fi, dist = btree.find_nearest(p, 0.06)
            if loc is None or (p - loc).dot(nrm) >= 0:
                continue
            bone = dom[min(bf[fi], key=lambda k: (bv[k] - loc).length)]
            if bone in HANDS:
                continue
            n_in_body += 1
            if dist > worst_in_body[0]:
                worst_in_body = (dist, bone, p.copy())
        for k, p in enumerate(bv):
            if dom[k] in HANDS or not (glo.x < p.x < ghi.x and glo.y < p.y < ghi.y and glo.z < p.z < ghi.z):
                continue
            loc, nrm, fi, dist = gtree.find_nearest(p, 0.06)
            if loc is None or (p - loc).dot(nrm) >= 0:
                continue
            n_in_gun += 1
            if dist > worst_in_gun[0]:
                worst_in_gun = (dist, dom[k])
    at = None
    if len(worst_in_body) > 2:
        at = [round(x, 3) for x in (wmeshes[0].matrix_world.inverted() @ worst_in_body[2])]
    return {"gun_pts_in_body": n_in_body, "gun_in_body_mm": round(1000 * worst_in_body[0], 1), "gun_in_body_bone": worst_in_body[1],
            "gun_in_body_at": at,
            "body_verts_in_gun": n_in_gun, "body_in_gun_mm": round(1000 * worst_in_gun[0], 1), "body_in_gun_bone": worst_in_gun[1]}


rep = {"times": times, "frames": []}
lo = Vector((1e9,) * 3)
hi = Vector((-1e9,) * 3)
for t in times:
    at_time(t)
    if o["frame"] == "body":
        pts = world_pts(meshes + wmeshes)
    elif o["frame"].startswith("bone:"):
        pbn = arm.pose.bones[o["frame"][5:]]
        hd, tl = arm.matrix_world @ pbn.head, arm.matrix_world @ pbn.tail
        pts = [hd, tl, (hd + tl) / 2]
    elif o["frame"].startswith("node:"):
        node = next(x for x in objs if x.name.split(".")[0] == o["frame"][5:])
        pts = world_pts([node]) if node.type == "MESH" else [node.matrix_world.to_translation()]
    else:
        pts = world_pts(wmeshes) if wmeshes else []
        if o["frame"] == "hands" and arm:
            for hb in ("RightHand", "LeftHand"):
                pbn = arm.pose.bones.get(hb)
                if pbn:
                    pts += [arm.matrix_world @ pbn.head, arm.matrix_world @ pbn.tail]
    blo, bhi = bbox(pts)
    lo = Vector(map(min, lo, blo))
    hi = Vector(map(max, hi, bhi))
    fr = {"t": round(t, 3)}
    if wmeshes:
        wl, _ = bbox(world_pts(wmeshes))
        fr["weapon_low_z"] = round(wl.z, 4)
    if marker:
        mw = marker[0].matrix_world
        fr["muzzle"] = [round(x, 4) for x in (mw @ marker[1])]
        fr["dir"] = [round(x, 4) for x in (mw.to_3x3() @ marker[2]).normalized()]
    if o["contact"] and wmeshes:
        fr["contact"] = {b: contact(b) for b in o["contact"].split(",")}
    if o["collide"] and wmeshes:
        fr["collide"] = collide()
    rep["frames"].append(fr)
pad = Vector((o["pad"],) * 3)
lo -= pad
hi += pad
if o["frame"] == "body":
    lo.z = 0.0

size = hi - lo
H = max(size.z, size.x, size.y, 0.3)
cx, cy, cz = (lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2
bpy.ops.mesh.primitive_plane_add(size=60, location=(cx, cy, 0))
ground = bpy.context.active_object
gm = bpy.data.materials.new("ground")
gm.use_nodes = True
gb = gm.node_tree.nodes["Principled BSDF"]
gb.inputs["Base Color"].default_value = (0.035, 0.04, 0.05, 1)
gb.inputs["Roughness"].default_value = 0.55
ground.data.materials.append(gm)
if o["no_floor"]:
    ground.hide_render = True
world = bpy.data.worlds.new("w")
sc.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.03, 0.036, 0.05, 1)


def light(name, kind, color, energy, loc, target, size_=1.0):
    ld = bpy.data.lights.new(name, kind)
    ld.color = color
    ld.energy = energy
    if kind == "AREA":
        ld.size = size_
    ob = bpy.data.objects.new(name, ld)
    sc.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


Hs = 1.8
tgt = (cx, cy, cz)
light("key", "AREA", (0.78, 0.86, 1.0), 900, (cx - 2.2 * Hs, cy - 2.6 * Hs, 2.2 * Hs), tgt, Hs * 1.2)
light("rim", "AREA", (1.0, 0.68, 0.36), 1000, (cx + 2.0 * Hs, cy + 2.4 * Hs, 1.6 * Hs), tgt, Hs * 0.8)
light("fill", "AREA", (0.55, 0.62, 0.75), 220, (cx + 2.5 * Hs, cy - 1.5 * Hs, 0.8 * Hs), tgt, Hs * 2)
light("top", "AREA", (0.9, 0.92, 1.0), 160, (cx, cy, cz + 2.5), tgt, 2.0)
cam_d = bpy.data.cameras.new("cam")
cam_d.lens = o["lens"]
cam = bpy.data.objects.new("cam", cam_d)
sc.collection.objects.link(cam)
sc.camera = cam
sc.render.resolution_x = sc.render.resolution_y = o["res"]
sc.render.engine = "BLENDER_EEVEE"
try:
    sc.eevee.taa_render_samples = 24
except AttributeError:
    pass
sc.view_settings.view_transform = "AgX"
sc.render.image_settings.file_format = "PNG"

if o["no_render"]:
    with open(os.path.join(OUTDIR, f"{TAG}.json"), "w") as f:
        json.dump(rep, f, indent=1)
    print("GUNSHOTS-DONE", TAG, 0)
    raise SystemExit(0)
outs = []
HV = {"palm": (0, 0.25, 1), "back": (0, 0.25, -1), "thumb": (1, 0.2, 0.25), "pinky": (-1, 0.2, 0.25), "tip": (0, 1, 0.3),
      "palm34": (0.7, 0.3, 0.8), "back34": (0.7, 0.3, -0.8), "under": (-0.6, -0.4, 0.7)}
at_time(times[0])
for vspec in o["views"].split(","):
    name, yaw, elev = (vspec.split(":") + ["0", "0"])[:3]
    if o["hand_views"]:
        pbn = arm.pose.bones[o["hand_views"]]
        Rb = (arm.matrix_world @ pbn.matrix).to_3x3().normalized()
        hv = Vector(HV[name])
        if o["hand_views"].startswith("Left"):
            hv.x = -hv.x
        d = (Rb @ hv).normalized()
    else:
        yaw, elev = math.radians(float(yaw)), float(elev)
        d = Vector((math.sin(yaw), -math.cos(yaw), elev)).normalized()
    half = max(size.length * 0.5, 0.15)
    dist = half / math.tan(math.atan(18 / cam_d.lens)) * 1.02
    c = Vector((cx, cy, cz))
    cam.location = c + d * dist
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_d.clip_start = 0.02
    for k, t in enumerate(times):
        at_time(t)
        path = os.path.join(OUTDIR, f"{TAG}_{name}_{k}.png")
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        outs.append(path)
rep["images"] = [os.path.basename(x) for x in outs]
rep["duration"] = round(dur, 3)
with open(os.path.join(OUTDIR, f"{TAG}.json"), "w") as f:
    json.dump(rep, f, indent=1)
print("GUNSHOTS-DONE", TAG, len(outs))
