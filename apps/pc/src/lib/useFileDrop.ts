import { useEffect, useRef, useState, type RefObject } from 'react';

/** Drag type of the 저장소 tiles. Never an OS file drag, so it must not light up the upload drop zone. */
export const INTERNAL_DRAG_TYPE = 'application/x-tarry-storage-file';

const hasFiles = (e: DragEvent): boolean => {
  const types = Array.from(e.dataTransfer?.types ?? []);
  return types.includes('Files') && !types.includes(INTERNAL_DRAG_TYPE);
};

/** Files of a drop. Folders are skipped (the webview hands them over as empty "files"). */
function droppedFiles(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const items = dt.items ? Array.from(dt.items) : [];
  if (items.length > 0 && items.every((it) => it.kind === 'file')) {
    return items.flatMap((it) => {
      if (it.webkitGetAsEntry?.()?.isDirectory) return [];
      const f = it.getAsFile();
      return f ? [f] : [];
    });
  }
  return Array.from(dt.files ?? []);
}

/**
 * Drag files onto `target` (the whole chat pane): `dragging` is true while files hover over it and
 * `onFiles` gets the dropped ones. Needs `dragDropEnabled: false` in tauri.conf.json, otherwise the native
 * handler swallows the drop and the webview never sees the File objects. The window-level guards stop a
 * drop outside the pane from navigating the webview to the dropped file.
 */
export function useFileDrop(target: RefObject<HTMLElement | null>, onFiles: (files: File[]) => void, enabled: boolean, active = true): boolean {
  const [dragging, setDragging] = useState(false);
  const cb = useRef(onFiles);
  cb.current = onFiles;
  useEffect(() => {
    const el = target.current;
    // `active` false: another consumer owns this element right now (the hidden 메모 tab), so attach nothing
    if (!el || !active) return;
    let depth = 0;
    const stop = () => {
      depth = 0;
      setDragging(false);
    };
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      if (enabled) setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const files = enabled ? droppedFiles(e.dataTransfer) : [];
      stop();
      if (files.length > 0) cb.current(files);
    };
    const guard = (e: DragEvent) => {
      if (hasFiles(e) && !el.contains(e.target as Node)) e.preventDefault();
    };
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    window.addEventListener('dragend', stop);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
      window.removeEventListener('dragover', guard);
      window.removeEventListener('drop', guard);
      window.removeEventListener('dragend', stop);
      stop();
    };
  }, [target, enabled, active]);
  return dragging;
}
