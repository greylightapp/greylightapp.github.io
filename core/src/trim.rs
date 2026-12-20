//! Trims deep-scan results to their real length.
//!
//! TIFF-based files (TIFF and most camera RAW formats: DNG, CR2, NEF, ARW,
//! ORF, RW2, PEF...) have no end marker, so a deep scan often saves them with
//! extra bytes after the end. This walks the file's image directories and
//! cuts it to the furthest byte they point to, so the file comes back exactly
//! as the camera wrote it. Same rules as `core/reference/tiff_trim.py`.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

const RAW_EXT: &[&str] = &["tif", "tiff", "dng", "cr2", "nef", "nrw", "arw", "sr2", "srf", "orf", "rw2", "pef", "3fr", "iiq", "fff"];

pub fn trim_if_needed(path: &Path) -> u64 {
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if !RAW_EXT.contains(&ext.as_str()) {
        return 0;
    }
    let Ok(data) = fs::read(path) else { return 0 };
    match tiff_end(&data) {
        Some(end) if end < data.len() => {
            if let Ok(f) = fs::OpenOptions::new().write(true).open(path) {
                if f.set_len(end as u64).is_ok() {
                    return (data.len() - end) as u64;
                }
            }
            0
        }
        _ => 0,
    }
}

fn type_size(t: u16) -> usize {
    match t {
        1 | 2 | 6 | 7 => 1,
        3 | 8 => 2,
        4 | 9 | 11 | 13 => 4,
        5 | 10 | 12 | 16 | 17 | 18 => 8,
        _ => 1,
    }
}

pub fn tiff_end(d: &[u8]) -> Option<usize> {
    if d.len() < 8 {
        return None;
    }
    let le = match &d[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let u16_at = |o: usize| -> Option<u16> {
        let b = d.get(o..o + 2)?;
        Some(if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) })
    };
    let u32_at = |o: usize| -> Option<u32> {
        let b = d.get(o..o + 4)?;
        Some(if le { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) })
    };
    if !matches!(u16_at(2)?, 42 | 0x4F52 | 0x5352) {
        return None;
    }
    // Reads the values of one entry (SHORT or LONG arrays), inline or at an offset.
    let values = |typ: u16, count: u32, field_at: usize| -> Vec<u64> {
        let sz = type_size(typ) * count as usize;
        let base = if sz <= 4 { field_at } else { u32_at(field_at).unwrap_or(0) as usize };
        let mut v = vec![];
        for i in 0..count as usize {
            let x = match typ {
                3 => u16_at(base + 2 * i).map(u64::from),
                4 | 13 => u32_at(base + 4 * i).map(u64::from),
                _ => None,
            };
            match x {
                Some(x) => v.push(x),
                None => break,
            }
        }
        v
    };

    let mut end = 8usize;
    let mut seen = HashSet::new();
    let mut todo = vec![u32_at(4)? as usize];
    while let Some(ifd) = todo.pop() {
        if ifd == 0 || ifd + 2 > d.len() || !seen.insert(ifd) {
            continue;
        }
        let n = u16_at(ifd)? as usize;
        let mut pairs: [(Option<(u16, u32, usize)>, Option<(u16, u32, usize)>); 3] = [(None, None), (None, None), (None, None)];
        for i in 0..n {
            let e = ifd + 2 + 12 * i;
            if e + 12 > d.len() {
                break;
            }
            let (tag, typ, count) = (u16_at(e)?, u16_at(e + 2)?, u32_at(e + 4)?);
            let size = type_size(typ) * count as usize;
            if size > 4 {
                end = end.max(u32_at(e + 8)? as usize + size);
            }
            match tag {
                330 | 34665 | 34853 | 40965 => todo.extend(values(typ, count, e + 8).into_iter().map(|x| x as usize)),
                273 => pairs[0].0 = Some((typ, count, e + 8)),
                279 => pairs[0].1 = Some((typ, count, e + 8)),
                324 => pairs[1].0 = Some((typ, count, e + 8)),
                325 => pairs[1].1 = Some((typ, count, e + 8)),
                513 => pairs[2].0 = Some((typ, count, e + 8)),
                514 => pairs[2].1 = Some((typ, count, e + 8)),
                _ => {}
            }
        }
        end = end.max(ifd + 2 + 12 * n + 4);
        for (o, l) in pairs.iter() {
            if let (Some(o), Some(l)) = (o, l) {
                for (off, len) in values(o.0, o.1, o.2).into_iter().zip(values(l.0, l.1, l.2)) {
                    end = end.max((off + len) as usize);
                }
            }
        }
        if let Some(next) = u32_at(ifd + 2 + 12 * n) {
            todo.push(next as usize);
        }
    }
    Some(end.min(d.len()))
}
