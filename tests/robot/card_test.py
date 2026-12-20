#!/usr/bin/env python3
"""Robot test: lose files on a virtual SD card, recover them, check every byte.

For each scenario the robot:
  1. makes a blank virtual card (a disk image file) and formats it,
  2. copies the sample files onto it,
  3. loses them (deletes them, or formats the card again),
  4. runs the recovery engines on the image, read-only:
       - quick scan  (The Sleuth Kit: finds deleted entries with their names)
       - deep scan   (PhotoRec: finds files by their content)
  5. compares every recovered file with the original by SHA-256.

A scenario passes when every sample file is recovered intact by at least one
engine. Results go to a JSON report that the cloud build shows.

FAT32 cards are written with mtools, so this runs anywhere with no admin
rights. exFAT and NTFS cards need the system to mount images; those scenarios
run in the cloud Linux machines and are skipped where mounting is not allowed.

Usage: card_test.py WORK_DIR [--samples DIR] [--size-mb 256]
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "core", "reference"))
from tiff_trim import trim_file  # noqa: E402

RAW_EXT = {".tif", ".tiff", ".dng", ".cr2", ".nef", ".nrw", ".arw", ".sr2", ".orf", ".rw2", ".pef", ".raf", ".3fr", ".iiq"}
ENV = dict(os.environ, MTOOLS_SKIP_CHECK="1")


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, env=ENV, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, **kw)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def can_mount():
    try:
        subprocess.run(["sudo", "-n", "true"], check=True, capture_output=True)
    except Exception:
        return False
    with open("/proc/filesystems") as f:
        return "exfat" in f.read()


# ---------- making and losing ----------

def card_fat32(img, size_mb, files, lose):
    run(["truncate", "-s", f"{size_mb}M", img])
    run(["mkfs.vfat", "-F", "32", "-n", "TESTCARD", img])
    run(["mcopy", "-i", img] + files + ["::/"])
    if lose == "delete":
        run(["mdel", "-i", img, "::/*"])
    elif lose == "format":
        run(["mkfs.vfat", "-F", "32", "-n", "TESTCARD", img])


def card_mounted(img, size_mb, files, lose, fs):
    run(["truncate", "-s", f"{size_mb}M", img])
    mkfs = {"exfat": ["mkfs.exfat", "-L", "TESTCARD"], "ntfs": ["mkfs.ntfs", "-F", "-Q", "-L", "TESTCARD"]}[fs]
    run(mkfs + [img])
    mnt = tempfile.mkdtemp(prefix="gr-mnt-")
    run(["sudo", "mount", "-o", "loop", img, mnt])
    try:
        for f in files:
            run(["sudo", "cp", f, mnt])
        run(["sync"])
        if lose == "delete":
            for f in files:
                run(["sudo", "rm", os.path.join(mnt, os.path.basename(f))])
            run(["sync"])
    finally:
        run(["sudo", "umount", mnt])
        os.rmdir(mnt)
    if lose == "format":
        run(mkfs + [img])


# ---------- recovering ----------

def quick_scan(img, out):
    """The Sleuth Kit: list deleted entries and copy their content out."""
    os.makedirs(out, exist_ok=True)
    try:
        listing = run(["fls", "-r", "-d", "-p", img]).stdout
    except subprocess.CalledProcessError:
        return []
    found = []
    for line in listing.splitlines():
        # e.g. "r/r * 6:	_SC01000.JPG"
        if ":" not in line or not line.startswith("r/r"):
            continue
        meta, name = line.split(":", 1)
        inode = meta.split()[-1]
        name = name.strip()
        dest = os.path.join(out, f"{inode}_{os.path.basename(name)}")
        with open(dest, "wb") as fh:
            r = subprocess.run(["icat", img, inode], stdout=fh, stderr=subprocess.DEVNULL)
        if r.returncode == 0 and os.path.getsize(dest) > 0:
            found.append(dest)
        else:
            os.remove(dest)
    return found


def deep_scan(img, out):
    """PhotoRec: carve every known file type out of the raw image."""
    os.makedirs(out, exist_ok=True)
    ses = os.path.join(os.path.dirname(img), "photorec.ses")
    if os.path.exists(ses):
        os.remove(ses)  # a leftover session would make PhotoRec resume instead of scanning
    run(["photorec", "/log", "/d", os.path.join(out, "recup"), "/cmd", img,
         "partition_none,fileopt,everything,enable,search"], cwd=os.path.dirname(img))
    found = []
    for root, _, names in os.walk(out):
        for n in names:
            if n in ("report.xml",):
                continue
            p = os.path.join(root, n)
            if os.path.splitext(n)[1].lower() in RAW_EXT:
                trim_file(p)  # TIFF-based files have no end marker; cut the extra bytes
            found.append(p)
    return found


# ---------- checking ----------

def check(manifest, recovered):
    want = {v["sha256"]: k for k, v in manifest.items()}
    got = {}
    for p in recovered:
        h = sha256(p)
        if h in want:
            got[want[h]] = p
    return sorted(got), sorted(set(manifest) - set(got))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work_dir")
    ap.add_argument("--samples")
    ap.add_argument("--size-mb", type=int, default=256)
    a = ap.parse_args()

    work = os.path.abspath(a.work_dir)
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    samples = a.samples or os.path.join(work, "samples")
    if not a.samples:
        run([sys.executable, os.path.join(HERE, "make_samples.py"), samples])
    with open(os.path.join(samples, "manifest.json")) as f:
        manifest = json.load(f)
    files = [os.path.join(samples, n) for n in manifest]

    scenarios = [("fat32", "delete"), ("fat32", "format")]
    mount_ok = can_mount()
    for fs in ("exfat", "ntfs"):
        for lose in ("delete", "format"):
            scenarios.append((fs, lose))

    report = {"files": len(manifest), "scenarios": []}
    failed = False
    for fs, lose in scenarios:
        name = f"{fs}-{lose}"
        d = os.path.join(work, name)
        os.makedirs(d)
        img = os.path.join(d, "card.img")
        entry = {"name": name}
        if fs != "fat32" and not mount_ok:
            entry["result"] = "skipped (this machine can't mount disk images)"
            report["scenarios"].append(entry)
            print(f"{name:16} skipped")
            continue
        if fs == "fat32":
            card_fat32(img, a.size_mb, files, lose)
        else:
            card_mounted(img, a.size_mb, files, lose, fs)
        q = quick_scan(img, os.path.join(d, "quick"))
        deep = deep_scan(img, os.path.join(d, "deep"))
        q_ok, _ = check(manifest, q)
        d_ok, _ = check(manifest, deep)
        both = sorted(set(q_ok) | set(d_ok))
        missing = sorted(set(manifest) - set(both))
        entry.update({"quick_scan": len(q_ok), "deep_scan": len(d_ok), "recovered": len(both),
                      "missing": missing, "result": "pass" if not missing else "FAIL"})
        failed |= bool(missing)
        report["scenarios"].append(entry)
        print(f"{name:16} quick {len(q_ok):2}/{len(manifest)}  deep {len(d_ok):2}/{len(manifest)}  -> {entry['result']}")
        os.remove(img)

    with open(os.path.join(work, "report.json"), "w") as f:
        json.dump(report, f, indent=2)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
