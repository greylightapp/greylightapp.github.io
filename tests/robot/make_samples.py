#!/usr/bin/env python3
"""Make the sample files that go on every robot test card.

The files imitate what creatives keep on a card: JPEG photos, a TIFF-based
RAW-style file, PNG, a short MP4 clip and a PSD-like file. Each one has
random content so that two runs never produce identical cards, and the
script writes a manifest with the SHA-256 of every file so the recovery
check can compare byte for byte.

Usage: make_samples.py OUT_DIR [--count N]
"""
import argparse
import hashlib
import json
import os
import random
import subprocess
import sys

from PIL import Image, ImageDraw


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def noisy_image(w, h, seed):
    rnd = random.Random(seed)
    img = Image.new("RGB", (w, h), (rnd.randrange(256), rnd.randrange(256), rnd.randrange(256)))
    d = ImageDraw.Draw(img)
    for _ in range(120):
        x0, y0 = rnd.randrange(w), rnd.randrange(h)
        x1, y1 = x0 + rnd.randrange(20, w // 2), y0 + rnd.randrange(20, h // 2)
        d.ellipse([x0, y0, x1, y1], fill=(rnd.randrange(256), rnd.randrange(256), rnd.randrange(256)))
    # Fine noise so JPEG files are large and realistic, not tiny flat images.
    noise = Image.effect_noise((w, h), 40).convert("RGB")
    return Image.blend(img, noise, 0.25)


def make(out_dir, count):
    os.makedirs(out_dir, exist_ok=True)
    files = []
    for i in range(count):
        seed = random.randrange(1 << 30)
        name = f"DSC{1000 + i:05d}.JPG"
        p = os.path.join(out_dir, name)
        noisy_image(1600, 1067, seed).save(p, "JPEG", quality=92)
        files.append(name)

    tif = os.path.join(out_dir, "IMG_2001.TIF")
    noisy_image(1200, 800, 7).save(tif, "TIFF")
    files.append("IMG_2001.TIF")

    png = os.path.join(out_dir, "SCREEN_01.PNG")
    noisy_image(800, 600, 11).save(png, "PNG")
    files.append("SCREEN_01.PNG")

    mp4 = os.path.join(out_dir, "C0001.MP4")
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25",
         "-f", "lavfi", "-i", "sine=frequency=440", "-t", "4", "-c:v", "libx264", "-preset", "veryfast",
         "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", mp4],
        check=True,
    )
    files.append("C0001.MP4")

    manifest = {name: {"sha256": sha256(os.path.join(out_dir, name)),
                       "size": os.path.getsize(os.path.join(out_dir, name))} for name in files}
    with open(os.path.join(out_dir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    return manifest


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("out_dir")
    ap.add_argument("--count", type=int, default=12)
    a = ap.parse_args()
    m = make(a.out_dir, a.count)
    total = sum(v["size"] for v in m.values())
    print(f"made {len(m)} files, {total / 1e6:.1f} MB")
    sys.exit(0)
