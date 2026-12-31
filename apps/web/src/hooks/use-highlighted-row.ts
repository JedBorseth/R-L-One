import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";

/**
 * Highlights the first row of a cmdk list whose rows are fetched for what is typed
 * (`shouldFilter={false}`), for Enter to take. cmdk does it only for a list that was empty: rows
 * that came for another search were left with none highlighted, and Enter did nothing.
 *
 * `search` is the text `rows` (their values, in order) answer. A row moved to with the arrows
 * stays highlighted while the same search is refreshed. Pass `Command` the state `highlight` sets
 * as its `value` and `onValueChange`.
 */
export function useHighlightedRow(
  highlight: Dispatch<SetStateAction<string>>,
  search: string,
  rows: ReadonlyArray<string>,
  first = rows[0],
) {
  const listing = JSON.stringify([search, rows]);
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    if (first === undefined) return;
    const same = shownFor.current === search;
    shownFor.current = search;
    highlight((prev) => (same && rows.includes(prev) ? prev : first));
  }, [listing, first, highlight]);
}
