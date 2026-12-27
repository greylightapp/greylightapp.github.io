#!/usr/bin/env python3
"""Checks that a built G-Rescue app really recovers files with its packed engines.

Runs the app's own scan runner (`--engine-runner`) on a small test card with
three deleted photos and checks that all three come back byte for byte.

Usage: installed_app_test.py APP_BINARY ENGINES_DIR
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))


def find(engines, names):
    for n in names:
        p = os.path.join(engines, n)
        if os.path.isfile(p):
            return p
    return None


def main():
    app, engines = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
    tmp = tempfile.mkdtemp(prefix="grescue-app-test-")
    with zipfile.ZipFile(os.path.join(HERE, "..", "fixtures", "card-deleted.zip")) as z:
        z.extractall(tmp)
    manifest = json.load(open(os.path.join(tmp, "manifest.json")))
    work = os.path.join(tmp, "work")
    os.makedirs(work)
    job = {
        "source": os.path.join(tmp, "card.img"),
        "source_mounts": [],
        "work_dir": work,
        "photorec": find(engines, ["photorec_win.exe", "photorec"]),
        "fls": find(engines, ["fls.exe", "fls"]),
        "icat": find(engines, ["icat.exe", "icat"]),
        "owner_uid": None,
        "owner_gid": None,
    }
    print("engines:", {k: bool(v) for k, v in job.items() if k in ("photorec", "fls", "icat")})
    if not job["photorec"]:
        print("::error::deep scan engine missing from the app")
        sys.exit(1)
    jp = os.path.join(work, "job.json")
    json.dump(job, open(jp, "w"))
    # Run like a normal double-click on a user's PC: no terminal settings at all.
    # (CI machines set TERM, which once hid a Windows deep-scan failure.)
    env = {k: v for k, v in os.environ.items() if k not in ("TERM", "TERMINFO")}
    r = subprocess.run([app, "--engine-runner", jp], timeout=300, env=env)
    print("runner exit code", r.returncode)

    found, errors = [], []
    for line in open(os.path.join(work, "events.jsonl")):
        e = json.loads(line)
        if e["type"] == "found":
            found.append(e["file"])
        if e["type"] == "error":
            errors.append(e["message"])
            print("::error::" + e["message"])
    got = set()
    for f in found:
        got.add(hashlib.sha256(open(f["path"], "rb").read()).hexdigest())
    missing = [n for n, h in manifest.items() if h not in got]
    sources = sorted({f["source"] for f in found})
    msg = f"{sys.platform}: packed app recovered {len(manifest) - len(missing)}/{len(manifest)} deleted photos (engines used: {', '.join(sources) or 'none'})"
    print(("::notice::" if not missing else "::error::") + msg)
    # Both engines must work: a deep-scan error fails the build even when the
    # quick scan alone brought every photo back.
    logs = [os.path.join(d, f) for d, _, fs in os.walk(work) for f in fs if f == "photorec.log"]
    searched = any("Pass " in open(l, errors="replace").read() for l in logs)
    print(("::notice::" if searched else "::error::") + f"deep scan engine {'searched the card' if searched else 'never started searching'}")
    sys.exit(1 if missing or errors or not searched or r.returncode != 0 else 0)


if __name__ == "__main__":
    main()
