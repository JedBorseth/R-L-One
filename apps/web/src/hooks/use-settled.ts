import { useEffect, useMemo, useState } from "react";

/**
 * Holds a JSON value back until it has stopped changing for `ms`, so typing does not refetch.
 */
export function useSettled<A>(value: A, ms = 300): A {
  const key = JSON.stringify(value);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return useMemo(() => JSON.parse(settled) as A, [settled]);
}
