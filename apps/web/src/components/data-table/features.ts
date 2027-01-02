import { sizedFinder } from "@rl-one/domain";
import {
  type CellData,
  columnFacetingFeature,
  columnFilteringFeature,
  columnVisibilityFeature,
  constructFilterFn,
  constructSortFn,
  createColumnHelper,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  type RowData,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  type TableFeatures,
  tableFeatures,
} from "@tanstack/react-table";
import type { ComponentType } from "react";
import type { FitPriority } from "./fit";

/**
 * Faceted filter for a column holding one value per row (a status, a customer code):
 * keep rows whose value is one of the selected options. TanStack's `arrIncludesSome`
 * only matches when the cell value is itself an array, so it is not registered here.
 */
export const filterFn_oneOf = constructFilterFn({
  filter: (dataValue: unknown, filterValue: ReadonlyArray<string>) =>
    filterValue.includes(String(dataValue ?? "")),
  autoRemove: (value: unknown) => !Array.isArray(value) || value.length === 0,
});

/**
 * The search box of a list: text anywhere in a row, whatever spaces were pasted around it, and a
 * size however it is typed ("48x96", "48 x 96", "48 1/2 X 96").
 */
export const filterFn_searchText = constructFilterFn({
  filter: (dataValue: unknown, found: (text: string) => boolean) => found(String(dataValue ?? "")),
  resolveFilterValue: (value: unknown) => sizedFinder(String(value ?? "")),
  autoRemove: (value: unknown) => String(value ?? "").trim() === "",
});

const blank = (value: unknown) => value === null || value === undefined || value === "";

const inText = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** How a column sorts unless it says otherwise: figures by size, words by letter and number. */
export const sortFn_inOrder = constructSortFn({
  sort: (a: unknown, b: unknown) => {
    if (blank(a) || blank(b)) return Number(blank(a)) - Number(blank(b));
    if (typeof a === "number" && typeof b === "number") return a - b;
    return inText.compare(String(a), String(b));
  },
});

/** Rows with nothing in the column they are sorted by come last, whichever way it is sorted. */
const blanksLast =
  (sorted: ReturnType<typeof createSortedRowModel>): ReturnType<typeof createSortedRowModel> =>
  (table) => {
    const model = sorted(table);
    let last: { readonly of: unknown; readonly is: ReturnType<typeof model> } | undefined;
    return () => {
      const now = model();
      const by = table.atoms.sorting?.get()?.[0]?.id;
      if (by === undefined) return now;
      if (last?.of === now) return last.is;
      const full = now.rows.filter((row) => !blank(row.getValue(by)));
      const is =
        full.length === now.rows.length
          ? now
          : { ...now, rows: [...full, ...now.rows.filter((row) => blank(row.getValue(by)))] };
      last = { of: now, is };
      return is;
    };
  };

/**
 * The one feature set every staff list uses: client-side sorting, a global search box,
 * faceted column filters, column visibility and pagination. Lists load at most a few
 * hundred rows, so the browser does the processing; a longer list is paged on the server
 * (`useDataTable({ server })`), and these only say what to ask it for.
 */
export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: blanksLast(createSortedRowModel()),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    text: sortFn_text,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
  },
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
    oneOf: filterFn_oneOf,
    searchText: filterFn_searchText,
  },
  columnFacetingFeature,
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  columnVisibilityFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});

export type DataTableFeatures = typeof dataTableFeatures;

/** A column helper bound to the shared feature set. Call it at module scope. */
export const createDataTableColumns = <TData extends RowData>() =>
  createColumnHelper<DataTableFeatures, TData>();

/** One choice in a faceted filter (status, rep, ...). */
export interface FacetOption {
  readonly value: string;
  readonly label: string;
  readonly icon?: ComponentType<{ className?: string }>;
}

declare module "@tanstack/react-table" {
  interface ColumnMeta<
    TFeatures extends TableFeatures,
    TData extends RowData,
    TValue extends CellData,
  > {
    /** Name shown in the column toggle menu and filter buttons. Defaults to the id. */
    label?: string;
    /** Right-align numbers and money. */
    align?: "left" | "right" | "center";
    /**
     * How readily the column is left out when the list is too wide for the screen: 3 first,
     * then 2, then 1, and 0 last of all (`fit.ts`). Staff bring it back from the View menu.
     * Leave it out for a column the screen is no use without.
     */
    priority?: FitPriority;
    /** Its cells may have two lines: see `Column.manyLines` (`components/data-table.tsx`). */
    manyLines?: boolean;
    /** Extra classes for this column's cells. */
    cellClassName?: string;
    /** Offer a faceted filter for this column in the toolbar. */
    facet?: { readonly options?: ReadonlyArray<FacetOption> };
  }
}
