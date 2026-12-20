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

FLS, ICAT, PHOTOREC = "fls", "icat", "photorec"


def have(tool):
    return shutil.which(tool) is not None or os.path.isfile(tool)


def quick_scan(img, out):
    """The Sleuth Kit: list deleted entries and copy their content out."""
    os.makedirs(out, exist_ok=True)
    if not (have(FLS) and have(ICAT)):
        return None
    try:
        listing = run([FLS, "-r", "-d", "-p", img]).stdout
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
            r = subprocess.run([ICAT, img, inode], stdout=fh, stderr=subprocess.DEVNULL)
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
    run([PHOTOREC, "/log", "/d", os.path.join(out, "recup"), "/cmd", img,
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


def make_cards(work, samples_dir, size_mb):
    """Make every scenario's card image. Returns (manifest, {scenario: image or skip reason})."""
    with open(os.path.join(samples_dir, "manifest.json")) as f:
        manifest = json.load(f)
    files = [os.path.join(samples_dir, n) for n in manifest]
    mount_ok = can_mount()
    cards = {}
    os.makedirs(os.path.join(work, "cards"), exist_ok=True)
    for fs in ("fat32", "exfat", "ntfs"):
        for lose in ("delete", "format"):
            name = f"{fs}-{lose}"
            img = os.path.join(work, "cards", f"{name}.img")
            if fs != "fat32" and not mount_ok:
                cards[name] = "skipped (this machine can't mount disk images)"
                continue
            if fs == "fat32":
                card_fat32(img, size_mb, files, lose)
            else:
                card_mounted(img, size_mb, files, lose, fs)
            cards[name] = img
    with open(os.path.join(work, "cards", "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    return manifest, cards


def check_cards(work, manifest, cards):
    report = {"files": len(manifest), "platform": sys.platform, "scenarios": []}
    failed = False
    for name, img in sorted(cards.items()):
        entry = {"name": name}
        if not os.path.isfile(img):
            entry["result"] = img
            report["scenarios"].append(entry)
            print(f"{name:16} {img}")
            continue
        d = os.path.join(work, "scan", name)
        os.makedirs(d, exist_ok=True)
        q = quick_scan(img, os.path.join(d, "quick"))
        deep = deep_scan(img, os.path.join(d, "deep"))
        q_ok = check(manifest, q)[0] if q is not None else []
        d_ok, _ = check(manifest, deep)
        both = sorted(set(q_ok) | set(d_ok))
        missing = sorted(set(manifest) - set(both))
        entry.update({"quick_scan": len(q_ok) if q is not None else "not run", "deep_scan": len(d_ok),
                      "recovered": len(both), "missing": missing, "result": "pass" if not missing else "FAIL"})
        failed |= bool(missing)
        report["scenarios"].append(entry)
        qs = f"{len(q_ok):2}" if q is not None else " -"
        line = f"{name:16} quick {qs}/{len(manifest)}  deep {len(d_ok):2}/{len(manifest)}  -> {entry['result']}"
        print(line)
        annotate("notice" if not missing else "error", f"{sys.platform} {line} missing={missing}")
    with open(os.path.join(work, "report.json"), "w") as f:
        json.dump(report, f, indent=2)
    return failed


def main():
    global FLS, ICAT, PHOTOREC
    ap = argparse.ArgumentParser()
    ap.add_argument("work_dir")
    ap.add_argument("--samples")
    ap.add_argument("--size-mb", type=int, default=256)
    ap.add_argument("--make-only", action="store_true", help="make the card images and stop")
    ap.add_argument("--check", metavar="CARDS_DIR", help="scan card images made earlier (on any system)")
    ap.add_argument("--photorec", default="photorec")
    ap.add_argument("--fls", default="fls")
    ap.add_argument("--icat", default="icat")
    a = ap.parse_args()
    FLS, ICAT, PHOTOREC = a.fls, a.icat, a.photorec

    work = os.path.abspath(a.work_dir)
    if a.check:
        with open(os.path.join(a.check, "manifest.json")) as f:
            manifest = json.load(f)
        cards = {os.path.splitext(n)[0]: os.path.abspath(os.path.join(a.check, n)) for n in os.listdir(a.check) if n.endswith(".img")}
        os.makedirs(work, exist_ok=True)
        sys.exit(1 if check_cards(work, manifest, cards) else 0)

    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    samples = a.samples or os.path.join(work, "samples")
    if not a.samples:
        run([sys.executable, os.path.join(HERE, "make_samples.py"), samples])
    manifest, cards = make_cards(work, samples, a.size_mb)
    if a.make_only:
        print("cards made:", ", ".join(k for k, v in cards.items() if os.path.isfile(v)))
        return
    sys.exit(1 if check_cards(work, manifest, cards) else 0)


def annotate(level, msg):
    """In the cloud build, results also show as notes on the run page."""
    if os.environ.get("GITHUB_ACTIONS"):
        print(f"::{level}::" + msg.replace("%", "%25").replace("\r", "").replace("\n", "%0A"), flush=True)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        import traceback
        annotate("error", "robot test crashed on " + sys.platform + ":\n" + traceback.format_exc()[-3000:])
        raise
