import { useEffect, useState } from "react";

/**
 * Debounce a rapidly-changing value (a search box, a filter field).
 *
 * Mobile browsers drop frames hard when a list re-filters on every keystroke, so
 * the archive search only commits after the user pauses. The returned value
 * trails `value` by `delay` ms; the pending update is cancelled if `value`
 * changes again, and cleaned up on unmount.
 */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}
