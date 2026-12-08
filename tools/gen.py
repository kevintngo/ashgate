#!/usr/bin/env python3
import json
import os
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", "specs", ".uploads.json")
_lock = threading.Lock()


def _load_cache():
    try:
        with open(CACHE) as f:
            return json.load(f)
    except Exception:
        return {}


_cache = _load_cache()


def up(path):
    full = path if os.path.isabs(path) else os.path.join(ROOT, path)
    key = f"{full}:{os.path.getmtime(full)}:{os.path.getsize(full)}"
    with _lock:
        if key in _cache:
            return _cache[key]
    url = fal.upload(full)
    with _lock:
        _cache[key] = url
        with open(CACHE, "w") as f:
            json.dump(_cache, f, indent=1)
    return url


def resolve(v):
    if isinstance(v, str) and v.startswith("@"):
        return up(v[1:])
    if isinstance(v, list):
        return [resolve(x) for x in v]
    if isinstance(v, dict):
        return {k: resolve(x) for k, x in v.items()}
    return v


def result_url(res):
    if "images" in res and res["images"]:
        return res["images"][0]["url"]
    for k in ("audio", "audio_file", "image", "model_mesh", "video"):
        if k in res and isinstance(res[k], dict) and res[k].get("url"):
            return res[k]["url"]
    raise RuntimeError("no output url in " + json.dumps(res)[:400])


def one(job, force):
    out = os.path.join(ROOT, job["out"])
    if os.path.exists(out) and not force:
        return "skip"
    payload = resolve(job["input"])
    res = None
    for attempt in range(4):
        try:
            res = fal.run(job["endpoint"], payload, label=job["name"])
            break
        except RuntimeError as e:
            msg = str(e)
            if attempt == 3 or ("content_policy_violation" not in msg and "User is locked" not in msg):
                raise
            if "User is locked" in msg:
                import time
                time.sleep(25 * (attempt + 1))
    with open(out + ".json", "w") if job.get("keep_json") else open(os.devnull, "w") as f:
        json.dump(res, f, indent=1)
    fal.download(result_url(res), out)
    return "ok"


def main():
    import concurrent.futures as cf

    args = sys.argv[1:]
    spec = json.load(open(args[0]))
    workers = 4
    only = None
    force = "--force" in args
    if "--workers" in args:
        workers = int(args[args.index("--workers") + 1])
    if "--only" in args:
        only = set(args[args.index("--only") + 1].split(","))
    jobs = [j for j in spec if not only or j["name"] in only]
    for j in jobs:
        os.makedirs(os.path.dirname(os.path.join(ROOT, j["out"])), exist_ok=True)
    failed = []
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(one, j, force): j for j in jobs}
        for f in cf.as_completed(futs):
            j = futs[f]
            try:
                print(f"{f.result():5s} {j['name']} -> {j['out']}", flush=True)
            except Exception as e:
                failed.append(j["name"])
                print(f"FAIL  {j['name']}: {str(e)[:500]}", flush=True)
    if failed:
        print("failed:", ",".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
