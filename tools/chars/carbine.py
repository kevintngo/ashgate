import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TEX = int(argv[argv.index("--tex") + 1]) if "--tex" in argv else 512
OUT = argv[argv.index("--out") + 1] if "--out" in argv else os.path.join(ROOT, "art-src", "chars", "build", "carbine.glb")
FPS = 30

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


COL = {
    "charcoal": lin("#2c2f34"),
    "slate": lin("#4b5560"),
    "rubber": lin("#1f2124"),
    "steel": lin("#383d43"),
    "port": lin("#121315"),
}
WEAR = lin("#9aa3ab")
GRIME = lin("#15161a")

RAKE = math.radians(14.0)
U_GRIP = Vector((0.0, -math.sin(RAKE), math.cos(RAKE)))

parts = []


def box(name, x0, x1, y0, y1, z0, z1, col, bevel=0.004, shape=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        x = x0 if v.co.x < 0 else x1
        y = y0 if v.co.y < 0 else y1
        z = z0 if v.co.z < 0 else z1
        v.co = Vector((x, y, z))
        if shape:
            v.co = shape(v.co)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    sc.collection.objects.link(o)
    if bevel:
        md = o.modifiers.new("bev", "BEVEL")
        md.width = bevel
        md.segments = 1
        md.limit_method = "NONE"
        md.harden_normals = True
    parts.append((o, col))
    return o


def cyl(name, p0, p1, r0, r1=None, col="steel", n=12, cap_bevel=0.0):
    r1 = r0 if r1 is None else r1
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=n, radius1=r0, radius2=r1, depth=d.length)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    sc.collection.objects.link(o)
    o.matrix_world = Matrix.Translation((p0 + p1) / 2) @ d.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4()
    if cap_bevel:
        md = o.modifiers.new("bev", "BEVEL")
        md.width = cap_bevel
        md.segments = 1
        md.limit_method = "ANGLE"
        md.angle_limit = math.radians(50)
        md.harden_normals = True
    parts.append((o, col))
    return o


RZ0, RZ1 = 0.042, 0.118
box("receiver", -0.028, 0.028, -0.17, 0.075, RZ0, RZ1, "charcoal", bevel=0.006)
box("top_cover", -0.020, 0.020, -0.15, 0.05, RZ1 - 0.002, 0.131, "slate", bevel=0.004)
box("rear_sight", -0.012, 0.012, 0.018, 0.046, 0.129, 0.150, "charcoal", bevel=0.003)
box("port", -0.0296, -0.026, -0.068, -0.006, 0.077, 0.104, "port", bevel=0.0)
cyl("charging_knob", (0.026, -0.105, 0.101), (0.046, -0.105, 0.101), 0.0065, col="charcoal", n=8, cap_bevel=0.002)

GRIP_S = (-0.058, 0.052)
gw, gd = 0.0130, 0.0175
fwd_g = Vector((0.0, -math.cos(RAKE), -math.sin(RAKE)))


def grip_shape(v):
    s = GRIP_S[0] if v.z < 0 else GRIP_S[1]
    x = gw if v.x > 0 else -gw
    f = gd if v.y < 0 else -gd
    p = U_GRIP * s + fwd_g * f + Vector((x, 0, 0))
    if s > 0:
        p.z = max(p.z, RZ0 + 0.004)
    return p


box("grip", -1, 1, -1, 1, -1, 1, "rubber", bevel=0.007, shape=grip_shape)
box("guard_bar", -0.006, 0.006, -0.075, -0.012, 0.000, 0.009, "charcoal", bevel=0.002)
box("guard_post", -0.006, 0.006, -0.077, -0.066, 0.000, RZ0 + 0.003, "charcoal", bevel=0.002)
box("trigger", -0.003, 0.003, -0.040, -0.031, 0.016, RZ0 + 0.002, "steel", bevel=0.001)

MAG_LEAN = math.radians(8)


def mag_shape(v):
    if v.z < RZ0:
        v = v.copy()
        v.y -= (RZ0 - v.z) * math.tan(MAG_LEAN)
    return v


box("magazine", -0.0165, 0.0165, -0.122, -0.086, -0.068, RZ0 + 0.004, "charcoal", bevel=0.004, shape=mag_shape)
box("mag_base", -0.0195, 0.0195, -0.127 - 0.111 * math.tan(MAG_LEAN), -0.083 - 0.111 * math.tan(MAG_LEAN), -0.078, -0.066,
    "slate", bevel=0.003)

