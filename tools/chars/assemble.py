import json
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
argv = sys.argv[sys.argv.index("--") + 1:]
CID = argv[0]
PREVIEW = "--preview" in argv
OUT = argv[argv.index("--out") + 1] if "--out" in argv else os.path.join(ROOT, "art-src", "chars", "build", f"{CID}{'_preview' if PREVIEW else ''}.glb")
CFG_ALL = json.load(open(os.environ.get("CHARS_JSON") or os.path.join(HERE, "chars.json")))
CFG = CFG_ALL[CID]
FPS = 30
TRIPO = os.path.join(ROOT, "art-src", "chars", "tripo")
LOG = {"id": CID, "clips": {}}


def P(rel):
    return rel if os.path.isabs(rel) else os.path.join(ROOT, rel)


def log(*a):
    print("[assemble]", *a, flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 24


def import_glb(path):
    before = set(bpy.data.objects)
    acts_before = set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in [o for o in new if o.type == "MESH" and o.parent is None and not o.data.materials and o.name.startswith("Icosphere")]:
        new.remove(o)
        bpy.data.objects.remove(o)
    acts = [a for a in bpy.data.actions if a not in acts_before]
    return new, acts


def delete_objects(objs):
    for o in objs:
        data = o.data
        bpy.data.objects.remove(o)
        if data is not None and data.users == 0:
            if isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
            elif isinstance(data, bpy.types.Armature):
                bpy.data.armatures.remove(data)


def purge():
    for coll in (bpy.data.materials, bpy.data.images, bpy.data.meshes, bpy.data.armatures, bpy.data.textures):
        for d in list(coll):
            if d.users == 0:
                coll.remove(d)


def fcurves_of(act):
    try:
        return list(act.fcurves)
    except AttributeError:
        out = []
        for layer in act.layers:
            for strip in layer.strips:
                for cb in strip.channelbags:
                    out.extend(cb.fcurves)
        return out


strip = CFG.get("strip", "")


def short(name):
    return name[len(strip):] if strip and name.startswith(strip) else name


objs, _acts = import_glb(P(CFG["rig"]))
for a in _acts:
    bpy.data.actions.remove(a)
arm = next((o for o in objs if o.type == "ARMATURE"), None)
meshes = [o for o in objs if o.type == "MESH"]
if arm:
    for b in arm.data.bones:
        b.name = short(b.name)
    arm.name = CID + "_rig"
    arm.data.name = CID + "_rig"
    if arm.animation_data:
        arm.animation_data.action = None
        for t in list(arm.animation_data.nla_tracks):
            arm.animation_data.nla_tracks.remove(t)
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.scale = (1, 1, 1)
for i, m in enumerate(meshes):
    m.name = f"{CID}_body" if i == 0 else f"{CID}_part{i}"
BONES = [b.name for b in arm.data.bones] if arm else []
REST = {b.name: b.matrix_local.copy() for b in arm.data.bones} if arm else {}
PARENT = {b.name: (b.parent.name if b.parent else None) for b in arm.data.bones} if arm else {}
TOP = [n for n in BONES if PARENT[n] is None]
log("bones", len(BONES), "top", TOP, "meshes", [m.name for m in meshes])


def fk(bases):
    out = {}
    for n in BONES:
        p = PARENT[n]
        local = REST[n] if p is None else REST[p].inverted() @ REST[n]
        out[n] = (local if p is None else out[p] @ local) @ bases[n]
    return out


def head(pm, n):
    return pm[n].to_translation()


def find_bone(*cands):
    for c in cands:
        for n in BONES:
            if n == c or n.endswith(c):
                return n
    return None


L_THIGH, R_THIGH = find_bone("LeftUpLeg"), find_bone("RightUpLeg")
L_ARM, R_ARM = find_bone("LeftArm"), find_bone("RightArm")
FEET = [b for b in (find_bone("LeftFoot"), find_bone("RightFoot"), find_bone("LeftToeBase"), find_bone("RightToeBase")) if b]
HIPS = find_bone("Hips") or (TOP[0] if TOP else None)
if CFG.get("feet"):
    FEET = [find_bone(x) for x in CFG["feet"]]
if CFG.get("lateral"):
    L_THIGH, R_THIGH = find_bone(CFG["lateral"][0]), find_bone(CFG["lateral"][1])
    L_ARM = R_ARM = None


def facing(pm):
    lat = head(pm, L_THIGH) - head(pm, R_THIGH)
    if L_ARM and R_ARM:
        lat += head(pm, L_ARM) - head(pm, R_ARM)
    lat.z = 0
    f = lat.cross(Vector((0, 0, 1)))
    f.z = 0
    return f.normalized()


def feet_centre(pm):
    c = Vector((0, 0, 0))
    for b in FEET:
        c += head(pm, b)
    return c / max(1, len(FEET))


def lowest_foot(pm):
    return min(head(pm, b).z for b in FEET)


def decompose(m):
    loc, rot, scl = m.decompose()
    return loc, rot, scl


def compose(loc, rot, scl):
    return Matrix.Translation(loc) @ rot.to_matrix().to_4x4() @ Matrix.Diagonal((*scl, 1))


_src_cache = {}


def sample_source(job, t0=None, t1=None, speed=1.0):
    key = (job, t0, t1, speed)
    if key in _src_cache:
        return _src_cache[key]
    objs2, acts = import_glb(os.path.join(TRIPO, job + ".glb"))
    sarm = next(o for o in objs2 if o.type == "ARMATURE")
    act = acts[0]
    ad = sarm.animation_data
    ad.action = act
    try:
        if ad.action_slot is None and act.slots:
            ad.action_slot = act.slots[0]
    except AttributeError:
        pass
    for t in ad.nla_tracks:
        t.mute = True
    f_start, f_end = act.frame_range
    dur = (f_end - f_start) / 24.0
    a = 0.0 if t0 is None else t0
    b = dur if t1 is None else min(t1, dur)
    n = max(2, int(round((b - a) / speed * FPS)) + 1)
    names = {pb.name: short(pb.name) for pb in sarm.pose.bones}
    for pb in sarm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    frames = []
    for i in range(n):
        t = a + (i / FPS) * speed
        f = f_start + t * 24.0
        fi = int(math.floor(f))
        sc.frame_set(fi, subframe=f - fi)
        frames.append({names[pb.name]: pb.matrix_basis.copy() for pb in sarm.pose.bones})
    delete_objects(objs2)
    bpy.data.actions.remove(act)
    purge()
    _src_cache[key] = frames
    LOG.setdefault("sources", {})[job] = round(dur, 3)
    return frames


def set_pose(fr):
    for pb in arm.pose.bones:
        m = fr[pb.name]
        l, r, s_ = decompose(m)
        pb.location, pb.rotation_quaternion, pb.scale = l, r, s_
    bpy.context.view_layer.update()


def apply_root(frames, M):
    out = []
    for fr in frames:
        fr = dict(fr)
        for n in TOP:
            pose = REST[n] @ fr[n]
            fr[n] = REST[n].inverted() @ (M @ pose)
        out.append(fr)
    return out


def normalise_facing(frames, mode):
    if mode == "none" or not L_THIGH:
        return frames, 0.0
    pms = [fk(f) for f in frames]
    if mode == "mean":
        f = Vector((0, 0, 0))
        for pm in pms:
            f += facing(pm)
        f = f.normalized()
    else:
        f = facing(pms[0])
    ang = math.atan2(f.x, -f.y)
    c = feet_centre(pms[0])
    M = Matrix.Rotation(-ang, 4, "Z") @ Matrix.Translation(Vector((-c.x, -c.y, 0)))
    return apply_root(frames, M), math.degrees(ang)


def remove_drift(frames):
    pms = [fk(f) for f in frames]
    h0, h1 = head(pms[0], HIPS), head(pms[-1], HIPS)
    d = h1 - h0
    d.z = 0
    n = len(frames) - 1
    out = []
    for i, fr in enumerate(frames):
        M = Matrix.Translation(-d * (i / n))
        out.append(apply_root([fr], M)[0])
    return out, round(d.length, 3)


def pose_distance(a, b):
    s = 0.0
    for n in BONES:
        qa, qb = a[n].to_quaternion(), b[n].to_quaternion()
        s += abs(qa.rotation_difference(qb).angle)
    return s


def close_loop(frames):
    n = len(frames) - 1
    first, last = frames[0], frames[-1]
    out = []
    for i, fr in enumerate(frames):
        w = i / n
        g = {}
        for b in BONES:
            l0, r0, s0 = decompose(first[b])
            l1, r1, s1 = decompose(last[b])
            l, r, s = decompose(fr[b])
            dl = (l0 - l1) * w
            dq = Quaternion((1, 0, 0, 0)).slerp(r0 @ r1.inverted(), w)
            g[b] = compose(l + dl, (dq @ r).normalized(), s)
        out.append(g)
    return out


def ground(frames, target):
    pms = [fk(f) for f in frames]
    lo = min(lowest_foot(pm) for pm in pms)
    dz = target - lo
    return apply_root(frames, Matrix.Translation((0, 0, dz))), round(dz, 4)


def mesh_low(fr):
    set_pose(fr)
    dg = bpy.context.evaluated_depsgraph_get()
    z = 1e9
    for o in meshes:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        z = min(z, min((mw @ v.co).z for v in me.vertices))
        ev.to_mesh_clear()
    return z


def ground_mesh(frames, target, every=4, mode="min"):
    if mode == "end":
        lo = mesh_low(frames[-1])
    else:
        lo = min(mesh_low(frames[i]) for i in list(range(0, len(frames), every)) + [len(frames) - 1])
    dz = target - lo
    return apply_root(frames, Matrix.Translation((0, 0, dz))), round(dz, 4)


def ground_ramp(frames, target, t0, t1):
    dz = target - mesh_low(frames[-1])
    out = []
    for i, fr in enumerate(frames):
        w = ease(min(1.0, max(0.0, (i / FPS - t0) / max(1e-6, t1 - t0))))
        out.append(apply_root([fr], Matrix.Translation((0, 0, dz * w)))[0] if w > 0 else fr)
    return out, round(dz, 4)


def ground_each(frames, target, every=2):
    idx = list(range(0, len(frames), every))
    if idx[-1] != len(frames) - 1:
        idx.append(len(frames) - 1)
    dz = {i: target - mesh_low(frames[i]) for i in idx}
    out = []
    for i, fr in enumerate(frames):
        a = max(k for k in idx if k <= i)
        b = min(k for k in idx if k >= i)
        d = dz[a] if a == b else dz[a] + (dz[b] - dz[a]) * (i - a) / (b - a)
        out.append(apply_root([fr], Matrix.Translation((0, 0, d)))[0])
    return out, round(max(map(abs, dz.values())), 4)


POSES = CFG.get("poses", {})
_pose_cache = {}


def pose_frame(name):
    if name in _pose_cache:
        return _pose_cache[name]
    spec = POSES[name]
    base_clip, _, bt = spec["base"].partition("@")
    if base_clip.startswith("src:"):
        frames = sample_source(base_clip[4:])
        k = min(len(frames) - 1, int(round(float(bt or 0) * FPS)))
        fr = dict(frames[k])
    elif base_clip == "rest":
        fr = {n: Matrix.Identity(4) for n in BONES}
    elif base_clip in POSES:
        fr = dict(pose_frame(base_clip))
    else:
        frames = BAKED[base_clip]
        k = min(len(frames) - 1, int(round(float(bt or 0) * FPS)))
        fr = dict(frames[k])
    for b, xyz in spec.get("rot", {}).items():
        bn = find_bone(b)
        if bn is None:
            raise SystemExit(f"pose {name}: no bone {b}")
        l, r, s = decompose(fr[bn])
        e = Euler([math.radians(v) for v in xyz], "XYZ").to_quaternion()
        fr[bn] = compose(l, (r @ e).normalized(), s)
    if spec.get("root") or spec.get("root_rot"):
        M = Matrix.Translation(Vector(spec.get("root", [0, 0, 0]))) @ Euler([math.radians(v) for v in spec.get("root_rot", [0, 0, 0])], "XYZ").to_matrix().to_4x4()
        pm = fk(fr)
        h = head(pm, HIPS)
        M = Matrix.Translation(h) @ M @ Matrix.Translation(-h)
        fr = apply_root([fr], M)[0]
    for bname, axis, deg in spec.get("wrot", []):
        bn = find_bone(bname)
        pm = fk(fr)
        par = PARENT[bn]
        W = Matrix.Rotation(math.radians(deg), 4, Vector(axis).normalized())
        R = W.to_3x3() @ pm[bn].to_3x3()
        rel = (pm[par] @ (REST[par].inverted() @ REST[bn])) if par else REST[bn]
        l, _, sc_ = decompose(fr[bn])
        fr[bn] = compose(l, (rel.to_3x3().inverted() @ R).to_quaternion().normalized(), sc_)
    for ik in spec.get("ik", []):
        fr = apply_ik(fr, ik, name)
    _pose_cache[name] = fr
    return fr


def blend(a, b, w):
    g = {}
    for n in BONES:
        la, ra, sa = decompose(a[n])
        lb, rb, sb = decompose(b[n])
        g[n] = compose(la.lerp(lb, w), ra.slerp(rb, w), sa.lerp(sb, w))
    return g


def ease(w):
    return w * w * (3 - 2 * w)


def build_clip(keys):
    out = []
    t_end = keys[-1][0]
    n = int(round(t_end * FPS)) + 1
    for i in range(n):
        t = i / FPS
        k = 0
        while k < len(keys) - 2 and t > keys[k + 1][0]:
            k += 1
        ta, pa = keys[k][0], keys[k][1]
        tb, pb_ = keys[min(k + 1, len(keys) - 1)][0], keys[min(k + 1, len(keys) - 1)][1]
        w = 0.0 if tb <= ta else min(1.0, max(0.0, (t - ta) / (tb - ta)))
        fr = blend(pose_frame(pa), pose_frame(pb_), ease(w))
        amp = keys[k][2] if len(keys[k]) > 2 else 0
        if amp:
            sh = math.radians(amp) * math.sin(t * 47.0) * (1 - w)
            for b in [HIPS, find_bone("Spine1"), find_bone("Spine2")]:
                if b:
                    l, r, s = decompose(fr[b])
                    fr[b] = compose(l, (r @ Euler((sh, 0, sh * 0.6), "XYZ").to_quaternion()).normalized(), s)
        out.append(fr)
    return out


def swing_twist_y(q):
    if q.w < 0:
        q = -q
    return 2 * math.atan2(q.y, q.w)


def axes_matrix(ax):
    wx = Vector(ax["X"]).normalized()
    wy = Vector(ax["Y"])
    wy = (wy - wx * wx.dot(wy)).normalized()
    return Matrix((wx, wy, wx.cross(wy))).transposed()


def set_hand(fr, hb, Rt, share=0.5):
    fa = PARENT[hb]

    def hand_q(f):
        pm = fk(f)
        rel = pm[fa] @ (REST[fa].inverted() @ REST[hb])
        return (rel.to_3x3().inverted() @ Rt).to_quaternion().normalized()

    fr = dict(fr)
    q = hand_q(fr)
    tw = swing_twist_y(q)
    if share:
        l, r, s = decompose(fr[fa])
        fr[fa] = compose(l, (r @ Quaternion((0, 1, 0), tw * share)).normalized(), s)
        q = hand_q(fr)
    l2, _, s2 = decompose(fr[hb])
    fr[hb] = compose(l2, q, s2)
    return fr, math.degrees(tw)


_U = []


def unit():
    if not _U:
        zs = [(m.matrix_world @ v.co).z for m in meshes for v in m.data.vertices]
        _U.append((max(zs) - min(zs)) / CFG["height"])
    return _U[0]


def final_to_raw(p):
    u = unit()
    return Vector((p[0] * u, p[1] * u, p[2] * u + (idle_mesh_low or 0.0)))


def ik_arm(fr, hb, point, Rt, palm, share=0.5, face=None):
    fa = PARENT[hb]
    ua = PARENT[fa]
    sh = PARENT[ua]
    u = unit()
    head_t = Vector(point) - (Rt @ (Vector(palm) * u) if Rt is not None else Vector())
    set_pose(fr)
    emp = bpy.data.objects.new("ik_target", None)
    bpy.context.scene.collection.objects.link(emp)
    emp.location = arm.matrix_world @ head_t
    c = arm.pose.bones[fa].constraints.new("IK")
    c.target = emp
    c.chain_count = 2
    bpy.context.view_layer.update()
    pm_ua = arm.pose.bones[ua].matrix.copy()
    pm_fa = arm.pose.bones[fa].matrix.copy()
    arm.pose.bones[fa].constraints.remove(c)
    bpy.data.objects.remove(emp)
    fr = dict(fr)
    pm = fk(fr)
    fr[ua] = (pm[sh] @ (REST[sh].inverted() @ REST[ua])).inverted() @ pm_ua
    fr[fa] = (pm_ua @ (REST[ua].inverted() @ REST[fa])).inverted() @ pm_fa
    tw = 0.0
    if Rt is not None:
        fr, tw = set_hand(fr, hb, Rt, share)
    elif face:
        axis, want = Vector(face[0]).normalized(), Vector(face[1]).normalized()
        R = fk(fr)[fa].to_3x3().normalized()
        y = R.col[1].normalized()
        cur = R @ axis
        cur = (cur - y * cur.dot(y)).normalized()
        tgt = (want - y * want.dot(y)).normalized()
        ang = math.atan2(cur.cross(tgt).dot(y), cur.dot(tgt))
        l, r, s = decompose(fr[fa])
        fr[fa] = compose(l, (r @ Quaternion((0, 1, 0), ang)).normalized(), s)
        l, r, s = decompose(fr[hb])
        fr[hb] = compose(l, Quaternion(), s)
        tw = math.degrees(ang)
    err = (fk(fr)[hb] @ ((Vector(palm) * u) if Rt is not None else Vector()) - Vector(point)).length / u
    return fr, err, tw


def apply_ik(fr, ik, pname):
    hb = find_bone(ik["hand"])
    if "on_weapon" in ik:
        pm = fk(fr)
        H = pm[find_bone("RightHand")]
        R3 = H.to_3x3().normalized()
        d = R3.col[0].normalized()
        grip = H @ (Vector(CFG["weapon_palm"]) * unit())
        point = grip - d * (ik["on_weapon"] * unit())
        Rt = axes_matrix({"X": -d, "Y": R3.col[1]})
        palm = CFG["left_palm"]
    else:
        point = final_to_raw(ik["point"])
        Rt = axes_matrix(ik["axes"]) if "axes" in ik else None
        palm = CFG.get("weapon_palm", [0, 0, 0]) if "Right" in hb else CFG.get("left_palm", [0, 0, 0])
    face = (ik["forearm_face"]["axis"], ik["forearm_face"]["dir"]) if "forearm_face" in ik else None
    fr, err, tw = ik_arm(fr, hb, point, Rt, palm, ik.get("share", 0.5), face)
    if pname is None:
        return fr, err, tw
    LOG.setdefault("ik", {})[f"{pname}:{hb}"] = {"miss_m": round(err, 4), "wrist_twist_deg": round(tw, 1)}
    return fr


def clip_ik(frames, iks, cname):
    out = []
    for ik in iks:
        hb = find_bone(ik["hand"])
        fa = PARENT[hb]
        ua = PARENT[fa]
        worst, twist = 0.0, 0.0
        out = []
        misses = []
        for i, fr in enumerate(frames):
            w = env_at(ik.get("env", 1.0), i / FPS)
            if w <= 0:
                out.append(fr)
                continue
            tgt, err, tw = apply_ik(dict(fr), ik, None)
            misses.append((round(i / FPS, 2), round(err, 3), round(tw)))
            if w >= 0.999:
                worst = max(worst, err)
                twist = max(twist, abs(tw))
            fr = dict(fr)
            for b in (ua, fa, hb):
                la, ra, sa = decompose(fr[b])
                lb, rb, sb = decompose(tgt[b])
                fr[b] = compose(la, ra.slerp(rb, w), sa)
            out.append(fr)
        frames = out
        LOG.setdefault("ik", {})[f"{cname}:{hb}"] = {"worst_miss_m": round(worst, 4), "max_wrist_twist_deg": round(twist, 1),
                                                    "per_frame_t_miss_twist": misses[::3]}
    return frames


CB = CFG.get("carbine")
CB_PTS = CB_L = CB_RL = None
if CB:
    CB_PTS = json.load(open(P(CB["points"])))["blender"]
    _ax = Vector(CB["axis"]).normalized()
    _ref = Vector(CB.get("roll_ref", [1, 0, 0]))
    _e1 = (_ref - _ax * _ref.dot(_ax)).normalized()
    _n = Matrix.Rotation(math.radians(CB.get("roll", 0.0)), 3, _ax) @ _e1
    _ug = Vector(CB_PTS["grip_axis"]).normalized()
    _rc = Vector((-1.0, 0.0, 0.0))
    _src = Matrix((_ug, _rc, _ug.cross(_rc))).transposed()
    _dst = Matrix((_ax, _n, _ax.cross(_n))).transposed()
    CB_RL = _dst @ _src.transposed()
    CB_L = Matrix.Translation(Vector(CB["point"])) @ CB_RL.to_4x4()
    _A3 = CB_L @ Matrix.Rotation(math.radians(90), 4, "X")
    LOG["carbine_attach"] = {"bone": "RightHand", "p": [round(x, 4) for x in _A3.to_translation()],
                             "r": [round(x, 4) for x in _A3.to_quaternion().to_matrix().to_euler("ZYX")], "s": 1}
    log("carbine attach", LOG["carbine_attach"])


def gun_R(fwd, up):
    f = Vector(fwd).normalized()
    u = Vector(up)
    u = (u - f * u.dot(f)).normalized()
    right = f.cross(u)
    return Matrix((-right, -f, u)).transposed()


def gun_of_hand(H):
    R = H.to_3x3().normalized() @ CB_RL
    return H @ (CB_L.to_translation() * unit()), R


def gun_point(H, p_cb):
    return H @ ((CB_L @ Vector(p_cb)) * unit())


def carry_place(name, fr):
    sp = CFG["carry_poses"][name]
    R = gun_R(sp["fwd"], sp["up"])
    if "grip" in sp:
        g = final_to_raw(sp["grip"])
    elif "grip_at" in sp:
        b = sp["grip_at"]
        g = head(fk(fr), find_bone(b["bone"])) + Vector(b.get("off", [0, 0, 0])) * unit()
    else:
        b = sp["butt_at"]
        h = head(fk(fr), find_bone(b["bone"])) + Vector(b.get("off", [0, 0, 0])) * unit()
        g = h - R @ (Vector(CB_PTS["butt"]) * unit())
    return g, R.to_quaternion()


def kick_env(t, kicks, rise, fall):
    e = 0.0
    for k in kicks:
        tk, s = k[0], k[1]
        fl = k[2] if len(k) > 2 else fall
        tau = t - tk
        if tau <= 0:
            continue
        e += s * (ease(min(1.0, tau / rise)) if tau < rise else 1.0 - ease(min(1.0, (tau - rise) / fl)))
    return e


def left_on_fore(fr, beta):
    H = fk(fr)[find_bone("RightHand")]
    Hn = Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None)
    _, R = gun_of_hand(Hn)
    fore = gun_point(Hn, CB_PTS["fore"])
    up = R @ Vector(CB_PTS["fore_axis"])
    right = R @ Vector((-1, 0, 0))
    fwd = R @ Vector((0, -1, 0))
    z = right * math.cos(math.radians(beta)) + fwd * math.sin(math.radians(beta))
    Rt = axes_matrix({"X": -up, "Y": z.cross(-up)})
    return fore, Rt


