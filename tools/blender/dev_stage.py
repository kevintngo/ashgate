import json
import math
import os
import subprocess
import sys

USAGE = """Blender -b --factory-startup -P tools/blender/dev_stage.py -- [--samples 64] [--draft] [--no-tiles]
Blender -b --factory-startup -P tools/blender/dev_stage.py -- --points
"""

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
STAGE_ID = "_dev"
OUT = os.path.join(ROOT, "public", "assets", "stages", STAGE_ID)
RAW = os.path.join(ROOT, "art-src", "stages", STAGE_ID)
PAINT_W, PAINT_H = 3072, 2304

try:
    import bmesh
    import bpy
    from mathutils import Matrix, Vector
    from mathutils.bvhtree import BVHTree
    from mathutils.geometry import tessellate_polygon
except ImportError:
    bpy = None


if bpy:
    B2R = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))


def to_runtime(v, nd=4):
    return [round(v[0], nd), round(v[2], nd), round(-v[1], nd) + 0.0]


def yaw_from_blender(dx, dy):
    return round(math.atan2(dx, -dy), 4)


def camera_json(cam_obj, scene, near=0.5, far=400.0):
    cam = cam_obj.data
    assert cam.type == "PERSP", "paint camera must be perspective"
    assert abs(cam.shift_x) < 1e-6 and abs(cam.shift_y) < 1e-6, "camera shift is not supported: keep shift at 0"
    r = scene.render
    assert abs(r.pixel_aspect_x - r.pixel_aspect_y) < 1e-6, "pixels must be square"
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


def sun_json(sun_obj):
    d = (sun_obj.matrix_world.to_3x3() @ Vector((0, 0, 1))).normalized()
    c = sun_obj.data.color
    hexcol = "#%02x%02x%02x" % tuple(int(round(max(0, min(1, x)) ** (1 / 2.2) * 255)) for x in c)
    return to_runtime(d, 5), hexcol, sun_obj.data.energy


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


def on_walk(bvh, x, y, z_hint=50.0):
    hit = bvh.ray_cast(Vector((x, y, z_hint)), Vector((0, 0, -1)))
    if hit[0] is None:
        raise ValueError(f"point ({x}, {y}) is not on the walkmesh")
    return hit[0].z


def walk_bvh(walk_obj):
    me = walk_obj.data
    return BVHTree.FromPolygons([walk_obj.matrix_world @ v.co for v in me.vertices], [p.vertices[:] for p in me.polygons])


def export_stage_glb(path, objects):
    for name in (o.name for o in objects):
        assert name.startswith(("walk", "occ", "catch", "PaintCam")), f"unexpected object in stage.glb: {name}"
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="NONE",
        export_normals=True,
        export_texcoords=False,
        export_cameras=True,
        export_lights=False,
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
    scene.view_settings.view_transform = "Standard"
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
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (value, value, value, 1)
    em.inputs["Strength"].default_value = 1.0
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def render_mask(scene, path, white_objects, scale=0.5, samples=16):
    black, white = _emission("_mask_black", 0.0), _emission("_mask_white", 1.0)
    saved = {}
    for ob in scene.objects:
        if ob.type != "MESH" or ob.hide_render:
            continue
        saved[ob.name] = list(ob.data.materials)
        ob.data.materials.clear()
        ob.data.materials.append(white if ob in white_objects else black)
    world_strength = scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.0
    lights = [o for o in scene.objects if o.type == "LIGHT" and not o.hide_render]
    for o in lights:
        o.hide_render = True
    w, h, s, dn = scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples, scene.cycles.use_denoising
    scene.render.resolution_x, scene.render.resolution_y = int(w * scale), int(h * scale)
    scene.cycles.samples, scene.cycles.use_denoising = samples, False
    render_still(scene, path)
    scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples, scene.cycles.use_denoising = w, h, s, dn
    for o in lights:
        o.hide_render = False
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = world_strength
    for name, mats in saved.items():
        ob = scene.objects[name]
        ob.data.materials.clear()
        for m in mats:
            ob.data.materials.append(m)


def render_sun_mask(scene, path, sun_obj, scale=0.25, samples=32):
    white = bpy.data.materials.get("_sun_white") or bpy.data.materials.new("_sun_white")
    if bpy.app.version < (5, 0, 0):
        white.use_nodes = True
    bsdf = white.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Specular IOR Level"].default_value = 0.0
    vl = scene.view_layers[0]
    vl.material_override = white
    bg = scene.world.node_tree.nodes["Background"].inputs["Strength"]
    world_strength, bg.default_value = bg.default_value, 0.0
    energy, color = sun_obj.data.energy, tuple(sun_obj.data.color)
    up = (sun_obj.matrix_world.to_3x3() @ Vector((0, 0, 1))).normalized().z
    sun_obj.data.energy, sun_obj.data.color = 1.0 / max(up, 0.05), (1, 1, 1)
    hidden = [o for o in scene.objects if o.get("no_sun_mask") or (o.type == "LIGHT" and o != sun_obj and not o.hide_render)]
    for o in hidden:
        o.hide_render = True
    w, h, s = scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples
    scene.render.resolution_x, scene.render.resolution_y = int(w * scale), int(h * scale)
    scene.cycles.samples = samples
    render_still(scene, path)
    scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples = w, h, s
    for o in hidden:
        o.hide_render = False
    sun_obj.data.energy, sun_obj.data.color = energy, color
    bg.default_value = world_strength
    vl.material_override = None


