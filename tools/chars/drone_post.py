import os

import bmesh

FPS_ = 30
body = meshes[0]
sc_ = bpy.context.scene

body.data.transform(body.matrix_world)
body.matrix_world = Matrix.Identity(4)
body.rotation_mode = "QUATERNION"


def lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


COL = {
    "gunmetal": lin("#33363a"),
    "slate": lin("#505860"),
    "darkred": lin("#4a2a29"),
    "steel": lin("#3d4248"),
    "bore": lin("#0e0f10"),
    "heat": lin("#3b3634"),
}
WEAR = lin("#98a0a7")
GRIME = lin("#141518")

CUT_Z = CFG.get("arm_cut_z", 0.288)
CUT_X = CFG.get("arm_cut_x", 0.07)
bm = bmesh.new()
bm.from_mesh(body.data)
gone = {v for v in bm.verts if v.co.z < CUT_Z and abs(v.co.x) > CUT_X}
rim = {v for v in bm.verts if v not in gone and any(w in gone for f in v.link_faces for w in f.verts)}
bmesh.ops.delete(bm, geom=list(gone), context="VERTS")
open_edges = [e for e in bm.edges if e.is_boundary and all(v in rim for v in e.verts)]
filled = bmesh.ops.holes_fill(bm, edges=open_edges, sides=0)
bm.to_mesh(body.data)
bm.free()
body.data.update()
LOG["arms_cut"] = {"verts_deleted": len(gone), "rim_verts": len(rim), "holes_filled_faces": len(filled["faces"])}
log("arms cut", LOG["arms_cut"])

parts = {"gun": [], "burner": []}


def box(unit, x0, x1, y0, y1, z0, z1, col, bevel=0.003):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((x0 if v.co.x < 0 else x1, y0 if v.co.y < 0 else y1, z0 if v.co.z < 0 else z1))
    me = bpy.data.meshes.new(unit + "_box")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(unit + "_box", me)
    sc_.collection.objects.link(o)
    if bevel:
        md = o.modifiers.new("bev", "BEVEL")
        md.width = bevel
        md.segments = 1
        md.limit_method = "NONE"
        md.harden_normals = True
    parts[unit].append((o, col))
    return o


def cyl(unit, p0, p1, r0, r1=None, col="steel", n=12, bevel=0.0):
    r1 = r0 if r1 is None else r1
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=n, radius1=r0, radius2=r1, depth=d.length)
    me = bpy.data.meshes.new(unit + "_cyl")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(unit + "_cyl", me)
    sc_.collection.objects.link(o)
    o.matrix_world = Matrix.Translation((p0 + p1) / 2) @ d.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4()
    if bevel:
        md = o.modifiers.new("bev", "BEVEL")
        md.width = bevel
        md.segments = 1
        md.limit_method = "ANGLE"
        md.angle_limit = math.radians(50)
        md.harden_normals = True
    parts[unit].append((o, col))
    return o


def disc(unit, centre, r, col, n=12):
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, cap_tris=False, segments=n, radius=r)
    me = bpy.data.meshes.new(unit + "_disc")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(unit + "_disc", me)
    sc_.collection.objects.link(o)
    me.transform(Matrix.Translation(Vector(centre)) @ Matrix.Rotation(math.radians(90), 4, "X"))
    if me.polygons[0].normal.y > 0:
        me.flip_normals()
    parts[unit].append((o, col))
    return o


TOP = CFG.get("pylon_top", 0.305)
GX, BX = -CFG.get("pylon_x", 0.115), CFG.get("pylon_x", 0.115)
PY = -0.012
GZ = 0.229

box("gun", GX - 0.017, GX + 0.017, PY - 0.024, PY + 0.022, 0.255, TOP, "slate")
box("gun", GX - 0.034, GX + 0.034, PY - 0.040, PY + 0.034, 0.283, 0.297, "gunmetal", bevel=0.004)
box("gun", GX - 0.038, GX + 0.038, -0.080, 0.055, 0.196, 0.262, "gunmetal", bevel=0.006)
box("gun", GX - 0.0415, GX - 0.0365, -0.064, 0.040, 0.205, 0.254, "darkred", bevel=0.002)
box("gun", GX + 0.0365, GX + 0.0415, -0.064, 0.040, 0.205, 0.254, "darkred", bevel=0.002)
box("gun", GX - 0.030, GX + 0.030, 0.055, 0.070, 0.206, 0.252, "slate", bevel=0.003)
box("gun", GX - 0.035, GX + 0.035, -0.112, -0.080, 0.203, 0.256, "slate", bevel=0.004)
BS, BR = 0.018, 0.0125
MY = -0.228
for sx in (-1, 1):
    cyl("gun", (GX + sx * BS, -0.112, GZ), (GX + sx * BS, MY + 0.018, GZ), BR, col="steel", n=12)
    cyl("gun", (GX + sx * BS, MY + 0.020, GZ), (GX + sx * BS, MY, GZ), BR + 0.0036, col="gunmetal", n=12, bevel=0.0015)
    disc("gun", (GX + sx * BS, MY - 0.0004, GZ), 0.0074, "bore")
