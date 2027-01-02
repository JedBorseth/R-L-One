import type { ColumnFiltersState, SortingState } from "@tanstack/react-table";

/**
 * A list's search box (`q`), faceted filters (`f=credit:on_stop,open;rep:zz`) and sort
 * (`sort=-createdAt`) in the address, so they survive Back, a reload or a pasted link. What the
 * list starts with is left out; an empty `f` or `sort` means the user cleared it.
 */
export interface TableSearch {
  readonly q?: string | undefined;
  readonly f?: string | undefined;
  readonly sort?: string | undefined;
}

/** A route's `validateSearch`, or spread into its own. */
export const tableSearch = (search: Record<string, unknown>): TableSearch => {
  // The router turns `?q=1042` into a number.
  const text = (value: unknown) =>
    typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
  const q = text(search.q);
  const f = text(search.f);
  const sort = text(search.sort);
  // Undefined, not left out: the router would pass it on as typed.
  return {
    ...(q || "q" in search ? { q: q || undefined } : {}),
    ...(f !== undefined || "f" in search ? { f } : {}),
    ...(sort !== undefined || "sort" in search ? { sort } : {}),
  };
};

export const keepTableFilters = ({ q, f, sort }: TableSearch): TableSearch => ({
  ...(q ? { q } : {}),
  ...(f !== undefined ? { f } : {}),
  ...(sort !== undefined ? { sort } : {}),
});

// Separators stay readable; a value that holds one is escaped.
const escapePart = (s: string) => s.replace(/[%,;:]/g, (c) => encodeURIComponent(c));
const unescapePart = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Filters of any other shape than `oneOf` are not kept. */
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
