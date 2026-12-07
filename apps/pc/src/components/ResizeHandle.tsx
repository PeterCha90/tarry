import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { clampWidth, type ColumnLimits } from '../lib/useColumnWidth';

/** The middle chat column keeps at least this much room while a side column grows. */
const MIN_ROOM_PX = 440;
const KEY_STEP = 16;

interface Props extends ColumnLimits {
  /** Which edge of the column the handle sits on: a left column grows to the right, a right column to the left. */
  edge: 'right-of-left-column' | 'left-of-right-column';
  label: string;
  value: number;
  fallback: number;
  onChange: (px: number) => void;
  style?: CSSProperties;
  className?: string;
}

/** How far a column may still grow without squeezing the chat column under MIN_ROOM_PX. */
function growRoom(): number {
  const pane = document.querySelector<HTMLElement>('[data-resize-room]');
  // no chat column on screen (or not laid out yet): only the static max applies
  if (!pane || pane.clientWidth === 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, pane.clientWidth - MIN_ROOM_PX);
}

/** Drag (or arrow keys) to resize a side column; double-click resets it. */
export function ResizeHandle({ edge, label, value, fallback, onChange, min, max, style, className }: Props) {
  const drag = useRef<{ x: number; w: number; max: number } | null>(null);
  const sign = edge === 'right-of-left-column' ? 1 : -1;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId); // absent in jsdom
    drag.current = { x: e.clientX, w: value, max: Math.min(max, value + growRoom()) };
    document.body.classList.add('is-col-resizing');
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    onChange(clampWidth(d.w + sign * (e.clientX - d.x), { min, max: Math.max(min, d.max) }));
  };
  const end = () => {
    drag.current = null;
    document.body.classList.remove('is-col-resizing');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? KEY_STEP : e.key === 'ArrowLeft' ? -KEY_STEP : 0;
    if (step) {
      e.preventDefault();
      onChange(clampWidth(value + sign * step, { min, max: Math.min(max, value + growRoom()) }));
    } else if (e.key === 'Home' || e.key === 'Enter') {
      e.preventDefault();
      onChange(fallback);
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      className={`col-resize${className ? ` ${className}` : ''}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onChange(fallback)}
      onKeyDown={onKeyDown}
    />
  );
}
