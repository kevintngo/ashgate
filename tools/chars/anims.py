#!/usr/bin/env python3
import concurrent.futures as cf
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tripo_client as tc


def main():
    char = sys.argv[1]
    rig = os.environ.get("RIG", f"{char}_rig1")
    jobs = []
    for spec in sys.argv[2:]:
        inplace = spec.endswith(":inplace")
        p = spec[: -len(":inplace")] if inplace else spec
        preset = p if p.startswith("preset:") else f"preset:biped:{p}"
        short = preset.split(":")[-1]
        jobs.append((f"{char}_a_{short}", preset, inplace))
    with cf.ThreadPoolExecutor(max_workers=5) as ex:
        futs = {ex.submit(tc.cmd_anim, n, rig, pr, ip): n for n, pr, ip in jobs}
        for f in cf.as_completed(futs):
            n = futs[f]
            try:
                r = f.result()
                print(f"ok   {n}  credits={r.get('credits')}  {r.get('files')}", flush=True)
            except Exception as e:
                print(f"FAIL {n}: {e}", flush=True)


if __name__ == "__main__":
    main()
