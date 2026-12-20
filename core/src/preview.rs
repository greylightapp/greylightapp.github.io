//! Previews for files the window can't show by itself.
//!
//! Camera RAW files carry a full-size or smaller JPEG preview inside them.
//! This finds the largest one and saves it next to the found file, so the
//! review screen can show RAW photos instantly. Works for TIFF-based RAW
//! (DNG, CR2, NEF, ARW, ORF, RW2, PEF...) and, by scanning for JPEG markers,
//! for others such as CR3 and RAF.

use std::fs;
use std::path::{Path, PathBuf};

/// Returns the path of a JPEG preview for `file`, making it if needed.
pub fn raw_preview(file: &Path, preview_dir: &Path) -> Option<PathBuf> {
    let name = file.file_name()?.to_string_lossy().to_string();
    let out = preview_dir.join(format!("{name}.preview.jpg"));
    if out.is_file() {
        return Some(out);
    }
    let data = fs::read(file).ok()?;
    let jpeg = largest_embedded_jpeg(&data)?;
    fs::create_dir_all(preview_dir).ok()?;
    fs::write(&out, jpeg).ok()?;
    Some(out)
}

/// Finds every complete JPEG (FFD8FF ... FFD9) inside the data and returns the largest.
/// Skips the file's own start, so an ordinary JPEG isn't "found" in itself.
pub fn largest_embedded_jpeg(d: &[u8]) -> Option<&[u8]> {
    let mut best: Option<&[u8]> = None;
    let mut i = 1;
    while i + 3 < d.len() {
        if d[i] == 0xFF && d[i + 1] == 0xD8 && d[i + 2] == 0xFF {
            if let Some(len) = jpeg_len(&d[i..]) {
                let cand = &d[i..i + len];
                if len > 2048 && best.map(|b| cand.len() > b.len()).unwrap_or(true) {
                    best = Some(cand);
                }
                i += len;
                continue;
            }
        }
        i += 1;
    }
    best
}

/// Length of the JPEG starting at d[0], by walking its segments to the end marker.
fn jpeg_len(d: &[u8]) -> Option<usize> {
    let mut i = 2;
    while i + 4 <= d.len() {
        if d[i] != 0xFF {
            return None;
        }
        let marker = d[i + 1];
        if marker == 0xD9 {
            return Some(i + 2);
        }
        if marker == 0xD8 || (0xD0..=0xD7).contains(&marker) || marker == 0x01 || marker == 0xFF {
            i += if marker == 0xFF { 1 } else { 2 };
            continue;
        }
        let seg = u16::from_be_bytes([d[i + 2], d[i + 3]]) as usize;
        i += 2 + seg;
        if marker == 0xDA {
            // Image data: run to the end marker, skipping stuffed bytes and restarts.
            while i + 1 < d.len() {
                if d[i] == 0xFF && d[i + 1] == 0xD9 {
                    return Some(i + 2);
                }
                i += 1;
            }
            return None;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_jpeg_inside_other_data() {
        // A tiny but structurally complete JPEG: SOI, a fake APP0, SOS with data, EOI.
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xDA, 0x00, 0x02];
        jpeg.extend(std::iter::repeat(0x11).take(4000));
        jpeg.extend([0xFF, 0xD9]);
        let mut raw = b"II*\0 not a real raw header...".to_vec();
        raw.extend(&jpeg);
        raw.extend(b"trailing sensor data");
        let found = largest_embedded_jpeg(&raw).unwrap();
        assert_eq!(found, &jpeg[..]);
    }
}
