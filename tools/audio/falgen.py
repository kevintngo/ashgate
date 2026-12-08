#!/usr/bin/env python3
import concurrent.futures as cf
import json
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import fal

ROOT = os.path.dirname(os.path.dirname(HERE))
SPEND = os.path.join(ROOT, "art-src/audio/logs/spend.tsv")
PRICE = {"elevenlabs/sound-effects/v3": 0.002, "elevenlabs/music/v2.5": 0.01}
BROKE = threading.Event()
_lock = threading.Lock()


def seconds(job):
    i = job["input"]
    plan = sum(c["duration_ms"] for c in (i.get("composition_plan") or {}).get("chunks", [])) / 1000
    return float(i.get("duration_seconds") or i.get("music_length_ms", 0) / 1000 or plan)


def log_spend(job):
    s = seconds(job)
    with _lock:
        new = not os.path.exists(SPEND)
        with open(SPEND, "a") as f:
            if new:
                f.write("time\tjob\tendpoint\tseconds\tusd_est\n")
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')}\t{job['name']}\t{job['endpoint']}\t{s:.1f}\t"
                    f"{s * PRICE.get(job['endpoint'], 0):.4f}\n")


def one(job, force):
    out = os.path.join(ROOT, job["out"])
    if os.path.exists(out) and not force:
        return "skip"
    if BROKE.is_set():
        return "held"
    for attempt in range(3):
        try:
            res = fal.run(job["endpoint"], job["input"], label=job["name"])
            break
        except RuntimeError as e:
            msg = str(e)
            if "Exhausted balance" in msg:
                BROKE.set()
                return "held"
            if "content_policy_violation" in msg and attempt < 2:
                continue
            raise
    url = None
    for k in ("audio", "audio_file"):
        if isinstance(res.get(k), dict) and res[k].get("url"):
            url = res[k]["url"]
    if not url:
        raise RuntimeError("no audio url in " + json.dumps(res)[:300])
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if job.get("keep_json"):
        json.dump(res, open(out + ".json", "w"), indent=1)
    fal.download(url, out)
    log_spend(job)
    return "ok"


def run(jobs, force, workers):
    held, failed = [], []
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(one, j, force): j for j in jobs}
        for f in cf.as_completed(futs):
            j = futs[f]
            try:
                r = f.result()
                if r == "held":
                    held.append(j)
                elif r != "skip":
                    print(f"{r:5s} {j['name']} -> {j['out']}", flush=True)
            except Exception as e:
                failed.append(j["name"])
                print(f"FAIL  {j['name']}: {str(e)[:400]}", flush=True)
    return held, failed


def main():
    args = sys.argv[1:]
    spec = json.load(open(args[0]))
    workers = int(args[args.index("--workers") + 1]) if "--workers" in args else 4
    only = set(args[args.index("--only") + 1].split(",")) if "--only" in args else None
    force = "--force" in args
    jobs = [j for j in spec if not only or j["name"] in only]
    held, failed = run(jobs, force, workers)
    if held:
        print(f"balance refused; waiting two minutes, then one more try for {len(held)} jobs", flush=True)
        time.sleep(120)
        BROKE.clear()
        held, f2 = run(held, force, workers)
        failed += f2
        if held:
            print("refused again for balance; giving up on:", ",".join(j["name"] for j in held), flush=True)
            sys.exit(2)
    if failed:
        print("failed:", ",".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
