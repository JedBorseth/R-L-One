import type { ColumnFiltersState, SortingState } from "@tanstack/react-table";

/**
 * A list's search box, faceted filters and sort as route search params, so they
 * survive opening a record and pressing Back, a reload, or a pasted link:
 *
 * - `q`: the search box text.
 * - `f`: faceted filters, `column:value,value;column:value` (`f=credit:on_stop`).
 * - `sort`: column ids, `-` for descending (`sort=-createdAt`).
 *
 * A key the list's defaults already give is left out of the URL; an empty `f` or `sort`
 * means the user cleared a filter or sort the list starts with.
 */
export interface TableSearch {
  readonly q?: string | undefined;
  readonly f?: string | undefined;
  readonly sort?: string | undefined;
}

/**
 * Validate the table keys of a route's search. Use it as `validateSearch: tableSearch`,
 * or spread it into a route's own validator: `({ ...tableSearch(search), ...rest })`.
 */
export const tableSearch = (search: Record<string, unknown>): TableSearch => {
  // The router turns `?q=1042` into a number: a search for an order number is still text.
  const text = (value: unknown) =>
    typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
  const q = text(search.q);
  const f = text(search.f);
  const sort = text(search.sort);
  // A key given but not kept is undefined: left out, the router would pass it on as typed.
  return {
    ...(q || "q" in search ? { q: q || undefined } : {}),
    ...(f !== undefined || "f" in search ? { f } : {}),
    ...(sort !== undefined || "sort" in search ? { sort } : {}),
  };
};

/** The table keys to keep when a list switches tab or range. */
export const keepTableFilters = ({ q, f, sort }: TableSearch): TableSearch => ({
  ...(q ? { q } : {}),
  ...(f !== undefined ? { f } : {}),
  ...(sort !== undefined ? { sort } : {}),
});

// Separators stay readable in the URL; a value that holds one is escaped.
const escapePart = (s: string) => s.replace(/[%,;:]/g, (c) => encodeURIComponent(c));
const unescapePart = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Faceted (`oneOf`) filters as `f`. Filters of any other shape are not kept. */
export const encodeFilters = (filters: ColumnFiltersState): string =>
  filters
    .filter((f) => Array.isArray(f.value) && f.value.length > 0)
    .map(
      (f) =>
        `${escapePart(f.id)}:${(f.value as Array<unknown>).map((v) => escapePart(String(v))).join(",")}`,
    )
    .join(";");

export const decodeFilters = (f: string): ColumnFiltersState =>
  f
    .split(";")
    .map((part) => {
      const at = part.indexOf(":");
      if (at <= 0) return undefined;
      const values = part
        .slice(at + 1)
        .split(",")
        .filter((v) => v !== "")
        .map(unescapePart);
      return values.length ? { id: unescapePart(part.slice(0, at)), value: values } : undefined;
    })
    .filter((x) => x !== undefined);

export const encodeSorting = (sorting: SortingState): string =>
  sorting.map((s) => `${s.desc ? "-" : ""}${s.id}`).join(",");

export const decodeSorting = (sort: string): SortingState =>
  sort
    .split(",")
    .filter((s) => s !== "" && s !== "-")
    .map((s) => (s.startsWith("-") ? { id: s.slice(1), desc: true } : { id: s, desc: false }));
