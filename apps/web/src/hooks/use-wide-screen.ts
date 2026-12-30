import { useSyncExternalStore } from "react";

/** Tailwind's `2xl`: an office monitor, not a laptop. */
const WIDE = "(min-width: 1536px)";

const onChange = (listener: () => void) => {
  const media = window.matchMedia(WIDE);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/**
 * Whether the window has room for every field of a wide row. A column that holds a field is never
 * left out to fit (`data-table/fit.ts`), so a table with many of them puts the less used ones in
 * the line a row opens to when this is false.
 */
export const useWideScreen = () =>
  useSyncExternalStore(
    onChange,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