box("handguard", -0.027, 0.027, -0.34, -0.168, 0.054, 0.117, "slate", bevel=0.005)
box("front_sight", -0.006, 0.006, -0.322, -0.304, 0.114, 0.140, "charcoal", bevel=0.002)
for yc in (-0.205, -0.237, -0.269, -0.301):
    for sx in (-1, 1):
        box("vent", min(sx * 0.0262, sx * 0.0276), max(sx * 0.0262, sx * 0.0276), yc - 0.0085, yc + 0.0085, 0.074, 0.099,
            "port", bevel=0.0)
FG_Y = -0.235
FG_Z = (0.048, -0.082)
box("fore_mount", -0.019, 0.019, FG_Y - 0.022, FG_Y + 0.022, 0.044, 0.058, "charcoal", bevel=0.003)
FG_R = 0.0185
cyl("fore_grip", (0, FG_Y, FG_Z[0]), (0, FG_Y, FG_Z[1]), FG_R, FG_R - 0.001, col="rubber", n=12, cap_bevel=0.003)
cyl("fore_cap", (0, FG_Y, FG_Z[1] + 0.002), (0, FG_Y, FG_Z[1] - 0.008), FG_R + 0.003, FG_R + 0.0015, col="charcoal", n=12, cap_bevel=0.002)

BZ = 0.092
cyl("barrel", (0, -0.335, BZ), (0, -0.404, BZ), 0.0125, col="steel", n=12)
box("muzzle", -0.019, 0.019, -0.430, -0.400, BZ - 0.019, BZ + 0.019, "charcoal", bevel=0.004)
MUZZLE = Vector((0.0, -0.431, BZ))

LZ = 0.064
box("lamp_bracket", -0.006, 0.006, -0.372, -0.346, LZ + 0.006, BZ - 0.008, "charcoal", bevel=0.0015)
cyl("lamp", (0, -0.338, LZ), (0, -0.386, LZ), 0.0105, 0.0115, col="charcoal", n=12, cap_bevel=0.0015)
LENS = Vector((0.0, -0.3875, LZ))

SY0, SY1 = 0.072, 0.252


def stock_shape(v):
    t = (v.y - SY0) / (SY1 - SY0)
    top = 0.113 - 0.006 * t
    bot = 0.050 - 0.058 * t
    v = v.copy()
    v.z = top if v.z > 0.08 else bot
    return v


box("stock", -0.019, 0.019, SY0, SY1, 0.05, 0.11, "slate", bevel=0.005, shape=stock_shape)
box("butt_pad", -0.0225, 0.0225, SY1 - 0.004, 0.272, -0.016, 0.115, "rubber", bevel=0.005)
BUTT = Vector((0.0, 0.272, 0.050))

for o, col in parts:
    bpy.context.view_layer.objects.active = o
    for md in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=md.name)
    o.data.transform(o.matrix_world)
    o.matrix_world = Matrix.Identity(4)
    a = o.data.color_attributes.new("paint", "FLOAT_COLOR", "CORNER")
    c = COL[col]
    for d in a.data:
        d.color = (*c, 1.0)
lens_bm = bmesh.new()
bmesh.ops.create_circle(lens_bm, cap_ends=True, cap_tris=False, segments=12, radius=0.0085)
lens_me = bpy.data.meshes.new("lens")
lens_bm.to_mesh(lens_me)
lens_bm.free()
lens = bpy.data.objects.new("lens", lens_me)
sc.collection.objects.link(lens)
lens.data.transform(Matrix.Translation(LENS) @ Matrix.Rotation(math.radians(90), 4, "X"))
lens.data.flip_normals() if lens.data.polygons[0].normal.y > 0 else None

bpy.ops.object.select_all(action="DESELECT")
for o, _ in parts:
    o.select_set(True)
body = parts[0][0]
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body.name = body.data.name = "carbine"
lens.name = "lens"

bm = bmesh.new()
bm.from_mesh(body.data)
for e in bm.edges:
    e.smooth = not (e.is_manifold and e.calc_face_angle(0.0) > math.radians(35)) and e.is_manifold
for f in bm.faces:
    f.smooth = True
bm.to_mesh(body.data)
bm.free()
lens.data.polygons[0].use_smooth = False

