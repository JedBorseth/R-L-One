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
import { blank, inOrder } from "./sort-heading";

/**
 * Keeps rows whose value is one of those picked. TanStack's `arrIncludesSome` only takes a cell
 * that is itself an array.
 */
const filterFn_oneOf = constructFilterFn({
  filter: (dataValue: unknown, filterValue: ReadonlyArray<string>) =>
    filterValue.includes(String(dataValue ?? "")),
  autoRemove: (value: unknown) => !Array.isArray(value) || value.length === 0,
});

/** Text anywhere in a row, whatever spaces were pasted round it, and a size however it is typed. */
const filterFn_searchText = constructFilterFn({
  filter: (dataValue: unknown, found: (text: string) => boolean) => found(String(dataValue ?? "")),
  resolveFilterValue: (value: unknown) => sizedFinder(String(value ?? "")),
  autoRemove: (value: unknown) => String(value ?? "").trim() === "",
});

export const sortFn_inOrder = constructSortFn({ sort: inOrder });

/** Nothing comes last, whichever way it is sorted. */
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
 * What every staff list can do in the browser. A longer list is paged on the server, and these only
 * say what to ask it for (`useDataTable({ server })`).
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

/** Call it at module scope. */
export const createDataTableColumns = <TData extends RowData>() =>
  createColumnHelper<DataTableFeatures, TData>();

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
    /** Its name in the column menu and filter buttons; the id when left out. */
    label?: string;
    align?: "left" | "right" | "center";
    /** See `Column.priority` (`components/data-table.tsx`). */
    priority?: FitPriority;
    /** See `Column.manyLines`. */
    manyLines?: boolean;
    cellClassName?: string;
    facet?: { readonly options?: ReadonlyArray<FacetOption> };
  }
}
