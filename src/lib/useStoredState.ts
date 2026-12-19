import { useCallback, useState } from "react";

/**
 * A string preference kept in localStorage. A stored value outside `allowed`
 * (when given) falls back to `initial`.
 */
export function useStoredState<T extends string>(
  key: string,
  initial: T,
  allowed?: readonly T[],
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const stored = localStorage.getItem(key) as T | null;
    return stored !== null && (!allowed || allowed.includes(stored)) ? stored : initial;
  });
  const set = useCallback(
    (next: T) => {
      localStorage.setItem(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, set];
}
