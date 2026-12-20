#!/usr/bin/env python3
"""Find the real end of a TIFF-based file (TIFF, DNG, CR2, NEF, ARW, ...).

Deep scans often save camera RAW files with extra bytes after the real end,
because a TIFF file has no end marker. This walks every IFD (image directory),
including SubIFDs and the EXIF IFD, and returns the furthest byte any of them
points to. G-Rescue trims recovered files to that length.

This is the reference version used by the robot tests; the app's Rust core
uses the same rules.
"""
import struct
import sys

TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8}
OFFSET_PAIRS = {273: 279, 324: 325, 513: 514}  # strips, tiles, JPEG thumbnail -> their byte counts
SUB_IFD_TAGS = {330, 34665, 34853, 40965}       # SubIFDs, EXIF, GPS, Interop


def tiff_end(data):
    if len(data) < 8:
        return None
    bo = {b"II": "<", b"MM": ">"}.get(data[:2])
    if not bo:
        return None
    if struct.unpack(bo + "H", data[2:4])[0] not in (42, 0x4F52, 0x5352):  # TIFF, ORF variants
        return None
    end = 8
    seen = set()
    todo = [struct.unpack(bo + "I", data[4:8])[0]]

    def values(typ, count, field):
        size = TYPE_SIZE.get(typ, 1) * count
        if size <= 4:
            raw = field[:size]
        else:
            off = struct.unpack(bo + "I", field)[0]
            raw = data[off:off + size]
        fmt = {3: "H", 4: "I", 13: "I"}.get(typ)
        if not fmt:
            return []
        n = len(raw) // struct.calcsize(fmt)
        return list(struct.unpack(bo + fmt * n, raw[:n * struct.calcsize(fmt)]))

    while todo:
        ifd = todo.pop()
        if ifd in seen or ifd <= 0 or ifd + 2 > len(data):
            continue
        seen.add(ifd)
        n = struct.unpack(bo + "H", data[ifd:ifd + 2])[0]
        entries = {}
        for i in range(n):
            e = ifd + 2 + 12 * i
            if e + 12 > len(data):
                break
            tag, typ, count = struct.unpack(bo + "HHI", data[e:e + 8])
            field = data[e + 8:e + 12]
            entries[tag] = (typ, count, field)
            size = TYPE_SIZE.get(typ, 1) * count
            if size > 4:
                end = max(end, struct.unpack(bo + "I", field)[0] + size)
            if tag in SUB_IFD_TAGS:
                todo.extend(values(typ, count, field))
        end = max(end, ifd + 2 + 12 * n + 4)
        for off_tag, len_tag in OFFSET_PAIRS.items():
            if off_tag in entries and len_tag in entries:
                offs = values(*entries[off_tag])
                lens = values(*entries[len_tag])
                for o, l in zip(offs, lens):
                    end = max(end, o + l)
        nxt_pos = ifd + 2 + 12 * n
        if nxt_pos + 4 <= len(data):
            todo.append(struct.unpack(bo + "I", data[nxt_pos:nxt_pos + 4])[0])
    return min(end, len(data))


def trim_file(path):
    with open(path, "rb") as f:
        data = f.read()
    end = tiff_end(data)
    if end and end < len(data):
        with open(path, "r+b") as f:
            f.truncate(end)
        return len(data) - end
    return 0


if __name__ == "__main__":
    for p in sys.argv[1:]:
        print(p, "trimmed", trim_file(p), "bytes")