def lamp_json(light_obj):
    return {
        "p": to_runtime(light_obj.matrix_world.translation),
        "color": light_obj["lamp_color"],
        "intensity": float(light_obj["lamp_intensity"]),
        "radius": float(light_obj["lamp_radius"]),
    }


def _depth_material():
    m = bpy.data.materials.get("_view_z") or bpy.data.materials.new("_view_z")
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    cd = nt.nodes.new("ShaderNodeCameraData")
    em = nt.nodes.new("ShaderNodeEmission")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(cd.outputs["View Z Depth"], em.inputs["Color"])
    em.inputs["Strength"].default_value = 1.0
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def render_depth_npy(scene, path_npy, proxies, scale=0.5):
    import numpy as np

    vl = scene.view_layers[0]
    hidden = []
    for ob in scene.objects:
        want = ob in proxies
        if ob.type in ("MESH", "LIGHT") and ob.hide_render == want:
            hidden.append((ob, ob.hide_render))
            ob.hide_render = not want
    vl.material_override = _depth_material()
    bg = scene.world.node_tree.nodes["Background"].inputs["Strength"]
    world_strength, bg.default_value = bg.default_value, 0.0
    r, c, s = scene.render, scene.cycles, scene.render.image_settings
    saved = (r.resolution_x, r.resolution_y, c.samples, c.use_denoising, c.use_adaptive_sampling, c.filter_width,
             c.pixel_filter_type, s.file_format, s.color_mode, s.color_depth)
    r.resolution_x, r.resolution_y = int(PAINT_W * scale), int(PAINT_H * scale)
    c.samples, c.use_denoising, c.use_adaptive_sampling = 1, False, False
    c.filter_width, c.pixel_filter_type = 0.01, "BOX"
    s.file_format, s.color_mode, s.color_depth = "OPEN_EXR", "RGB", "32"
    exr = os.path.splitext(path_npy)[0] + ".exr"
    render_still(scene, exr)
    (r.resolution_x, r.resolution_y, c.samples, c.use_denoising, c.use_adaptive_sampling, c.filter_width,
     c.pixel_filter_type, s.file_format, s.color_mode, s.color_depth) = saved
    bg.default_value = world_strength
    vl.material_override = None
    for ob, was in hidden:
        ob.hide_render = was
    img = bpy.data.images.load(exr, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    z = px.reshape(h, w, 4)[::-1, :, 0].copy()
    bpy.data.images.remove(img)
    np.save(path_npy, z)
    hit = z[z > 0]
    print(f"[stage] occlusion depth {w}x{h}: {hit.size} px, z {hit.min() if hit.size else 0:.2f}..{hit.max() if hit.size else 0:.2f} m")


def finish_occlusion(raw, out, near, far, name="occ"):
    import numpy as np
    from PIL import Image

    z = np.load(os.path.join(raw, f"{name}_depth.npy")).astype(np.float64)
    a = Image.open(os.path.join(raw, f"{name}_alpha.png")).convert("L")
    if a.size != (z.shape[1], z.shape[0]):
        a = a.resize((z.shape[1], z.shape[0]), Image.BILINEAR)
    alpha = np.asarray(a, dtype=np.uint8)
    for _ in range(4):
        empty = z <= 0
        if not empty.any():
            break
        best = np.where(empty, np.inf, z)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(np.roll(z, dy, 0), dx, 1)
            sh = np.where(sh > 0, sh, np.inf)
            best = np.minimum(best, np.where(empty, sh, np.inf))
        z = np.where(empty & np.isfinite(best), best, z)
    has = z > 0
    d16 = np.clip(np.round(65535.0 * (z - near) / (far - near)), 0, 65535).astype(np.uint16)
    rgba = np.zeros(z.shape + (4,), dtype=np.uint8)
    rgba[..., 0] = (d16 >> 8).astype(np.uint8)
    rgba[..., 1] = (d16 & 255).astype(np.uint8)
    rgba[..., 3] = np.where(has, alpha, 0)
    lost = int(((alpha > 8) & ~has).sum())
    if lost:
        print(f"[stage] warning: {lost} painted occluder px have no depth (extend the blockout proxy)", file=sys.stderr)
    Image.fromarray(rgba).save(os.path.join(out, f"{name}.png"), optimize=True)
    return [int(z.shape[1]), int(z.shape[0])]


def finish_images(raw, out, masks, overlays, soften=None):
    from PIL import Image, ImageFilter

    os.makedirs(out, exist_ok=True)
    big = os.path.join(raw, "paint@2x.png")
    if os.path.exists(big):
        paint = Image.open(big).convert("RGB")
        paint = paint.resize((paint.width // 2, paint.height // 2), Image.LANCZOS)
        paint.save(os.path.join(raw, "paint.png"))
    else:
        paint = Image.open(os.path.join(raw, "paint.png")).convert("RGB")
    paint.save(os.path.join(out, "paint.webp"), "WEBP", quality=90, method=6)
    paint.resize((paint.width // 2, paint.height // 2), Image.LANCZOS).save(os.path.join(out, "paint@half.webp"), "WEBP", quality=88, method=6)
    for m in masks:
        mk = Image.open(os.path.join(raw, f"mask_{m}.png")).convert("L")
        if soften and soften.get(m):
            mk = mk.filter(ImageFilter.GaussianBlur(soften[m]))
        mk.save(os.path.join(out, f"mask_{m}.webp"), "WEBP", quality=85, method=6)
    rects = {}
    for name in overlays:
        a = Image.open(os.path.join(raw, f"{name}_alpha.png")).convert("L")
        if a.size != paint.size:
            a = a.resize(paint.size, Image.BILINEAR)
        box = a.point(lambda v: 255 if v > 6 else 0).getbbox()
        if not box:
            continue
        pad = 4
        box = (max(0, box[0] - pad), max(0, box[1] - pad), min(paint.width, box[2] + pad), min(paint.height, box[3] + pad))
        rgba = paint.crop(box).convert("RGBA")
        rgba.putalpha(a.crop(box))
        rgba.save(os.path.join(out, f"{name}.webp"), "WEBP", quality=92, method=6)
        rects[name] = [box[0], box[1], box[2] - box[0], box[3] - box[1]]
    return rects


def finish_tiles(src, out, size, scale=2, cols=3, rows=3, quality=90):
    from PIL import Image

    Image.MAX_IMAGE_PIXELS = None
    img = Image.open(src).convert("RGB")
    want = (size[0] * scale, size[1] * scale)
    if img.size != want:
        print(f"[stage] tiles: {src} is {img.size}, resizing to {want}", file=sys.stderr)
        img = img.resize(want, Image.LANCZOS)
    tw, th = want[0] // cols, want[1] // rows
    if tw * cols != want[0] or th * rows != want[1]:
        raise SystemExit(f"tiles: {want} does not divide into {cols} x {rows}")
    if tw > 2048 or th > 2048:
        raise SystemExit(f"tiles: {tw} x {th} is over 2048 px; use more columns or rows")
    os.makedirs(os.path.join(out, "tiles"), exist_ok=True)
    for r in range(rows):
        for c in range(cols):
            img.crop((c * tw, r * th, (c + 1) * tw, (r + 1) * th)).save(os.path.join(out, "tiles", f"paint_{c}_{r}.webp"), "WEBP", quality=quality, method=6)
    return {"scale": scale, "cols": cols, "rows": rows, "pattern": "tiles/paint_{col}_{row}.webp"}


INSET = 0.3
COLS = [(-1.5, -3.0), (3.0, -1.0), (6.5, 1.8)]
COL_R, COL_BASE_R, COL_H = 0.42, 0.55, 4.2
STAIR = dict(x0=-7.0, x1=-4.0, y0=0.0, y1=4.0, z0=0.0, z1=1.5, n=6)
RAMP = dict(x0=3.0, x1=6.0, y0=6.0, y1=10.0, z0=1.5, z1=3.0)
ARCH = dict(x0=-3.0, x1=0.6, y0=6.8, y1=7.4, z0=1.5, pillar=0.6, spring=2.4, top=5.4)
RAIL = dict(y0=4.06, y1=4.24, z0=1.5, h=1.1)
POOLS = [(-8.2, -6.0, 0.95), (-5.4, -6.6, 0.8)]
PUDDLE = dict(x0=-2.6, x1=1.6, y0=-7.5, y1=-5.0)
NEAR, FAR = 0.5, 400.0

COLD = (0.80, 0.88, 1.0)
AMBER = (1.0, 0.62, 0.28)
GLINT = (0.70, 0.86, 1.0)
GLOW_EMIT = (0.32, 0.6, 1.0)

COLORS = {
    "deck": (0.20, 0.21, 0.22),
    "deck_dark": (0.13, 0.14, 0.15),
    "kerb": (0.30, 0.24, 0.10),
    "grate": (0.17, 0.18, 0.19),
    "grate_riser": (0.10, 0.11, 0.12),
    "slab_top": (0.23, 0.23, 0.24),
    "slab_front": (0.12, 0.13, 0.15),
    "slab_side": (0.10, 0.11, 0.13),
    "steel": (0.26, 0.28, 0.31),
    "steel_side": (0.19, 0.21, 0.24),
    "rust": (0.34, 0.22, 0.14),
    "rust_side": (0.24, 0.16, 0.11),
    "rail": (0.46, 0.36, 0.16),
    "ramp": (0.18, 0.19, 0.21),
    "wall": (0.08, 0.09, 0.11),
    "wall_top": (0.11, 0.12, 0.14),
    "void": (0.02, 0.025, 0.035),
    "puddle": (0.015, 0.018, 0.022),
}


def material(name, rgb, checker=False, emit=None, strength=0.0, roughness=1.0, specular=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = specular
    col = (*rgb, 1.0)
    if checker:
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        chk = nt.nodes.new("ShaderNodeTexChecker")
        chk.inputs["Scale"].default_value = 1.0
        chk.inputs["Color1"].default_value = col
        chk.inputs["Color2"].default_value = (rgb[0] * 0.86, rgb[1] * 0.86, rgb[2] * 0.86, 1)
        nt.links.new(geo.outputs["Position"], chk.inputs["Vector"])
        nt.links.new(chk.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = col
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*emit, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    return m


def solid(name, bm, coll, top, side, front=None, bottom=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mats = [top, side, front or side, bottom or side]
    for f in bm.faces:
        n = f.normal
        f.material_index = 0 if n.z > 0.6 else 3 if n.z < -0.6 else 2 if n.y < -0.6 else 1
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def bm_box(x0, x1, y0, y1, z0, z1, bm=None):
    bm = bm or bmesh.new()
    r = bmesh.ops.create_cube(bm, size=1.0)
    for v in r["verts"]:
        v.co = Vector((x0 if v.co.x < 0 else x1, y0 if v.co.y < 0 else y1, z0 if v.co.z < 0 else z1))
    return bm


def bm_extrude(outline, to3d, w0, w1):
    bm = bmesh.new()
    a = [bm.verts.new(to3d(u, v, w0)) for (u, v) in outline]
    b = [bm.verts.new(to3d(u, v, w1)) for (u, v) in outline]
    for t in tessellate_polygon([[(u, v, 0) for (u, v) in outline]]):
        bm.faces.new([a[i] for i in t])
        bm.faces.new([b[i] for i in reversed(t)])
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], a[j], b[j], b[i]])
    return bm


def bm_cylinder(cx, cy, r, z0, z1, segs=32, bm=None):
    bm = bm or bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=z1 - z0,
                          matrix=Matrix.Translation((cx, cy, (z0 + z1) / 2)))
    return bm


def bm_pipe_x(x0, x1, y, z, r, segs=24, bm=None):
    bm = bm or bmesh.new()
    m = Matrix.Translation(((x0 + x1) / 2, y, z)) @ Matrix.Rotation(math.pi / 2, 4, "Y")
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=x1 - x0, matrix=m)
    return bm


def circle(cx, cy, r, n=16, z=0.0):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z) for i in range(n)]


def railing_bm(x0, x1):
    r = RAIL
    y0, y1, z0, top = r["y0"], r["y1"], r["z0"], r["z0"] + r["h"]
    bm = bmesh.new()
    bm_box(x0, x1, y0, y1, z0, z0 + 0.12, bm)
    bm_box(x0, x1, y0 + 0.03, y1 - 0.03, z0 + 0.52, z0 + 0.57, bm)
    bm_box(x0, x1, y0 - 0.02, y1 + 0.02, top - 0.07, top, bm)
    n = max(1, round((x1 - x0) / 1.5))
    for k in range(n + 1):
        x = x0 + 0.05 + (x1 - x0 - 0.1) * k / n
        bm_box(x - 0.05, x + 0.05, y0, y1, z0, top, bm)
    nb = int((x1 - x0) / 0.16)
    for k in range(1, nb):
        x = x0 + (x1 - x0) * k / nb
        bm_box(x - 0.018, x + 0.018, y0 + 0.06, y1 - 0.06, z0 + 0.12, top - 0.07, bm)
    return bm


def build_scene(coll):
    M = {k: material(k, v, checker=k in ("deck", "slab_top", "grate")) for k, v in COLORS.items()}
    M["puddle"] = material("puddle_glossy", COLORS["puddle"], roughness=0.04, specular=0.7)
    M["glint"] = material("glint", GLINT, emit=GLOW_EMIT, strength=1.5)
    M["pool"] = material("pool_light", GLINT, emit=GLOW_EMIT, strength=0.7)
    M["amber_lamp"] = material("amber_lamp", AMBER, emit=AMBER, strength=40.0)
    M["cold_lamp"] = material("cold_lamp", COLD, emit=COLD, strength=40.0)
    M["cold_strip"] = material("cold_strip", COLD, emit=COLD, strength=18.0)
    M["far_cold"] = material("far_cold", COLD, emit=COLD, strength=6.0)
    M["far_warm"] = material("far_warm", AMBER, emit=AMBER, strength=6.0)
    vis = {}
    extra = {"glow": [], "water": [], "steam": [], "rail": [], "rail_proxy": []}

    def add(ob, catch=True, occ=False):
        vis[ob.name] = ob
        ob["catch"] = catch
        ob["occ"] = occ
        return ob

    add(solid("ground", bm_box(-40, 40, -14, 16, -0.5, 0.0), coll, M["deck"], M["deck_dark"]))
    add(solid("kerb_front", bm_box(-10.4, 10.4, -8.4, -8.0, 0, 0.4), coll, M["kerb"], M["kerb"], M["kerb"]))
    add(solid("kerb_left", bm_box(-10.4, -10.0, -8.0, 4.0, 0, 0.4), coll, M["kerb"], M["kerb"], M["kerb"]))
    add(solid("kerb_right", bm_box(10.0, 10.4, -8.0, 4.0, 0, 0.4), coll, M["kerb"], M["kerb"], M["kerb"]))
    p = PUDDLE
    puddle = solid("puddle", bm_box(p["x0"], p["x1"], p["y0"], p["y1"], 0.0, 0.004), coll, M["puddle"], M["puddle"])
    add(puddle)
    extra["water"].append(puddle)
    for i, (cx, cy, r) in enumerate(POOLS, 1):
        bm = bm_cylinder(cx, cy, r, 0.0, 0.28, 40)
        add(solid(f"pool_{i}", bm, coll, M["steel"], M["steel_side"]))
        disc = solid(f"pool_{i}_glow", bm_cylinder(cx, cy, r - 0.1, 0.0, 0.29, 40), coll, M["pool"], M["pool"])
        extra["glow"].append(disc)
    for i, (cx, cy) in enumerate(COLS, 1):
        bm = bm_cylinder(cx, cy, COL_R, 0.0, COL_H)
        bm_cylinder(cx, cy, COL_BASE_R, 0.0, 0.3, 32, bm)
        bm_cylinder(cx, cy, 0.62, COL_H - 0.32, COL_H, 32, bm)
        add(solid(f"column_{i}", bm, coll, M["steel"], M["steel_side"], M["steel_side"]), occ=(i != 3))
    s = STAIR
    rise, run = (s["z1"] - s["z0"]) / s["n"], (s["y1"] - s["y0"]) / s["n"]
    prof = [(s["y0"], s["z0"])]
    for k in range(s["n"]):
        prof += [(s["y0"] + k * run, s["z0"] + (k + 1) * rise), (s["y0"] + (k + 1) * run, s["z0"] + (k + 1) * rise)]
    prof += [(s["y1"], s["z0"])]
    add(solid("stair", bm_extrude(prof, lambda u, v, w: (w, u, v), s["x0"], s["x1"]), coll, M["grate"], M["slab_side"], M["grate_riser"]))
    add(solid("terrace_a", bm_box(-10, 10, 4, 10, 0, 1.5), coll, M["slab_top"], M["slab_side"], M["slab_front"]), occ=True)
    for nm, (x0, x1) in (("rail_l", (-10.0, s["x0"])), ("rail_r", (s["x1"], 10.0))):
        rail = solid(nm, railing_bm(x0, x1), coll, M["rail"], M["rust"], M["rail"])
        add(rail)
        extra["rail"].append(rail)
        proxy = solid(nm + "_proxy", bm_box(x0 - 0.03, x1 + 0.03, RAIL["y0"] - 0.04, RAIL["y1"] + 0.04, RAIL["z0"], RAIL["z0"] + RAIL["h"] + 0.03), coll, M["void"], M["void"])
        proxy.hide_render = True
        extra["rail_proxy"].append(proxy)
    a = ARCH
    ix0, ix1 = a["x0"] + a["pillar"], a["x1"] - a["pillar"]
    rad = (ix1 - ix0) / 2
    cxa, sz = (ix0 + ix1) / 2, a["z0"] + a["spring"]
    outline = [(a["x0"], a["z0"]), (ix0, a["z0"]), (ix0, sz)]
    outline += [(cxa + rad * math.cos(math.pi * (1 - k / 16)), sz + rad * math.sin(math.pi * (1 - k / 16))) for k in range(1, 16)]
    outline += [(ix1, sz), (ix1, a["z0"]), (a["x1"], a["z0"]), (a["x1"], a["top"]), (a["x0"], a["top"])]
    add(solid("arch", bm_extrude(outline, lambda u, v, w: (u, w, v), a["y0"], a["y1"]), coll, M["rust"], M["rust_side"], M["rust"]), occ=True)
    r = RAMP
    prof = [(r["y0"], r["z0"]), (r["y1"], r["z1"]), (r["y1"], r["z0"])]
    add(solid("ramp", bm_extrude(prof, lambda u, v, w: (w, u, v), r["x0"], r["x1"]), coll, M["ramp"], M["slab_side"], M["slab_side"]))
    add(solid("terrace_b", bm_box(0, 10, 10, 14, 0, 3.0), coll, M["slab_top"], M["slab_side"], M["slab_front"]), occ=True)
    add(solid("reactor_wall", bm_box(-14, 0, 10, 15, 0, 7.0), coll, M["wall_top"], M["wall"], M["wall"]))
    pipe = solid("glint_pipe_h", bm_pipe_x(-13.5, -0.9, 9.62, 4.4, 0.32), coll, M["glint"], M["glint"])
    drop = solid("glint_pipe_v", bm_cylinder(-0.9, 9.62, 0.32, 1.5, 4.72), coll, M["glint"], M["glint"])
    extra["glow"] += [pipe, drop]
    bands = bmesh.new()
    for bx in (-12.0, -9.5, -7.0, -4.5, -2.2):
        bm_pipe_x(bx - 0.08, bx + 0.08, 9.62, 4.4, 0.38, 24, bands)
    for bz in (2.2, 3.4):
        bm_cylinder(-0.9, 9.62, 0.38, bz - 0.08, bz + 0.08, 24, bands)
    solid("pipe_bands", bands, coll, M["steel"], M["steel"])
    pole = bm_box(10.75, 10.95, -5.1, -4.9, 0.0, 5.2)
    bm_box(10.2, 11.0, -5.4, -4.6, 5.0, 5.4, pole)
    solid("flood_pole", pole, coll, M["steel_side"], M["steel_side"])
    solid("flood_face", bm_box(10.25, 10.95, -5.35, -4.65, 4.98, 5.0), coll, M["amber_lamp"], M["amber_lamp"])
    bracket = bm_box(-6.3, -5.7, 9.7, 10.0, 5.6, 5.75)
    bm_box(-6.4, -5.6, 9.0, 9.7, 5.5, 5.8, bracket)
    solid("flood_b", bracket, coll, M["steel_side"], M["steel_side"])
    solid("flood_b_face", bm_box(-6.35, -5.65, 9.05, 9.65, 5.48, 5.5), coll, M["amber_lamp"], M["amber_lamp"])
    solid("strip_box", bm_box(12.3, 12.5, 10.4, 13.6, 5.1, 5.5), coll, M["steel_side"], M["steel_side"])
    solid("strip_light", bm_box(12.25, 12.3, 10.5, 13.5, 5.15, 5.3), coll, M["cold_strip"], M["cold_strip"])
    for nm, (cx, cy, cz, rx, ry, rz) in (("steam_joint", (-0.9, 9.0, 3.6, 1.6, 0.8, 1.7)), ("steam_vent", (8.6, 12.6, 4.6, 1.4, 0.8, 1.9))):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=1.0)
        for v in bm.verts:
            v.co = Vector((cx + v.co.x * rx, cy + v.co.y * ry, cz + v.co.z * rz))
        o = solid(nm, bm, coll, M["void"], M["void"])
        o.hide_render = True
        extra["steam"].append(o)
    scenery = [
        solid("city_below", bm_box(-400, 400, 16, 420, -40.5, -40.0), coll, M["void"], M["void"]),
        solid("side_left", bm_box(-40, -14, -10, 15, 0, 9), coll, M["wall_top"], M["wall"]),
        solid("side_right", bm_box(12.5, 40, -10, 15, 0, 9), coll, M["wall_top"], M["wall"]),
    ]
    rng = __import__("random").Random(7)
    fl = bmesh.new()
    flg = bmesh.new()
    for i in range(220):
        x, y = rng.uniform(-200, 200), rng.uniform(40, 340)
        w, d = rng.uniform(0.8, 3.5), rng.uniform(0.8, 3.0)
        bm_box(x, x + w, y, y + d, -40.0, -39.9, flg if rng.random() < 0.55 else fl)
    scenery += [solid("city_lights_cold", fl, coll, M["far_cold"], M["far_cold"]), solid("city_lights_warm", flg, coll, M["far_warm"], M["far_warm"])]
    for o in scenery:
        o.visible_shadow = False
    return vis, extra


