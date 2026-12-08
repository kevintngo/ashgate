import json
import math
import os
import struct

import numpy as np

_CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def _quat_mat(q):
    x, y, z, w = q
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
    )


def _node_matrix(n):
    if "matrix" in n:
        return np.array(n["matrix"], dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    s = np.array(n.get("scale", [1, 1, 1]), dtype=np.float64)
    r = _quat_mat(n.get("rotation", [0, 0, 0, 1]))
    m[:3, :3] = r * s[None, :]
    m[:3, 3] = n.get("translation", [0, 0, 0])
    return m


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    magic, _ver, _length = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67, "not a GLB file"
    off = 12
    js, binc = None, b""
    while off < len(data):
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8 : off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk.decode())
        elif ctype == 0x004E4942:
            binc = chunk
        off += 8 + clen

    def accessor(i):
        a = js["accessors"][i]
        bv = js["bufferViews"][a["bufferView"]]
        dt = _CT[a["componentType"]]
        nc = _NC[a["type"]]
        start = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = bv.get("byteStride", 0)
        itemsize = np.dtype(dt).itemsize * nc
        if stride and stride != itemsize:
            raw = np.frombuffer(binc, dtype=np.uint8, count=stride * a["count"], offset=start).reshape(a["count"], stride)
            arr = raw[:, :itemsize].copy().view(dt).reshape(a["count"], nc)
        else:
            arr = np.frombuffer(binc, dtype=dt, count=a["count"] * nc, offset=start).reshape(a["count"], nc)
        return arr.astype(np.float64) if dt == np.float32 else arr.astype(np.int64)

    nodes = js.get("nodes", [])
    out = {}
    cams = {}

    def kind_of(names):
        for n in names:
            low = n.lower()
            for k in ("walk", "occ", "catch"):
                if low.startswith(k):
                    return k
        return None

    def visit(i, parent_m, names):
        n = nodes[i]
        m = parent_m @ _node_matrix(n)
        name = n.get("name", f"node{i}")
        chain = [name] + names
        if "mesh" in n:
            tris = []
            for prim in js["meshes"][n["mesh"]]["primitives"]:
                if prim.get("mode", 4) != 4:
                    continue
                pos = accessor(prim["attributes"]["POSITION"])
                idx = accessor(prim["indices"]).reshape(-1) if "indices" in prim else np.arange(len(pos))
                with np.errstate(all="ignore"):
                    p = (np.c_[pos, np.ones(len(pos))] @ m.T)[:, :3]
                tris.append(p[idx].reshape(-1, 3, 3))
            out[name] = {"kind": kind_of(chain), "tris": np.concatenate(tris) if tris else np.zeros((0, 3, 3))}
        if "camera" in n:
            cams[name] = {"matrix": m, "camera": js["cameras"][n["camera"]]}
        for c in n.get("children", []):
            visit(c, m, chain)

    scene = js.get("scenes", [{}])[js.get("scene", 0)]
    for r in scene.get("nodes", range(len(nodes))):
        visit(r, np.eye(4), [])
    return out, cams


def meshes_by_kind(meshes, kind):
    return {k: v["tris"] for k, v in meshes.items() if v["kind"] == kind}


class Camera:
    def __init__(self, cam, size):
        self.pos = np.array(cam["position"], dtype=np.float64)
        self.rot = _quat_mat(cam["quaternion"])
        self.fov_y = float(cam["fovY"])
        self.near = float(cam.get("near", 0.5))
        self.far = float(cam.get("far", 400.0))
        self.W, self.H = int(size[0]), int(size[1])
        self.fy = (self.H / 2) / math.tan(math.radians(self.fov_y) / 2)
        self.fx = self.fy

    @property
    def forward(self):
        return -self.rot[:, 2]

    def to_cam(self, P):
        with np.errstate(all="ignore"):
            return (np.asarray(P, dtype=np.float64) - self.pos) @ self.rot

    def depth(self, P):
        return -self.to_cam(P)[..., 2]

    def project(self, P):
        c = self.to_cam(P)
        z = -c[..., 2]
        u = self.W / 2 + self.fx * c[..., 0] / z
        v = self.H / 2 - self.fy * c[..., 1] / z
        return np.stack([u, v], -1), z

    def px_per_m(self, P):
        return self.fy / self.depth(P)

    def hero_px(self, P, height=1.72):
        P = np.asarray(P, dtype=np.float64)
        a, _ = self.project(P)
        b, _ = self.project(P + np.array([0.0, height, 0.0]))
        return np.hypot(*(a - b).T)


def weld(tris):
    keys = {}
    verts = []
    faces = []
    for t in tris:
        ids = []
        for p in t:
            k = (round(p[0] * 1000), round(p[1] * 1000), round(p[2] * 1000))
            if k not in keys:
                keys[k] = len(verts)
                verts.append(p)
            ids.append(keys[k])
        a, b, c = ids
        if a == b or b == c or a == c:
            continue
        pa, pb, pc = verts[a], verts[b], verts[c]
        cr = (pb[0] - pa[0]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[0] - pa[0])
        if abs(cr) < 1e-8:
            continue
        faces.append((a, b, c))
    return np.array(verts, dtype=np.float64), np.array(faces, dtype=np.int64)


def edge_map(faces):
    em = {}
    for f, (a, b, c) in enumerate(faces):
        for u, v in ((a, b), (b, c), (c, a)):
            em.setdefault((min(u, v), max(u, v)), []).append(f)
    return em


def boundary_edges(faces):
    return [e for e, fs in edge_map(faces).items() if len(fs) == 1]


def components(faces):
    parent = list(range(len(faces)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for fs in edge_map(faces).values():
        for g in fs[1:]:
            ra, rb = find(fs[0]), find(g)
            if ra != rb:
                parent[ra] = rb
    return np.array([find(i) for i in range(len(faces))])


def locate(verts, faces, p, tol_h=0.05):
    best = (None, None)
    x, z = p[0], p[2]
    for f, (a, b, c) in enumerate(faces):
        A, B, C = verts[a], verts[b], verts[c]
        d = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2])
        if abs(d) < 1e-12:
            continue
        l1 = ((B[2] - C[2]) * (x - C[0]) + (C[0] - B[0]) * (z - C[2])) / d
        l2 = ((C[2] - A[2]) * (x - C[0]) + (A[0] - C[0]) * (z - C[2])) / d
        l3 = 1 - l1 - l2
        if min(l1, l2, l3) < -1e-6:
            continue
        h = l1 * A[1] + l2 * B[1] + l3 * C[1]
        if abs(h - p[1]) <= tol_h and (best[0] is None or abs(h - p[1]) < abs(best[1] - p[1])):
            best = (f, h)
    return best


def load_stage(stage_dir):
    with open(os.path.join(stage_dir, "stage.json")) as f:
        stage = json.load(f)
    meshes, cams = read_glb(os.path.join(stage_dir, stage.get("geometry", "stage.glb")))
    return stage, meshes, cams
