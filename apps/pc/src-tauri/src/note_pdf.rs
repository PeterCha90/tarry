//! A note as a PDF. The app sends the note as a finished HTML page (packages/notepad-editor/src/print.ts); a hidden
//! window shows it and the platform's web view prints it to a file, cut into A4 pages. The text stays text, and
//! nothing but the web view the app already runs in is needed.

use crate::commands::{percent_decode, store_download};
use crate::error::{Result, TarryError};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Pages waiting to be printed, by the id in their address. The scheme serves nothing else.
#[derive(Default)]
pub struct PrintPages(Mutex<HashMap<String, Vec<u8>>>);

pub const SCHEME: &str = "tarry-print";
/// The labels of the hidden windows that print begin so.
pub const LABEL_PREFIX: &str = "note-print-";

/// A4 and the margins, in points. The same numbers as `A4_POINTS` in packages/notepad-editor/src/bridge.ts.
const PAGE: (f64, f64) = (595.0, 842.0);
const MARGIN: (f64, f64) = (51.0, 54.0);

const LOAD_LIMIT: Duration = Duration::from_secs(30);
const PRINT_LIMIT: Duration = Duration::from_secs(60);

fn failed(what: impl std::fmt::Display) -> TarryError {
    TarryError::Other(format!("pdf: {what}"))
}

pub fn serve(app: &AppHandle, request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let id = request.uri().path().trim_start_matches('/');
    let page = app.state::<PrintPages>().0.lock().ok().and_then(|pages| pages.get(id).cloned());
    let status = if page.is_some() { 200 } else { 404 };
    tauri::http::Response::builder()
        .status(status)
        .header("content-type", "text/html; charset=utf-8")
        .body(page.unwrap_or_default())
        .unwrap_or_default()
}

/// Prints the page (raw request body, HTML) and saves it as `x-file-name` in `~/Downloads/Tarry`. Returns the path.
// async: waiting for the page on the main thread would stop the very window that draws it
#[tauri::command(async)]
pub fn save_note_pdf(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(html) = request.body() else {
        return Err(TarryError::Invalid("expected a raw body".into()));
    };
    let name = request.headers().get("x-file-name").and_then(|v| v.to_str().ok()).unwrap_or("note.pdf");
    let pdf = html_to_pdf(&app, html.clone())?;
    store_download(&app, &percent_decode(name), &pdf)
}

pub fn html_to_pdf(app: &AppHandle, html: Vec<u8>) -> Result<Vec<u8>> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = format!("{LABEL_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let file = std::env::temp_dir().join(format!("tarry-{}-{id}.pdf", std::process::id()));
    let pages = app.state::<PrintPages>();
    pages.0.lock().map_err(failed)?.insert(id.clone(), html);
    let done = print_page(app, &id, &file);
    if let Ok(mut pages) = pages.0.lock() {
        pages.remove(&id);
    }
    // `destroy`: a close request only hides a window here (see lib.rs)
    if let Some(window) = app.get_webview_window(&id) {
        let _ = window.destroy();
    }
    let bytes = done.and_then(|()| std::fs::read(&file).map_err(failed));
    let _ = std::fs::remove_file(&file);
    bytes.and_then(|b| if b.starts_with(b"%PDF") { Ok(b) } else { Err(failed("not written")) })
}

fn print_page(app: &AppHandle, id: &str, file: &Path) -> Result<()> {
    let url = format!("{SCHEME}://localhost/{id}").parse().map_err(failed)?;
    let (loaded, on_loaded) = mpsc::channel();
    // The page cannot call the app: no capability names this window, which refuses it every plugin command, and
    // `pet::may_invoke` refuses it the app's own. It has no script either, and never goes anywhere else.
    let own = id.to_string();
    let window = WebviewWindowBuilder::new(app, id, WebviewUrl::CustomProtocol(url))
        .title("Tarry")
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .inner_size(PAGE.0, PAGE.1)
        .on_navigation(move |to| to.path().trim_start_matches('/') == own)
        .on_page_load(move |_, load| {
            if load.event() == PageLoadEvent::Finished {
                let _ = loaded.send(());
            }
        })
        .build()
        .map_err(failed)?;
    on_loaded.recv_timeout(LOAD_LIMIT).map_err(|_| failed("the page did not load"))?;
    wait_until_drawn(&window);
    let (printed, on_printed) = mpsc::channel();
    let target = file.to_path_buf();
    window.with_webview(move |view| platform::print(view, &target, printed)).map_err(failed)?;
    match on_printed.recv_timeout(PRINT_LIMIT) {
        Ok(true) => Ok(()),
        Ok(false) => Err(failed("printing failed")),
        Err(_) => Err(failed("printing took too long")),
    }
}