def carry_clip(frames, cs, cname):
    keys = cs["keys"] if "keys" in cs else [[0.0, cs["pose"]]]
    fb = find_bone(cs.get("follow", "Spine2"))
    wf = cs.get("follow_w", 1.0)
    kk = CB.get("kick", {})
    back, rise_deg = kk.get("back", 0.03), kk.get("rise", 5.0)
    rise_t, fall_t = kk.get("rise_t", 0.035), kk.get("fall_t", 0.16)
    kicks = cs.get("kicks", [])
    recoil = cs.get("recoil", {})
    hb_r, hb_l = find_bone("RightHand"), find_bone("LeftHand")
    u = unit()
    kp = []
    for key in keys:
        t, name = key[0], key[1]
        i = min(len(frames) - 1, int(round((key[2] if len(key) > 2 else t) * FPS)))
        g, q = carry_place(name, frames[i])
        B = fk(frames[i])[fb]
        Bi = B.inverted()
        kp.append((t, g, q, Bi @ g, (Bi.to_quaternion() @ q).normalized()))
    out = []
    st = {"right_miss": 0.0, "right_twist": 0.0, "wrist_bend": 0.0, "left_miss": 0.0, "left_twist": 0.0}
    for i, fr in enumerate(frames):
        t = i / FPS
        k = 0
        while k < len(kp) - 2 and t > kp[k + 1][0]:
            k += 1
        a, b = kp[k], kp[min(k + 1, len(kp) - 1)]
        w = 0.0 if b[0] <= a[0] else ease(min(1.0, max(0.0, (t - a[0]) / (b[0] - a[0]))))
        g_body, q_body = a[1].lerp(b[1], w), a[2].slerp(b[2], w)
        e = kick_env(t, kicks, rise_t, fall_t)
        fr = dict(fr)
        B0 = fk(fr)[fb]
        B = B0
        if e and recoil:
            for bn, xyz in recoil.items():
                bb = find_bone(bn)
                l_, r_, s_ = decompose(fr[bb])
                fr[bb] = compose(l_, (r_ @ Euler([math.radians(v * e) for v in xyz], "XYZ").to_quaternion()).normalized(), s_)
            B = fk(fr)[fb]
        g_loc, q_loc = a[3].lerp(b[3], w), a[4].slerp(b[4], w)
        g_f, q_f = B0 @ g_loc, (B0.to_quaternion() @ q_loc).normalized()
        g = g_body.lerp(g_f, wf)
        q = q_body.slerp(q_f, wf)
        R = q.to_matrix()
        if e:
            if B is not B0:
                M = B @ B0.inverted()
                butt0 = g + R @ (Vector(CB_PTS["butt"]) * u)
                g = M @ g
                R = M.to_3x3().normalized() @ R
                st["recoil_butt_back_m"] = max(st.get("recoil_butt_back_m", 0.0),
                                               (((M @ butt0) - butt0).dot(-(R @ Vector((0, -1, 0))))) / u)
            f = R @ Vector((0, -1, 0))
            right = R @ Vector((-1, 0, 0))
            butt = g + R @ (Vector(CB_PTS["butt"]) * u)
            Rk = Matrix.Rotation(math.radians(rise_deg * e), 3, right)
            g = butt + Rk @ (g - butt) - f * (back * e * u)
            R = Rk @ R
        Rt = R @ CB_RL.transposed()
        wr = env_at(cs.get("right", 1.0), t)
        if wr > 0:
            tgt, err, tw = ik_arm(dict(fr), hb_r, g, Rt, list(CB_L.to_translation()), cs.get("share", 0.5))
            fa, ua = PARENT[hb_r], PARENT[PARENT[hb_r]]
            for bn in (ua, fa, hb_r):
                la, ra, sa = decompose(fr[bn])
                lb, rb, sb = decompose(tgt[bn])
                fr[bn] = compose(la, ra.slerp(rb, wr), sa)
            if wr >= 0.999:
                st["right_miss"] = max(st["right_miss"], err)
                st["right_twist"] = max(st["right_twist"], abs(tw))
            pm = fk(fr)
            bend = math.degrees(pm[fa].to_3x3().col[1].normalized().angle(pm[hb_r].to_3x3().col[1].normalized()))
            st["wrist_bend"] = max(st["wrist_bend"], bend)
        wl = env_at(cs.get("left", 0.0), t)
        if wl > 0:
            pt, Rl = left_on_fore(fr, CB.get("left_beta", 25.0))
            tgt, err, tw = ik_arm(dict(fr), hb_l, pt, Rl, CB["left_palm"], cs.get("share_l", 0.5))
            fa, ua = PARENT[hb_l], PARENT[PARENT[hb_l]]
            for bn in (ua, fa, hb_l):
                la, ra, sa = decompose(fr[bn])
                lb, rb, sb = decompose(tgt[bn])
                fr[bn] = compose(la, ra.slerp(rb, wl), sa)
            if wl >= 0.999:
                st["left_miss"] = max(st["left_miss"], err)
                st["left_twist"] = max(st["left_twist"], abs(tw))
        out.append(fr)
    return out, {k: round(v, 4 if ("miss" in k or k.endswith("_m")) else 1) for k, v in st.items()}


