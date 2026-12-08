import bmesh

body = meshes[0]
H = max((body.matrix_world @ v.co).z for v in body.data.vertices)
zc = CFG.get("lid_cut", 0.69) * H
depth = CFG.get("well_depth", 0.42)
OPEN_DEG = CFG.get("open_deg", -108.0)
FPS_ = 30


def flat_mat(name, color, emit=None, strength=0.0, rough=0.8):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = 0.0
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = strength
    return m


inner = flat_mat("crate_inner", (0.035, 0.04, 0.05))
crystal_mat = flat_mat("crate_crystal", (0.35, 0.8, 1.0), emit=(0.35, 0.85, 1.0), strength=2.5, rough=0.25)
cradle_mat = flat_mat("crate_cradle", (0.09, 0.095, 0.1), rough=0.6)

lid_me = body.data.copy()
lid = bpy.data.objects.new("crate_lid", lid_me)
bpy.context.scene.collection.objects.link(lid)
lid.matrix_world = body.matrix_world.copy()


def cut(obj, keep_above):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=(0, 0, zc), plane_no=(0, 0, 1),
                           clear_outer=not keep_above, clear_inner=keep_above)
    pts = sorted({(round(v.co.x, 5), round(v.co.y, 5)) for v in bm.verts if abs(v.co.z - zc) < 1e-4})
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def shrink(hull, d):
    cx = sum(p[0] for p in hull) / len(hull)
    cy = sum(p[1] for p in hull) / len(hull)
    hx = max(abs(p[0] - cx) for p in hull)
    hy = max(abs(p[1] - cy) for p in hull)
    return [(cx + (p[0] - cx) * (hx - d) / hx, cy + (p[1] - cy) * (hy - d) / hy) for p in hull]


def make_mesh(name, verts, faces, mat):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    o = bpy.data.objects.new(name, me)
    o.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(o)
    return o


hull_b = cut(body, keep_above=False)
hull_l = cut(lid, keep_above=True)
outer = shrink(hull_b, CFG.get("rim_in", 0.012))
innr = shrink(hull_b, CFG.get("rim", 0.085))
floor = zc - depth
n = len(outer)
V = [(x, y, zc) for x, y in outer] + [(x, y, zc) for x, y in innr] + [(x, y, floor) for x, y in innr]
F = []
for k in range(n):
    j = (k + 1) % n
    F.append((k, j, n + j, n + k))
    F.append((n + k, n + j, 2 * n + j, 2 * n + k))
F.append(tuple(range(2 * n, 3 * n)))
well = make_mesh("crate_well", V, F, inner)
bm = bmesh.new()
bm.from_mesh(well.data)
for f in bm.faces:
    f.normal_update()
    c = f.calc_center_median()
    if abs(f.normal.z) > 0.5:
        if f.normal.z < 0:
            f.normal_flip()
    elif f.normal.x * c.x + f.normal.y * c.y > 0:
        f.normal_flip()
bm.to_mesh(well.data)
bm.free()
cap = shrink(hull_l, CFG.get("rim_in", 0.012))
lidcap = make_mesh("crate_lid_cap", [(x, y, zc) for x, y in cap], [tuple(reversed(range(len(cap))))], inner)
lidcap.data.update()
if lidcap.data.polygons[0].normal.z > 0:
    lidcap.data.flip_normals()
log("crate cut at", round(zc, 3), "hull", len(hull_b), len(hull_l))

bpy.ops.object.select_all(action="DESELECT")
lidcap.select_set(True)
lid.select_set(True)
bpy.context.view_layer.objects.active = lid
bpy.ops.object.join()
ys = [(lid.matrix_world @ v.co).y for v in lid.data.vertices if abs((lid.matrix_world @ v.co).z - zc) < 0.02]
hinge = Vector((0.0, max(ys), zc))
lid.data.transform(Matrix.Translation(-hinge))
lid.location = hinge
lid.rotation_mode = "XYZ"

bm = bmesh.new()
bmesh.ops.create_cube(bm, size=1.0)
bmesh.ops.scale(bm, vec=(0.22, 0.15, 0.12), verts=bm.verts)
bmesh.ops.translate(bm, vec=(0, 0.02, floor + 0.06), verts=bm.verts)
cme = bpy.data.meshes.new("crate_cradle")
bm.to_mesh(cme)
bm.free()
cradle = bpy.data.objects.new("crate_cradle", cme)
cradle.data.materials.append(cradle_mat)
bpy.context.scene.collection.objects.link(cradle)

bm = bmesh.new()
ring, r, zr = 6, 0.07, 0.1
top = bm.verts.new((0, 0, 0.3))
bot = bm.verts.new((0, 0, 0.0))
rv = [bm.verts.new((r * math.cos(2 * math.pi * k / ring), r * math.sin(2 * math.pi * k / ring), zr)) for k in range(ring)]
for k in range(ring):
    a, b = rv[k], rv[(k + 1) % ring]
    bm.faces.new((a, b, top))
    bm.faces.new((b, a, bot))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
xme = bpy.data.meshes.new("crate_crystal")
bm.to_mesh(xme)
bm.free()
crystal = bpy.data.objects.new("crate_crystal", xme)
crystal.data.materials.append(crystal_mat)
bpy.context.scene.collection.objects.link(crystal)
crystal.location = (0.0, 0.02, floor + 0.115)
crystal.rotation_euler = (math.radians(12), math.radians(-8), 0.3)
for o in (cradle, crystal):
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
bpy.ops.object.select_all(action="DESELECT")


def clip(name, keys):
    lid.animation_data_create()
    act = bpy.data.actions.new(name)
    lid.animation_data.action = act
    for t, deg in keys:
        lid.rotation_euler = (math.radians(deg), 0, 0)
        lid.keyframe_insert("rotation_euler", frame=round(t * FPS_))
    lid.animation_data.action = None
    tr = lid.animation_data.nla_tracks.new()
    tr.name = name
    st = tr.strips.new(name, 0, act)
    st.name = name
    try:
        if act.slots and st.action_slot is None:
            st.action_slot = act.slots[0]
    except AttributeError:
        pass


bpy.context.scene.render.fps = FPS_
if CFG.get("lid_open"):
    clip("idle", [(0, OPEN_DEG), (1.0, OPEN_DEG)])
    lid.rotation_euler = (math.radians(OPEN_DEG), 0, 0)
else:
    clip("idle", [(0, 0), (1.0, 0)])
    clip("open", [(0, 0), (0.12, -6), (0.22, -4), (0.6, OPEN_DEG - 6), (0.75, OPEN_DEG + 3), (0.9, OPEN_DEG)])
    lid.rotation_euler = (0, 0, 0)
LOG["lid"] = {"cut_z": round(zc, 4), "hinge": [round(x, 4) for x in hinge], "open_deg": OPEN_DEG, "well_floor": round(floor, 3)}
