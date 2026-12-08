#!/usr/bin/env python3
import concurrent.futures as cf
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
API = "https://api.elevenlabs.io"
MAP = {
    "elevenlabs/sound-effects/v3": ("/v1/sound-generation", "eleven_text_to_sound_v3",
                                    ("text", "duration_seconds", "prompt_influence", "loop")),
    "elevenlabs/music/v2.5": ("/v1/music", "music_v2_5",
                              ("prompt", "music_length_ms", "force_instrumental", "composition_plan", "seed")),
}
STOP = threading.Event()


class Fatal(RuntimeError):
    pass


def key():
    k = os.environ.get("ELEVENLABS_API_KEY")
    if not k:
        raise Fatal("ELEVENLABS_API_KEY is not set")
    return k


def call(path, body=None, query=""):
    req = urllib.request.Request(API + path + query, data=None if body is None else json.dumps(body).encode(),
                                 method="GET" if body is None else "POST",
                                 headers={"xi-api-key": key(), "Content-Type": "application/json",
                                          "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return r.read(), dict(r.headers)


def one(job, force):
    out = os.path.join(ROOT, job["out"])
    if os.path.exists(out) and not force:
        return "skip"
    if STOP.is_set():
        return "held"
    path, model, fields = MAP[job["endpoint"]]
    inp = job["input"]
    body = {k: inp[k] for k in fields if k in inp}
    body["model_id"] = model
    fmt = inp.get("output_format", "mp3_44100_192")
    for attempt in range(6):
        try:
            data, hdr = call(path, body, f"?output_format={fmt}")
            break
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:400]
            if e.code == 429 and "concurrent" in msg.lower() and attempt < 5:
                time.sleep(5 * (attempt + 1))
                continue
            if e.code in (401, 402, 403) or "quota" in msg.lower() or "credit" in msg.lower() or "billing" in msg.lower():
                STOP.set()
                raise Fatal(f"{e.code} {msg}")
            if e.code >= 500 and attempt < 2:
                time.sleep(10)
                continue
            raise RuntimeError(f"{e.code} {msg}")
    if len(data) < 1000:
        raise RuntimeError(f"suspiciously small response ({len(data)} bytes)")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "wb") as f:
        f.write(data)
    keep = {k: v for k, v in hdr.items() if k.lower() in ("request-id", "x-request-id", "history-item-id", "song-id",
                                                         "character-cost", "x-character-count", "content-type")}
    json.dump({"endpoint": API + path, "query": {"output_format": fmt}, "body": body, "response_headers": keep},
              open(out + ".eleven.json", "w"), indent=1)
    return "ok"


def main():
    args = sys.argv[1:]
    if "--user" in args:
        data, _ = call("/v1/user/subscription")
        s = json.loads(data)
        print(json.dumps({k: s.get(k) for k in ("tier", "status", "character_count", "character_limit",
                                                "next_character_count_reset_unix", "can_extend_character_limit")}))
        return
    spec = json.load(open(args[0]))
    workers = int(args[args.index("--workers") + 1]) if "--workers" in args else 3
    only = set(args[args.index("--only") + 1].split(",")) if "--only" in args else None
    force = "--force" in args
    jobs = [j for j in spec if not only or j["name"] in only]
    failed, fatal = [], None
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(one, j, force): j for j in jobs}
        for f in cf.as_completed(futs):
            j = futs[f]
            try:
                r = f.result()
                if r != "skip":
                    print(f"{r:5s} {j['name']} -> {j['out']}", flush=True)
            except Fatal as e:
                fatal = str(e)
                failed.append(j["name"])
                print(f"STOP  {j['name']}: {fatal}", flush=True)
            except Exception as e:
                failed.append(j["name"])
                print(f"FAIL  {j['name']}: {str(e)[:400]}", flush=True)
    held = [j["name"] for j in jobs if not os.path.exists(os.path.join(ROOT, j["out"]))]
    if fatal:
        print("refused for quota/billing/auth; not generated:", ",".join(held))
        sys.exit(2)
    if failed:
        print("failed:", ",".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