def gun_floor(frames, gs):
    hb = find_bone("RightHand")
    u = unit()
    floor = (idle_mesh_low or 0.0) + gs.get("margin", 0.0) * u
    hull = [Vector(p) for p in CB_PTS["hull"]]
    rest = gs.get("rest_from")
    lay = gs.get("lay")
    lay_info = {}
    if lay:
        iF = min(len(frames) - 1, int(round(lay.get("at", lay["to"]) * FPS)))
        H = fk(frames[iF])[hb]
        g0, R0 = gun_of_hand(Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None))
        sl = Vector((-1, 0, 0)) if lay.get("side", "right") == "right" else Vector((1, 0, 0))
        R1 = (R0 @ sl).rotation_difference(Vector((0, 0, -1))).to_matrix() @ R0
        g1 = g0 - Vector((0, 0, min((g0 + R1 @ (p * u)).z for p in hull) - floor))
        q1 = R1.to_quaternion()
        lay_info = {"turn_deg": round(math.degrees(R0.to_quaternion().rotation_difference(q1).angle), 1),
                    "drop_m": round((g0.z - g1.z) / u, 3), "miss_m": 0.0}
        fa_, ua_ = PARENT[hb], PARENT[PARENT[hb]]
        laid = []
        for i, fr in enumerate(frames):
            w = ease(min(1.0, max(0.0, (i / FPS - lay["from"]) / max(1e-6, lay["to"] - lay["from"]))))
            if w <= 0:
                laid.append(fr)
                continue
            H = fk(fr)[hb]
            g, R = gun_of_hand(Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None))
            gt, qt = g.lerp(g1, w), R.to_quaternion().slerp(q1, w)
            tgt, err, _ = ik_arm(dict(fr), hb, gt, qt.to_matrix() @ CB_RL.transposed(), list(CB_L.to_translation()), 0.5)
            fr = dict(fr)
            for bn in (ua_, fa_, hb):
                fr[bn] = tgt[bn]
            lay_info["miss_m"] = max(lay_info["miss_m"], round(err, 4))
            laid.append(fr)
        frames = laid
    need, axes, lows = [], [], []
    for i, fr in enumerate(frames):
        H = fk(fr)[hb]
        Hn = Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None)
        h0 = Hn.to_translation()
        pts = [gun_point(Hn, p) - h0 for p in hull]
        _, R = gun_of_hand(Hn)
        f = R @ Vector((0, -1, 0))
        k = f.cross(Vector((0, 0, 1)))
        k = (R @ Vector((-1, 0, 0))) if k.length < 1e-3 else k.normalized()
        axes.append(k)

        def low(a):
            rot = Matrix.Rotation(a, 3, k)
            return min((rot @ p).z for p in pts) + h0.z
        cur = low(0.0)
        lows.append(cur)
        want = floor if (rest is not None and i / FPS >= rest) else max(cur, floor)
        if abs(want - cur) < 1e-5 * u:
            need.append(0.0)
            continue
        found = []
        for sgn in (1, -1):
            pa, pv = 0.0, cur - want
            for step in range(1, 121):
                a = sgn * math.radians(step * 0.75)
                v = low(a) - want
                if (v >= 0) != (pv >= 0):
                    lo_, hi_ = pa, a
                    for _ in range(20):
                        mid = (lo_ + hi_) / 2
                        if (low(mid) - want >= 0) == (pv >= 0):
                            lo_ = mid
                        else:
                            hi_ = mid
                    found.append((lo_ + hi_) / 2)
                    break
                pa, pv = a, v
        need.append(min(found, key=abs) if found else 0.0)
    n = len(need)
    if not any(abs(x) > 1e-4 for x in need):
        return frames, {"max_turn_deg": 0.0}
    r = max(1, int(gs.get("smooth", 0.12) * FPS))
    mx = [max(need[max(0, i - r): i + r + 1], key=abs) for i in range(n)]
    sm = [sum(mx[max(0, i - r): i + r + 1]) / len(mx[max(0, i - r): i + r + 1]) for i in range(n)]
    if rest is not None:
        i0 = int(rest * FPS)
        for i in range(i0 + r, n):
            sm[i] = need[i]
    out = []
    lows_after = []

    def turned(fr, a):
        if abs(a) > 1e-6:
            H = fk(fr)[hb]
            fr, _ = set_hand(fr, hb, Matrix.Rotation(a, 3, axes[i]) @ H.to_3x3().normalized(), 0.0)
        H = fk(fr)[hb]
        Hn = Matrix.LocRotScale(H.to_translation(), H.to_quaternion(), None)
        return fr, min(gun_point(Hn, p).z for p in hull)
    clamped = 0
    for i, fr in enumerate(frames):
        fr2, lo = turned(fr, sm[i])
        if lo < floor - 0.0005 * u and abs(sm[i] - need[i]) > 1e-6:
            a0, a1 = sm[i], need[i]
            for _ in range(24):
                mid = (a0 + a1) / 2
                if turned(fr, mid)[1] < floor:
                    a0 = mid
                else:
                    a1 = mid
            fr2, lo = turned(fr, a1)
            clamped += 1
        lows_after.append(lo)
        out.append(fr2)
    end = [round((z - (idle_mesh_low or 0.0)) / u, 3) for z in lows_after[-3:]]
    return out, {"max_turn_deg": round(math.degrees(max(map(abs, sm))), 1),
                 "lowest_above_floor_m": round((min(lows_after) - (idle_mesh_low or 0.0)) / u, 4), "end_low_m": end,
                 "frames_clamped": clamped, "lay": lay_info}


