import math
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB, OUT = argv[0], argv[1]


def arg(name, default, cast=float):
    return cast(argv[argv.index(name) + 1]) if name in argv else default


target = Vector([float(x) for x in arg("--target", "0,0,0.45", str).split(",")])
dist, lens, elev, yaw, res = arg("--dist", 1.0), arg("--lens", 50.0), arg("--elev", 0.0), arg("--yaw", 0.0), int(arg("--res", 512))
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=GLB)
for o in list(bpy.data.objects):
    if o.type == "MESH" and o.name.startswith("Icosphere"):
        bpy.data.objects.remove(o)

w = bpy.data.worlds.new("w")
sc.world = w
w.use_nodes = True
bg = w.node_tree.nodes["Background"]
g = [((c / 255 + 0.055) / 1.055) ** 2.4 for c in (0x12, 0x16, 0x1c)]
bg.inputs["Color"].default_value = (*g, 1)
bg.inputs["Strength"].default_value = 1.0

y = math.radians(yaw)
d = Vector((math.sin(y), -math.cos(y), elev)).normalized()
cam_d = bpy.data.cameras.new("cam")
cam_d.lens = lens
cam = bpy.data.objects.new("cam", cam_d)
sc.collection.objects.link(cam)
cam.location = target + d * dist
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
sc.camera = cam


def light(name, kind, energy, color, loc, size=1.0):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.color = color
    if kind == "AREA":
        ld.size = size
    lo = bpy.data.objects.new(name, ld)
    sc.collection.objects.link(lo)
    lo.location = target + Vector(loc)
    lo.rotation_euler = (target - lo.location).to_track_quat("-Z", "Y").to_euler()


light("key", "AREA", 55.0, (1.0, 0.86, 0.7), (-0.9, -1.1, 0.9), 1.2)
light("rim", "AREA", 45.0, (0.62, 0.78, 1.0), (1.1, 0.6, 0.5), 0.8)
light("fill", "AREA", 5.0, (0.8, 0.85, 1.0), (0.2, -1.2, -0.6), 1.5)

clip = arg("--clip", None, str)
if clip:
    for o in bpy.data.objects:
        ad = o.animation_data
        if not ad:
            continue
        for tr in ad.nla_tracks:
            tr.mute = tr.name != clip
    sc.frame_set(int(round(arg("--time", 0.0) * 24)))

sc.render.engine = "BLENDER_EEVEE"
sc.render.resolution_x = sc.render.resolution_y = res
sc.render.film_transparent = False
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.render.filepath = OUT
bpy.ops.render.render(write_still=True)
print("[portrait] wrote", OUT)