/// The font is part of the page, but is only read once the text is laid out: printing earlier would use another one.
fn wait_until_drawn(window: &WebviewWindow) {
    const READY: &str = "(document.body.offsetHeight, document.fonts.status === 'loaded' && [...document.images].every((i) => i.complete)) ? 'ready' : 'wait'";
    let end = Instant::now() + Duration::from_secs(10);
    while Instant::now() < end {
        let (tell, answer) = mpsc::channel();
        if window.eval_with_callback(READY, move |v| drop(tell.send(v))).is_err() {
            return;
        }
        if answer.recv_timeout(Duration::from_secs(2)).is_ok_and(|v| v.contains("ready")) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{MARGIN, PAGE};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSPrintingPaginationMode, NSWindow};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use std::ffi::c_void;
    use std::path::Path;
    use std::sync::mpsc::Sender;

    struct Ivars {
        done: Sender<bool>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "TarryPrintDelegate"]
        #[ivars = Ivars]
        struct PrintDelegate;

        impl PrintDelegate {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, _operation: &NSPrintOperation, success: bool, _context: *mut c_void) {
                let _ = self.ivars().done.send(success);
                // SAFETY: balances the `into_raw` in `print`; this is called once per operation.
                drop(unsafe { Retained::from_raw(self as *const Self as *mut Self) });
            }
        }
    );

    /// Runs on the main thread. WebKit draws the pages in another process and needs the run loop meanwhile, so the
    /// operation is the one that reports back; the plain `runOperation` would block it and write blank pages.
    pub fn print(view: tauri::webview::PlatformWebview, file: &Path, done: Sender<bool>) {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = done.send(false);
            return;
        };
        // SAFETY: tauri hands out live pointers of these types, on the main thread, for the length of this call.
        let (web, window) = unsafe { (&*(view.inner() as *const WKWebView), &*(view.ns_window() as *const NSWindow)) };
        let delegate = PrintDelegate::alloc(mtm).set_ivars(Ivars { done });
        // SAFETY: NSObject's plain initializer.
        let delegate: Retained<PrintDelegate> = unsafe { msg_send![super(delegate), init] };
        let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
        let info = NSPrintInfo::new();
        info.setPaperSize(NSSize::new(PAGE.0, PAGE.1));
        info.setLeftMargin(MARGIN.0);
        info.setRightMargin(MARGIN.0);
        info.setTopMargin(MARGIN.1);
        info.setBottomMargin(MARGIN.1);
        info.setHorizontallyCentered(false);
        info.setVerticallyCentered(false);
        info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
        info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
        // SAFETY: the documented key and value types; `did_run` has the signature AppKit calls.
        unsafe {
            info.setJobDisposition(NSPrintSaveJob);
            let _: () = msg_send![&*info.dictionary(), setObject: &*url, forKey: NSPrintJobSavingURL];
            let operation = web.printOperationWithPrintInfo(&info);
            operation.setShowsPrintPanel(false);
            operation.setShowsProgressPanel(false);
            // without a size the print view is empty, and so are the pages
            if let Some(page) = operation.view() {
                page.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(PAGE.0, PAGE.1)));
            }
            let delegate = Retained::into_raw(delegate);
            operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                window,
                Some(&*(delegate as *const AnyObject)),
                Some(sel!(printOperationDidRun:success:contextInfo:)),
                std::ptr::null_mut(),
            );
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::{MARGIN, PAGE};
    use std::path::Path;
    use std::sync::mpsc::Sender;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
    use webview2_com::PrintToPdfCompletedHandler;
    use windows::core::{Interface, HSTRING};

    pub fn print(view: tauri::webview::PlatformWebview, file: &Path, done: Sender<bool>) {
        let told = done.clone();
        // SAFETY: COM calls on the thread that owns the web view, with live interfaces from tauri.
        let started = unsafe {
            (|| -> windows::core::Result<()> {
                let web: ICoreWebView2_7 = view.controller().CoreWebView2()?.cast()?;
                let settings = view.environment().cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
                // inches
                settings.SetPageWidth(PAGE.0 / 72.0)?;
                settings.SetPageHeight(PAGE.1 / 72.0)?;
                settings.SetMarginLeft(MARGIN.0 / 72.0)?;
                settings.SetMarginRight(MARGIN.0 / 72.0)?;
                settings.SetMarginTop(MARGIN.1 / 72.0)?;
                settings.SetMarginBottom(MARGIN.1 / 72.0)?;
                settings.SetShouldPrintBackgrounds(true)?;
                settings.SetShouldPrintHeaderAndFooter(false)?;
                let finished = PrintToPdfCompletedHandler::create(Box::new(move |result, written| {
                    let _ = told.send(result.is_ok() && written);
                    Ok(())
                }));
                web.PrintToPdf(&HSTRING::from(file.as_os_str()), &settings, &finished)
            })()
        };
        if started.is_err() {
            let _ = done.send(false);
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    pub fn print(_view: tauri::webview::PlatformWebview, _file: &std::path::Path, done: std::sync::mpsc::Sender<bool>) {
        let _ = done.send(false);
    }
}