def env_at(env, t):
    if not isinstance(env, list):
        return env
    if t <= env[0][0]:
        return env[0][1]
    for (t0, w0), (t1, w1) in zip(env, env[1:]):
        if t <= t1:
            return w0 + (w1 - w0) * ease((t - t0) / max(1e-6, t1 - t0))
    return env[-1][1]


def solve_hold(held, ref, spec, chain):
    ht = spec["hand_target"]
    hb = find_bone(ht.get("bone", "RightHand"))
    fr = dict(ref)
    for b in chain:
        if b:
            fr[b] = held[b]
    Rt = axes_matrix(ht["axes"])
    entry = {"forearm_share": ht.get("twist_share", 0.5)}
    if ht.get("point"):
        u = unit()
        p = ht["point"]
        raw = Vector((p[0] * u, p[1] * u, p[2] * u + mesh_low(fr)))
        palm = CFG.get("weapon_palm", [0, 0, 0]) if "Right" in hb else CFG.get("left_palm", [0, 0, 0])
        fr, err, tw = ik_arm(fr, hb, raw, Rt, palm, ht.get("twist_share", 0.5))
        held[PARENT[PARENT[hb]]] = fr[PARENT[PARENT[hb]]]
        entry["miss_m"] = round(err, 4)
    else:
        fr, tw = set_hand(fr, hb, Rt, ht.get("twist_share", 0.5))
    held[PARENT[hb]] = fr[PARENT[hb]]
    held[hb] = fr[hb]
    entry["twist_deg"] = round(tw, 1)
    LOG.setdefault("hand_solve", {})[hb + ":" + spec.get("_name", "")] = entry
    spec["_solved"] = True