box("gun", GX - 0.008, GX + 0.008, -0.104, -0.064, 0.256, 0.268, "slate", bevel=0.002)

box("burner", BX - 0.017, BX + 0.017, PY - 0.024, PY + 0.022, 0.255, TOP, "slate")
box("burner", BX - 0.034, BX + 0.034, PY - 0.040, PY + 0.034, 0.283, 0.297, "gunmetal", bevel=0.004)
cyl("burner", (BX, 0.055, GZ), (BX, -0.060, GZ), 0.027, col="darkred", n=14, bevel=0.003)
cyl("burner", (BX, 0.062, GZ), (BX, 0.050, GZ), 0.022, col="slate", n=14, bevel=0.002)
cyl("burner", (BX, -0.058, GZ), (BX, -0.072, GZ), 0.021, col="gunmetal", n=14, bevel=0.002)
cyl("burner", (BX, -0.072, GZ), (BX, -0.130, GZ), 0.017, 0.026, col="heat", n=14, bevel=0.002)
NY = -0.1306
disc("burner", (BX, NY, GZ), 0.022, "bore", n=14)
cyl("burner", (BX - 0.020, 0.030, GZ + 0.020), (BX - 0.020, -0.050, GZ + 0.020), 0.0055, col="steel", n=8)

units = {}
for unit, lst in parts.items():
    for o, col in lst:
        bpy.context.view_layer.objects.active = o
        for md in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=md.name)
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Identity(4)
        a = o.data.color_attributes.new("paint", "FLOAT_COLOR", "CORNER")
        for d in a.data:
            d.color = (*COL[col], 1.0)
    bpy.ops.object.select_all(action="DESELECT")
    for o, _ in lst:
        o.select_set(True)
    bpy.context.view_layer.objects.active = lst[0][0]
    bpy.ops.object.join()
    u = lst[0][0]
    u.name = u.data.name = "drone_" + unit
    bm = bmesh.new()
    bm.from_mesh(u.data)
    for e in bm.edges:
        e.smooth = e.is_manifold and not (e.calc_face_angle(0.0) > math.radians(35))
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(u.data)
    bm.free()
    units[unit] = u

TEX = CFG.get("gun_tex", 256)
bpy.ops.object.select_all(action="DESELECT")
for u in units.values():
    u.select_set(True)
bpy.context.view_layer.objects.active = units["gun"]
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.03, area_weight=0.0, scale_to_bounds=True)
bpy.ops.object.mode_set(mode="OBJECT")

img = bpy.data.images.new("drone_gun_base", TEX, TEX, alpha=False)
img.colorspace_settings.name = "sRGB"
paint = bpy.data.materials.new("drone_gun_paint_bake")
paint.use_nodes = True
nt = paint.node_tree
nt.nodes.clear()
N, L = nt.nodes.new, nt.links.new
out = N("ShaderNodeOutputMaterial")
emit = N("ShaderNodeEmission")
attr = N("ShaderNodeAttribute")
attr.attribute_name = "paint"
bev = N("ShaderNodeBevel")
bev.samples = 16
bev.inputs["Radius"].default_value = 0.0025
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
noise.inputs["Scale"].default_value = 120.0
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
wear_amt = N("ShaderNodeMath")
wear_amt.operation = "MULTIPLY"
wear_amt.inputs[1].default_value = 0.8
L(wear.outputs["Value"], wear_amt.inputs[0])
mix_w = N("ShaderNodeMix")
mix_w.data_type = "RGBA"
mix_w.inputs["B"].default_value = (*WEAR, 1)
L(attr.outputs["Color"], mix_w.inputs["A"])
L(wear_amt.outputs["Value"], mix_w.inputs["Factor"])
mott = N("ShaderNodeTexNoise")
mott.inputs["Scale"].default_value = 25.0
mott.inputs["Detail"].default_value = 3.0
mott_r = N("ShaderNodeMapRange")
mott_r.inputs["To Min"].default_value = 0.84
mott_r.inputs["To Max"].default_value = 1.16
L(mott.outputs["Fac"], mott_r.inputs["Value"])
comb = N("ShaderNodeCombineColor")
for k in ("Red", "Green", "Blue"):
    L(mott_r.outputs["Result"], comb.inputs[k])
