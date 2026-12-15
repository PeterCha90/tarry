import { useCallback, useState } from 'react';

/**
 * String UI preference remembered per machine in localStorage; a stored value outside `allowed` is ignored.
 * Leave `allowed` out for open-ended values (a category id): the caller then checks the value itself.
 */
export function usePersistentString<T extends string>(key: string, fallback: T, allowed?: readonly T[]): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const v = localStorage.getItem(key);
      return v !== null && v !== '' && (!allowed || (allowed as readonly string[]).includes(v)) ? (v as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  return [value, set];
}