def hold_arm(frames, pose_name, chain=("RightShoulder", "RightArm", "RightForeArm", "RightHand"), weight=1.0):
    held = pose_frame(pose_name)
    bones = [find_bone(c) for c in chain]
    if POSES[pose_name].get("hand_target") and not POSES[pose_name].get("_solved"):
        POSES[pose_name]["_name"] = pose_name
        solve_hold(held, frames[0], POSES[pose_name], bones)
    out = []
    for i, fr in enumerate(frames):
        fr = dict(fr)
        w = env_at(weight, i / FPS)
        for b in bones:
            if b:
                if w >= 1:
                    fr[b] = held[b]
                elif w > 0:
                    la, ra, sa = decompose(fr[b])
                    lb, rb, sb = decompose(held[b])
                    fr[b] = compose(la.lerp(lb, w), ra.slerp(rb, w), sa)
        out.append(fr)
    return out


def weapon_clear(frames, wc):
    hb = find_bone("RightHand")
    u = unit()
    ground = idle_mesh_low or 0.0
    grip, length = CFG["weapon_grip"] * u, CFG["weapon_length"] * u
    mb, mh = wc.get("butt", 0.04) * u, wc.get("head", 0.18) * u
    need = []
    geo = []
    for fr in frames:
        H = fk(fr)[hb]
        R3 = H.to_3x3().normalized()
        d = R3.col[0].normalized()
        g = H @ (Vector(CFG["weapon_palm"]) * u)
        elev = math.asin(max(-1.0, min(1.0, d.z)))
        avail = g.z - ground
        hi = math.asin(max(-1.0, min(1.0, (avail - mb) / grip))) if avail - mb < grip else math.pi / 2
        lo = -math.asin(max(-1.0, min(1.0, (avail - mh) / (length - grip)))) if avail - mh < length - grip else -math.pi / 2
        target = min(max(elev, lo), hi) if lo <= hi else 0.0
        need.append(target - elev)
        geo.append((d, R3))
    n = len(need)
    if not any(abs(x) > 1e-4 for x in need):
        return frames, 0.0
    r = max(1, int(0.15 * FPS))
    mx = []
    for i in range(n):
        w = need[max(0, i - r): i + r + 1]
        mx.append(max(w, key=abs))
    sm = [sum(mx[max(0, i - r): i + r + 1]) / len(mx[max(0, i - r): i + r + 1]) for i in range(n)]
    out = []
    for i, fr in enumerate(frames):
        a = sm[i]
        if abs(a) < 1e-5:
            out.append(fr)
            continue
        d, R3 = geo[i]
        k = d.cross(Vector((0, 0, 1)))
        if k.length < 1e-4:
            k = Vector((1, 0, 0))
        k.normalize()
        rot = Matrix.Rotation(a, 3, k)
        if ((rot @ d).z - d.z) * a < 0:
            rot = Matrix.Rotation(-a, 3, k)
        fr2, _ = set_hand(fr, hb, rot @ R3, 0.0)
        out.append(fr2)
    return out, round(math.degrees(max(map(abs, sm))), 1)