bpy.ops.object.select_all(action="DESELECT")
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.02, area_weight=0.0, scale_to_bounds=True)
bpy.ops.object.mode_set(mode="OBJECT")

img = bpy.data.images.new("carbine_base", TEX, TEX, alpha=False)
img.colorspace_settings.name = "sRGB"

paint = bpy.data.materials.new("carbine_paint_bake")
paint.use_nodes = True
nt = paint.node_tree
nt.nodes.clear()
N = nt.nodes.new
L = nt.links.new
out = N("ShaderNodeOutputMaterial")
emit = N("ShaderNodeEmission")
attr = N("ShaderNodeAttribute")
attr.attribute_name = "paint"
bev = N("ShaderNodeBevel")
bev.samples = 16
bev.inputs["Radius"].default_value = 0.0035
geo = N("ShaderNodeNewGeometry")
dot = N("ShaderNodeVectorMath")
dot.operation = "DOT_PRODUCT"
L(bev.outputs["Normal"], dot.inputs[0])
L(geo.outputs["Normal"], dot.inputs[1])
edge = N("ShaderNodeMapRange")
edge.inputs["From Min"].default_value = 0.995
edge.inputs["From Max"].default_value = 0.93
L(dot.outputs["Value"], edge.inputs["Value"])
noise = N("ShaderNodeTexNoise")
noise.inputs["Scale"].default_value = 90.0
noise.inputs["Detail"].default_value = 6.0
nmask = N("ShaderNodeMapRange")
nmask.inputs["From Min"].default_value = 0.42
nmask.inputs["From Max"].default_value = 0.62
L(noise.outputs["Fac"], nmask.inputs["Value"])
wear = N("ShaderNodeMath")
wear.operation = "MULTIPLY"
wear.use_clamp = True
L(edge.outputs["Result"], wear.inputs[0])
L(nmask.outputs["Result"], wear.inputs[1])
mix_w = N("ShaderNodeMix")
mix_w.data_type = "RGBA"
mix_w.inputs["B"].default_value = (*WEAR, 1)
L(attr.outputs["Color"], mix_w.inputs["A"])
wear_amt = N("ShaderNodeMath")
wear_amt.operation = "MULTIPLY"
wear_amt.inputs[1].default_value = 0.85
L(wear.outputs["Value"], wear_amt.inputs[0])
L(wear_amt.outputs["Value"], mix_w.inputs["Factor"])
mott = N("ShaderNodeTexNoise")
mott.inputs["Scale"].default_value = 18.0
mott.inputs["Detail"].default_value = 3.0
mott_r = N("ShaderNodeMapRange")
mott_r.inputs["To Min"].default_value = 0.86
mott_r.inputs["To Max"].default_value = 1.14
L(mott.outputs["Fac"], mott_r.inputs["Value"])
mul_m = N("ShaderNodeMix")
mul_m.data_type = "RGBA"
mul_m.blend_type = "MULTIPLY"
mul_m.inputs["Factor"].default_value = 1.0
L(mix_w.outputs["Result"], mul_m.inputs["A"])
comb = N("ShaderNodeCombineColor")
for k in ("Red", "Green", "Blue"):
    L(mott_r.outputs["Result"], comb.inputs[k])
L(comb.outputs["Color"], mul_m.inputs["B"])
ao = N("ShaderNodeAmbientOcclusion")
ao.only_local = True
ao.samples = 16
ao.inputs["Distance"].default_value = 0.02
grime = N("ShaderNodeMix")
grime.data_type = "RGBA"
grime.inputs["A"].default_value = (*GRIME, 1)
L(mul_m.outputs["Result"], grime.inputs["B"])
ao_r = N("ShaderNodeMapRange")
ao_r.inputs["From Min"].default_value = 0.3
ao_r.inputs["From Max"].default_value = 0.95
ao_r.inputs["To Min"].default_value = 0.45
L(ao.outputs["AO"], ao_r.inputs["Value"])
L(ao_r.outputs["Result"], grime.inputs["Factor"])
L(grime.outputs["Result"], emit.inputs["Color"])
L(emit.outputs["Emission"], out.inputs["Surface"])
tex_node = N("ShaderNodeTexImage")
tex_node.image = img
nt.nodes.active = tex_node
body.data.materials.clear()
body.data.materials.append(paint)