def build_walk(coll):
    I = INSET
    s, r, a = STAIR, RAMP, ARCH
    wb = WalkBuilder()
    xa, xb = s["x0"] + I, s["x1"] - I
    sx0, sx1 = s["x0"] - I, s["x1"] + I
    run = (s["y1"] - s["y0"]) / s["n"]
    foot = s["y0"] - run / 2
    top = s["y1"] - run / 2
    gy1 = s["y0"] + 4.0 - I
    ground = [(-10 + I, -8 + I, 0), (10 - I, -8 + I, 0), (10 - I, gy1, 0), (sx1, gy1, 0), (sx1, foot, 0), (xb, foot, 0),
              (xa, foot, 0), (sx0, foot, 0), (sx0, gy1, 0), (-10 + I, gy1, 0)]
    holes = [circle(cx, cy, COL_BASE_R + I, 16) for (cx, cy) in COLS] + [circle(cx, cy, pr + I, 20) for (cx, cy, pr) in POOLS]
    wb.piece(ground, holes)
    wb.piece([(xa, foot, s["z0"]), (xb, foot, s["z0"]), (xb, top, s["z1"]), (xa, top, s["z1"])])
    wb.piece([(xa, top, s["z1"]), (xb, top, s["z1"]), (xb, s["y1"], s["z1"]), (xa, s["y1"], s["z1"])])
    z = 1.5
    py = 4.3 + I
    ra0, ra1 = r["x0"] + I, r["x1"] - I
    ta = [(-10 + I, py, z), (xa, py, z), (xa, s["y1"], z), (xb, s["y1"], z), (xb, py, z), (10 - I, py, z), (10 - I, 10 - I, z),
          (r["x1"] + I, 10 - I, z), (r["x1"] + I, r["y0"], z), (ra1, r["y0"], z), (ra0, r["y0"], z), (r["x0"] - I, r["y0"], z),
          (r["x0"] - I, 10 - I, z), (-10 + I, 10 - I, z)]
    pil = [(a["x0"], a["x0"] + a["pillar"]), (a["x1"] - a["pillar"], a["x1"])]
    holes = [[(p0 - I, a["y0"] - I, z), (p1 + I, a["y0"] - I, z), (p1 + I, a["y1"] + I, z), (p0 - I, a["y1"] + I, z)] for p0, p1 in pil]
    wb.piece(ta, holes)
    wb.piece([(ra0, r["y0"], r["z0"]), (ra1, r["y0"], r["z0"]), (ra1, r["y1"], r["z1"]), (ra0, r["y1"], r["z1"])])
    z = 3.0
    wb.piece([(0 + I, 10 + I, z), (ra0, 10 + I, z), (ra0, r["y1"], z), (ra1, r["y1"], z), (ra1, 10 + I, z), (10 - I, 10 + I, z),
              (10 - I, 14 - I, z), (0 + I, 14 - I, z)])
    return wb.build("walk_main", coll)