def hand_override(frames, spec):
    hb = find_bone(spec.get("bone", "RightHand"))
    fa = PARENT[hb]
    Rt = axes_matrix(spec["axes"])
    out = []
    for i, fr in enumerate(frames):
        w = env_at(spec["env"], i / FPS)
        if w > 0:
            tgt, _ = set_hand(fr, hb, Rt, spec.get("share", 0.5))
            fr = dict(fr)
            for b in (fa, hb):
                la, ra, sa = decompose(fr[b])
                lb, rb, sb = decompose(tgt[b])
                fr[b] = compose(la, ra.slerp(rb, w), sa)
        out.append(fr)
    return out


def add_pose(frames, pose_name, env=1.0):
    out = []
    for i, fr in enumerate(frames):
        fr = dict(fr)
        w = env_at(env, i / FPS)
        for pn in (pose_name if isinstance(pose_name, list) else [pose_name]):
            for b, xyz in POSES[pn].get("rot", {}).items():
                bn = find_bone(b)
                l, r, s = decompose(fr[bn])
                fr[bn] = compose(l, (r @ Euler([math.radians(v * w) for v in xyz], "XYZ").to_quaternion()).normalized(), s)
        out.append(fr)
    return out


BAKED = {}
clips = CFG.get("clips", {})
order = sorted(clips, key=lambda c: (0 if c == "idle" else 1 if "src" in clips[c] else 2))
idle_low = None
idle_mesh_low = None
for cname in order:
    spec = clips[cname]
    info = {}
    if "src" in spec:
        t0, t1 = (spec.get("t") or [None, None])
        frames = sample_source(spec["src"], t0, t1, spec.get("speed", 1.0))
        if spec.get("find_loop") and not PREVIEW:
            lo_, hi_ = spec["find_loop"]
            best, bi = 1e9, None
            for i in range(int(lo_ * FPS), min(len(frames), int(hi_ * FPS) + 1)):
                d = pose_distance(frames[0], frames[i])
                if d < best:
                    best, bi = d, i
            frames = frames[: bi + 1]
            info["loop_found"] = [round(bi / FPS, 3), round(best, 4)]
        if arm and L_THIGH:
            frames, ang = normalise_facing(frames, spec.get("face", "start"))
            info["turned"] = round(ang, 1)
        if spec.get("inplace") and not PREVIEW:
            frames, d = remove_drift(frames)
            info["drift_removed"] = d
    else:
        frames = build_clip(spec["build"])
        if spec.get("normalise") and arm and L_THIGH:
            frames, ang = normalise_facing(frames, "start")
            info["turned"] = round(ang, 1)
    if not PREVIEW:
        if spec.get("hold"):
            frames = hold_arm(frames, spec["hold"], weight=spec.get("hold_weight", 1.0))
        if spec.get("add"):
            frames = add_pose(frames, spec["add"], spec.get("add_env", 1.0))
        if spec.get("add2"):
            frames = add_pose(frames, spec["add2"], spec.get("add2_env", 1.0))
        if spec.get("hand"):
            frames = hand_override(frames, spec["hand"])
        if spec.get("loop"):
            frames = close_loop(frames)
        g = spec.get("ground", "src" in spec)
        if cname == "idle":
            idle_low = min(lowest_foot(fk(f)) for f in frames)
            idle_mesh_low = mesh_low(frames[0])
        elif g == "each" and idle_mesh_low is not None:
            frames, dz = ground_each(frames, idle_mesh_low)
            info["ground_dz_max"] = dz
        elif g == "ramp" and idle_mesh_low is not None:
            frames, dz = ground_ramp(frames, idle_mesh_low, *spec["ground_ramp"])
            info["ground_dz_end"] = dz
        elif g in ("mesh", "mesh_end") and idle_low is not None:
            frames, dz = ground_mesh(frames, idle_mesh_low, mode="end" if g == "mesh_end" else "min")
            info["ground_dz"] = dz
        elif g and idle_low is not None and FEET:
            frames, dz = ground(frames, idle_low)
            info["ground_dz"] = dz
    if not PREVIEW and CFG.get("weapon_clear") and arm:
        frames, wdeg = weapon_clear(frames, CFG["weapon_clear"])
        if wdeg:
            info["weapon_clear_deg"] = wdeg
            if spec.get("loop"):
                frames = close_loop(frames)
    if not PREVIEW and spec.get("ik") and arm:
        frames = clip_ik(frames, spec["ik"], cname)
    if not PREVIEW and spec.get("carry") and arm and CB:
        frames, info["carry"] = carry_clip(frames, spec["carry"], cname)
    if not PREVIEW and spec.get("gun_floor") and arm and CB:
        frames, info["gun_floor"] = gun_floor(frames, spec["gun_floor"])
    BAKED[cname] = frames
    info["frames"] = len(frames)
    info["duration"] = round((len(frames) - 1) / FPS, 3)
    LOG["clips"][cname] = info
    log(cname, info)


