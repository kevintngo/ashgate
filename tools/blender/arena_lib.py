import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import tessellate_polygon

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools", "arena"))
import layout as L

B2R = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))

COLD = (0.80, 0.88, 1.0)
AMBER = (1.0, 0.58, 0.24)
GLINT = (0.62, 0.84, 1.0)
RED = (1.0, 0.08, 0.04)


def to_runtime(v, nd=4):
    return [round(v[0], nd), round(v[2], nd), round(-v[1], nd) + 0.0]


def camera_json(cam_obj, scene, near, far):
    cam = cam_obj.data
    assert cam.type == "PERSP"
    assert abs(cam.shift_x) < 1e-6 and abs(cam.shift_y) < 1e-6, "lens shift is not supported"
    r = scene.render
    w, h = r.resolution_x, r.resolution_y
    fit = cam.sensor_fit
    if fit == "AUTO":
        tan_half_w = (cam.sensor_width / 2) / cam.lens if w >= h else (cam.sensor_width / 2) / cam.lens * w / h
    elif fit == "HORIZONTAL":
        tan_half_w = (cam.sensor_width / 2) / cam.lens
    else:
        tan_half_w = (cam.sensor_height / 2) / cam.lens * w / h
    tan_half_h = tan_half_w * h / w
    fov_y = math.degrees(2 * math.atan(tan_half_h))
    mw = cam_obj.matrix_world
    rot = B2R @ mw.to_3x3().normalized()
    q = rot.to_quaternion()
    return {
        "position": to_runtime(mw.translation),
        "quaternion": [round(q.x, 6), round(q.y, 6), round(q.z, 6), round(q.w, 6)],
        "fovY": round(fov_y, 5),
        "near": near,
        "far": far,
    }


def lamp_json(light_obj):
    return {
        "p": to_runtime(light_obj.matrix_world.translation),
        "color": light_obj["lamp_color"],
        "intensity": float(light_obj["lamp_intensity"]),
        "radius": float(light_obj["lamp_radius"]),
    }


class WalkBuilder:
    def __init__(self):
        self.verts = []
        self.tris = []

    def piece(self, outline, holes=()):
        loops = [list(outline)] + [list(h) for h in holes]
        flat = [v for loop in loops for v in loop]
        tris = tessellate_polygon([[(v[0], v[1], 0.0) for v in loop] for loop in loops])
        base = len(self.verts)
        self.verts.extend(flat)
        for t in tris:
            a, b, c = (Vector(flat[i]) for i in t)
            if (b - a).cross(c - a).z < 0:
                t = (t[0], t[2], t[1])
            self.tris.append(tuple(base + i for i in t))

    def build(self, name, collection):
        me = bpy.data.meshes.new(name)
        me.from_pydata([tuple(v) for v in self.verts], [], self.tris)
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        collection.objects.link(ob)
        return ob


def grid_walk(name, coll, x0, x1, y0, y1, z=0.0, step=1.0):
    nx = max(1, round((x1 - x0) / step))
    ny = max(1, round((y1 - y0) / step))
    verts = [(x0 + (x1 - x0) * i / nx, y0 + (y1 - y0) * j / ny, z) for j in range(ny + 1) for i in range(nx + 1)]
    tris = []
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            b, c, d = a + 1, a + nx + 2, a + nx + 1
            tris += [(a, b, c), (a, c, d)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], tris)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def export_stage_glb(path, objects):
    for name in (o.name for o in objects):
        assert name.startswith(("walk", "occ", "catch", "PaintCam")), f"unexpected object in stage.glb: {name}"
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
        export_materials="NONE", export_normals=True, export_texcoords=False, export_cameras=True, export_lights=False,
    )


def render_setup(scene, samples, w, h):
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = "GPU"
    except Exception:
        scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"


