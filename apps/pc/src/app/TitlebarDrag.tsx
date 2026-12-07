/**
 * Thin strip across the top of the window. With `titleBarStyle: "Overlay"` there is no native title
 * bar, so this empty strip carries `data-tauri-drag-region` and lets the user move the window.
 * It holds no controls (the macOS traffic lights are drawn by the OS above it).
 */
export function TitlebarDrag() {
  return <div className="titlebar-drag" data-tauri-drag-region aria-hidden="true" />;
}
