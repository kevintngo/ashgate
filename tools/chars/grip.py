import math

import numpy as np


def smooth(e0, e1, x):
    t = np.clip((np.asarray(x, dtype=float) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def rot_axis(axis, ang):
    ang = np.atleast_1d(ang)
    a = np.asarray(axis, dtype=float)
    a = a / np.linalg.norm(a)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    s = np.sin(ang)[:, None, None]
    c = np.cos(ang)[:, None, None]
    return np.eye(3)[None] + s * K[None] + (1 - c) * (K @ K)[None]


def rotate_about(P, pivot, R):
    return np.einsum("nij,nj->ni", R, P - pivot) + pivot


def interp_x(table, x):
    t = np.asarray(table, dtype=float)
    return np.interp(x, t[:, 0], t[:, 1])


def palm_surface(P, y, half=0.008, xr=(-0.035, 0.035)):
    m = (np.abs(P[:, 1] - y) < half) & (P[:, 0] > xr[0]) & (P[:, 0] < xr[1])
    if not m.any():
        raise ValueError("no palm points near y=%.3f" % y)
    return float(np.percentile(P[m, 2], 90))


def finger_strips(P, wf, mcp_tab, xs, half):
    out = []
    for x in xs:
        mcp = float(interp_x(mcp_tab, x))
        m = (np.abs(P[:, 0] - x) < half) & (wf > 0.5) & (P[:, 1] > mcp - 0.004)
        if m.sum() < 3:
            out.append(None)
            continue
        Q = P[m]
        tip = float(Q[:, 1].max())
        near = Q[(Q[:, 1] < mcp + 0.025)]
        if len(near) < 2:
            near = Q
        zt, zb = float(near[:, 2].max()), float(near[:, 2].min())
        out.append({"x": float(x), "mcp": mcp, "tip": tip, "z_top": zt, "z_bot": zb, "z_mid": 0.5 * (zt + zb)})
    good = [s for s in out if s]
    for i, s in enumerate(out):
        if s is None:
            j = min(good, key=lambda g: abs(g["x"] - xs[i]))
            out[i] = dict(j, x=float(xs[i]))
    return out


def finger_pose(P, strips_tab, ang_tab, soft, wf):
    x = P[:, 0]
    y_j = [np.interp(x, strips_tab[:, 0], strips_tab[:, 1 + k]) for k in range(3)]
    z_j = np.interp(x, strips_tab[:, 0], strips_tab[:, 4])
    th = [np.interp(x, ang_tab[:, 0], ang_tab[:, 1 + k]) for k in range(3)]
    out = P.copy()
    total = np.zeros(len(P))
    for k in (2, 1, 0):
        w = smooth(y_j[k] - soft[k], y_j[k] + soft[k], P[:, 1]) * wf
        a = th[k] * w
        piv = np.stack([out[:, 0], y_j[k], z_j], axis=1)
        out = rotate_about(out, piv, rot_axis((1, 0, 0), a))
        total += a
    return out, rot_axis((1, 0, 0), total)


def close_strip(Q, s, haft, caps, soft, fixed, rates=(1.0, 1.0, 1.0)):
    yc, zc, rr = haft
    ys = [s["mcp"], s["mcp"] + s["frac"][0] * (s["tip"] - s["mcp"]), s["mcp"] + s["frac"][1] * (s["tip"] - s["mcp"])]
    th = [0.0, 0.0, 0.0]
    W = [smooth(ys[k] - soft[k], ys[k] + soft[k], Q[:, 1]) for k in range(3)]
    link = np.full(len(Q), -1)
    for k in range(3):
        link[W[k] > 0.5] = k

    def posed(th_):
        out = Q.copy()
        for k in (2, 1, 0):
            piv = np.stack([out[:, 0], np.full(len(Q), ys[k]), np.full(len(Q), s["z_mid"])], axis=1)
            out = rotate_about(out, piv, rot_axis((1, 0, 0), th_[k] * W[k]))
        return out

    d0 = np.hypot(Q[:, 1] - yc, Q[:, 2] - zc) - rr

    def touching(th_):
        out = posed(th_)
        d = np.hypot(out[:, 1] - yc, out[:, 2] - zc) - rr
        hit = [bool(((link == k) & (d < 0) & (d < d0 - 1e-4)).any()) for k in range(3)]
        return hit

    active = [True, True, True]
    for k in range(3):
        if fixed and fixed[k] is not None:
            th[k] = math.radians(fixed[k])
            active[k] = False
    step = math.radians(1.0)
    for _ in range(400):
        if not any(active):
            break
        trial = [th[k] + (step * rates[k] if active[k] else 0.0) for k in range(3)]
        for k in range(3):
            if active[k] and trial[k] >= math.radians(caps[k]):
                trial[k] = math.radians(caps[k])
                active[k] = False
        hit = touching(trial)
        if any(hit):
            last = max(k for k in range(3) if hit[k])
            for k in range(last + 1):
                active[k] = False
            continue
        th = trial
    return ys, th


def thumb_pose(P, t, haft):
    base = np.array(t["base"], float)
    tip = np.array(t["tip"], float)
    d0 = tip - base
    L = float(np.linalg.norm(d0))
    d0 /= L
    rel = P - base
    s = np.einsum("ij,j->i", rel, d0)
    rho = np.linalg.norm(rel - s[:, None] * d0[None], axis=1)
    r0, r1 = t.get("radius", [0.022, 0.034])
    lat = 1.0 - smooth(r0, r1, rho)
    s0, s1 = t.get("soft", [-0.01, 0.012])
    w = smooth(s0, s1, s) * lat
    to = np.array(t["to"], float)
    to /= np.linalg.norm(to)
    axis = np.cross(d0, to)
    ang = math.atan2(float(np.linalg.norm(axis)), float(d0 @ to)) * t.get("turn", 1.0)
    axis = axis / (np.linalg.norm(axis) + 1e-12)
    Rfull = rot_axis(axis, [ang])[0]
    sf, cap = t.get("ip", [0.6, 60])
    piv = base + d0 * (sf * L)
    ip_axis = Rfull.T @ (np.array(t.get("ip_axis", [-1, 0, 0]), float) / np.linalg.norm(t.get("ip_axis", [-1, 0, 0])))
    wi = smooth(sf * L - t.get("ip_soft", 0.008), sf * L + t.get("ip_soft", 0.008), s) * lat
    Rb = rot_axis(axis, ang * w)
    yc, zc, rr = haft

    def posed(deg):
        Ri = rot_axis(ip_axis, math.radians(deg) * wi)
        out = rotate_about(P, piv, Ri)
        return rotate_about(out, base, Rb), Rb @ Ri

    moving = wi > 0.02
    deg = 0.0
    if t.get("ip_fixed") is not None:
        deg = float(t["ip_fixed"])
    else:
        while deg + 1 <= cap:
            out, _ = posed(deg + 1)
            if (np.hypot(out[moving, 1] - yc, out[moving, 2] - zc) - rr).min() < t.get("gap", 0.001):
                break
            deg += 1
    out, R = posed(deg)
    return out, R, w, {"turn_deg": round(math.degrees(ang), 1), "ip_deg": deg}


def deform(P, spec):
    P = np.asarray(P, float)
    h = spec["haft"]
    yc = h["y"]
    zc = palm_surface(P, yc) + h["r"] - h.get("press", 0.001) if h.get("z", "palm") == "palm" else h["z"]
    rr = h["r"] + h.get("gap", 0.0005)
    tx0, tx1 = spec.get("thumb_x", [0.044, 0.054])
    wf = 1.0 - smooth(tx0, tx1, P[:, 0])
    xs = np.arange(spec.get("x_from", -0.05), spec.get("x_to", 0.05) + 1e-9, 0.005)
    strips = finger_strips(P, wf, spec["mcp"], xs, 0.006)
    frac = spec.get("joints", [0.5, 0.78])
    soft = spec.get("soft", [0.008, 0.006, 0.005])
    caps = spec.get("caps", [80, 100, 70])
    rows, angs = [], []
    for st in strips:
        st["frac"] = frac
        m = (np.abs(P[:, 0] - st["x"]) < 0.006) & (wf > 0.5) & (P[:, 1] > st["mcp"] - 0.02)
        ys, th = close_strip(P[m], st, (yc, zc, rr), caps, soft, spec.get("fixed"), spec.get("rates", (1.0, 1.0, 1.0)))
        rows.append([st["x"], ys[0], ys[1], ys[2], st["z_mid"]])
        angs.append([st["x"]] + th)
    rows = np.array(rows)
    angs = np.array(angs)
    sig = spec.get("smooth_x", 0.006)
    if sig:
        k = np.exp(-0.5 * ((angs[:, 0][:, None] - angs[:, 0][None]) / sig) ** 2)
        k /= k.sum(1, keepdims=True)
        lim = spec.get("smooth_limit", [1, 1, 1])
        sm = k @ angs[:, 1:]
        for j in range(3):
            angs[:, 1 + j] = lim[j] * sm[:, j] + (1 - lim[j]) * angs[:, 1 + j]
        zsm = k @ rows[:, 4]
        rows[:, 4] = zsm
    out, Rf = finger_pose(P, rows, angs, soft, wf)
    tol = spec.get("tolerance", 0.0015)
    moving = np.linalg.norm(out - P, axis=1) > 1e-6
    d_start = np.hypot(P[:, 1] - yc, P[:, 2] - zc) - h["r"]
    for _ in range(60):
        d = np.hypot(out[:, 1] - yc, out[:, 2] - zc) - h["r"]
        bad = moving & (d < -tol) & (d < d_start - tol)
        if not bad.any():
            break
        for xv in np.unique(np.round(P[bad, 0], 3)):
            near = np.abs(angs[:, 0] - xv) <= 0.0075
            angs[near, 1:] = np.maximum(angs[near, 1:] - math.radians(1.0), 0.0)
        out, Rf = finger_pose(P, rows, angs, soft, wf)
    R = Rf
    wt = np.zeros(len(P))
    tinfo = {}
    if spec.get("thumb"):
        out, Rt, wt, tinfo = thumb_pose(out, spec["thumb"], (yc, zc, rr))
        R = Rt @ R
    d = np.hypot(out[:, 1] - yc, out[:, 2] - zc) - h["r"]
    info = {"haft_axis_yz": [round(yc, 4), round(zc, 4)], "angles": [[round(a[0], 3)] + [round(math.degrees(v), 1) for v in a[1:]] for a in angs],
            "deepest_inside_mm": round(float(-min(0.0, d.min())) * 1000, 1), "moved": int((np.linalg.norm(out - P, axis=1) > 1e-5).sum()), "thumb": tinfo}
    return out, R, info, {"wf": wf, "wt": wt, "zc": zc, "yc": yc}


def apply_blender(meshes, arm, specs, log=print):
    infos = {}
    for bone_name, spec in specs.items():
        sgn = -1.0 if bone_name.startswith("Left") else 1.0
        bone = arm.data.bones[bone_name]
        Hw = arm.matrix_world @ bone.matrix_local
        Hn = np.array(Hw.normalized())
        H = np.array(Hw)
        Hi = np.linalg.inv(H)
        S = np.diag([sgn, 1.0, 1.0])
        for ob in meshes:
            gi = {g.index: g.name for g in ob.vertex_groups}
            if bone_name not in gi.values():
                continue
            me = ob.data
            n = len(me.vertices)
            ws = np.zeros(n)
            for v in me.vertices:
                for g in v.groups:
                    if gi.get(g.group) == bone_name:
                        ws[v.index] = g.weight
            sel = np.where(ws > 0.0)[0]
            if not len(sel):
                continue
            M = np.array(ob.matrix_world)
            co = np.zeros(n * 3)
            me.vertices.foreach_get("co", co)
            co = co.reshape(n, 3)
            world = co[sel] @ M[:3, :3].T + M[:3, 3]
            local = world @ Hi[:3, :3].T + Hi[:3, 3]
            local[:, 0] *= sgn
            new_local, R, info, aux = deform(local, spec)
            moved = np.linalg.norm(new_local - local, axis=1) > 1e-6
            light = moved & (ws[sel] < 0.5)
            info["low_weight_moved_sample"] = [[round(float(c), 3) for c in local[k]] + [round(float(ws[sel][k]), 2), round(float(np.linalg.norm(new_local[k] - local[k])) * 1000, 1)]
                                               for k in np.where(light)[0][:20]]
            new_local[:, 0] *= sgn
            R = S[None] @ R @ S[None]
            new_world = new_local @ H[:3, :3].T + H[:3, 3]
            Mi = np.linalg.inv(M)
            co[sel] = new_world @ Mi[:3, :3].T + Mi[:3, 3]
            corner = np.zeros(len(me.loops) * 3)
            had_custom = me.has_custom_normals
            nrm = np.array([c.vector[:] for c in me.corner_normals]) if len(me.loops) else np.zeros((0, 3))
            loop_v = np.zeros(len(me.loops), dtype=np.int64)
            me.loops.foreach_get("vertex_index", loop_v)
            Rv = np.repeat(np.eye(3)[None], n, axis=0)
            Hr = Hn[:3, :3]
            Rv[sel] = Hr[None] @ R @ Hr.T[None]
            Mr = M[:3, :3] / np.linalg.norm(M[:3, :3], axis=0)
            Rv[sel] = Mr.T[None] @ Rv[sel] @ Mr[None]
            nrm = np.einsum("nij,nj->ni", Rv[loop_v], nrm)
            nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
            me.vertices.foreach_set("co", co.ravel())
            me.update()
            me.normals_split_custom_set([tuple(v) for v in nrm])
            me.update()
            rig = float(spec.get("rigid_thumb", 1.0)) * aux["wt"]
            n_rw = 0
            for j, vi in enumerate(sel):
                w_old = ws[vi]
                if rig[j] <= 1e-3 or w_old >= 0.999:
                    continue
                w_new = w_old + (1.0 - w_old) * rig[j]
                k = (1.0 - w_new) / max(1e-6, 1.0 - w_old)
                v = me.vertices[int(vi)]
                for g in list(v.groups):
                    name = gi[g.group]
                    if name == bone_name:
                        continue
                    ob.vertex_groups[name].add([int(vi)], g.weight * k, "REPLACE")
                ob.vertex_groups[bone_name].add([int(vi)], w_new, "REPLACE")
                n_rw += 1
            info["reweighted_to_hand"] = n_rw
            info["mesh"] = ob.name
            info["verts_moved"] = int(moved.sum())
            info["moved_with_low_hand_weight"] = int(light.sum())
            info["had_custom_normals"] = bool(had_custom)
            infos[bone_name + ":" + ob.name] = info
            log("grip", bone_name, ob.name, {k: v for k, v in info.items() if k != "angles"})
    return infos
