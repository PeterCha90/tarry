//! App icon that follows the agent profile.
//!
//! - macOS: the Dock icon (`NSApplication.applicationIconImage`), set on the main thread.
//! - Windows: the main window icon.
//! - Linux: no-op.
//!
//! Presets use the prepared 512px rounded-square PNGs in `icons/dock/`. An uploaded image is
//! rendered into the same macOS-style rounded square here (transparent ~10% margin, ~22.5% corner
//! radius) before it is set.

use crate::error::{Result, TarryError};
use image::{imageops::FilterType, DynamicImage, ImageFormat, RgbaImage};
use std::io::Cursor;

/// Output canvas size (px).
pub const CANVAS: u32 = 512;
/// Transparent margin per side, as a fraction of the canvas (macOS icon grid is ~10%).
const MARGIN: f32 = 0.10;
/// Corner radius as a fraction of the visible square.
const RADIUS: f32 = 0.225;
/// Reject absurd uploads before decoding.
const MAX_INPUT_BYTES: usize = 16 * 1024 * 1024;

macro_rules! dock {
    ($($n:literal),*) => {
        &[$(($n, include_bytes!(concat!("../icons/dock/", $n, ".png")) as &[u8])),*]
    };
}

const PRESETS: &[(&str, &[u8])] = dock!(
    "dog-01", "dog-02", "dog-03", "dog-04", "dog-05", "dog-06", "dog-07", "dog-08", "dog-09", "dog-10",
    "dog-11"
);

/// PNG bytes of a preset's prepared dock icon.
pub fn preset_png(preset_id: &str) -> Result<&'static [u8]> {
    PRESETS
        .iter()
        .find(|(id, _)| *id == preset_id)
        .map(|(_, b)| *b)
        .ok_or_else(|| TarryError::Invalid(format!("unknown preset: {preset_id}")))
}

/// Render arbitrary image bytes into a 512x512 RGBA rounded square with a transparent margin.
pub fn render_rounded_square(bytes: &[u8]) -> Result<RgbaImage> {
    if bytes.is_empty() || bytes.len() > MAX_INPUT_BYTES {
        return Err(TarryError::Invalid("image size out of range".into()));
    }
    let src = image::load_from_memory(bytes)
        .map_err(|e| TarryError::Invalid(format!("cannot decode image: {e}")))?;
    Ok(compose(&src))
}

fn compose(src: &DynamicImage) -> RgbaImage {
    let body = (CANVAS as f32 * (1.0 - 2.0 * MARGIN)).round() as u32;
    let offset = (CANVAS - body) / 2;
    // Cover-crop to a square, then scale to the body size.
    let (w, h) = (src.width(), src.height());
    let side = w.min(h).max(1);
    let cropped = src.crop_imm((w - side) / 2, (h - side) / 2, side, side);
    let scaled = cropped.resize_exact(body, body, FilterType::Lanczos3).to_rgba8();

    let radius = body as f32 * RADIUS;
    let mut out = RgbaImage::new(CANVAS, CANVAS);
    for y in 0..body {
        for x in 0..body {
            let a = corner_coverage(x, y, body, radius);
            if a <= 0.0 {
                continue;
            }
            let mut px = *scaled.get_pixel(x, y);
            px.0[3] = ((px.0[3] as f32) * a).round() as u8;
            out.put_pixel(x + offset, y + offset, px);
        }
    }
    out
}

/// Anti-aliased coverage (0..=1) of pixel (x, y) inside a rounded square of side `size`.
fn corner_coverage(x: u32, y: u32, size: u32, r: f32) -> f32 {
    let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
    let s = size as f32;
    let cx = if px < r {
        r
    } else if px > s - r {
        s - r
    } else {
        return 1.0;
    };
    let cy = if py < r {
        r
    } else if py > s - r {
        s - r
    } else {
        return 1.0;
    };
    let d = ((px - cx).powi(2) + (py - cy).powi(2)).sqrt();
    (r - d + 0.5).clamp(0.0, 1.0)
}

pub fn icon_png_for_image(bytes: &[u8]) -> Result<Vec<u8>> {
    let img = render_rounded_square(bytes)?;
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png)
        .map_err(|e| TarryError::Other(e.to_string()))?;
    Ok(buf.into_inner())
}

