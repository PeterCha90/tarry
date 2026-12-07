import { useCallback, useState } from 'react';

export interface ColumnLimits {
  min: number;
  max: number;
}

export function clampWidth(px: number, { min, max }: ColumnLimits): number {
  return Math.round(Math.min(max, Math.max(min, px)));
}

function read(key: string, fallback: number, limits: ColumnLimits): number {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && v > 0 ? clampWidth(v, limits) : fallback;
  } catch {
    return fallback;
  }
}

/** Width of a resizable side column, remembered per machine in localStorage (storage failures are ignored). */
export function useColumnWidth(key: string, fallback: number, limits: ColumnLimits): [number, (next: number) => void] {
  const [width, setWidth] = useState(() => read(key, fallback, limits));
  const set = useCallback(
    (next: number) => {
      const w = clampWidth(next, limits);
      setWidth(w);
      try {
        localStorage.setItem(key, String(w));
      } catch {
        /* ignore */
      }
    },
    [key, limits],
  );
  return [width, set];
}
