import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
BUILD = os.path.join(ROOT, "art-src", "chars", "build")
TEXDIR = os.path.join(ROOT, "art-src", "chars", "crate")
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SIZE = int(argv[argv.index("--size") + 1]) if "--size" in argv else 2048
SAMPLES = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 48

W, D = 0.94, 0.62
FOOT, SEAM, TOP = 0.04, 0.47, 0.68
RIM = 0.055
SW, SD = W - 0.03, D - 0.03
WELL = 0.32
PAINT, STEEL, ACCENT, INNER, DARK, PLATE = range(6)
LID = 6
LIFT = 0.6
OPEN_DEG = -108.0
FPS = 30
RIB_X = 0.30


def log(*a):
    print("[crate]", *a, flush=True)


def lin(hexcol):
    h = hexcol.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = FPS


def commit(bm, t, mat=None, smooth=False, sharp_deg=None):
    for f in t.faces:
        if mat is not None:
            f.material_index = mat
            f.smooth = smooth
    if sharp_deg is not None:
        lim = math.radians(sharp_deg)
        for e in t.edges:
            e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(0.0) <= lim
    me = bpy.data.meshes.new("part")
    t.to_mesh(me)
    t.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def box(bm, size, center, mat, chamfer=0.006):
    t = bmesh.new()
    bmesh.ops.create_cube(t, size=1.0)
    bmesh.ops.scale(t, vec=Vector(size), verts=t.verts)
    if chamfer > 0:
        bmesh.ops.bevel(t, geom=t.edges[:], offset=chamfer, segments=1, profile=0.5, affect="EDGES")
    bmesh.ops.translate(t, vec=Vector(center), verts=t.verts)
    commit(bm, t, mat)


def rod(bm, r, length, center, mat, axis="X", seg=10):
    t = bmesh.new()
    bmesh.ops.create_cone(t, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r, depth=length)
    rot = Matrix.Rotation(math.radians(90), 4, "Y") if axis == "X" else Matrix.Rotation(math.radians(90), 4, "X") if axis == "Y" else Matrix.Identity(4)
    bmesh.ops.transform(t, matrix=Matrix.Translation(Vector(center)) @ rot, verts=t.verts)
    commit(bm, t, mat, smooth=True, sharp_deg=40)


