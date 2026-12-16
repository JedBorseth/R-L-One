import { useSearch } from "@tanstack/react-router";
import type { RowData, TableState } from "@tanstack/react-table";
import { Loader2Icon, RotateCwIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import type { InfiniteList } from "@/lib/paged-list";
import type { DataTableInstance } from "./data-table";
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
  const { hasMore, loadingMore, failedMore, loadMore } = list;
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = foot.current;
    if (!element || !hasMore || loadingMore || failedMore) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, failedMore, loadMore]);
  const loaded = list.rows?.length ?? 0;
  const count = formatInteger(loaded);
  const what = loaded === 1 ? noun.replace(/s$/, "") : noun;
  return (
    <div
      ref={foot}
      className="text-muted-foreground flex min-h-8 flex-wrap items-center justify-between gap-3 text-sm"
    >
      <span className="tabular" data-testid="list-count">
        {hasMore ? `First ${count} ${what}` : `${count} ${what}`}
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