def render_still(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def _emission(name, value):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (value, value, value, 1)
    em.inputs["Strength"].default_value = 1.0
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def render_mask(scene, path, white_objects, scale=0.5, samples=16, show=()):
    black, white = _emission("_mask_black", 0.0), _emission("_mask_white", 1.0)
    for o in show:
        o.hide_render = False
    saved = {}
    for ob in scene.objects:
        if ob.type != "MESH" or ob.hide_render:
            continue
        saved[ob.name] = list(ob.data.materials)
        ob.data.materials.clear()
        ob.data.materials.append(white if ob in white_objects else black)
    bg = scene.world.node_tree.nodes["Background"].inputs["Strength"]
    world_strength, bg.default_value = bg.default_value, 0.0
    lights = [o for o in scene.objects if o.type == "LIGHT" and not o.hide_render]
    for o in lights:
        o.hide_render = True
    vt = scene.view_settings.view_transform
    scene.view_settings.view_transform = "Standard"
    w, h, s, dn = scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples, scene.cycles.use_denoising
    scene.render.resolution_x, scene.render.resolution_y = int(w * scale), int(h * scale)
    scene.cycles.samples, scene.cycles.use_denoising = samples, False
    render_still(scene, path)
    scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples, scene.cycles.use_denoising = w, h, s, dn
    scene.view_settings.view_transform = vt
    for o in lights:
        o.hide_render = False
    bg.default_value = world_strength
    for name, mats in saved.items():
        ob = scene.objects[name]
        ob.data.materials.clear()
        for m in mats:
            ob.data.materials.append(m)
    for o in show:
        o.hide_render = True


def material(name, rgb, checker=0.0, emit=None, strength=0.0, roughness=0.8, specular=0.25, metallic=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = specular
    bsdf.inputs["Metallic"].default_value = metallic
    col = (*rgb, 1.0)
    if checker:
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        chk = nt.nodes.new("ShaderNodeTexChecker")
        chk.inputs["Scale"].default_value = 1.0 / checker
        chk.inputs["Color1"].default_value = col
        chk.inputs["Color2"].default_value = (rgb[0] * 0.8, rgb[1] * 0.8, rgb[2] * 0.8, 1)
        nt.links.new(geo.outputs["Position"], chk.inputs["Vector"])
        nt.links.new(chk.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = col
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*emit, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    return m


def emitter(name, rgb, strength):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (*rgb, 1)
    em.inputs["Strength"].default_value = strength
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def obj(name, bm, coll, mat, shadow=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = False
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    ob.visible_shadow = shadow
    return ob


def smooth(ob):
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def bm_box(x0, x1, y0, y1, z0, z1, bm=None):
    bm = bm or bmesh.new()
    r = bmesh.ops.create_cube(bm, size=1.0)
    for v in r["verts"]:
        v.co = Vector((x0 if v.co.x < 0 else x1, y0 if v.co.y < 0 else y1, z0 if v.co.z < 0 else z1))
    return bm


def bm_cyl(cx, cy, r, z0, z1, segs=40, bm=None, r2=None):
    bm = bm or bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r if r2 is None else r2, depth=z1 - z0,
                          matrix=Matrix.Translation((cx, cy, (z0 + z1) / 2)))
    return bm


def bm_cyl_axis(p0, p1, r, segs=28, bm=None):
    bm = bm or bmesh.new()
    a, b = Vector(p0), Vector(p1)
    d = b - a
    rot = d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    m = Matrix.Translation((a + b) / 2) @ rot
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=d.length, matrix=m)
    return bm


def bm_torus(center, normal, R, r, segs=48, rsegs=12, bm=None):
    bm = bm or bmesh.new()
    rot = Vector(normal).to_track_quat("Z", "Y").to_matrix()
    verts = []
    for i in range(segs):
        a = 2 * math.pi * i / segs
        ring = []
        for j in range(rsegs):
            b = 2 * math.pi * j / rsegs
            p = Vector(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b)))
            ring.append(bm.verts.new(Vector(center) + rot @ p))
        verts.append(ring)
    for i in range(segs):
        for j in range(rsegs):
            a, b = verts[i][j], verts[(i + 1) % segs][j]
            c, d = verts[(i + 1) % segs][(j + 1) % rsegs], verts[i][(j + 1) % rsegs]
            bm.faces.new((a, b, c, d))
    return bm


def bm_pipe_path(points, r, segs=24, bend=0.0, bm=None):
    bm = bm or bmesh.new()
    for a, b in zip(points[:-1], points[1:]):
        bm_cyl_axis(a, b, r, segs, bm)
    for p in points[1:-1]:
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2, radius=r * 1.04,
                                  matrix=Matrix.Translation(p))
    return bm


def bm_ellipsoid(cx, cy, cz, rx, ry, rz, bm=None):
    bm = bm or bmesh.new()
    r = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=1.0)
    for v in r["verts"]:
        v.co = Vector((cx + v.co.x * rx, cy + v.co.y * ry, cz + v.co.z * rz))
    return bm


def railing(x0, y0, x1, y1, z0=0.0, h=1.1, post=2.0, bm=None):
    bm = bm or bmesh.new()
    a, b = Vector((x0, y0, 0)), Vector((x1, y1, 0))
    d = b - a
    L_ = d.length
    n = max(1, round(L_ / post))
    top = z0 + h
    bm_cyl_axis((x0, y0, top - 0.03), (x1, y1, top - 0.03), 0.04, 12, bm)
    bm_cyl_axis((x0, y0, z0 + 0.55), (x1, y1, z0 + 0.55), 0.03, 10, bm)
    t = d.normalized()
    nrm = Vector((-t.y, t.x, 0)) * 0.012
    kp = bmesh.new()
    vs = [kp.verts.new(p) for p in (a - nrm, b - nrm, b + nrm, a + nrm)]
    vs += [kp.verts.new(p + Vector((0, 0, 0.14))) for p in (a - nrm, b - nrm, b + nrm, a + nrm)]
    for f in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
        kp.faces.new([vs[i] for i in f])
    me = bpy.data.meshes.new("_kp")
    kp.to_mesh(me)
    kp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    posts = []
    for k in range(n + 1):
        p = a + d * (k / n)
        bm_box(p.x - 0.045, p.x + 0.045, p.y - 0.045, p.y + 0.045, z0, top + 0.02, bm)
        posts.append((p.x, p.y))
    return bm, posts