mul_m = N("ShaderNodeMix")
mul_m.data_type = "RGBA"
mul_m.blend_type = "MULTIPLY"
mul_m.inputs["Factor"].default_value = 1.0
L(mix_w.outputs["Result"], mul_m.inputs["A"])
L(comb.outputs["Color"], mul_m.inputs["B"])
ao = N("ShaderNodeAmbientOcclusion")
ao.only_local = True
ao.samples = 16
ao.inputs["Distance"].default_value = 0.015
ao_r = N("ShaderNodeMapRange")
ao_r.inputs["From Min"].default_value = 0.3
ao_r.inputs["From Max"].default_value = 0.95
ao_r.inputs["To Min"].default_value = 0.45
L(ao.outputs["AO"], ao_r.inputs["Value"])
grime = N("ShaderNodeMix")
grime.data_type = "RGBA"
grime.inputs["A"].default_value = (*GRIME, 1)
L(mul_m.outputs["Result"], grime.inputs["B"])
L(ao_r.outputs["Result"], grime.inputs["Factor"])
L(grime.outputs["Result"], emit.inputs["Color"])
L(emit.outputs["Emission"], out.inputs["Surface"])
tex_node = N("ShaderNodeTexImage")
tex_node.image = img
nt.nodes.active = tex_node
for u in units.values():
    u.data.materials.clear()
    u.data.materials.append(paint)
engine_was = sc_.render.engine
sc_.render.engine = "CYCLES"
sc_.cycles.device = "CPU"
sc_.cycles.samples = 16
sc_.render.bake.margin = 4
body.hide_render = True
bpy.ops.object.bake(type="EMIT", margin=4)
body.hide_render = False
sc_.render.engine = engine_was
tex_dir = os.path.join(ROOT, "art-src", "chars", "build", "tex")
os.makedirs(tex_dir, exist_ok=True)
img.filepath_raw = os.path.join(tex_dir, "drone_gun_base.png")
img.file_format = "PNG"
img.save()

mat = bpy.data.materials.new("drone_gun_mat")
mat.use_nodes = True
b = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
t = mat.node_tree.nodes.new("ShaderNodeTexImage")
t.image = img
mat.node_tree.links.new(t.outputs["Color"], b.inputs["Base Color"])
b.inputs["Metallic"].default_value = 0.35
b.inputs["Roughness"].default_value = 0.6
for u in units.values():
    u.data.materials.clear()
    u.data.materials.append(mat)
    u.data.color_attributes.remove(u.data.color_attributes["paint"])

for unit, x in (("gun", GX), ("burner", BX)):
    u = units[unit]
    o_ = Vector((x, PY, TOP))
    u.data.transform(Matrix.Translation(-o_))
    u.location = o_
    u.rotation_mode = "QUATERNION"
    u.parent = body
    u.matrix_parent_inverse = Matrix.Identity(4)

KICK = CFG.get("gun_kick", 0.030)
ROCK = CFG.get("pod_rock", 3.0)
MARK = 0.1
gun, burner = units["gun"], units["burner"]
g0 = gun.location.copy()
gun_keys = [(f / FPS_, w) for f, w in ((0, 0.0), (3, 0.0), (4, 1.0), (6, 0.55), (9, 0.12), (14, 0.0))]
pod_keys = [(f / FPS_, w) for f, w in ((0, 0.0), (3, 0.0), (5, 1.0), (7, 0.45), (11, -0.08), (15, 0.0))]


def nla(obj, name, keys, setter, paths):
    obj.animation_data_create()
    act = bpy.data.actions.new(f"{obj.name}_{name}")
    obj.animation_data.action = act
    for t_, w in keys:
        setter(w)
        for p in paths:
            obj.keyframe_insert(p, frame=round(t_ * FPS_))
    obj.animation_data.action = None
    tr = obj.animation_data.nla_tracks.new()
    tr.name = name
    st = tr.strips.new(name, 0, act)
    st.name = name
    try:
        if act.slots and st.action_slot is None:
            st.action_slot = act.slots[0]
    except AttributeError:
        pass
    setter(0.0)


def set_gun(w):
    gun.location = g0 + Vector((0, KICK * w, 0))


POD_C = Vector((0.0, 0.0, CFG.get("pod_centre_z", 0.45)))


def set_pod(w):
    R = Matrix.Rotation(math.radians(ROCK * w), 3, "X")
    body.rotation_quaternion = R.to_quaternion()
    body.location = POD_C - R @ POD_C + Vector((0, 0.022 * w, 0))


sc_.render.fps = FPS_
nla(gun, "shoot", gun_keys, set_gun, ["location"])
nla(body, "shoot", pod_keys, set_pod, ["location", "rotation_quaternion"])


def gl(v):
    return [round(v.x, 4), round(v.z, 4), round(-v.y, 4)]


muzzle = Vector((GX, MY, GZ))
mouth = Vector((BX, NY, GZ))
fwd = Vector((0, -1, 0))
tris = {u.name: sum(len(p.vertices) - 2 for p in u.data.polygons) for u in (body, gun, burner)}
LOG["drone_points"] = {
    "muzzle": {"node": "drone_gun", "p": gl(muzzle - gun.location), "dir": gl(fwd), "p_root": gl(muzzle),
               "barrels_x_m": [round(GX - BS, 4), round(GX + BS, 4)]},
    "burner": {"node": "drone_burner", "p": gl(mouth - burner.location), "dir": gl(fwd), "p_root": gl(mouth)},
    "shoot_mark": MARK, "kick_m": KICK, "rock_deg": ROCK, "triangles": tris,
}
log("drone points", LOG["drone_points"])