def occ_copy(ob, coll, lower_top=0.05):
    me = ob.data.copy()
    top = max(v.co.z for v in me.vertices)
    if ob.name.startswith(("terrace",)):
        for v in me.vertices:
            if v.co.z > top - 1e-4:
                v.co.z -= lower_top
    me.materials.clear()
    o = bpy.data.objects.new("occ_" + ob.name, me)
    coll.objects.link(o)
    return o


def catch_copy(ob, coll):
    o = bpy.data.objects.new("catch_" + ob.name, ob.data)
    coll.objects.link(o)
    return o


LAMPS = [
    ("lamp_flood_a", (10.1, -5.0, 4.7), AMBER, "#ffb45a", 3.2, 9.5),
    ("lamp_flood_b", (-6.0, 9.2, 5.2), AMBER, "#ffb45a", 3.0, 8.5),
    ("lamp_strip", (11.6, 12.0, 4.9), COLD, "#d4e6ff", 2.0, 7.0),
    ("lamp_pipe", (-9.0, 9.0, 4.2), GLINT, "#bfe4ff", 1.6, 5.5),
    ("lamp_pool_1", (POOLS[0][0], POOLS[0][1], 0.9), GLINT, "#bfe4ff", 2.0, 4.5),
    ("lamp_pool_2", (POOLS[1][0], POOLS[1][1], 0.9), GLINT, "#bfe4ff", 1.8, 4.0),
]
LAMP_WATTS = 1.0


