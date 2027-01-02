//! Where the windows on screen are, so the puppy can stand on other apps' and keep off Tarry's own.
//! Privacy rule: position and size only. Never window titles, owner names or contents, which is also why no
//! Screen Recording permission is needed.

/// A window in logical screen points, origin at the top-left of the primary display, y down (a display left of
/// or above the primary one has negative coordinates). On macOS these are the units of Tauri's
/// `LogicalPosition`, so `setPosition` takes them as they are; `outerPosition()` is physical and has to be
/// divided by the window's scale factor first.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct WindowRect {
    id: u32,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// Tarry's own window: something to keep off, not to stand on
    own: bool,
}

#[cfg(any(target_os = "macos", test))]
struct Record {
    rect: WindowRect,
    owner_pid: i32,
    layer: i32,
    alpha: f64,
}

/// The ordinary windows, in the order given, ours marked. The dog's window is not one: it is always on top.
#[cfg(any(target_os = "macos", test))]
fn ordinary(records: impl IntoIterator<Item = Record>, own_pid: i32) -> Vec<WindowRect> {
    records
        .into_iter()
        // layer 0 is where normal windows are; menus, the Dock and floating panels are above it
        .filter(|r| r.layer == 0 && r.alpha > 0.0)
        .map(|r| WindowRect { own: r.owner_pid == own_pid, ..r.rect })
        .filter(|r| r.width >= 80.0 && r.height >= 40.0)
        .collect()
}

/// Frontmost first.
// async: it is polled up to 30 times a second, which must not run on the main thread
#[tauri::command(async)]
pub fn pet_window_rects() -> Vec<WindowRect> {
    #[cfg(target_os = "macos")]
    {
        ordinary(macos::on_screen_windows(), std::process::id() as i32)
    }
    // Window perching is off on Windows and Linux until it is written (Windows: EnumWindows, GetWindowRect).
    #[cfg(not(target_os = "macos"))]
    {
        Vec::new()
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{Record, WindowRect};
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::number::CFNumber;
    use core_foundation::string::{CFString, CFStringRef};
    use core_graphics::geometry::CGRect;
    use core_graphics::window::{
        copy_window_info, kCGNullWindowID, kCGWindowAlpha, kCGWindowBounds, kCGWindowLayer,
        kCGWindowListExcludeDesktopElements, kCGWindowListOptionOnScreenOnly, kCGWindowNumber, kCGWindowOwnerPID,
    };

    type Info = CFDictionary<CFString, CFType>;

    /// Front to back. Minimized and hidden windows are not on screen, so they are not listed.
    pub fn on_screen_windows() -> Vec<Record> {
        let options = kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements;
        let Some(list) = copy_window_info(options, kCGNullWindowID) else {
            return Vec::new();
        };
        list.iter()
            .filter_map(|item| {
                // SAFETY: CGWindowListCopyWindowInfo returns an array of dictionaries with string keys, which
                // `list` keeps alive; the get rule retains each one.
                record(&unsafe { Info::wrap_under_get_rule(*item as CFDictionaryRef) })
            })
            .collect()
    }

    fn record(info: &Info) -> Option<Record> {
        // SAFETY: the keys are constant strings exported by CoreGraphics.
        let (number, owner, layer, alpha, bounds) =
            unsafe { (kCGWindowNumber, kCGWindowOwnerPID, kCGWindowLayer, kCGWindowAlpha, kCGWindowBounds) };
        let value = |key: CFStringRef| info.find(key).and_then(|v| v.downcast::<CFNumber>());
        let bounds = info.find(bounds)?.downcast::<CFDictionary>()?;
        let bounds = CGRect::from_dict_representation(&bounds)?;
        Some(Record {
            rect: WindowRect {
                id: u32::try_from(value(number)?.to_i64()?).ok()?,
                x: bounds.origin.x,
                y: bounds.origin.y,
                width: bounds.size.width,
                height: bounds.size.height,
                own: false,
            },
            owner_pid: value(owner)?.to_i32()?,
            layer: value(layer)?.to_i32()?,
            alpha: value(alpha)?.to_f64()?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN: i32 = 7;

    fn record(id: u32, owner_pid: i32, layer: i32, alpha: f64, width: f64, height: f64) -> Record {
        Record { rect: WindowRect { id, x: -10.0, y: 30.0, width, height, own: false }, owner_pid, layer, alpha }
    }

    #[test]
    fn keeps_normal_windows_front_to_back() {
        let records = [
            record(9, 1, 0, 1.0, 800.0, 600.0),
            record(3, 1, 25, 1.0, 800.0, 600.0),
            record(4, 1, 0, 0.0, 800.0, 600.0),
            record(5, 1, 0, 1.0, 79.0, 600.0),
            record(6, 1, 0, 1.0, 800.0, 39.0),
            record(1, 2, 0, 0.5, 80.0, 40.0),
        ];
        let ids: Vec<u32> = ordinary(records, OWN).iter().map(|r| r.id).collect();
        assert_eq!(ids, [9, 1]);
    }

    #[test]
    fn our_main_window_is_listed_as_ours_and_the_dog_is_not() {
        let records = [
            record(9, 1, 0, 1.0, 800.0, 600.0),
            record(2, OWN, 0, 1.0, 800.0, 600.0),
            // the dog is always on top, so it is not on layer 0
            record(3, OWN, 3, 1.0, 170.0, 170.0),
        ];
        let listed: Vec<(u32, bool)> = ordinary(records, OWN).iter().map(|r| (r.id, r.own)).collect();
        assert_eq!(listed, [(9, false), (2, true)]);
    }

    // Reads the real screen, so only by hand: `cargo test rects -- --ignored --nocapture`.
    // Prints counts and timing only, nothing about what is on the screen.
    #[test]
    #[ignore]
    fn cost_of_one_call() {
        const CALLS: u32 = 200;
        let count = pet_window_rects().len();
        let started = std::time::Instant::now();
        for _ in 0..CALLS {
            std::hint::black_box(pet_window_rects());
        }
        println!("{count} windows, {:?} per call", started.elapsed() / CALLS);
    }
}
