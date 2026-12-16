// Cropping a picture in the note. Like in a slide editor, nothing is cut from the file: the note remembers which part
// shows, so the hidden rest can be brought back later. Here: how that part is written, and the frame to drag.

/** The part of a picture that shows, in percent of its own width and height. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CropLabels {
  done: string;
  reset: string;
  cancel: string;
  /** Spoken name of the frame. */
  frame: string;
}

/** The smallest part that may be left, in percent of a side. */
const MIN_PART = 5;
const NUM = '(\\d{1,3}(?:\\.\\d)?)';
/** `name|crop:x,y,w,h`, with the width left for `SIZED_ALT` (see NotepadImage). Read by `@tarry/client` too, for exports. */
const CROPPED_ALT = new RegExp(`^(.*)\\|crop:${NUM},${NUM},${NUM},${NUM}$`, 's');

const round = (n: number): number => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** A crop with every side inside the picture, or null when it shows all of it (or is not a crop at all). */
export function cleanCrop(value: unknown): Crop | null {
  const c = value as Partial<Crop> | null | undefined;
  if (!c || ![c.x, c.y, c.w, c.h].every((n) => Number.isFinite(n))) return null;
  const x = round(clamp(c.x!, 0, 100 - MIN_PART));
  const y = round(clamp(c.y!, 0, 100 - MIN_PART));
  const w = round(clamp(c.w!, MIN_PART, 100 - x));
  const h = round(clamp(c.h!, MIN_PART, 100 - y));
  return w > 99.5 && h > 99.5 ? null : { x, y, w, h };
}

export const cropText = (c: Crop): string => [c.x, c.y, c.w, c.h].join(',');

export function parseCropText(text: string | null): Crop | null {
  const n = (text ?? '').split(',').map(Number);
  return n.length === 4 ? cleanCrop({ x: n[0]!, y: n[1]!, w: n[2]!, h: n[3]! }) : null;
}

/** Splits a saved name into the name and its crop. */
export function splitCrop(alt: string): { alt: string; crop: Crop | null } {
  const m = CROPPED_ALT.exec(alt);
  const crop = m ? cleanCrop({ x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) }) : null;
  return crop ? { alt: m![1]!, crop } : { alt, crop: null };
}

/** Where a side is dragged: n, s, e, w, two of them for a corner, or the whole frame. */
export type CropGrip = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se' | 'move';
const GRIPS: CropGrip[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** The frame after dragging `grip` by `dx`, `dy` (percent). `minW` and `minH` keep it big enough to hold. */
export function dragCrop(from: Crop, grip: CropGrip, dx: number, dy: number, minW = MIN_PART, minH = MIN_PART): Crop {
  if (grip === 'move') return { ...from, x: clamp(from.x + dx, 0, 100 - from.w), y: clamp(from.y + dy, 0, 100 - from.h) };
  let left = from.x;
  let top = from.y;
  let right = from.x + from.w;
  let bottom = from.y + from.h;
  if (grip.includes('w')) left = clamp(left + dx, 0, Math.max(0, right - minW));
  if (grip.includes('e')) right = clamp(right + dx, Math.min(100, left + minW), 100);
  if (grip.includes('n')) top = clamp(top + dy, 0, Math.max(0, bottom - minH));
  if (grip.includes('s')) bottom = clamp(bottom + dy, Math.min(100, top + minH), 100);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export interface CropFrame {
  contains(target: EventTarget | null): boolean;
  /** Takes the frame away without using it. */
  close(): void;
}

/**
 * Lays the crop frame over `box`, which shows the whole picture. Enter, "done" or a press anywhere else uses it,
 * Escape puts everything back. `onEnd` is called once, with the new crop (null is the whole picture) or undefined
 * when it was given up; `focus` says whether the caret should return to the note.
 */
export function openCropFrame(box: HTMLElement, start: Crop | null, labels: CropLabels, onEnd: (crop: Crop | null | undefined, focus: boolean) => void): CropFrame {
  const doc = box.ownerDocument;
  const el = (className: string, parent: HTMLElement, tag = 'span') => {
    const node = doc.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  };
  const root = el('np-crop', box);
  root.contentEditable = 'false';
  root.tabIndex = -1;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', labels.frame);
  const hole = el('np-crop-hole', el('np-crop-shade', root));
  const area = el('np-crop-area', root);
  for (const grip of GRIPS) el('np-crop-grip', area).dataset.grip = grip;

  let crop: Crop = start ?? { x: 0, y: 0, w: 100, h: 100 };
  const draw = () => {
    for (const node of [hole, area]) Object.assign(node.style, { left: `${crop.x}%`, top: `${crop.y}%`, width: `${crop.w}%`, height: `${crop.h}%` });
  };
  draw();

  let open = true;
  const end = (result: Crop | null | undefined, focus: boolean) => {
    if (!open) return;
    open = false;
    doc.removeEventListener('pointerdown', outside, true);
    root.remove();
    onEnd(result, focus);
  };
  const outside = (e: Event) => {
    if (!root.contains(e.target as globalThis.Node)) end(cleanCrop(crop), false);
  };
  doc.addEventListener('pointerdown', outside, true);

  const bar = el('np-crop-bar', root);
  const button = (label: string, run: () => void, main = false) => {
    const b = el(main ? 'np-crop-button np-crop-done' : 'np-crop-button', bar, 'button') as HTMLButtonElement;
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', run);
  };
  button(labels.reset, () => {
    crop = { x: 0, y: 0, w: 100, h: 100 };
    draw();
  });
  button(labels.cancel, () => end(undefined, true));
  button(labels.done, () => end(cleanCrop(crop), true), true);

  // the picture under the frame must not be dragged away, nor text be selected
  root.addEventListener('mousedown', (e) => e.preventDefault());
  area.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    const grip = ((down.target as HTMLElement).dataset.grip ?? 'move') as CropGrip;
    const size = root.getBoundingClientRect();
    if (!size.width || !size.height) return;
    const from = crop;
    // grips that touch each other could not be told apart
    const least = (side: number) => Math.min(100, Math.max(MIN_PART, (32 / side) * 100));
    area.setPointerCapture?.(down.pointerId);
    const move = (e: PointerEvent) => {
      crop = dragCrop(from, grip, ((e.clientX - down.clientX) / size.width) * 100, ((e.clientY - down.clientY) / size.height) * 100, least(size.width), least(size.height));
      draw();
    };
    const stop = () => {
      area.removeEventListener('pointermove', move);
      area.removeEventListener('pointerup', stop);
      area.removeEventListener('pointercancel', stop);
    };
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerup', stop);
    area.addEventListener('pointercancel', stop);
  });
  root.addEventListener('keydown', (e) => {
    // nothing typed here may reach the note, where the picture is selected and would be replaced
    e.stopPropagation();
    const onButton = (e.target as HTMLElement).tagName === 'BUTTON';
    if (e.key === 'Tab' || (e.key === 'Enter' && onButton) || (e.key === ' ' && onButton)) return;
    e.preventDefault();
    if (e.key === 'Enter') end(cleanCrop(crop), true);
    if (e.key === 'Escape') end(undefined, true);
  });

  root.focus({ preventScroll: true });
  bar.scrollIntoView?.({ block: 'nearest' });
  return { contains: (target) => root.contains(target as globalThis.Node | null), close: () => end(undefined, false) };
}
