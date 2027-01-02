import { isItemNo } from "@rl-one/domain/literals";

/**
 * The items `/specs/print?items=…` prints. On its own, since the route's search parser is in the
 * chunk every page loads first.
 */

/** The most items one PDF holds, as for quotes. */
export const MAX_PRINT_ITEMS = 20;

/** "ABC1000,ABC1001" → the item numbers in it, in order, no repeats. */
export const parseItems = (raw: unknown): ReadonlyArray<string> => {
  const parts = (Array.isArray(raw) ? raw.join(",") : String(raw ?? ""))
    .toUpperCase()
    .split(/[\s,]+/);
  return [...new Set(parts.filter(isItemNo))].slice(0, MAX_PRINT_ITEMS);
};
