import { useEffect, useMemo, useState } from "react";

/**
 * Holds a JSON value (or undefined) back until it has stopped changing for `ms`, so typing does
 * not refetch.
 */
export function useSettled<A>(value: A, ms = 300): A {
  // Undefined has no JSON: stringify gives undefined back, and parsing that would throw.
  const key = JSON.stringify(value) as string | undefined;
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return useMemo(() => (settled === undefined ? undefined : JSON.parse(settled)) as A, [settled]);
}