def mesh_bbox():
    dg = bpy.context.evaluated_depsgraph_get()
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in meshes:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        for v in me.vertices:
            w = mw @ v.co
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
        ev.to_mesh_clear()
    return lo, hi


if arm and BAKED:
    set_pose(BAKED["idle"][0] if "idle" in BAKED else next(iter(BAKED.values()))[0])
else:
    holder_rot = math.radians(CFG.get("facing", -90))
    for o in objs:
        if o.parent is None:
            o.matrix_world = Matrix.Rotation(holder_rot, 4, "Z") @ o.matrix_world
    bpy.context.view_layer.update()
lo, hi = mesh_bbox()
measure = CFG.get("measure", "z")
size_now = {"z": hi.z - lo.z, "x": hi.x - lo.x, "y": hi.y - lo.y, "xy": max(hi.x - lo.x, hi.y - lo.y)}[measure]
s = CFG["height"] / size_now
LOG["scale"] = round(s, 5)
log("measured", round(size_now, 4), "->", CFG["height"], "scale", round(s, 4))
cx, cy = ((lo.x + hi.x) / 2, (lo.y + hi.y) / 2) if not arm else (0.0, 0.0)
if not arm and CFG.get("origin") == "bottom_point":
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in meshes:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        pts += [ev.matrix_world @ v.co for v in me.vertices]
        ev.to_mesh_clear()
    band = [p for p in pts if p.z < lo.z + 0.01 * (hi.z - lo.z)]
    cx = sum(p.x for p in band) / len(band)
    cy = sum(p.y for p in band) / len(band)
tops = [o for o in objs if o.parent is None]
for o in tops:
    o.location = Vector(((o.location.x - cx) * s, (o.location.y - cy) * s, (o.location.z - lo.z) * s))
    o.scale = o.scale * s
bpy.context.view_layer.update()
for o in objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = tops[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if arm:
    REST = {b.name: b.matrix_local.copy() for b in arm.data.bones}
    for c, frames in BAKED.items():
        for fr in frames:
            for n in BONES:
                l, r, sc_ = decompose(fr[n])
                fr[n] = compose(l * s, r, sc_)
    set_pose(BAKED["idle"][0] if "idle" in BAKED else next(iter(BAKED.values()))[0])
if CFG.get("decimate"):
    for o in meshes:
        n = sum(len(p.vertices) - 2 for p in o.data.polygons)
        if n > CFG["decimate"]:
            md = o.modifiers.new("dec", "DECIMATE")
            md.decimate_type = "COLLAPSE"
            md.ratio = CFG["decimate"] / n * 0.98
            md.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=md.name)
            log("decimated", o.name, n, "->", sum(len(p.vertices) - 2 for p in o.data.polygons))


def cut_cylinder(spec):
    import bmesh
    bone = arm.data.bones[spec["bone"]]
    Mi = bone.matrix_local.inverted()
    ax = Vector(spec["axis"]).normalized()
    pt = Vector(spec["point"])
    rad, t0, wmin = spec["radius"], spec["t_from"], spec.get("min_weight", 0.9)
    out = {"deleted_verts": 0, "caps": []}
    for o in meshes:
        vg = o.vertex_groups.get(spec["bone"])
        if vg is None:
            continue
        bm = bmesh.new()
        bm.from_mesh(o.data)
        dl = bm.verts.layers.deform.active
        uvl = bm.loops.layers.uv.active
        kill = set()
        for v in bm.verts:
            w = v[dl].get(vg.index, 0.0) if dl else 0.0
            if w < wmin:
                continue
            l = Mi @ (o.matrix_world @ v.co)
            t = (l - pt).dot(ax)
            if t > t0 and ((l - pt) - ax * t).length < rad:
                kill.add(v)
        rim = {u for v in kill for f in v.link_faces for u in f.verts if u not in kill}
        was_open = {frozenset(e.verts) for e in bm.edges if e.is_boundary}
        bmesh.ops.delete(bm, geom=list(kill), context="VERTS")
        out["deleted_verts"] += len(kill)
        bnd = [e for e in bm.edges if e.is_boundary and e.verts[0] in rim and e.verts[1] in rim
               and frozenset(e.verts) not in was_open]
        adj = {}
        for e in bnd:
            for v in e.verts:
                adj.setdefault(v, []).append(e)
        left = set(bnd)
        while left:
            e = left.pop()
            loop = [e.verts[0], e.verts[1]]
            for end in (1, 0):
                while True:
                    tip = loop[-1] if end else loop[0]
                    nxt = next((e2 for e2 in adj.get(tip, []) if e2 in left), None)
                    if nxt is None:
                        break
                    left.discard(nxt)
                    other = nxt.other_vert(tip)
                    if end:
                        loop.append(other)
                    else:
                        loop.insert(0, other)
                    if other == (loop[0] if end else loop[-1]):
                        break
            closed = loop[-1] == loop[0]
            if closed:
                loop = loop[:-1]
            if len(loop) < 3:
                continue
            c = sum((v.co for v in loop), Vector()) / len(loop)
            cv = bm.verts.new(c)
            if dl:
                acc = {}
                for v in loop:
                    for k, w in v[dl].items():
                        acc[k] = acc.get(k, 0.0) + w / len(loop)
                for k, w in acc.items():
                    cv[dl][k] = w
            n = len(loop) if closed else len(loop) - 1
            new_faces = []
            for i in range(n):
                a, b = loop[i], loop[(i + 1) % len(loop)]
                try:
                    f = bm.faces.new((a, b, cv))
                except ValueError:
                    continue
                new_faces.append(f)
            for f in new_faces:
                f.normal_update()
                if (Mi.to_3x3() @ (o.matrix_world.to_3x3() @ f.normal)).dot(ax) < 0:
                    f.normal_flip()
                f.smooth = True
                if uvl:
                    for lp in f.loops:
                        src = lp.vert if lp.vert is not cv else loop[0]
                        lk = next((x for x in src.link_loops if x.face not in new_faces), None)
                        if lk:
                            lp[uvl].uv = lk[uvl].uv.copy()
            out["caps"].append({"rim_verts": len(loop), "closed": closed, "faces": len(new_faces)})
        bm.to_mesh(o.data)
        bm.free()
        o.data.update()
    return out


if arm and CFG.get("cut") and not PREVIEW:
    LOG["cut"] = [cut_cylinder(c) for c in CFG["cut"]]
    log("cut", LOG["cut"])
    bpy.context.view_layer.update()
if arm and CFG.get("grips") and not PREVIEW:
    sys.dont_write_bytecode = True
    sys.path.insert(0, HERE)
    import grip as GRIP
    LOG["grips"] = GRIP.apply_blender(meshes, arm, CFG["grips"], log=log)
    wp = CFG.get("weapon_palm")
    gr = CFG["grips"].get("RightHand")
    if wp and gr and (abs(wp[1] - gr["haft"]["y"]) > 1e-4 or abs(wp[2] - gr["haft"]["z"]) > 1e-4):
        log("WARNING weapon_palm", wp, "is not on the right grip's haft axis", gr["haft"])
    bpy.context.view_layer.update()
