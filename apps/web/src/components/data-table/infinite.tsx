import { useSearch } from "@tanstack/react-router";
import type { RowData, TableState } from "@tanstack/react-table";
import { Loader2Icon, RotateCwIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import type { InfiniteList } from "@/lib/paged-list";
import { type DataTableInstance, useRowsAtATime } from "./data-table";
import type { DataTableFeatures } from "./features";
import {
  decodeFilters,
  decodeSorting,
  encodeFilters,
  encodeSorting,
  type TableSearch,
} from "./url-state";

/** What a server-paged list's search box, faceted filters and sort ask the server for. */
export interface ServerListQuery {
  /** The search box, trimmed, once the user stops typing; undefined when empty. */
  readonly search: string | undefined;
  /** The faceted filters by column id: the values picked. */
  readonly filters: Readonly<Record<string, ReadonlyArray<string>>>;
  /** The column sorted by, if any; the server's own order otherwise. */
  readonly sort: { readonly by: string; readonly desc: boolean } | undefined;
}

/**
 * The query a server-paged table (`useDataTable({ server, urlState: true })`) stands for, read
 * from the URL it keeps its state in: turn it into the paged RPC's payload. The table writes
 * the search box to the URL once typing pauses, so each key press is not a request. Pass the
 * table's own `initialState` filters and sort: the URL leaves them out.
 */
export function useServerListQuery(
  initialState: Pick<Partial<TableState<DataTableFeatures>>, "columnFilters" | "sorting"> = {},
): ServerListQuery {
  const search = useSearch({ strict: false }) as TableSearch;
  const q = search.q?.trim() ?? "";
  const f = search.f ?? encodeFilters(initialState.columnFilters ?? []);
  const sort = search.sort ?? encodeSorting(initialState.sorting ?? []);
  return useQueryOf(q, f, sort);
}

/**
 * `useServerListQuery` for a server-paged table that keeps its state in the page rather than
 * the URL (one of several tables on a page). Call it before `useDataTable`, then hand it the
 * table: `const { query, bind } = useTableStateQuery(); …; bind(table)`. The search waits for
 * a pause in typing.
 */
export function useTableStateQuery<TData extends RowData>(
  initialState: Pick<Partial<TableState<DataTableFeatures>>, "columnFilters" | "sorting"> = {},
): { readonly query: ServerListQuery; readonly bind: (table: DataTableInstance<TData>) => void } {
  const table = useRef<DataTableInstance<TData> | undefined>(undefined);
  const state = table.current?.state;
  const typed = ((state?.globalFilter as string | undefined) ?? "").trim();
  const [search, setSearch] = useState(typed);
  useEffect(() => {
    if (typed === search) return;
    const timer = setTimeout(() => setSearch(typed), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, search]);
  const f = encodeFilters(state?.columnFilters ?? initialState.columnFilters ?? []);
  const sort = encodeSorting(state?.sorting ?? initialState.sorting ?? []);
  const query = useQueryOf(search, f, sort);
  const bind = useCallback((instance: DataTableInstance<TData>) => {
    table.current = instance;
  }, []);
  return { query, bind };
}

/** How long typing must pause before a search goes to the server. */
const SEARCH_PAUSE_MS = 300;

const useQueryOf = (q: string, f: string, sort: string): ServerListQuery =>
  useMemo(() => {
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

/**
 * The foot of a server-paged list: how many rows are loaded and whether there are more. The
 * next page loads when this comes near the bottom of the screen, or with Load more.
 */
export function DataTableLoadMore({
  list,
  noun,
}: {
  readonly list: InfiniteList<unknown, unknown>;
  /** What the rows are, plural ending in "s" ("orders"); one row drops the "s". */
  readonly noun: string;
}) {
  const loaded = list.rows?.length ?? 0;
  const text = counted(loaded, noun);
  return <ListFoot {...list} count={list.hasMore ? `First ${text}` : text} />;
}

/** "1 order", "1,204 orders". */
const counted = (count: number, noun: string) =>
  `${formatInteger(count)} ${count === 1 ? noun.replace(/s$/, "") : noun}`;

/**
 * The foot of a list held in the browser: the table shows its first rows, and more as the
 * user scrolls (the table's page size is how many), until it shows every one that matches.
 * How many at a time is the user's "Rows to load at a time" (Setup › Users and roles) unless
 * the list has a `step`.
 */
export function DataTableScrollRows<TData extends RowData>({
  table,
  noun,
  step: ownStep,
  auto = true,
  limit,
}: {
  readonly table: DataTableInstance<TData>;
  /** What the rows are, plural ending in "s" ("quotes"); one row drops the "s". */
  readonly noun: string;
  readonly step?: number;
  /** False where the page goes on under the table: more rows only with Load more. */
  readonly auto?: boolean;
  /** The most rows the server sends, when it stops somewhere: a full list says so. */
  readonly limit?: number;
}) {
  const preferred = useRowsAtATime();
  const step = ownStep ?? preferred;
  const shown = table.state.pagination.pageSize;
  const total = table.getFilteredRowModel().rows.length;
  const loadMore = useCallback(() => table.setPageSize(shown + step), [table, shown, step]);
  const held = table.getCoreRowModel().rows.length;
  return (
    <>
      <ListFoot
        count={
          shown < total
            ? `First ${formatInteger(shown)} of ${counted(total, noun)}`
            : counted(total, noun)
        }
        hasMore={shown < total}
        loadingMore={false}
        failedMore={false}
        loadMore={loadMore}
        auto={auto}
      />
      {limit !== undefined && held >= limit && (
        <p className="text-muted-foreground text-xs">
          Only the newest {counted(limit, noun)} are listed here, and only they are searched.
        </p>
      )}
    </>
  );
}

/** What the foot of a list shows, however its rows come. */
function ListFoot({
  count,
  hasMore,
  loadingMore,
  failedMore,
  loadMore,
  auto = true,
}: Pick<InfiniteList<unknown, unknown>, "hasMore" | "loadingMore" | "failedMore" | "loadMore"> & {
  readonly count: string;
  readonly auto?: boolean;
}) {
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = foot.current;
    if (!auto || !element || !hasMore || loadingMore || failedMore) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [auto, hasMore, loadingMore, failedMore, loadMore]);
  return (
    <div
      ref={foot}
      className="text-muted-foreground flex min-h-8 flex-wrap items-center justify-between gap-3 text-sm"
    >
      <span className="tabular" data-testid="list-count">
        {count}
      </span>
      {failedMore ? (
        <Button variant="outline" size="sm" className="h-8" onClick={loadMore}>
          <RotateCwIcon />
          Couldn't load more. Try again
        </Button>
      ) : loadingMore ? (
        <span className="inline-flex items-center gap-2" role="status">
          <Loader2Icon className="size-4 animate-spin" />
          Loading more…
        </span>
      ) : hasMore ? (
        <Button variant="outline" size="sm" className="h-8" onClick={loadMore}>
          Load more
        </Button>
      ) : null}
    </div>
  );
}
