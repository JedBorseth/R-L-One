import { useSearch } from "@tanstack/react-router";
import type { RowData, TableState } from "@tanstack/react-table";
import { useCallback, useMemo } from "react";
import type { InfiniteList } from "@/lib/paged-list";
import { type DataTableInstance, useRowsAtATime } from "./data-table";
import type { DataTableFeatures } from "./features";
import { counted, ListFoot, shownOf } from "./growing";
import {
  decodeFilters,
  decodeSorting,
  encodeFilters,
  encodeSorting,
  type TableSearch,
} from "./url-state";

interface ServerListQuery {
  /** Trimmed; undefined when empty. */
  readonly search: string | undefined;
  /** By column id. */
  readonly filters: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Undefined for the server's own order. */
  readonly sort: { readonly by: string; readonly desc: boolean } | undefined;
}

/**
 * What a server-paged table (`useDataTable({ server, urlState: true })`) asks for, read from the
 * URL, which has the search once typing pauses. Pass the table's own `initialState`: the URL leaves
 * it out.
 */
export function useServerListQuery(
  initialState: Pick<Partial<TableState<DataTableFeatures>>, "columnFilters" | "sorting"> = {},
): ServerListQuery {
  const search = useSearch({ strict: false }) as TableSearch;
  const q = search.q?.trim() ?? "";
  const f = search.f ?? encodeFilters(initialState.columnFilters ?? []);
  const sort = search.sort ?? encodeSorting(initialState.sorting ?? []);
  return useMemo(() => {
    const filters: Record<string, ReadonlyArray<string>> = {};
    for (const filter of decodeFilters(f)) {
      filters[filter.id] = (filter.value as ReadonlyArray<unknown>).map(String);
    }
    const sorted = decodeSorting(sort)[0];
    return {
      search: q === "" ? undefined : q,
      filters,
      sort: sorted ? { by: sorted.id, desc: sorted.desc } : undefined,
    };
  }, [q, f, sort]);
}

/**
 * How much of a server-paged list is loaded. More comes near the bottom of the screen, or with Load
 * more.
 */
export function DataTableLoadMore({
  list,
  noun,
  auto = true,
}: {
  readonly list: InfiniteList<unknown, unknown>;
  /** What the rows are, plural ending in "s" ("orders"); one row drops the "s". */
  readonly noun: string;
  /** False where the page goes on under it: more rows only with Load more. */
  readonly auto?: boolean;
}) {
  const loaded = list.rows?.length ?? 0;
  const text = counted(loaded, noun);
  return <ListFoot {...list} count={list.hasMore ? `First ${text}` : text} auto={auto} />;
}

/**
 * The foot of a list held in the browser, which shows more as the user scrolls: `step` at a time,
 * or the user's own "Rows to load at a time".
 */
export function DataTableScrollRows<TData extends RowData>({
  table,
  noun,
  step: ownStep,
}: {
  readonly table: DataTableInstance<TData>;
  /** What the rows are, plural ending in "s" ("quotes"); one row drops the "s". */
  readonly noun: string;
  readonly step?: number;
}) {
  const preferred = useRowsAtATime();
  const step = ownStep ?? preferred;
  const shown = table.state.pagination.pageSize;
  const total = table.getFilteredRowModel().rows.length;
  const loadMore = useCallback(() => table.setPageSize(shown + step), [table, shown, step]);
  return (
    <ListFoot count={shownOf(shown, total, noun)} hasMore={shown < total} loadMore={loadMore} />
  );
}
