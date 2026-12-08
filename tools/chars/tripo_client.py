#!/usr/bin/env python3
import json
import mimetypes
import os
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

USAGE = """tripo_client.py balance
tripo_client.py list
tripo_client.py show <name>
tripo_client.py image <name> <image.png> ['{json overrides}']
tripo_client.py multiview <name> <front.png> [left=..] [back=..] [right=..] ['{json}']
tripo_client.py rigcheck <name> <model-job-name>
tripo_client.py rig <name> <model-job-name> [rig_type] [spec] [model]
tripo_client.py anim <name> <rig-job-name> <preset> [in_place 0|1]
"""

API = "https://openapi.tripo3d.ai/v3"
KEY = os.environ.get("TRIPO_API_KEY", "")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
STATE = os.path.join(ROOT, "tools", "chars", "tripo_state.json")
OUT = os.path.join(ROOT, "art-src", "chars", "tripo")
UA = "asset-pipeline"
_lock = threading.Lock()

GEN_DEFAULTS = {
    "model": "v3.1-20260211",
    "texture": True,
    "pbr": True,
    "texture_quality": "detailed",
    "texture_alignment": "original_image",
    "delight": True,
    "export_uv": True,
}


def _http(method, path, body=None, headers=None, timeout=120):
    url = path if path.startswith("http") else API + path
    h = {"Authorization": "Bearer " + KEY, "User-Agent": UA}
    if headers:
        h.update(headers)
    data = None
    if isinstance(body, (bytes, bytearray)):
        data = bytes(body)
    elif body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    for attempt in range(6):
        req = urllib.request.Request(url, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            txt = e.read().decode(errors="replace")[:1200]
            retry = e.code == 429 or (method == "GET" and e.code >= 500)
            if retry and attempt < 5:
                time.sleep(6 * (attempt + 1))
                continue
            raise RuntimeError(f"Tripo {method} {path}: HTTP {e.code}: {txt}")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if method == "GET" and attempt < 5:
                time.sleep(6 * (attempt + 1))
                continue
            raise RuntimeError(f"Tripo {method} {path}: {e}")


def _load():
    try:
        with open(STATE) as f:
            return json.load(f)
    except FileNotFoundError:
        return {"jobs": {}, "uploads": {}}


def _save(st):
    tmp = STATE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(st, f, indent=1, sort_keys=True)
    os.replace(tmp, STATE)


def _record(name, **kw):
    with _lock:
        st = _load()
        rec = st["jobs"].get(name, {})
        rec.update(kw)
        st["jobs"][name] = rec
        _save(st)
        return rec


def recorded(name):
    return _load()["jobs"].get(name)


def task_id_of(name):
    rec = recorded(name)
    if not rec or not rec.get("task_id"):
        raise SystemExit(f"no recorded job named {name}")
    return rec["task_id"]


def balance():
    return _http("GET", "/account/balance")["data"]


def upload(path):
    full = os.path.abspath(path)
    key = f"{os.path.relpath(full, ROOT)}:{int(os.path.getmtime(full))}:{os.path.getsize(full)}"
    st = _load()
    if key in st["uploads"]:
        return st["uploads"][key]
    ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
    bnd = "----chars" + uuid.uuid4().hex
    with open(full, "rb") as f:
        payload = f.read()
    body = (
        f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{os.path.basename(full)}"\r\n'
        f"Content-Type: {ctype}\r\n\r\n"
    ).encode() + payload + f"\r\n--{bnd}--\r\n".encode()
    res = _http("POST", "/files", body, headers={"Content-Type": f"multipart/form-data; boundary={bnd}"}, timeout=600)
    tok = res["data"]["file_token"]
    with _lock:
        st = _load()
        st["uploads"][key] = tok
        _save(st)
    return tok


def task(tid):
    return _http("GET", f"/tasks/{tid}")["data"]


def wait(tid, label="", timeout=3600, poll=8.0):
    t0 = time.time()
    last = None
    while True:
        d = task(tid)
        s = d.get("status")
        if s == "success":
            return d
        if s in ("failed", "cancelled", "banned", "expired"):
            raise RuntimeError(f"{label}: task {tid} {s}: {d.get('error_code')} {d.get('error_message')}")
        if time.time() - t0 > timeout:
            raise TimeoutError(f"{label}: task {tid} still {s} after {timeout}s (re-run to keep waiting)")
        p = (s, d.get("progress"))
        if p != last:
            print(f"  {label}: {s} {d.get('progress')}%", flush=True)
            last = p
        time.sleep(poll)


def download(url, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=600) as r, open(path + ".part", "wb") as f:
                while True:
                    chunk = r.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
            os.replace(path + ".part", path)
            return path
        except Exception:
            if attempt == 3:
                raise
            time.sleep(5)


def _ext(url, default):
    base = url.split("?")[0]
    e = os.path.splitext(base)[1].lower()
    return e if e in (".glb", ".fbx", ".png", ".jpg", ".jpeg", ".webp", ".gltf", ".zip") else default


def _fetch_outputs(name, d):
    out = d.get("output") or {}
    files = {}
    for k, v in out.items():
        if not (isinstance(v, str) and v.startswith("http")):
            continue
        if k == "model_url" or k.endswith("model_url") or k.endswith("model"):
            suffix = "" if k == "model_url" else "_" + k.replace("_url", "")
            p = os.path.join(OUT, f"{name}{suffix}{_ext(v, '.glb')}")
        elif "image" in k:
            p = os.path.join(OUT, f"{name}_preview{_ext(v, '.webp')}")
        else:
            p = os.path.join(OUT, f"{name}_{k.replace('_url', '')}{_ext(v, '.bin')}")
        if not os.path.exists(p):
            download(v, p)
        files[k] = os.path.relpath(p, ROOT)
    return files


def job(name, endpoint, payload, force=False):
    rec = recorded(name)
    if rec and rec.get("task_id") and not force:
        tid = rec["task_id"]
        if rec.get("status") == "success" and all(os.path.exists(os.path.join(ROOT, p)) for p in rec.get("files", {}).values()):
            return rec
        if rec.get("status") == "failed":
            raise SystemExit(f"{name} failed before ({rec.get('error')}); use a new name to try again")
        print(f"{name}: resuming task {tid}", flush=True)
    else:
        res = _http("POST", endpoint, payload)
        if res.get("code") != 0:
            raise RuntimeError(f"create {endpoint}: {json.dumps(res)[:800]}")
        tid = res["data"]["task_id"]
        _record(name, task_id=tid, endpoint=endpoint, payload=payload, status="running", started=time.strftime("%Y-%m-%d %H:%M:%S"))
        print(f"{name}: started task {tid}", flush=True)
    try:
        d = wait(tid, label=name)
    except RuntimeError as e:
        _record(name, status="failed", error=str(e)[:600])
        raise
    files = _fetch_outputs(name, d)
    out = {k: v for k, v in (d.get("output") or {}).items() if not (isinstance(v, str) and v.startswith("http"))}
    return _record(name, status="success", credits=d.get("credits_consumed"), files=files, output=out,
                   expires=d.get("files_expire_at"), type=d.get("type"))


def cmd_image(name, image, overrides=None):
    payload = dict(GEN_DEFAULTS)
    payload["input"] = upload(image)
    payload.update(overrides or {})
    return job(name, "/generation/image-to-model", payload)


def cmd_multiview(name, front, views, overrides=None):
    payload = dict(GEN_DEFAULTS)
    inputs = [{"front": upload(front)}]
    for k in ("left", "back", "right"):
        if views.get(k):
            inputs.append({k: upload(views[k])})
    payload["inputs"] = inputs
    payload.update(overrides or {})
    return job(name, "/generation/multiview-to-model", payload)


def cmd_rigcheck(name, model_job):
    return job(name, "/animations/rig-check", {"input": task_id_of(model_job)})


def cmd_rig(name, model_job, rig_type="biped", spec="mixamo", model="v1.0-20240301"):
    payload = {"input": task_id_of(model_job), "rig_type": rig_type, "out_format": "glb", "model": model}
    if rig_type == "biped":
        payload["spec"] = spec
    return job(name, "/animations/rig", payload)


def cmd_anim(name, rig_job, preset, in_place=False):
    payload = {"input": task_id_of(rig_job), "animation": preset, "out_format": "glb", "animate_in_place": bool(in_place)}
    return job(name, "/animations/retarget", payload)


def main():
    a = sys.argv[1:]
    if not a:
        print(USAGE)
        return
    c = a[0]
    if c == "balance":
        print(json.dumps(balance(), indent=1))
    elif c == "list":
        st = _load()["jobs"]
        tot = 0.0
        for k in sorted(st, key=lambda k: st[k].get("started", "")):
            r = st[k]
            cr = float(r.get("credits") or 0)
            tot += cr
            print(f"{k:34s} {r.get('status', '?'):8s} {cr:6.0f}  {r.get('task_id')}  {json.dumps(r.get('output') or {})[:80]}")
        print(f"recorded credits: {tot:.0f}")
    elif c == "show":
        print(json.dumps(recorded(a[1]), indent=1))
    elif c == "image":
        print(json.dumps(cmd_image(a[1], a[2], json.loads(a[3]) if len(a) > 3 else None), indent=1))
    elif c == "multiview":
        views, over = {}, None
        for x in a[3:]:
            if x.startswith("{"):
                over = json.loads(x)
            else:
                k, v = x.split("=", 1)
                views[k] = v
        print(json.dumps(cmd_multiview(a[1], a[2], views, over), indent=1))
    elif c == "rigcheck":
        print(json.dumps(cmd_rigcheck(a[1], a[2]), indent=1))
    elif c == "rig":
        print(json.dumps(cmd_rig(a[1], a[2], *a[3:]), indent=1))
    elif c == "anim":
        print(json.dumps(cmd_anim(a[1], a[2], a[3], len(a) > 4 and a[4] in ("1", "true")), indent=1))
    else:
        print(USAGE)


if __name__ == "__main__":
    main()