def stage_places(bvh):
    def pt(x, y, face=(0, 1)):
        zz = on_walk(bvh, x, y)
        return {"p": to_runtime((x, y, zz)), "yaw": yaw_from_blender(*face)}

    def path(*xy):
        return [pt(x, y)["p"] for x, y in xy]

    points = {
        "spawn_start": pt(8.4, -6.6, (-1, 0.45)),
        "sign_1": pt(9.2, -2.4, (1, 0)),
        "enc_1": pt(1.0, -4.2, (-1, 0)),
        "cache_1": pt(-9.0, 3.0, (1, 0)),
        "font": pt(-8.6, 9.3, (0, 1)),
        "cache_2": pt(-9.2, 7.0, (1, 0)),
        "sign_2": pt(-5.0, 9.4, (0, 1)),
        "enc_2": pt(2.0, 5.3, (-1, 0)),
        "enc_3": pt(7.6, 8.9, (0, -1)),
        "cache_3": pt(9.1, 9.2, (-1, 0)),
        "enc_4": pt(3.4, 13.1, (-1, 0)),
        "sign_3": pt(6.2, 13.4, (0, 1)),
        "boss_stand": pt(8.9, 12.0, (-1, 0)),
        "lever": pt(9.3, 13.4, (0, 1)),
        "ground_front": pt(1.0, -6.6),
        "in_puddle": pt(-0.6, -6.3, (0.3, -1)),
        "by_pools": pt(-6.8, -4.6, (-0.5, -1)),
        "flood_pool": pt(8.6, -5.2, (-1, -0.3)),
        "dark_gap": pt(4.6, -7.1, (0, -1)),
        "stair_side": pt(-7.6, 1.2, (1, 0)),
        "stair_mid": pt(-5.5, 1.8),
        "terrace_a": pt(-7.5, 7.0, (1, 0)),
        "behind_rail": pt(1.6, 4.62, (0, -1)),
        "rail_front": pt(1.6, 3.4, (0, -1)),
        "arch_front": pt(-1.2, 5.6, (0, 1)),
        "arch_behind": pt(-1.2, 8.9, (0, -1)),
        "pillar_behind": pt(-2.7, 8.3, (0, -1)),
        "under_flood": pt(-6.0, 8.6, (0, -1)),
        "ramp_mid": pt(4.5, 8.0),
        "terrace_b": pt(6.0, 12.0, (0, -1)),
        "col_front": pt(3.0, -2.6, (0, -1)),
        "col_behind": pt(3.0, 0.25, (0, -1)),
        "col3_behind": pt(6.5, 3.1, (0, -1)),
    }
    paths = {
        "patrol_1": path((1.0, -4.2), (-4.6, -4.2)),
        "patrol_2": path((2.0, 5.3), (-2.8, 5.3)),
        "patrol_3": path((7.6, 8.9), (7.6, 5.2)),
        "patrol_4": path((3.4, 13.1), (0.9, 13.1)),
    }
    zones = [{"id": "gate", "p": pt(7.0, 11.8)["p"], "r": 1.3}]
    return points, paths, zones


