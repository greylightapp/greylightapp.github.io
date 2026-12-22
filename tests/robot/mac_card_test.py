#!/usr/bin/env python3
"""The real-life case on a real Mac: photos on an exFAT card, the card is
formatted, then G-Rescue scans the card through its raw device as root.

A disk image is attached as a real device (/dev/diskN with an MBR partition
and exFAT, like a camera card), filled with photos and quick-formatted with
`diskutil eraseVolume`, which is what a camera's Format does. The app's own
runner then scans /dev/rdiskN exactly as the window starts it, including
unmounting the card while it reads.

Usage: mac_card_test.py APP_BINARY ENGINES_DIR   (asks sudo for the runner only)
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def sh(*args, **kw):
    print("$", " ".join(args), flush=True)
    return subprocess.run(args, check=True, text=True, capture_output=True, **kw).stdout


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def make_photos(out, count):
    """Camera-like JPEG photos with random content, so each is unique."""
    import random
    from PIL import Image
    os.makedirs(out)
    manifest = {}
    for i in range(count):
        w, h = random.choice([(1600, 1067), (1200, 1600), (2000, 1333)])
        img = Image.effect_noise((w // 8, h // 8), 60 + i * 5).convert("RGB").resize((w, h))
        name = f"DSC0{1040 + i}.JPG"
        img.save(os.path.join(out, name), quality=92)
        manifest[name] = {"sha256": sha(os.path.join(out, name))}
    return manifest


def main():
    app, engines = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
    tmp = tempfile.mkdtemp(prefix="grescue-mac-card-")
    samples = os.path.join(tmp, "samples")
    manifest = make_photos(samples, 8)

    img = os.path.join(tmp, "card.dmg")
    sh("hdiutil", "create", "-size", "300m", "-layout", "MBRSPUD", "-fs", "ExFAT", "-volname", "CARD", img)
    out = sh("hdiutil", "attach", "-nobrowse", img)
    print(out)
    disk = out.split()[0]  # /dev/diskN
    part = disk + "s1"
    mount = next(l.split("\t")[-1].strip() for l in out.splitlines() if "/Volumes/" in l)
    try:
        for name in manifest:
            sh("cp", os.path.join(samples, name), mount)
        sh("sync")
        # What the camera's Format does: a new, empty file system on the same card.
        sh("diskutil", "eraseVolume", "ExFAT", "CARD", part)
        print(sh("diskutil", "list", disk))
        # Which photos are still physically on the card after the format?
        # Ones the format itself overwrote can't come back with any tool.
        raw = subprocess.run(["sudo", "cat", disk.replace("/dev/disk", "/dev/rdisk")], check=True, capture_output=True).stdout
        surviving = {n for n in manifest if raw.find(open(os.path.join(samples, n), "rb").read()) != -1}
        print(f"still on the card after formatting: {sorted(surviving)}; overwritten by the format: {sorted(set(manifest) - surviving)}")

        work = os.path.join(tmp, "work")
        os.makedirs(work)
        job = {
            "source": disk.replace("/dev/disk", "/dev/rdisk"),
            "source_mounts": ["/Volumes/CARD"],
            "work_dir": work,
            "photorec": os.path.join(engines, "photorec"),
            "fls": os.path.join(engines, "fls"),
            "icat": os.path.join(engines, "icat"),
            "owner_uid": int(os.environ.get("SUDO_UID", os.getuid())),
            "owner_gid": int(os.environ.get("SUDO_GID", os.getgid())),
            "quick_sources": [{"path": part.replace("/dev/disk", "/dev/rdisk"), "offset_sectors": 0}],
            "unmount": disk,
        }
        jp = os.path.join(work, "job.json")
        json.dump(job, open(jp, "w"))
        # Started by a minimal environment, as the Mac password prompt does.
        r = subprocess.run(["sudo", "env", "-i", "PATH=/usr/bin:/bin:/usr/sbin:/sbin", app, "--engine-runner", jp], timeout=900)
        print("runner exit code", r.returncode)

        events = [json.loads(l) for l in open(os.path.join(work, "events.jsonl"))]
        errors = [e for e in events if e["type"] == "error"]
        found = [e["file"] for e in events if e["type"] == "found"]
        got = {sha(f["path"]) for f in found}
        missing = [n for n, m in manifest.items() if m["sha256"] not in got]
        photos_missing = [n for n in missing if n in surviving]
        print(f"found {len(found)} files; missing {missing or 'none'}")
        if os.path.exists(os.path.join(work, "deep", "engine.txt")):
            print("engine said:", open(os.path.join(work, "deep", "engine.txt"), errors="replace").read()[-600:])
        # The card must be back on the desktop afterwards.
        mounted = "CARD" in sh("diskutil", "list", disk)
        extra = len(found) - (len(manifest) - len(missing))
        print(f"other files found: {extra}")
        print(f"missing although still on the card: {photos_missing or 'none'}")
        ok = r.returncode == 0 and not errors and not photos_missing and mounted and extra < 50 and len(surviving) >= len(manifest) // 2
        tag = "::notice::" if ok else "::error::"
        print(f"{tag}formatted exFAT card on a real Mac device: recovered {len(manifest) - len(missing)}/{len(manifest)} files ({len(surviving)} were still on the card), errors {errors or 'none'}, card mounted again: {mounted}")
        sys.exit(0 if ok else 1)
    finally:
        subprocess.run(["hdiutil", "detach", "-force", disk])


if __name__ == "__main__":
    main()