def rivet(bm, pos, normal, mat, r=0.011):
    t = bmesh.new()
    bmesh.ops.create_uvsphere(t, u_segments=6, v_segments=4, radius=r)
    bmesh.ops.delete(t, geom=[f for f in t.faces if f.calc_center_median().z < -1e-5], context="FACES")
    bmesh.ops.scale(t, vec=Vector((1, 1, 0.6)), verts=t.verts)
    q = Vector((0, 0, 1)).rotation_difference(Vector(normal).normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(t, matrix=Matrix.Translation(Vector(pos)) @ q, verts=t.verts)
    commit(bm, t, mat, smooth=True)


def shell(bm):
    t = bmesh.new()
    hx, hy = SW / 2, SD / 2
    z0, z1 = FOOT + 0.01, SEAM - 0.005
    ix, iy = hx - 0.045, hy - 0.045
    zf = z1 - WELL

    def ring(x, y, z):
        return [t.verts.new((sx * x, sy * y, z)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]

    a, b, c, d = ring(hx, hy, z0), ring(hx, hy, z1), ring(ix, iy, z1), ring(ix, iy, zf)
    for k in range(4):
        j = (k + 1) % 4
        t.faces.new((a[k], a[j], b[j], b[k])).material_index = PAINT
        t.faces.new((b[k], b[j], c[j], c[k])).material_index = STEEL
        t.faces.new((c[k], c[j], d[j], d[k])).material_index = INNER
    t.faces.new((d[0], d[1], d[2], d[3])).material_index = INNER
    commit(bm, t)
    return zf


def lid_profile(g=0.0):
    hy, zt, c = SD / 2 + g, TOP - 0.025 + g, 0.05 + 0.586 * g
    zb = SEAM + 0.002
    return [(-hy, zb), (-hy, zt - c), (-hy + c, zt), (hy - c, zt), (hy, zt - c), (hy, zb)]


def lid_shell(bm):
    t = bmesh.new()
    hx = SW / 2
    prof = lid_profile()
    left = [t.verts.new((-hx, y, z)) for y, z in prof]
    right = [t.verts.new((hx, y, z)) for y, z in prof]
    n = len(prof)
    for i in range(n - 1):
        t.faces.new((left[i], right[i], right[i + 1], left[i + 1])).material_index = LID + PAINT
    t.faces.new(left).material_index = LID + PAINT
    t.faces.new(list(reversed(right))).material_index = LID + PAINT
    t.faces.new((left[0], left[-1], right[-1], right[0])).material_index = LID + INNER
    commit(bm, t)


def band(bm, x0, x1, mat, grow, sink=0.006):
    t = bmesh.new()
    outer, inner = lid_profile(grow), lid_profile(-sink)
    ol = [t.verts.new((x0, y, z)) for y, z in outer]
    orr = [t.verts.new((x1, y, z)) for y, z in outer]
    il = [t.verts.new((x0, y, z)) for y, z in inner]
    ir = [t.verts.new((x1, y, z)) for y, z in inner]
    n = len(outer)
    for i in range(n - 1):
        t.faces.new((ol[i], orr[i], orr[i + 1], ol[i + 1]))
        t.faces.new((il[i + 1], ir[i + 1], ir[i], il[i]))
        t.faces.new((ol[i], ol[i + 1], il[i + 1], il[i]))
        t.faces.new((orr[i + 1], orr[i], ir[i], ir[i + 1]))
    t.faces.new((ol[0], il[0], ir[0], orr[0]))
    t.faces.new((orr[-1], ir[-1], il[-1], ol[-1]))
    bmesh.ops.recalc_face_normals(t, faces=t.faces[:])
    commit(bm, t, mat)


def ring_bars(bm, z0, z1, mat, chamfer=0.006):
    h = z1 - z0
    zc = (z0 + z1) / 2
    for s in (-1, 1):
        box(bm, (W, 0.04, h), (0, s * (D / 2 - 0.02), zc), mat, chamfer)
        box(bm, (0.04, D - 0.06, h), (s * (W / 2 - 0.02), 0, zc), mat, chamfer)


def rivet_rows(bm, z, mat, front_gap):
    for x in [k * 0.075 for k in range(-5, 6)]:
        if abs(abs(x) - RIB_X) < 0.05:
            continue
        for s in (-1, 1):
            if s < 0 and abs(x) < front_gap:
                continue
            rivet(bm, (x, s * D / 2, z), (0, s, 0), mat)
    for y in (-0.15, -0.075, 0.0, 0.075, 0.15):
        for s in (-1, 1):
            rivet(bm, (s * W / 2, y, z), (s, 0, 0), mat)


bm = bmesh.new()

for s in (-1, 1):
    box(bm, (0.14, D + 0.02, FOOT + 0.004), (s * RIB_X, 0, (FOOT + 0.004) / 2), DARK, 0.008)
ZF = shell(bm)
box(bm, (W, D, 0.07), (0, 0, FOOT + 0.035 - 0.002), STEEL, 0.008)
ring_bars(bm, SEAM - 0.06, SEAM, STEEL)
MID = (FOOT + 0.068 + SEAM - 0.06) / 2
for sx in (-1, 1):
    for sy in (-1, 1):
        box(bm, (0.08, 0.08, SEAM - FOOT - 0.12), (sx * (W / 2 - 0.04 - 0.004), sy * (D / 2 - 0.04 - 0.004), MID), STEEL, 0.008)
        box(bm, (0.115, 0.115, 0.09), (sx * (W / 2 - 0.0575 + 0.008), sy * (D / 2 - 0.0575 + 0.008), FOOT + 0.045 - 0.004), DARK, 0.012)
        rivet(bm, (sx * (W / 2 - 0.05), sy * (D / 2 + 0.008), FOOT + 0.042), (0, sy, 0), DARK, 0.012)
        rivet(bm, (sx * (W / 2 + 0.008), sy * (D / 2 - 0.05), FOOT + 0.042), (sx, 0, 0), DARK, 0.012)
        box(bm, (0.06, 0.03, SEAM - FOOT), (sx * RIB_X, sy * (D / 2 - 0.003), (FOOT + SEAM) / 2), STEEL, 0.006)
    rod(bm, 0.02, 0.12, (sx * RIB_X, D / 2 + 0.014, SEAM), DARK)
    box(bm, (0.08, 0.022, 0.05), (sx * RIB_X, -D / 2 - 0.017, SEAM - 0.045), DARK, 0.005)
    box(bm, (0.035, 0.06, 0.05), (sx * (SW / 2 + 0.012), -0.11, 0.28), DARK, 0.006)
    box(bm, (0.035, 0.06, 0.05), (sx * (SW / 2 + 0.012), 0.11, 0.28), DARK, 0.006)
    rod(bm, 0.013, 0.26, (sx * (SW / 2 + 0.04), 0, 0.28), PLATE, axis="Y", seg=8)
    box(bm, (0.012, 0.34, 0.014), (sx * (SW / 2 + 0.004), 0, 0.17), STEEL, 0.003)
    box(bm, (0.012, 0.34, 0.014), (sx * (SW / 2 + 0.004), 0, 0.37), STEEL, 0.003)
    box(bm, (0.09, 0.012, 0.014), (sx * 0.375, -SD / 2 - 0.004, 0.19), STEEL, 0.003)
    box(bm, (0.09, 0.012, 0.014), (sx * 0.375, -SD / 2 - 0.004, 0.33), STEEL, 0.003)
rivet_rows(bm, SEAM - 0.03, STEEL, 0.11)
rivet_rows(bm, FOOT + 0.034, STEEL, 0.0)
box(bm, (0.17, 0.04, 0.09), (0, -D / 2 - 0.008, SEAM - 0.05), DARK, 0.008)
box(bm, (0.20, 0.012, 0.10), (0, -SD / 2 - 0.003, 0.285), PLATE, 0.003)
for sx in (-1, 1):
    for sz in (-1, 1):
        rivet(bm, (sx * 0.085, -SD / 2 - 0.009, 0.285 + sz * 0.036), (0, -1, 0), PLATE, 0.007)
box(bm, (0.50, 0.012, 0.014), (0, -SD / 2 - 0.004, 0.17), STEEL, 0.003)
box(bm, (0.50, 0.012, 0.014), (0, SD / 2 + 0.004, 0.19), STEEL, 0.003)
box(bm, (0.50, 0.012, 0.014), (0, SD / 2 + 0.004, 0.33), STEEL, 0.003)
box(bm, (0.30, 0.22, 0.05), (0, 0, ZF + 0.025), DARK, 0.008)
for sx in (-1, 1):
    for sy in (-1, 1):
        box(bm, (0.022, 0.022, 0.06), (sx * 0.07, sy * 0.05, ZF + 0.075), PLATE, 0.004)

lid_shell(bm)
ring_bars(bm, SEAM + 0.002, SEAM + RIM, LID + STEEL)
rivet_rows(bm, SEAM + 0.03, LID + STEEL, 0.0)
for sx in (-1, 1):
    band(bm, sx * RIB_X - 0.03, sx * RIB_X + 0.03, LID + STEEL, 0.027)
    band(bm, sx * (W / 2 - 0.02) - 0.02, sx * (W / 2 - 0.02) + 0.02, LID + STEEL, 0.027)
    box(bm, (0.05, 0.024, 0.125), (sx * RIB_X, -D / 2 - 0.027, SEAM + 0.004), LID + ACCENT, 0.005)
    rivet(bm, (sx * RIB_X, -D / 2 - 0.039, SEAM + 0.04), (0, -1, 0), LID + DARK, 0.01)
    box(bm, (0.012, 0.36, 0.014), (sx * (SW / 2 + 0.004), 0, SEAM + 0.115), LID + STEEL, 0.003)
    for y in (-0.19, 0.0, 0.19):
        rivet(bm, (sx * RIB_X, y, TOP + 0.002), (0, 0, 1), LID + STEEL, 0.011)
band(bm, -0.055, 0.055, LID + ACCENT, 0.005)
for sx in (-1, 1):
    box(bm, (0.012, 0.40, 0.014), (sx * 0.17, 0, TOP - 0.025 + 0.004), LID + STEEL, 0.003)

for f in bm.faces:
    if f.material_index >= LID:
        for v in f.verts:
            v.tag = True
for v in bm.verts:
    if v.tag:
        v.co.z += LIFT
        v.tag = False

me = bpy.data.meshes.new("crate_bake")
bm.to_mesh(me)
bm.free()
obj = bpy.data.objects.new("crate_bake", me)
sc.collection.objects.link(obj)
log("mesh", len(me.vertices), "verts", len(me.polygons), "faces")


def sock(node, ident, out=False):
    for s in (node.outputs if out else node.inputs):
        if s.identifier == ident:
            return s
    raise KeyError(f"{node.bl_idname} has no socket {ident}: {[s.identifier for s in (node.outputs if out else node.inputs)]}")


class Graph:
    def __init__(self, nt):
        self.nt = nt
        self.coord = None

    def node(self, kind, **kw):
        n = self.nt.nodes.new(kind)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def put(self, s, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.nt.links.new(v, s)
        elif isinstance(v, (tuple, list)):
            s.default_value = (*v, 1.0) if len(v) == 3 and s.type == "RGBA" else v
        elif s.type == "RGBA":
            s.default_value = (v, v, v, 1.0)
        else:
            s.default_value = v

    def math(self, op, a, b=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        if b is not None:
            self.put(n.inputs[1], b)
        return n.outputs[0]

    def mix(self, f, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.put(sock(n, "Factor_Float"), f)
        self.put(sock(n, "A_Color"), a)
        self.put(sock(n, "B_Color"), b)
        return sock(n, "Result_Color", True)

    def noise(self, scale, detail=4.0, rough=0.55, stretch=None):
        n = self.node("ShaderNodeTexNoise")
        co = self.coord
        if stretch:
            mp = self.node("ShaderNodeMapping")
            mp.inputs["Scale"].default_value = stretch
            self.nt.links.new(co, mp.inputs["Vector"])
            co = mp.outputs["Vector"]
        self.nt.links.new(co, n.inputs["Vector"])
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        return n.outputs[0]


RUST = lin("#6e3616")
GRIME = lin("#463c34")
BAKE = []


def bake_mat(name, base, wear, rough, metal, wrough, wmetal, rust=0.0, edge=1.0, grime=1.0, mottle=0.3, zoff=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    g = Graph(nt)
    tc = g.node("ShaderNodeTexCoord")
    g.coord = tc.outputs["Object"]
    geo = g.node("ShaderNodeNewGeometry")
    bev = g.node("ShaderNodeBevel", samples=8)
    bev.inputs["Radius"].default_value = 0.011
    dot = g.node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    nt.links.new(bev.outputs["Normal"], dot.inputs[0])
    nt.links.new(geo.outputs["True Normal"], dot.inputs[1])
    e = g.math("MULTIPLY", g.math("SUBTRACT", 1.0, dot.outputs["Value"]), 9.0, clamp=True)
    chip = g.noise(34.0, 3.0)
    e = g.math("MULTIPLY", e, g.math("ADD", g.math("MULTIPLY", chip, 1.5), 0.15), clamp=True)
    aon = g.node("ShaderNodeAmbientOcclusion", samples=12)
    aon.inputs["Distance"].default_value = 0.09
    ao = aon.outputs["AO"]
    exposed = g.math("SUBTRACT", g.math("MULTIPLY", ao, 2.2), 0.9, clamp=True)
    wearm = g.math("MULTIPLY", g.math("MULTIPLY", e, exposed), edge, clamp=True)
    dirt = g.math("MULTIPLY", g.math("SUBTRACT", 1.0, ao), 1.35 * grime, clamp=True)
    big = g.noise(6.0, 5.0)
    fine = g.noise(70.0, 2.0)
    streak = g.math("MULTIPLY", g.math("SUBTRACT", g.noise(24.0, 3.0, stretch=(1.0, 1.0, 0.07)), 0.5), 4.0, clamp=True)
    rustm = g.math("MULTIPLY", g.math("MULTIPLY", g.math("SUBTRACT", big, 1.0 - rust), 5.0, clamp=True), g.math("ADD", fine, 0.45), clamp=True) if rust > 0 else None
    sep = g.node("ShaderNodeSeparateXYZ")
    nt.links.new(g.coord, sep.inputs[0])
    seam = g.math("SUBTRACT", 1.0, g.math("MULTIPLY", g.math("ABSOLUTE", g.math("SUBTRACT", sep.outputs["Z"], SEAM + 0.001 + zoff)), 1.0 / 0.012), clamp=True)
    sepn = g.node("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["True Normal"], sepn.inputs[0])
    seam = g.math("MULTIPLY", seam, g.math("SUBTRACT", 1.0, g.math("ABSOLUTE", sepn.outputs["Z"])), clamp=True)

    col = g.mix(1.0, base, g.math("ADD", g.math("MULTIPLY", big, mottle), 1.0 - mottle / 2), "MULTIPLY")
    if rustm is not None:
        col = g.mix(g.math("MULTIPLY", rustm, 0.85), col, RUST)
    col = g.mix(g.math("MULTIPLY", streak, 0.4 * grime), col, GRIME, "MULTIPLY")
    col = g.mix(wearm, col, wear)
    col = g.mix(dirt, col, GRIME, "MULTIPLY")
    col = g.mix(1.0, col, g.math("ADD", g.math("MULTIPLY", ao, 0.5), 0.5), "MULTIPLY")
    col = g.mix(g.math("MULTIPLY", seam, 0.6), col, 0.0)
    col = g.mix(1.0, col, g.math("ADD", g.math("MULTIPLY", fine, 0.18), 0.91), "MULTIPLY")

    r = g.math("ADD", g.math("MULTIPLY", wearm, wrough - rough), rough)
    r = g.math("ADD", r, g.math("MULTIPLY", dirt, 0.25), clamp=True)
    mt = g.math("ADD", g.math("MULTIPLY", wearm, wmetal - metal), metal)
    mt = g.math("MULTIPLY", mt, g.math("SUBTRACT", 1.0, g.math("MULTIPLY", dirt, 0.6)), clamp=True)
    if rustm is not None:
        r = g.math("ADD", r, g.math("MULTIPLY", rustm, 0.3), clamp=True)
        mt = g.math("MULTIPLY", mt, g.math("SUBTRACT", 1.0, g.math("MULTIPLY", rustm, 0.85)), clamp=True)
    orm = g.node("ShaderNodeCombineColor")
    g.put(orm.inputs[0], ao)
    g.put(orm.inputs[1], r)
    g.put(orm.inputs[2], mt)

    em_c = g.node("ShaderNodeEmission")
    nt.links.new(col, em_c.inputs["Color"])
    em_o = g.node("ShaderNodeEmission")
    nt.links.new(orm.outputs[0], em_o.inputs["Color"])
    out = g.node("ShaderNodeOutputMaterial")
    tex = g.node("ShaderNodeTexImage")
    BAKE.append({"mat": m, "color": em_c, "orm": em_o, "out": out, "tex": tex})
    return m


def bake_set(zoff, tag):
    return [
        bake_mat(f"bake_paint{tag}", lin("#4d5a55"), lin("#a9b1b4"), 0.62, 0.0, 0.34, 0.8, rust=0.36, mottle=0.36, zoff=zoff),
        bake_mat(f"bake_steel{tag}", lin("#30353a"), lin("#b6bcc1"), 0.46, 0.45, 0.28, 0.9, rust=0.3, zoff=zoff),
        bake_mat(f"bake_accent{tag}", lin("#b5862a"), lin("#34373a"), 0.6, 0.0, 0.45, 0.6, rust=0.34, grime=1.2, mottle=0.4, zoff=zoff),
        bake_mat(f"bake_inner{tag}", lin("#1a1e23"), lin("#3a4047"), 0.9, 0.0, 0.8, 0.0, edge=0.5, grime=0.6, mottle=0.2, zoff=-10.0),
        bake_mat(f"bake_dark{tag}", lin("#23272b"), lin("#a2a8ad"), 0.5, 0.45, 0.3, 0.9, rust=0.24, zoff=zoff),
        bake_mat(f"bake_plate{tag}", lin("#7f868b"), lin("#d3d7da"), 0.42, 0.55, 0.3, 0.9, rust=0.26, grime=1.1, zoff=zoff),
    ]


for m in bake_set(0.0, "") + bake_set(LIFT, "_lid"):
    me.materials.append(m)

ground = bpy.data.meshes.new("ground")
gb = bmesh.new()
bmesh.ops.create_grid(gb, x_segments=1, y_segments=1, size=4.0)
gb.to_mesh(ground)
gb.free()
gobj = bpy.data.objects.new("ground", ground)
sc.collection.objects.link(gobj)

bpy.ops.object.select_all(action="DESELECT")
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.003, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.object.mode_set(mode="OBJECT")

os.makedirs(TEXDIR, exist_ok=True)
sc.render.engine = "CYCLES"
sc.cycles.device = "CPU"
sc.cycles.samples = SAMPLES
sc.render.bake.margin = 8


def bake(which, colorspace, fname):
    img = bpy.data.images.new(f"crate_{which}", SIZE, SIZE, alpha=False)
    img.colorspace_settings.name = colorspace
    for b in BAKE:
        nt = b["mat"].node_tree
        nt.links.new(b[which].outputs[0], b["out"].inputs["Surface"])
        b["tex"].image = img
        for n in nt.nodes:
            n.select = False
        b["tex"].select = True
        nt.nodes.active = b["tex"]
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.bake(type="EMIT")
    img.filepath_raw = os.path.join(TEXDIR, fname)
    img.file_format = "PNG"
    img.save()
    log("baked", which, fname)
    return img


img_c = bake("color", "sRGB", "crate_color.png")
img_o = bake("orm", "Non-Color", "crate_orm.png")
bpy.data.objects.remove(gobj)

final = bpy.data.materials.new("crate_mat")
final.use_nodes = True
fnt = final.node_tree
bsdf = next(n for n in fnt.nodes if n.type == "BSDF_PRINCIPLED")
tc_ = fnt.nodes.new("ShaderNodeTexImage")
tc_.image = img_c
to_ = fnt.nodes.new("ShaderNodeTexImage")
to_.image = img_o
sp_ = fnt.nodes.new("ShaderNodeSeparateColor")
fnt.links.new(tc_.outputs["Color"], bsdf.inputs["Base Color"])
fnt.links.new(to_.outputs["Color"], sp_.inputs[0])
fnt.links.new(sp_.outputs[1], bsdf.inputs["Roughness"])
fnt.links.new(sp_.outputs[2], bsdf.inputs["Metallic"])


def flat_mat(name, color, emit=None, strength=0.0, rough=0.4):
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


def part(name, want_lid):
    o = obj.copy()
    o.data = obj.data.copy()
    o.name = name
    o.data.name = name
    sc.collection.objects.link(o)
    b = bmesh.new()
    b.from_mesh(o.data)
    bmesh.ops.delete(b, geom=[f for f in b.faces if (f.material_index >= LID) != want_lid], context="FACES")
    for f in b.faces:
        f.material_index = 0
    if want_lid:
        bmesh.ops.translate(b, vec=Vector((0, 0, -LIFT)), verts=b.verts)
    b.to_mesh(o.data)
    b.free()
    o.data.materials.clear()
    o.data.materials.append(final)
    return o


body = part("crate_body", False)
lid = part("crate_lid", True)
bpy.data.objects.remove(obj)

HINGE = Vector((0.0, D / 2 + 0.014, SEAM))
lid.data.transform(Matrix.Translation(-HINGE))
lid.location = HINGE
lid.rotation_mode = "XYZ"

glow = flat_mat("crate_glow", (0.2, 0.7, 0.95), emit=(0.3, 0.85, 1.0), strength=2.2, rough=0.3)
crystal_mat = flat_mat("crate_crystal", (0.35, 0.8, 1.0), emit=(0.35, 0.85, 1.0), strength=2.5, rough=0.25)

cb = bmesh.new()
ring_n, cr = 6, 0.065
top = cb.verts.new((0, 0, 0.24))
bot = cb.verts.new((0, 0, 0.0))
rv = [cb.verts.new((cr * math.cos(2 * math.pi * k / ring_n), cr * math.sin(2 * math.pi * k / ring_n), 0.10)) for k in range(ring_n)]
for k in range(ring_n):
    a, b = rv[k], rv[(k + 1) % ring_n]
    cb.faces.new((a, b, top))
    cb.faces.new((b, a, bot))
bmesh.ops.recalc_face_normals(cb, faces=cb.faces[:])
tilt = Matrix.Translation(Vector((0, 0, ZF + 0.058))) @ Matrix.Rotation(math.radians(10), 4, "X") @ Matrix.Rotation(math.radians(-7), 4, "Y") @ Matrix.Rotation(0.3, 4, "Z")
bmesh.ops.transform(cb, matrix=tilt, verts=cb.verts)
cme = bpy.data.meshes.new("crate_crystal")
cb.to_mesh(cme)
cb.free()
crystal = bpy.data.objects.new("crate_crystal", cme)
cme.materials.append(crystal_mat)
sc.collection.objects.link(crystal)

lb = bmesh.new()
bmesh.ops.create_cube(lb, size=1.0)
bmesh.ops.scale(lb, vec=Vector((0.09, 0.012, 0.026)), verts=lb.verts)
bmesh.ops.bevel(lb, geom=lb.edges[:], offset=0.003, segments=1, profile=0.5, affect="EDGES")
bmesh.ops.translate(lb, vec=Vector((0, -D / 2 - 0.03, SEAM - 0.05)), verts=lb.verts)
lme = bpy.data.meshes.new("crate_lens")
lb.to_mesh(lme)
lb.free()
lens = bpy.data.objects.new("crate_lens", lme)
lme.materials.append(glow)
sc.collection.objects.link(lens)
lens.parent = crystal


def clear_clips():
    if lid.animation_data:
        lid.animation_data_clear()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)


def clip(name, keys):
    lid.animation_data_create()
    act = bpy.data.actions.new(name)
    lid.animation_data.action = act
    for t, deg in keys:
        lid.rotation_euler = (math.radians(deg), 0, 0)
        lid.keyframe_insert("rotation_euler", frame=round(t * FPS))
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


def export(path):
    kw = dict(filepath=path, export_format="GLB", use_selection=False, export_yup=True, export_apply=False,
              export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
              export_image_format="AUTO", export_animations=True, export_skins=True, export_morph=False,
              export_force_sampling=True, export_frame_step=1, export_anim_single_armature=True,
              export_animation_mode="NLA_TRACKS", export_def_bones=False, export_anim_slide_to_zero=True,
              export_optimize_animation_keep_anim_object=True, export_optimize_animation_keep_anim_armature=True)
    for k in list(kw):
        if k not in bpy.ops.export_scene.gltf.get_rna_type().properties.keys():
            log("exporter has no option", k)
            kw.pop(k)
    bpy.ops.export_scene.gltf(**kw)
    log("wrote", path)


os.makedirs(BUILD, exist_ok=True)
clip("idle", [(0, 0), (1.0, 0)])
clip("open", [(0, 0), (0.12, -6), (0.22, -4), (0.6, OPEN_DEG - 6), (0.75, OPEN_DEG + 3), (0.9, OPEN_DEG)])
lid.rotation_euler = (0, 0, 0)
export(os.path.join(BUILD, "crate.glb"))
clear_clips()
clip("idle", [(0, OPEN_DEG), (1.0, OPEN_DEG)])
lid.rotation_euler = (math.radians(OPEN_DEG), 0, 0)
export(os.path.join(BUILD, "crate_open.glb"))