def points_only():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = bpy.context.scene.collection
    walk = build_walk(coll)
    points, paths, zones = stage_places(walk_bvh(walk))
    path_json = os.path.join(OUT, "stage.json")
    with open(path_json) as f:
        stage = json.load(f)
    stage["points"], stage["paths"], stage["zones"] = points, paths, zones
    with open(path_json, "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")
    print("[dev_stage] points, paths and zones written to", path_json)


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--points" in args:
        points_only()
        return
    samples = int(args[args.index("--samples") + 1]) if "--samples" in args else 64
    draft = "--draft" in args
    tiles = "--no-tiles" not in args and not draft
    os.makedirs(RAW, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    coll = scene.collection
    vis, extra = build_scene(coll)

    world = bpy.data.worlds.new("night")
    if bpy.app.version < (5, 0, 0):
        world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.02, 0.035, 0.05, 1)
    bg.inputs["Strength"].default_value = 0.5
    scene.world = world

    key_data = bpy.data.lights.new("Key", "SUN")
    key_data.energy = 0.12
    key_data.color = COLD
    key_data.angle = math.radians(2.0)
    key = bpy.data.objects.new("Key", key_data)
    coll.objects.link(key)
    to_key = Vector((-0.5, 0.86, 0.0)).normalized() * math.cos(math.radians(42))
    to_key.z = math.sin(math.radians(42))
    key.rotation_euler = to_key.to_track_quat("Z", "Y").to_euler()

    lamp_objs = []
    for name, pos, rgb, hexcol, inten, rad in LAMPS:
        ld = bpy.data.lights.new(name, "POINT")
        ld.color = rgb
        ld.energy = LAMP_WATTS * inten * rad * rad
        ld.shadow_soft_size = 0.3
        lo = bpy.data.objects.new(name, ld)
        lo.location = pos
        lo["lamp_color"], lo["lamp_intensity"], lo["lamp_radius"] = hexcol, inten, rad
        coll.objects.link(lo)
        lamp_objs.append(lo)

    cam_data = bpy.data.cameras.new("PaintCam")
    cam_data.lens = 55.0
    cam_data.sensor_width = 36.0
    cam_data.sensor_fit = "AUTO"
    cam_data.clip_start, cam_data.clip_end = NEAR, FAR
    cam = bpy.data.objects.new("PaintCam", cam_data)
    coll.objects.link(cam)
    target, dist, pitch = Vector((0.0, 2.0, 1.2)), 48.0, math.radians(32)
    cam.location = target + Vector((0, -math.cos(pitch), math.sin(pitch))) * dist
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    render_setup(scene, 16 if draft else samples, PAINT_W, PAINT_H)
    bpy.context.view_layer.update()

    walk = build_walk(coll)
    walk.hide_render = True
    bvh = walk_bvh(walk)
    occ = [occ_copy(o, coll) for o in vis.values() if o["occ"]]
    catch = [catch_copy(o, coll) for o in vis.values() if o["catch"]]
    for o in occ + catch:
        o.hide_render = True

    from bpy_extras.object_utils import world_to_camera_view

    pts = [world_to_camera_view(scene, cam, walk.matrix_world @ v.co) for v in walk.data.vertices]
    u0, u1 = min(p.x for p in pts), max(p.x for p in pts)
    v0, v1 = 1 - max(p.y for p in pts), 1 - min(p.y for p in pts)
    print(f"[dev_stage] walkmesh spans u {u0:.3f}..{u1:.3f}  v {v0:.3f}..{v1:.3f} of the frame (margin wanted >= 0.12)")

    for f in ("paint@2x.png",):
        if os.path.exists(os.path.join(RAW, f)):
            os.remove(os.path.join(RAW, f))
    if tiles:
        scene.render.resolution_x, scene.render.resolution_y = PAINT_W * 2, PAINT_H * 2
        render_still(scene, os.path.join(RAW, "paint@2x.png"))
        scene.render.resolution_x, scene.render.resolution_y = PAINT_W, PAINT_H
    else:
        render_still(scene, os.path.join(RAW, "paint.png"))
    render_mask(scene, os.path.join(RAW, "mask_water.png"), extra["water"])
    render_mask(scene, os.path.join(RAW, "mask_glow.png"), extra["glow"])
    for o in extra["steam"]:
        o.hide_render = False
    render_mask(scene, os.path.join(RAW, "mask_steam.png"), extra["steam"], scale=0.25)
    for o in extra["steam"]:
        o.hide_render = True
    render_sun_mask(scene, os.path.join(RAW, "mask_key.png"), key)
    render_mask(scene, os.path.join(RAW, "ov_column_3_alpha.png"), [vis["column_3"]], scale=1.0, samples=32)
    render_depth_npy(scene, os.path.join(RAW, "occ_depth.npy"), extra["rail_proxy"], scale=0.5)
    render_mask(scene, os.path.join(RAW, "occ_alpha.png"), extra["rail"], scale=0.5, samples=32)

    export_stage_glb(os.path.join(OUT, "stage.glb"), [walk] + occ + catch + [cam])

    res = subprocess.run(["python3", os.path.abspath(__file__), "--finish"], capture_output=True, text=True)
    if res.returncode != 0:
        print(res.stdout, res.stderr)
        raise SystemExit("image finishing failed")
    if res.stderr.strip():
        print(res.stderr.strip())
    done = json.loads(res.stdout.strip().splitlines()[-1])
    rects, occ_size, tile_spec = done["rects"], done["occ"], done.get("tiles")

    def pt(x, y, face=(0, 1)):
        zz = on_walk(bvh, x, y)
        return {"p": to_runtime((x, y, zz)), "yaw": yaw_from_blender(*face)}

    points, paths, zones = stage_places(bvh)
    key_dir, key_hex, _ = sun_json(key)
    c3 = COLS[2]
    stage = {
        "id": STAGE_ID,
        "kind": "field",
        "paint": {"file": "paint.webp", "half": "paint@half.webp", "size": [PAINT_W, PAINT_H], **({"tiles": tile_spec} if tile_spec else {})},
        "geometry": "stage.glb",
        "camera": camera_json(cam, scene, NEAR, FAR),
        "light": {
            "sunDir": key_dir,
            "sunColor": key_hex,
            "sunIntensity": 1.5,
            "skyColor": "#3a5f78",
            "groundColor": "#2a2622",
            "ambientIntensity": 0.7,
            "shadowOpacity": 0.5,
            "shadowTint": "#060d16",
        },
        "lamps": [lamp_json(o) for o in lamp_objs],
        "masks": {"water": "mask_water.webp", "glow": "mask_glow.webp", "steam": "mask_steam.webp", "key": "mask_key.webp"},
        "overlays": [
            {"file": "ov_column_3.webp", "rect": rects["ov_column_3"], "anchor": to_runtime((c3[0], c3[1], COL_H / 2)), "note": "column 3 has no occluder: this overlay alone hides what walks behind it"}
        ]
        if "ov_column_3" in rects
        else [],
        "occlusion": {"file": "occ.png", "size": occ_size, "note": "only the railing: it has no occ mesh"},
        "reflect": {"y": 0.004, "strength": 0.4},
        "points": points,
        "paths": paths,
        "zones": zones,
        "views": {"landscape": {"heroFrac": 0.24}, "portrait": {"heroFrac": 0.15}, "desktop": {"heroFrac": 0.2}, "ref": pt(0.0, -2.0)["p"]},
    }
    with open(os.path.join(OUT, "stage.json"), "w") as f:
        json.dump(stage, f, indent=2)
        f.write("\n")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(RAW, "dev_stage.blend"))
    print("[dev_stage] wrote", OUT)


if __name__ == "__main__":
    if bpy is None:
        if "--finish" in sys.argv:
            rects = finish_images(RAW, OUT, ["water", "glow", "steam", "key"], ["ov_column_3"], soften={"steam": 22})
            occ_size = finish_occlusion(RAW, OUT, NEAR, FAR)
            big = os.path.join(RAW, "paint@2x.png")
            tile_dir = os.path.join(OUT, "tiles")
            if os.path.isdir(tile_dir):
                for f in os.listdir(tile_dir):
                    os.remove(os.path.join(tile_dir, f))
            tile_spec = finish_tiles(big, OUT, (PAINT_W, PAINT_H)) if os.path.exists(big) else None
            print(json.dumps({"rects": rects, "occ": occ_size, "tiles": tile_spec}))
        else:
            print(USAGE)
    else:
        main()
