import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=argv[0])
print("=" * 30, argv[0])
for o in bpy.data.objects:
    print(f"OBJ {o.name!r} {o.type} parent={o.parent.name if o.parent else None} loc={tuple(round(x, 3) for x in o.location)} "
          f"rot={tuple(round(x, 3) for x in o.rotation_euler)} scale={tuple(round(x, 3) for x in o.scale)}")
    if o.type == "MESH":
        me = o.data
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        print(f"   mesh verts={len(me.vertices)} tris={tris} uv={[u.name for u in me.uv_layers]} groups={len(o.vertex_groups)} mats={[m.name for m in me.materials]}")
        mods = [m.type for m in o.modifiers]
        print("   modifiers", mods)
    if o.type == "ARMATURE":
        bones = o.data.bones
        print(f"   bones={len(bones)}")
        if "--bones" in argv:
            for b in bones:
                print(f"     {b.name!r:34} parent={b.parent.name if b.parent else None!r:30} head={tuple(round(x, 3) for x in b.head_local)} len={b.length:.3f}")
for m in bpy.data.materials:
    if not m.use_nodes:
        continue
    texs = []
    for n in m.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image:
            links = [l.to_socket.name for l in n.outputs[0].links]
            texs.append(f"{n.image.name}:{n.image.size[0]}x{n.image.size[1]}->{links}")
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    em = None
    if bsdf:
        em = tuple(round(x, 2) for x in bsdf.inputs["Emission Color"].default_value)[:3], round(bsdf.inputs["Emission Strength"].default_value, 2)
    print(f"MAT {m.name!r} textures={texs} emission={em}")
for a in bpy.data.actions:
    print(f"ACTION {a.name!r} range={tuple(a.frame_range)} fcurves={len(a.fcurves) if hasattr(a, 'fcurves') else '?'}")
print("fps", bpy.context.scene.render.fps)
