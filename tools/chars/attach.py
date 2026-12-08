import json
import math
import sys

import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB = argv[0]
o = {"bone": "RightHand", "clip": "idle", "grip": "auto", "palm": [0.01, 0.07, 0.025], "butt": 0.04, "length": 2.0,
     "lpalm": [-0.01, 0.06, 0.03]}
i = 1
while i < len(argv):
    k = argv[i][2:]
    v = argv[i + 1]
    if k in ("palm", "lpalm"):
        o[k] = [float(x) for x in v.split(",")]
    elif k in ("butt", "length"):
        o[k] = float(v)
    elif k == "grip":
        o[k] = v if v == "auto" else float(v)
    else:
        o[k] = v
    i += 2

R_L = Matrix(((0, 0, 1), (0, -1, 0), (1, 0, 0)))
C_gb = Matrix.Rotation(math.radians(90), 4, "X")
palm = Vector(o["palm"])

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=GLB)
arm = next(ob for ob in bpy.data.objects if ob.type == "ARMATURE")
for t in arm.animation_data.nla_tracks:
    t.mute = True


def at_frame(clip, frac=0.0):
    act = bpy.data.actions[clip]
    ad = arm.animation_data
    ad.action = act
    try:
        ad.action_slot = act.slots[0]
    except (AttributeError, IndexError):
        pass
    f0, f1 = act.frame_range
    sc.frame_set(int(round(f0 + (f1 - f0) * frac)))
    bpy.context.view_layer.update()
    H = arm.matrix_world @ arm.pose.bones[o["bone"]].matrix
    return Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None)


def placement(grip):
    return Matrix.Translation(palm - R_L @ Vector((0, 0, grip))) @ R_L.to_4x4()


H = at_frame(o["clip"])
grip_world = H @ palm
grip = round(grip_world.z - o["butt"], 3) if o["grip"] == "auto" else o["grip"]
L = placement(grip)
A = L @ C_gb
out = {"bone": o["bone"], "p": [round(x, 4) for x in A.to_translation()],
       "r": [round(x, 4) for x in A.to_quaternion().to_matrix().to_euler("ZYX")], "s": 1}
print("GRIP", grip, "at", [round(x, 3) for x in grip_world])
for clip in [a.name for a in bpy.data.actions]:
    for frac in (0.0, 0.5):
        Hc = at_frame(clip, frac)
        butt = Hc @ L @ Vector((0, 0, 0))
        tip = Hc @ L @ Vector((0, 0, o["length"]))
        d = (tip - butt).normalized()
        print(f"CHECK {clip:8s} {frac:.1f} butt {[round(x, 2) for x in butt]} tip {[round(x, 2) for x in tip]} "
              f"tilt {math.degrees(math.acos(max(-1, min(1, d.z)))):5.1f}")
print("ATTACH", json.dumps(out))
for clip in [c for c in o.get("track", "").split(",") if c]:
    act = bpy.data.actions[clip]
    at_frame(clip, 0.0)
    f0, f1 = act.frame_range
    fps = sc.render.fps / sc.render.fps_base
    prev = None
    print("TRACK", clip, "fps", fps)
    for f in range(int(f0), int(f1) + 1, 2):
        sc.frame_set(f)
        Hc = arm.matrix_world @ arm.pose.bones[o["bone"]].matrix
        Hc = Matrix.LocRotScale(Hc.to_translation(), Hc.to_quaternion(), None)
        blade = Hc @ L @ Vector((0, 0, 1.75))
        butt = Hc @ L @ Vector((0, 0, 0))
        lm = arm.matrix_world @ arm.pose.bones["LeftHand"].matrix
        lh = Matrix.LocRotScale(lm.to_translation(), lm.to_quaternion(), None) @ Vector(o["lpalm"])
        ax = (blade - butt).normalized()
        off = (lh - butt) - ax * (lh - butt).dot(ax)
        v = 0.0 if prev is None else (blade - prev).length * fps / 2
        prev = blade
        print(f"  t={(f - f0) / fps:4.2f} blade {blade.x:+.2f} {blade.y:+.2f} {blade.z:+.2f} speed {v:5.2f}  "
              f"lpalm {lh.x:+.2f} {lh.y:+.2f} {lh.z:+.2f} off-haft {off.length:.3f} butt z {butt.z:+.2f}")