lo, hi = mesh_bbox()
LOG["triangles"] = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
LOG["bbox_first_frame"] = {"min": [round(x, 4) for x in lo], "max": [round(x, 4) for x in hi]}
log("bbox after", LOG["bbox_first_frame"])


def write_action(name, frames):
    act = bpy.data.actions.new(name)
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    n = len(frames)
    for pb in arm.pose.bones:
        for path in ("location", "rotation_quaternion", "scale"):
            pb.keyframe_insert(path, frame=0, group=pb.name)
    curves = {(fc.data_path, fc.array_index): fc for fc in fcurves_of(act)}
    for pb in arm.pose.bones:
        vals = {"location": [], "rotation_quaternion": [], "scale": []}
        prev_q = None
        for fr in frames:
            l, r, s_ = decompose(fr[pb.name])
            if prev_q is not None and prev_q.dot(r) < 0:
                r = -r
            prev_q = r
            vals["location"].append(l)
            vals["rotation_quaternion"].append(r)
            vals["scale"].append(s_)
        for path, seq in vals.items():
            dim = 4 if path == "rotation_quaternion" else 3
            for i in range(dim):
                fc = curves[(f'pose.bones["{pb.name}"].{path}', i)]
                fc.keyframe_points.clear()
                fc.keyframe_points.add(n)
                co = []
                for k, v in enumerate(seq):
                    co += [float(k), v[i]]
                fc.keyframe_points.foreach_set("co", co)
                fc.keyframe_points.foreach_set("interpolation", [1] * n)
                fc.update()
    ad.action = None
    tr = ad.nla_tracks.new()
    tr.name = name
    st = tr.strips.new(name, 0, act)
    st.name = name
    try:
        if act.slots and st.action_slot is None:
            st.action_slot = act.slots[0]
    except AttributeError:
        pass
    tr.mute = False
    return act


sc.render.fps = FPS
if arm:
    for cname, frames in BAKED.items():
        write_action(cname, frames)
    arm.animation_data.action = None


def add_glow(mat, img_path, strength):
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    img = bpy.data.images.load(img_path)
    img.colorspace_settings.name = "sRGB"
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    uv_src = None
    for n in nt.nodes:
        if n.type == "TEX_IMAGE" and n is not tex:
            if n.inputs["Vector"].links:
                uv_src = n.inputs["Vector"].links[0].from_socket
            break
    if uv_src:
        nt.links.new(uv_src, tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength


if CFG.get("glow") and not PREVIEW:
    for m in meshes:
        for mat in m.data.materials:
            add_glow(mat, P(CFG["glow"]), CFG.get("glow_strength", 3.0))
            log("glow on", mat.name)

def image_behind(sock):
    stack, seen = [sock], set()
    while stack:
        s = stack.pop()
        for lk in s.links:
            n = lk.from_node
            if n.type == "TEX_IMAGE":
                return n
            if n.name not in seen:
                seen.add(n.name)
                stack.extend(n.inputs)
    return None


def retone(mat, spec):
    import numpy as np
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    outdir = os.path.join(ROOT, "art-src", "chars", "build", "tex")
    os.makedirs(outdir, exist_ok=True)

    def rewrite(node, fn, tag, colorspace):
        img = node.image
        w, h = img.size
        a = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(a)
        a = a.reshape(h, w, 4)
        before = float(a[..., :3].mean())
        a = fn(a)
        new = bpy.data.images.new(f"{CID}_{tag}", w, h, alpha=False)
        new.colorspace_settings.name = colorspace
        new.pixels.foreach_set(np.ascontiguousarray(a, dtype=np.float32).ravel())
        new.filepath_raw = os.path.join(outdir, f"{CID}_{tag}.png")
        new.file_format = "PNG"
        new.save()
        node.image = new
        return round(before, 4), round(float(a[..., :3].mean()), 4)

    out = {}
    bn = image_behind(bsdf.inputs["Base Color"])
    if bn and spec.get("gain", 1.0) != 1.0:
        g, keep = spec["gain"], spec.get("keep_sat", 0.7)
        s0, s1 = spec.get("sat", [0.2, 0.5])

        def tone(a):
            rgb = np.clip(a[..., :3], 0, 1)
            mx, mn = rgb.max(-1), rgb.min(-1)
            sat = (mx - mn) / np.maximum(mx, 1e-4)
            k = g + (1 - g) * np.clip((sat - s0) / (s1 - s0), 0, 1) * keep
            a[..., :3] = np.power(np.power(rgb, 2.2) * k[..., None], 1 / 2.2)
            return a
        out["base_mean"] = rewrite(bn, tone, "base", "sRGB")
    rn = image_behind(bsdf.inputs["Roughness"])
    if rn and spec.get("rough", 1.0) != 1.0:
        def rough(a):
            a[..., 1] = np.clip(a[..., 1] * spec["rough"], 0, 1)
            return a
        out["orm_mean"] = rewrite(rn, rough, "orm", "Non-Color")
    return out


if CFG.get("tone") and not PREVIEW:
    for m in meshes:
        for mat in m.data.materials:
            LOG["tone"] = retone(mat, CFG["tone"])
            log("tone", mat.name, LOG["tone"])

for m in meshes:
    for mat in m.data.materials:
        mat.name = f"{CID}_mat"

if CFG.get("post"):
    ns = {"bpy": bpy, "objs": objs, "meshes": meshes, "arm": arm, "CFG": CFG, "LOG": LOG, "Vector": Vector, "Matrix": Matrix, "math": math, "log": log, "ROOT": ROOT}
    exec(open(os.path.join(HERE, CFG["post"])).read(), ns)

if not arm and CFG.get("static_clip"):
    sc.render.fps = FPS
    o = meshes[0]
    o.animation_data_create()
    act = bpy.data.actions.new(CFG["static_clip"])
    o.animation_data.action = act
    for f in (0, FPS):
        o.keyframe_insert("location", frame=f)
        o.keyframe_insert("rotation_quaternion" if o.rotation_mode == "QUATERNION" else "rotation_euler", frame=f)
    o.animation_data.action = None
    tr = o.animation_data.nla_tracks.new()
    tr.name = CFG["static_clip"]
    st = tr.strips.new(CFG["static_clip"], 0, act)
    try:
        if act.slots and st.action_slot is None:
            st.action_slot = act.slots[0]
    except AttributeError:
        pass

os.makedirs(os.path.dirname(OUT), exist_ok=True)
kw = dict(filepath=OUT, export_format="GLB", use_selection=False, export_yup=True, export_apply=False,
          export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
          export_image_format="AUTO", export_animations=True, export_skins=True, export_morph=False,
          export_force_sampling=True, export_frame_step=1, export_anim_single_armature=True)
if arm or CFG.get("static_clip") or CFG.get("post"):
    kw.update(export_animation_mode="NLA_TRACKS", export_def_bones=False, export_anim_slide_to_zero=True,
              export_optimize_animation_keep_anim_object=True, export_optimize_animation_keep_anim_armature=True)
for k in list(kw):
    if k not in bpy.ops.export_scene.gltf.get_rna_type().properties.keys():
        log("exporter has no option", k)
        kw.pop(k)
bpy.ops.export_scene.gltf(**kw)
LOG["out"] = os.path.relpath(OUT, ROOT)
with open(os.path.splitext(OUT)[0] + "_assemble.json", "w") as f:
    json.dump(LOG, f, indent=1)
log("wrote", OUT)
