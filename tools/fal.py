#!/usr/bin/env python3
import concurrent.futures as cf
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.request

KEY = os.environ.get("FAL_KEY", "")
QUEUE = "https://queue.fal.run/"


def _http(url, data=None, method=None, headers=None, timeout=120):
    h = {"Authorization": f"Key {KEY}"}
    if headers:
        h.update(headers)
    body = None
    if data is not None:
        body = json.dumps(data).encode()
        h["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, method=method or ("POST" if body else "GET"), headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def submit(endpoint, payload):
    return _http(QUEUE + endpoint, payload)


def wait(job, timeout=1500, poll=4.0, label=""):
    t0 = time.time()
    while True:
        try:
            st = _http(job["status_url"])
        except urllib.error.HTTPError as e:
            if e.code >= 500 and time.time() - t0 < timeout:
                time.sleep(poll)
                continue
            raise
        s = st.get("status")
        if s == "COMPLETED":
            try:
                return _http(job["response_url"])
            except urllib.error.HTTPError as e:
                raise RuntimeError(f"{label}: result error {e.code}: {e.read().decode()[:600]}")
        if s not in ("IN_QUEUE", "IN_PROGRESS"):
            raise RuntimeError(f"{label}: status {st}")
        if time.time() - t0 > timeout:
            raise TimeoutError(f"{label}: timed out; job={json.dumps(job)}")
        time.sleep(poll)


def run(endpoint, payload, label="", timeout=1500):
    try:
        job = submit(endpoint, payload)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{label}: submit error {e.code}: {e.read().decode()[:600]}")
    return wait(job, timeout=timeout, label=label)


def run_many(jobs, workers=4):
    out = {}
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(run, ep, pl, name): name for name, ep, pl in jobs}
        for f in cf.as_completed(futs):
            name = futs[f]
            try:
                out[name] = f.result()
                print(f"  ok   {name}", flush=True)
            except Exception as e:
                out[name] = e
                print(f"  FAIL {name}: {e}", flush=True)
    return out


def download(url, path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "asset-fetch"})
    with urllib.request.urlopen(req, timeout=300) as r, open(path, "wb") as f:
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)
    return path


def upload(path):
    ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
    init = _http(
        "https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3",
        {"file_name": os.path.basename(path), "content_type": ctype},
    )
    with open(path, "rb") as f:
        data = f.read()
    req = urllib.request.Request(init["upload_url"], data=data, method="PUT", headers={"Content-Type": ctype})
    with urllib.request.urlopen(req, timeout=600) as r:
        r.read()
    return init["file_url"]


def image_url(result):
    return result["images"][0]["url"]


if __name__ == "__main__":
    if len(sys.argv) >= 5 and sys.argv[1] == "fetch":
        base, rid, outp = sys.argv[2], sys.argv[3], sys.argv[4]
        job = {
            "status_url": f"{QUEUE}{base}/requests/{rid}/status",
            "response_url": f"{QUEUE}{base}/requests/{rid}",
        }
        res = wait(job, label=outp)
        download(image_url(res), outp)
        print("saved", outp)
