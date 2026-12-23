//! Previews for files the window can't show by itself.
//!
//! Camera RAW files carry a full-size or smaller JPEG preview inside them.
//! This finds the largest one and saves it next to the found file, so the
//! review screen can show RAW photos instantly. Works for TIFF-based RAW
//! (DNG, CR2, NEF, ARW, ORF, RW2, PEF...) and, by scanning for JPEG markers,
//! for others such as CR3 and RAF.

use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use image::{DynamicImage, ImageDecoder, ImageReader, Limits};

/// Camera RAW extensions whose embedded JPEG is the quickest preview.
const RAW_EXT: &[&str] = &[
    "cr2", "cr3", "crw", "nef", "nrw", "arw", "sr2", "srf", "raf", "orf", "rw2", "pef", "dng", "3fr", "fff", "iiq", "x3f",
];
/// RAW previews sit near the start of the file; never read more than this.
const RAW_READ_CAP: u64 = 96 * 1024 * 1024;
/// Ordinary images bigger than this are left to the system's own preview.
const IMAGE_READ_CAP: u64 = 400 * 1024 * 1024;

/// A small JPEG thumbnail (longest side `max` px), upright, for any found file
/// the computer can picture: photos (JPEG, PNG, GIF, BMP, TIFF, WebP), RAW
/// photos (their embedded preview) and, on a Mac, everything Quick Look knows
/// too: HEIC, PSD, PDF, AI and videos.
///
/// Nothing is written next to the found file: during a scan its folder still
/// belongs to the scanner, so the thumbnail is kept in memory only.
pub fn thumbnail(file: &Path, max: u32) -> Option<Vec<u8>> {
    let ext = file.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let size = fs::metadata(file).ok()?.len();
    if size == 0 {
        return None;
    }
    let img = if RAW_EXT.contains(&ext.as_str()) {
        raw_thumb(file).or_else(|| system_thumb(file, max))
    } else {
        (if size <= IMAGE_READ_CAP { decode_upright(file) } else { None }).or_else(|| system_thumb(file, max))
    }?;
    encode_jpeg(&img.thumbnail(max, max))
}

fn limits() -> Limits {
    let mut l = Limits::default();
    l.max_alloc = Some(1024 * 1024 * 1024);
    l
}

/// Decodes an ordinary image file and turns it the way the camera held it.
fn decode_upright(file: &Path) -> Option<DynamicImage> {
    let mut r = ImageReader::open(file).ok()?.with_guessed_format().ok()?;
    r.limits(limits());
    let mut dec = r.into_decoder().ok()?;
    let orient = dec.orientation().ok();
    let mut img = DynamicImage::from_decoder(dec).ok()?;
    if let Some(o) = orient {
        img.apply_orientation(o);
    }
    Some(img)
}

fn decode_bytes_upright(bytes: &[u8]) -> Option<DynamicImage> {
    let mut r = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    r.limits(limits());
    let mut dec = r.into_decoder().ok()?;
    let orient = dec.orientation().ok();
    let mut img = DynamicImage::from_decoder(dec).ok()?;
    if let Some(o) = orient {
        img.apply_orientation(o);
    }
    Some(img)
}

fn raw_thumb(file: &Path) -> Option<DynamicImage> {
    let mut data = Vec::new();
    fs::File::open(file).ok()?.take(RAW_READ_CAP).read_to_end(&mut data).ok()?;
    let jpeg = largest_embedded_jpeg(&data)?;
    decode_bytes_upright(jpeg)
}

fn encode_jpeg(img: &DynamicImage) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let rgb = img.to_rgb8();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 80).encode_image(&rgb).ok()?;
    Some(out)
}

/// macOS Quick Look makes thumbnails for HEIC, PSD, PDF, videos and more.
#[cfg(target_os = "macos")]
fn system_thumb(file: &Path, max: u32) -> Option<DynamicImage> {
    use std::process::{Command, Stdio};
    let dir = std::env::temp_dir().join(format!("grescue-thumb-{}-{}", std::process::id(), unique()));
    fs::create_dir_all(&dir).ok()?;
    let mut child = Command::new("/usr/bin/qlmanage")
        .args(["-t", "-s", &max.to_string(), "-o"])
        .arg(&dir)
        .arg(file)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < Duration::from_secs(12) => std::thread::sleep(Duration::from_millis(60)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }
    let png = fs::read_dir(&dir).ok()?.flatten().map(|e| e.path()).find(|p| p.extension().map(|e| e == "png").unwrap_or(false));
    let img = png.and_then(|p| image::open(p).ok());
    let _ = fs::remove_dir_all(&dir);
    img
}
#[cfg(not(target_os = "macos"))]
fn system_thumb(_file: &Path, _max: u32) -> Option<DynamicImage> {
    let _ = (Duration::ZERO, Instant::now());
    None
}

#[cfg(target_os = "macos")]
fn unique() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    N.fetch_add(1, Ordering::Relaxed)
}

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

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("grescue-preview-test-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d.join(name)
    }

    #[test]
    fn thumbnails_ordinary_photos() {
        for (name, fmt) in [("a.png", image::ImageFormat::Png), ("b.jpg", image::ImageFormat::Jpeg), ("c.tif", image::ImageFormat::Tiff), ("d.bmp", image::ImageFormat::Bmp)] {
            let p = temp(name);
            let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(1200, 800, |x, y| image::Rgb([(x % 255) as u8, (y % 255) as u8, 90])));
            img.save_with_format(&p, fmt).unwrap();
            let jpg = thumbnail(&p, 320).expect(name);
            let t = image::load_from_memory(&jpg).unwrap();
            assert_eq!((t.width(), t.height()), (320, 213), "{name}");
        }
    }

    #[test]
    fn thumbnails_raw_from_its_embedded_preview() {
        let mut big = Vec::new();
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(1600, 1067, |x, _| image::Rgb([(x % 200) as u8, 40, 120])));
        img.write_to(&mut Cursor::new(&mut big), image::ImageFormat::Jpeg).unwrap();
        let mut raw = b"II*\0 fake raw header".to_vec();
        raw.extend(&big);
        raw.extend(vec![7u8; 5000]);
        let p = temp("e.cr2");
        fs::write(&p, &raw).unwrap();
        let t = image::load_from_memory(&thumbnail(&p, 300).unwrap()).unwrap();
        assert_eq!(t.width(), 300);
    }

    #[test]
    fn broken_or_empty_files_give_no_thumbnail() {
        let p = temp("broken.jpg");
        fs::write(&p, b"\xFF\xD8\xFF not really").unwrap();
        assert!(thumbnail(&p, 200).is_none() || cfg!(target_os = "macos"));
        let e = temp("empty.png");
        fs::write(&e, b"").unwrap();
        assert!(thumbnail(&e, 200).is_none());
    }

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