sc.render.engine = "CYCLES"
sc.cycles.device = "CPU"
sc.cycles.samples = 16
sc.render.bake.margin = 6
bpy.ops.object.bake(type="EMIT", margin=6)
tex_dir = os.path.join(ROOT, "art-src", "chars", "build", "tex")
os.makedirs(tex_dir, exist_ok=True)
img.filepath_raw = os.path.join(tex_dir, "carbine_base.png")
img.file_format = "PNG"
img.save()

mat = bpy.data.materials.new("carbine_mat")
mat.use_nodes = True
b = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
t = mat.node_tree.nodes.new("ShaderNodeTexImage")
t.image = img
mat.node_tree.links.new(t.outputs["Color"], b.inputs["Base Color"])
b.inputs["Metallic"].default_value = 0.35
b.inputs["Roughness"].default_value = 0.58
body.data.materials.clear()
body.data.materials.append(mat)
body.data.color_attributes.remove(body.data.color_attributes["paint"])

lmat = bpy.data.materials.new("carbine_lamp")
lmat.use_nodes = True
lb = next(n for n in lmat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
amber = lin("#ffae3a")
lb.inputs["Base Color"].default_value = (*amber, 1)
lb.inputs["Emission Color"].default_value = (*amber, 1)
lb.inputs["Emission Strength"].default_value = 3.0
lb.inputs["Roughness"].default_value = 0.3
lens.data.materials.append(lmat)

bpy.ops.object.select_all(action="DESELECT")
lens.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body.name = body.data.name = "carbine"

tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
lo = Vector([min(v.co[i] for v in body.data.vertices) for i in range(3)])
hi = Vector([max(v.co[i] for v in body.data.vertices) for i in range(3)])
print("[carbine] triangles", tris, "bbox", [round(x, 4) for x in lo], [round(x, 4) for x in hi], "length", round(hi.y - lo.y, 3))

sc.render.fps = FPS
body.rotation_mode = "QUATERNION"
body.animation_data_create()
act = bpy.data.actions.new("idle")
body.animation_data.action = act
for f in (0, FPS):
    body.keyframe_insert("location", frame=f)
    body.keyframe_insert("rotation_quaternion", frame=f)
body.animation_data.action = None
tr = body.animation_data.nla_tracks.new()
tr.name = "idle"
st = tr.strips.new("idle", 0, act)
try:
    if act.slots and st.action_slot is None:
        st.action_slot = act.slots[0]
except AttributeError:
    pass
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=False, export_yup=True, export_apply=False,
                          export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
                          export_image_format="AUTO", export_animations=True, export_animation_mode="NLA_TRACKS",
                          export_force_sampling=True, export_optimize_animation_keep_anim_object=True)


def g(v):
    return [round(v.x, 4), round(v.z, 4), round(-v.y, 4)]


fg_c = Vector((0, FG_Y, 0.5 * (FG_Z[0] + FG_Z[1])))
hb_ = bmesh.new()
for v in body.data.vertices:
    hb_.verts.new(v.co)
hull_r = bmesh.ops.convex_hull(hb_, input=hb_.verts[:])
hull = sorted({tuple(round(c, 4) for c in v.co) for v in hb_.verts if v.is_valid and v.link_edges})
hb_.free()
pts = {
    "blender": {"grip": [0, 0, 0], "grip_axis": list(U_GRIP), "grip_span": list(GRIP_S), "grip_half": [gw, gd],
                "fore": list(fg_c), "fore_axis": [0, 0, 1], "fore_span": list(FG_Z), "fore_r": FG_R,
                "muzzle": list(MUZZLE), "muzzle_dir": [0, -1, 0], "lens": list(LENS), "butt": list(BUTT),
                "bbox": [list(lo), list(hi)], "hull": [list(p) for p in hull]},
    "gltf": {"grip": [0, 0, 0], "grip_axis": g(U_GRIP), "fore": g(fg_c), "muzzle": g(MUZZLE), "muzzle_dir": [0, 0, 1],
             "lens": g(LENS), "lens_dir": [0, 0, 1], "butt": g(BUTT)},
    "triangles": tris, "length": round(hi.y - lo.y, 4), "texture": TEX,
}
with open(os.path.splitext(OUT)[0] + "_points.json", "w") as f:
    json.dump(pts, f, indent=1)
print("[carbine] wrote", OUT)
