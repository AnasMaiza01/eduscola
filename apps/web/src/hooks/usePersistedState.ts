import { useCallback, useState } from 'react';

/**
 * `useState` that survives leaving the page and coming back in the same tab (sessionStorage), so a
 * list's search / filters / page are still there after opening a record and returning (feedback
 * #564). Per-viewer convenience only: storage can be blocked or throw, in which case it behaves
 * exactly like `useState`.
 */
export function usePersistedState<T extends string | number>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.sessionStorage.getItem(key);
      if (raw === null) return initial;
      const parsed = JSON.parse(raw) as unknown;
      return typeof parsed === typeof initial ? (parsed as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback((next: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      try {
        if (v === initial) window.sessionStorage.removeItem(key);
        else window.sessionStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* storage unavailable — the value just isn't remembered */
      }
      return v;
    });
  }, [key, initial]);
  return [value, set];
}