// ---- platform application ---------------------------------------------------------------

/// Apply PNG bytes as the app icon (`None` restores the default).
pub fn apply(app: &tauri::AppHandle, png: Option<Vec<u8>>) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        app.run_on_main_thread(move || mac::set(png.as_deref()))
            .map_err(|e| TarryError::Other(e.to_string()))
    }
    #[cfg(windows)]
    {
        use tauri::Manager;
        let Some(win) = app.get_webview_window("main") else {
            return Ok(());
        };
        let icon = match png {
            Some(p) => {
                let rgba = image::load_from_memory(&p)
                    .map_err(|e| TarryError::Other(e.to_string()))?
                    .to_rgba8();
                let (w, h) = rgba.dimensions();
                Some(tauri::image::Image::new_owned(rgba.into_raw(), w, h))
            }
            None => app.default_window_icon().cloned(),
        };
        match icon {
            Some(i) => win.set_icon(i).map_err(|e| TarryError::Other(e.to_string())),
            None => Ok(()),
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (app, png);
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::AnyThread;
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::{MainThreadMarker, NSData};

    /// Must run on the main thread (guaranteed by `run_on_main_thread`).
    pub fn set(png: Option<&[u8]>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let app = NSApplication::sharedApplication(mtm);
        match png {
            Some(bytes) => {
                let data = NSData::with_bytes(bytes);
                if let Some(img) = NSImage::initWithData(NSImage::alloc(), &data) {
                    unsafe { app.setApplicationIconImage(Some(&img)) };
                }
            }
            // nil restores the bundle's default icon.
            None => unsafe { app.setApplicationIconImage(None) },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(w: u32, h: u32, rgba: [u8; 4], fmt: ImageFormat) -> Vec<u8> {
        let img = RgbaImage::from_pixel(w, h, image::Rgba(rgba));
        let mut buf = Cursor::new(Vec::new());
        let dynimg = if fmt == ImageFormat::Jpeg {
            DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(img).to_rgb8())
        } else {
            DynamicImage::ImageRgba8(img)
        };
        dynimg.write_to(&mut buf, fmt).unwrap();
        buf.into_inner()
    }

    #[test]
    fn output_is_512_square() {
        for (w, h) in [(100, 100), (800, 300), (300, 800)] {
            let out = render_rounded_square(&solid(w, h, [200, 40, 40, 255], ImageFormat::Png)).unwrap();
            assert_eq!(out.dimensions(), (CANVAS, CANVAS));
        }
    }

    #[test]
    fn corners_and_margin_are_transparent_centre_is_opaque() {
        let out = render_rounded_square(&solid(256, 256, [10, 200, 30, 255], ImageFormat::Png)).unwrap();
        let m = (CANVAS as f32 * MARGIN) as u32;
        // canvas corners and the margin ring
        assert_eq!(out.get_pixel(0, 0).0[3], 0);
        assert_eq!(out.get_pixel(CANVAS - 1, CANVAS - 1).0[3], 0);
        assert_eq!(out.get_pixel(m / 2, CANVAS / 2).0[3], 0);
        // the rounded corner of the visible square is cut away...
        assert_eq!(out.get_pixel(m + 1, m + 1).0[3], 0);
        // ...while mid-edge and centre are opaque.
        assert_eq!(out.get_pixel(CANVAS / 2, m + 1).0[3], 255);
        assert_eq!(out.get_pixel(CANVAS / 2, CANVAS / 2).0, [10, 200, 30, 255]);
    }

    #[test]
    fn accepts_jpeg_and_rejects_garbage() {
        let jpg = solid(64, 64, [90, 90, 200, 255], ImageFormat::Jpeg);
        assert!(render_rounded_square(&jpg).is_ok());
        assert!(render_rounded_square(b"not an image").is_err());
        assert!(render_rounded_square(&[]).is_err());
    }

    #[test]
    fn presets_resolve_and_are_valid_pngs() {
        for i in 1..=11 {
            let id = format!("dog-{i:02}");
            let png = preset_png(&id).unwrap();
            let img = image::load_from_memory(png).unwrap();
            assert_eq!((img.width(), img.height()), (512, 512));
        }
        assert!(preset_png("dog-12").is_err());
        assert!(preset_png("../etc").is_err());
    }
}