def point_lamp(coll, name, pos, rgb, watts, hexcol=None, inten=None, radius=None, size=0.3):
    ld = bpy.data.lights.new(name, "POINT")
    ld.color = rgb
    ld.energy = watts
    ld.shadow_soft_size = size
    lo = bpy.data.objects.new(name, ld)
    lo.location = pos
    if hexcol:
        lo["lamp_color"], lo["lamp_intensity"], lo["lamp_radius"] = hexcol, inten, radius
    coll.objects.link(lo)
    return lo


def spot_lamp(coll, name, pos, aim, rgb, watts, angle=70, blend=0.4, size=0.4, hexcol=None, inten=None, radius=None):
    ld = bpy.data.lights.new(name, "SPOT")
    ld.color = rgb
    ld.energy = watts
    ld.spot_size = math.radians(angle)
    ld.spot_blend = blend
    ld.shadow_soft_size = size
    lo = bpy.data.objects.new(name, ld)
    lo.location = pos
    lo.rotation_euler = (Vector(aim) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    if hexcol:
        lo["lamp_color"], lo["lamp_intensity"], lo["lamp_radius"] = hexcol, inten, radius
    coll.objects.link(lo)
    return lo


def area_lamp(coll, name, pos, aim, rgb, watts, size=2.0, shape="DISK", spread=180):
    ld = bpy.data.lights.new(name, "AREA")
    ld.color = rgb
    ld.energy = watts
    ld.shape = shape
    ld.size = size
    ld.spread = math.radians(spread)
    lo = bpy.data.objects.new(name, ld)
    lo.location = pos
    lo.rotation_euler = (Vector(aim) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    coll.objects.link(lo)
    return lo


def paint_camera(coll, scene, A):
    c = A["camera"]
    cam = L.Cam(c)
    cd = bpy.data.cameras.new("PaintCam")
    cd.sensor_fit = "VERTICAL"
    cd.sensor_height = 24.0
    cd.sensor_width = 36.0
    cd.lens = 12.0 / math.tan(math.radians(c["fovY"]) / 2)
    cd.clip_start, cd.clip_end = L.NEAR, 2000.0
    ob = bpy.data.objects.new("PaintCam", cd)
    coll.objects.link(ob)
    R = Matrix([list(r) for r in cam.rot_matrix()])
    ob.matrix_world = Matrix.Translation(Vector(cam.pos)) @ R.to_4x4()
    scene.camera = ob
    return ob


def night_world(scene, zenith, horizon, below, strength=1.0):
    world = bpy.data.worlds.new("night")
    nt = world.node_tree
    bg = nt.nodes["Background"]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    mapr = nt.nodes.new("ShaderNodeMapRange")
    mapr.inputs["From Min"].default_value = -0.15
    mapr.inputs["From Max"].default_value = 0.45
    nt.links.new(sep.outputs["Z"], mapr.inputs["Value"])
    nt.links.new(mapr.outputs["Result"], ramp.inputs["Fac"])
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.0, (*below, 1)
    els[1].position, els[1].color = 1.0, (*zenith, 1)
    mid = els.new(0.27)
    mid.color = (*horizon, 1)
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = strength
    scene.world = world
    return world


def city(coll, rng, M, x_range, y_range, z=-70.0, n=900, avoid=None):
    objs = []
    objs.append(obj("city_ground", bm_box(x_range[0] * 1.5, x_range[1] * 1.5, y_range[0], y_range[1] * 1.6, z - 1, z), coll, M["city"], False))
    blocks, warm, cold, stacks = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    for i in range(n):
        x, y = rng.uniform(*x_range), rng.uniform(*y_range)
        if avoid and avoid(x, y):
            continue
        s = 1 + y / 400.0
        w, d, h = rng.uniform(6, 22) * s, rng.uniform(6, 18) * s, rng.uniform(4, 16)
        bm_box(x, x + w, y, y + d, z, z + h, blocks)
        for k in range(rng.randint(1, 4)):
            lx, ly = x + rng.uniform(0, w), y + rng.uniform(0, d)
            ls = rng.uniform(0.6, 1.6) * s
            bm_box(lx, lx + ls, ly, ly + ls, z + h, z + h + 0.3, warm if rng.random() < 0.7 else cold)
        if rng.random() < 0.06:
            sx, sy = x + w / 2, y + d / 2
            bm_cyl(sx, sy, rng.uniform(1.5, 3.0), z + h, z + h + rng.uniform(20, 45), 12, stacks)
    objs.append(obj("city_blocks", blocks, coll, M["city_block"], False))
    objs.append(obj("city_warm", warm, coll, M["city_warm"], False))
    objs.append(obj("city_cold", cold, coll, M["city_cold"], False))
    objs.append(obj("city_stacks", stacks, coll, M["city_block"], False))
    return objs
