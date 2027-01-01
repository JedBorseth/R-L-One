import { useAtomValue } from "@effect/atom-react";
import { sizedFinder, wordsFinder } from "@rl-one/domain";
import {
  Link,
  type LinkProps,
  useNavigate,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  type Column,
  type ColumnDef,
  type ReactTable,
  type Row,
  type RowData,
  type TableState,
  useTable,
} from "@tanstack/react-table";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsUpDownIcon,
  PlusCircleIcon,
  SearchIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { InfiniteList } from "@/lib/paged-list";
import { preloadable } from "@/lib/preloadable";
import { myPreferencesAtom } from "@/rpc/access";

export { DataTableSkeleton } from "@/components/data-table/data-table-skeleton";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  type DataTableFeatures,
  dataTableFeatures,
  type FacetOption,
  sortFn_inOrder,
} from "./features";
import { actedOn, useFitColumns, useFitMenu, useFitToWidth } from "./fit";
import { ListHead, scrollToListStart, TableFrame } from "./frozen";
import { useGrowingRows } from "./growing";
import { clickableRowClass, clickableRowProps, followLinkIn } from "./row-click";
import {
  decodeFilters,
  decodeSorting,
  encodeFilters,
  encodeSorting,
  type TableSearch,
} from "./url-state";

// cmdk loads when a faceted filter is first pointed at or opened, not with every table.
const FacetedFilterMenu = preloadable(
  () => import("./faceted-filter-menu").then((m) => m.default),
  () => (
    <div className="space-y-2 p-2">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-6 w-full" />
    </div>
  ),
);
const preloadFilterMenu = () => {
  void FacetedFilterMenu.preload().catch(() => {
    // Opening the filter tries again.
  });
};

export type DataTableInstance<TData extends RowData> = ReactTable<DataTableFeatures, TData>;

type DataTableColumns<TData extends RowData> = ReadonlyArray<
  // biome-ignore lint/suspicious/noExplicitAny: column value types differ per column.
  ColumnDef<DataTableFeatures, TData, any>
>;

const emptyRows: never[] = [];

/** What the search box holds, ready to look for. */
interface TextSearch {
  readonly asTyped: (text: string) => boolean;
  readonly anyOrder: (text: string) => boolean;
}

/** Rows a list shows at a time when the user has no "Rows to load at a time" preference. */
const DEFAULT_ROWS = 50;

/**
 * How many rows a list held in the browser shows at first, and adds each time the user nears
 * its end: their "Rows to load at a time" (Setup › Users and roles, OrderlineBOX "Max Search
 * Results").
 */
export const useRowsAtATime = (): number =>
  AsyncResult.getOrElse(useAtomValue(myPreferencesAtom), () => undefined)?.listPageSize ??
  DEFAULT_ROWS;

/**
 * How many rows each list last showed, by its address, search, filters and sort: kept while
 * the app is open, so Back returns to as long a list as was left, scrolled where it was.
 */
const rowsShown = new Map<string, number>();

/** A column definition's id, as TanStack Table works it out. */
const columnId = (column: object): string => {
  const def = column as { readonly id?: string; readonly accessorKey?: string };
  return def.id ?? def.accessorKey ?? "";
};

/**
 * A client-side table over already-loaded rows. Pass module-scope `columns` and a stable
 * `data` array (the AtomRpc result is stable between renders). It shows its first rows;
 * `DataTableScrollRows` under it shows more as the user scrolls. `pageSize` sets how many it
 * starts with, for a table that is not a screen's list.
 *
 * With `urlState`, the search box, faceted filters and sort live in the route's search params
 * (see `url-state.ts`; the route declares them with `tableSearch`), so they survive opening a
 * record and pressing Back. Keep it to one such table per page.
 */
export function useDataTable<TData extends RowData>({
  data,
  columns: allColumns,
  pageSize: ownPageSize,
  initialState,
  getRowId,
  urlState = false,
  searchText,
  server,
}: {
  readonly data: ReadonlyArray<TData> | undefined;
  readonly columns: DataTableColumns<TData>;
  readonly pageSize?: number;
  readonly initialState?: Partial<TableState<DataTableFeatures>>;
  readonly getRowId?: (row: TData) => string;
  readonly urlState?: boolean;
  /**
   * All a row can be found by. The search box then also finds a row that has the words typed in
   * any order, wherever in this text each is; without it, they must stand as typed in one column.
   */
  readonly searchText?: (row: TData) => string;
  /**
   * The server searches, filters and sorts the list and sends it a page at a time
   * (`useInfiniteList`): the table shows every row loaded, in the order they came, and its
   * search box, faceted filters and sort only say what to ask for (`useServerListQuery`).
   * `sorts` names the columns the server can sort by. The others are sorted here, once `list` has
   * loaded every row; without it they can't be.
   */
  readonly server?: {
    readonly sorts: ReadonlyArray<string>;
    readonly list?: Pick<InfiniteList<unknown, unknown>, "hasMore" | "loadAll" | "whole">;
  };
}): DataTableInstance<TData> {
  const sortKey = server?.sorts.join(",");
  const everySort = server === undefined || server.list !== undefined;
  const columns = useMemo(
    () =>
      allColumns.map((column) => ({
        sortFn: sortFn_inOrder,
        ...column,
        ...(everySort || server?.sorts.includes(columnId(column)) ? {} : { enableSorting: false }),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allColumns, sortKey, everySort],
  );
  const rows = (data ?? emptyRows) as Array<TData>;
  const atATime = useRowsAtATime();
  const firstRows = ownPageSize ?? atATime;
  const search = useSearch({ strict: false }) as TableSearch;
  // The list's own starting filters and sort: what the URL leaves out.
  const defaults = useMemo(
    () => ({
      f: encodeFilters(initialState?.columnFilters ?? []),
      sort: encodeSorting(initialState?.sorting ?? []),
    }),
    // Initial state is read once by the table; later changes are deliberately ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const shownKey = (state: TableSearch) => `${pathname} ${stateKey(state)}`;
  const initial = useMemo(
    () => ({
      ...initialState,
      ...(urlState ? fromSearch(search, initialState) : {}),
      pagination: {
        pageIndex: 0,
        pageSize: (urlState ? rowsShown.get(shownKey(search)) : undefined) ?? firstRows,
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const byWords = useMemo(() => {
    if (searchText === undefined) return undefined;
    const filter = (row: Row<DataTableFeatures, TData>, id: string, found: TextSearch) =>
      found.asTyped(String(row.getValue(id) ?? "")) || found.anyOrder(searchText(row.original));
    return Object.assign(filter, {
      resolveFilterValue: (value: unknown): TextSearch => ({
        asTyped: sizedFinder(String(value ?? "")),
        anyOrder: wordsFinder(String(value ?? "")),
      }),
      autoRemove: (value: unknown) => String(value ?? "").trim() === "",
    });
  }, [searchText]);
  /** Sorted here, by a heading the server can't sort by: every row has come. */
  const [sortedHere, setSortedHere] = useState(false);
  const table = useTable({
    features: dataTableFeatures,
    columns: columns as Array<ColumnDef<DataTableFeatures, TData, unknown>>,
    data: rows,
    initialState: initial,
    globalFilterFn: byWords ?? "searchText",
    ...(server
      ? { manualFiltering: true, manualSorting: !sortedHere, manualPagination: true }
      : {}),
    ...(getRowId ? { getRowId: (row: TData) => getRowId(row) } : {}),
  });
  const list = server?.list;
  const wantsAll =
    list !== undefined && table.state.sorting.some((sort) => !server?.sorts.includes(sort.id));
  const loadAll = list?.loadAll;
  useEffect(() => {
    if (wantsAll && list?.hasMore) loadAll?.();
    setSortedHere(wantsAll && list?.hasMore === false);
  }, [wantsAll, list?.hasMore, loadAll]);
  if (list) wholeLists.set(table.store, list.whole);
  useUrlSync(table, urlState, search, defaults);
  // Another search, filter or sort starts again from the first rows. So does the preference
  // when it arrives after the table first rendered.
  const listed = stateKey(tableSearchOf(table, defaults));
  const started = useRef(`${listed} ${firstRows}`);
  useEffect(() => {
    const start = `${listed} ${firstRows}`;
    if (start === started.current) return;
    started.current = start;
    table.setPageSize(firstRows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, firstRows]);
  const shown = table.state.pagination.pageSize;
  useEffect(() => {
    if (urlState) rowsShown.set(`${pathname} ${listed}`, shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlState, listed, shown]);
  return table;
}

/** The table state a URL asks for, over the list's own initial state. */
const fromSearch = (
  search: TableSearch,
  initialState: Partial<TableState<DataTableFeatures>> | undefined,
): Partial<TableState<DataTableFeatures>> => ({
  globalFilter: search.q ?? "",
  columnFilters:
    search.f !== undefined ? decodeFilters(search.f) : (initialState?.columnFilters ?? []),
  sorting: search.sort !== undefined ? decodeSorting(search.sort) : (initialState?.sorting ?? []),
});

/** A table's state as the URL would hold it: less what the list starts with. */
const tableSearchOf = <TData extends RowData>(
  table: DataTableInstance<TData>,
  defaults: { readonly f: string; readonly sort: string },
): TableSearch => {
  const q = (table.state.globalFilter as string | undefined) ?? "";
  const f = encodeFilters(table.state.columnFilters);
  const sort = encodeSorting(table.state.sorting);
  return {
    ...(q ? { q } : {}),
    ...(f !== defaults.f ? { f } : {}),
    ...(sort !== defaults.sort ? { sort } : {}),
  };
};

/**
 * A URL write still waiting for the user to stop typing. Leaving the search box writes it at
 * once, so clicking a row straight after typing keeps the search for Back. Kept under the
 * table's store: `useTable` hands out a new table each time the page renders, as it does when
 * rows arrive between the typing and the click.
 */
const pendingWrites = new WeakMap<object, () => void>();

/** The server-paged lists that have every row on screen: their tables draw them as they scroll. */
const wholeLists = new WeakMap<object, boolean>();

/** One string per state, so two can be compared. */
const stateKey = (s: TableSearch) => JSON.stringify([s.q, s.f, s.sort]);

function useUrlSync<TData extends RowData>(
  table: DataTableInstance<TData>,
  enabled: boolean,
  search: TableSearch,
  defaults: { readonly f: string; readonly sort: string },
) {
  const navigate = useNavigate();
  const current = tableSearchOf(table, defaults);
  const fromUrl: TableSearch = {
    ...(search.q ? { q: search.q } : {}),
    ...(search.f !== undefined && search.f !== defaults.f ? { f: search.f } : {}),
    ...(search.sort !== undefined && search.sort !== defaults.sort ? { sort: search.sort } : {}),
  };
  const tableKey = stateKey(current);
  const urlKey = stateKey(fromUrl);
  // What the URL and the table last agreed on.
  const synced = useRef(urlKey);

  // The URL changed under the table (a link to the bare list, Back within the page): follow it.
  useEffect(() => {
    if (!enabled || urlKey === synced.current) return;
    synced.current = urlKey;
    if (urlKey === tableKey) return;
    table.setGlobalFilter(fromUrl.q ?? "");
    table.setColumnFilters(decodeFilters(fromUrl.f ?? defaults.f));
    table.setSorting(decodeSorting(fromUrl.sort ?? defaults.sort));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, urlKey]);

  // The user changed the table: write the URL (replacing the entry, so Back still leaves the
  // list). Typing waits for a pause.
  useEffect(() => {
    if (!enabled || tableKey === synced.current) return;
    // Only the search text changed since the URL was last written: the user is typing.
    const [wasQ, ...was] = JSON.parse(synced.current) as Array<unknown>;
    const [isQ, ...is] = JSON.parse(tableKey) as Array<unknown>;
    const typing = wasQ !== isQ && JSON.stringify(was) === JSON.stringify(is);
    // The page this state belongs to: once the user has left it, the write is dropped.
    const page = window.location.pathname;
    const write = () => {
      clearTimeout(timer);
      pendingWrites.delete(table.store);
      if (window.location.pathname !== page) return;
      synced.current = tableKey;
      void navigate({
        search: ((prev: Record<string, unknown>) => {
          // `page` is from when lists had pages: an old link's is dropped.
          const { q: _q, f: _f, sort: _sort, page: _page, ...rest } = prev;
          return { ...rest, ...current };
        }) as never,
        replace: true,
        resetScroll: false,
      });
    };
    const timer = setTimeout(write, typing ? 300 : 0);
    pendingWrites.set(table.store, write);
    return () => {
      clearTimeout(timer);
      if (pendingWrites.get(table.store) === write) pendingWrites.delete(table.store);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tableKey]);
}

/* -------------------------------------------------------------------------------------------- */
/* Table body                                                                                    */
/* -------------------------------------------------------------------------------------------- */

const alignClass = (align: "left" | "right" | "center" | undefined) =>
  align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left";

const sortState = (sorted: false | "asc" | "desc") =>
  sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none";

/** A line under a row (`DataTable`'s `subRows`): its key and its cells by column id. */
export interface SubRow {
  readonly key: string | number;
  readonly cells: Readonly<Record<string, ReactNode>>;
}

/** A heading row's headings, less the columns left out to fit the screen. */
const visibleHeaders = <H extends { readonly column: { readonly id: string } }>(
  headers: ReadonlyArray<H>,
  hidden: ReadonlySet<string>,
) => headers.filter((header) => !hidden.has(header.column.id));

/** A row's cells, less the columns left out to fit the screen. */
const visibleCells = <TData extends RowData>(
  row: Row<DataTableFeatures, TData>,
  hidden: ReadonlySet<string>,
) => row.getVisibleCells().filter((cell) => !hidden.has(cell.column.id));

/** In compact view every cell is ruled off, like the grids staff used in OrderlineBOX. */
const cellClass =
  "border-b border-border/70 px-(--row-px) whitespace-nowrap first:pl-(--row-px-edge) last:pr-(--row-px-edge) compact:border-r compact:border-foreground/15 compact:first:border-l";

export function DataTable<TData extends RowData>({
  table,
  getRowLink,
  linkColumn,
  onRowClick,
  canClickRow,
  rowProps,
  emptyState,
  compactEmpty,
  className,
  dense,
  subRows,
}: {
  readonly table: DataTableInstance<TData>;
  /**
   * Where a row goes. Its first data column renders as a real link (keyboard, Ctrl-click,
   * middle-click and "open in new tab" all work) and a click anywhere else on the row
   * follows it. Prefer this whenever the row opens a page or a sheet kept in the URL.
   */
  readonly getRowLink?: (row: TData) => LinkProps;
  /** The column that carries the link, when the first one does not name the row. */
  readonly linkColumn?: string;
  /** For rows that open something not in the URL (a side sheet): Enter and Space open it too. */
  readonly onRowClick?: ((row: Row<DataTableFeatures, TData>) => void) | undefined;
  /** Which rows `onRowClick` opens, when not every one does. */
  readonly canClickRow?: ((row: TData) => boolean) | undefined;
  /** Extra props for a row: a highlight, a data attribute. */
  readonly rowProps?: ((row: TData) => { readonly className?: string }) | undefined;
  readonly emptyState?: ReactNode;
  /** Shows the empty state on one short line, for a table among others on a record's page. */
  readonly compactEmpty?: boolean;
  readonly className?: string;
  readonly dense?: boolean;
  /**
   * Lines to show under a row, in the same columns (an open quote's other prices): what each
   * holds by column id. A row with any is marked open; return none for a closed one.
   */
  readonly subRows?: (row: TData) => ReadonlyArray<SubRow>;
}) {
  const rows = table.getRowModel().rows;
  const fit = useFitColumns(table);
  const shownColumns = table.getVisibleLeafColumns();
  const visibleColumns = shownColumns.filter((c) => !fit.hidden.has(c.id));
  const columnCount = visibleColumns.length;
  // Display columns (a checkbox, row actions) hold no value to link from.
  const linkColumnId = getRowLink
    ? (
        visibleColumns.find((c) => (linkColumn ? c.id === linkColumn : c.accessorFn)) ??
        visibleColumns[0]
      )?.id
    : undefined;

  const followRowLink = followLinkIn("a[data-row-link]");

  // Another search, filter or sort lists other rows: show the first of them.
  const frame = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useFitToWidth(
    table,
    scroller,
    shownColumns.map((c) => ({
      id: c.id,
      priority: c.columnDef.meta?.priority,
      numeric: c.columnDef.meta?.align === "right",
      keep:
        !c.accessorFn ||
        c.id === linkColumnId ||
        actedOn(
          c.columnDef.meta?.label ??
            (typeof c.columnDef.header === "string" ? c.columnDef.header : c.id),
        ),
    })),
  );
  const leftOut = shownColumns.filter((c) => fit.hidden.has(c.id));
  const listed = JSON.stringify([
    table.state.globalFilter,
    table.state.columnFilters,
    table.state.sorting,
  ]);
  const listedAt = useRef(listed);
  useEffect(() => {
    if (listed === listedAt.current) return;
    listedAt.current = listed;
    scrollToListStart(frame.current);
  }, [listed]);

  // A list loaded whole to sort it is long: its first rows, then more as it is scrolled.
  const growing = useGrowingRows(rows.length, {
    id: shownColumns.map((c) => c.id).join(),
  });
  const inParts = wholeLists.get(table.store) === true;
  const drawnRows = inParts ? rows.slice(0, growing.drawn) : rows;

  return (
    <TableFrame
      frameRef={frame}
      scrollerRef={scroller}
      className={className}
      footer={
        <>
          {inParts && growing.foot}
          {leftOut.length > 0 && !fit.hasMenu && (
            <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 text-xs">
              <span>
                Left out to fit the screen:{" "}
                {leftOut.map((c) => c.columnDef.meta?.label ?? c.id).join(", ")}
              </span>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => fit.keep(leftOut.map((c) => c.id))}
              >
                Show them
              </Button>
            </p>
          )}
        </>
      }
    >
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm compact:text-[13px]">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {visibleHeaders(group.headers, fit.hidden).map((header) => (
                <th
                  key={header.id}
                  data-col={header.column.id}
                  colSpan={header.colSpan}
                  aria-sort={
                    !header.isPlaceholder && header.column.getCanSort()
                      ? sortState(header.column.getIsSorted())
                      : undefined
                  }
                  className={cn(
                    "text-muted-foreground bg-muted/40 h-(--row-head-h) border-y px-(--row-px) text-xs font-medium whitespace-nowrap first:rounded-l-md first:border-l first:pl-(--row-px-edge) last:rounded-r-md last:border-r last:pr-(--row-px-edge) compact:border-r compact:border-foreground/15 compact:bg-muted compact:text-foreground/75 compact:first:rounded-l-none compact:last:rounded-r-none",
                    alignClass(header.column.columnDef.meta?.align),
                  )}
                >
                  {header.isPlaceholder ? null : typeof header.column.columnDef.header ===
                    "string" ? (
                    <DataTableColumnHeader
                      column={header.column}
                      title={header.column.columnDef.header}
                    />
                  ) : (
                    <table.FlexRender header={header} />
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columnCount}
                className={cn(
                  "text-center",
                  compactEmpty
                    ? "text-muted-foreground h-10 border-b text-sm"
                    : "h-48 compact:h-auto compact:py-2",
                )}
              >
                {compactEmpty
                  ? emptyState
                  : (emptyState ?? <span className="text-muted-foreground">No results.</span>)}
              </td>
            </tr>
          ) : (
            drawnRows.map((row) => {
              const link = getRowLink?.(row.original);
              const opens =
                onRowClick !== undefined && (canClickRow?.(row.original) ?? true)
                  ? onRowClick
                  : undefined;
              const clickable = link !== undefined || opens !== undefined;
              const { className: rowClass, ...extra } = rowProps?.(row.original) ?? {};
              const lines = subRows?.(row.original) ?? [];
              const main = (
                <tr
                  key={row.id}
                  {...extra}
                  data-open={lines.length > 0 ? "" : undefined}
                  {...(link
                    ? { onClick: followRowLink, onAuxClick: followRowLink }
                    : opens
                      ? clickableRowProps(() => opens(row))
                      : {})}
                  className={cn(
                    "group/row transition-colors hover:bg-muted/50",
                    lines.length > 0 && "bg-brand-soft font-medium hover:bg-brand-soft",
                    clickable && "cursor-pointer",
                    opens && !link && clickableRowClass,
                    rowClass,
                  )}
                >
                  {visibleCells(row, fit.hidden).map((cell) => (
                    <td
                      key={cell.id}
                      data-col={cell.column.id}
                      className={cn(
                        cellClass,
                        dense ? "h-(--row-h-dense)" : "h-(--row-h)",
                        alignClass(cell.column.columnDef.meta?.align),
                        cell.column.columnDef.meta?.align === "right" && "tabular",
                        cell.column.columnDef.meta?.cellClassName,
                      )}
                    >
                      {link && cell.column.id === linkColumnId ? (
                        <Link
                          {...link}
                          data-row-link=""
                          className="focus-visible:ring-ring/50 inline-flex max-w-full items-center rounded-sm outline-none focus-visible:ring-[3px]"
                        >
                          <table.FlexRender cell={cell} />
                        </Link>
                      ) : (
                        <table.FlexRender cell={cell} />
                      )}
                    </td>
                  ))}
                </tr>
              );
              // Always in the fragment, so opening and closing keeps the row, and the focus in it.
              return (
                <Fragment key={row.id}>
                  {main}
                  {lines.map((line) => (
                    <tr key={line.key} data-sub-row="" className="bg-brand-soft/30">
                      {visibleColumns.map((column) => (
                        <td
                          key={column.id}
                          // Without it, leaving a column out to fit reads as new rows (`fit.ts`).
                          data-col={column.id}
                          className={cn(
                            cellClass,
                            "h-(--row-h-dense)",
                            alignClass(column.columnDef.meta?.align),
                            column.columnDef.meta?.align === "right" && "tabular",
                          )}
                        >
                          {line.cells[column.id]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
    </TableFrame>
  );
}

/** Placeholder rows while a list loads. */
/* -------------------------------------------------------------------------------------------- */
/* Column header with sorting                                                                   */
/* -------------------------------------------------------------------------------------------- */

export function DataTableColumnHeader<TData extends RowData, TValue>({
  column,
  title,
  className,
}: {
  readonly column: Column<DataTableFeatures, TData, TValue>;
  readonly title: string;
  readonly className?: string;
}) {
  if (!column.getCanSort()) {
    return <span className={className}>{title}</span>;
  }
  const sorted = column.getIsSorted();
  const right = column.columnDef.meta?.align === "right";
  return (
    <button
      type="button"
      onClick={column.getToggleSortingHandler()}
      className={cn(
        "hover:text-foreground -mx-1.5 inline-flex h-7 compact:h-6 items-center gap-1 rounded px-1.5 transition-colors",
        sorted && "text-foreground",
        right && "flex-row-reverse",
        className,
      )}
    >
      {title}
      {sorted === "asc" ? (
        <ArrowUpIcon className="size-3.5" />
      ) : sorted === "desc" ? (
        <ArrowDownIcon className="size-3.5" />
      ) : (
        <ChevronsUpDownIcon className="size-3.5 opacity-40" />
      )}
    </button>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Toolbar: search, faceted filters, view options                                                */
/* -------------------------------------------------------------------------------------------- */

export function DataTableToolbar<TData extends RowData>({
  table,
  searchPlaceholder = "Search…",
  children,
}: {
  readonly table: DataTableInstance<TData>;
  readonly searchPlaceholder?: string;
  readonly children?: ReactNode;
}) {
  const globalFilter = (table.state.globalFilter as string | undefined) ?? "";
  const server = table.options.manualFiltering === true;
  // A list the server filters offers only facets with fixed options: the rest would list
  // only the values of the rows loaded so far.
  const facetColumns = table
    .getAllLeafColumns()
    .filter((c) => c.columnDef.meta?.facet && (!server || c.columnDef.meta.facet.options));
  const filtered = table.state.columnFilters.length > 0 || globalFilter !== "";

  return (
    <ListHead className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-64">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          value={globalFilter}
          onChange={(e) => table.setGlobalFilter(e.target.value)}
          onBlur={() => pendingWrites.get(table.store)?.()}
          placeholder={searchPlaceholder}
          aria-label="Search"
          className="h-8 pl-8"
        />
      </div>
      {/* One row on a phone (it scrolls sideways); loose in the toolbar's row when wider. */}
      <div data-filter-row="" className="flex w-full min-w-0 items-center gap-2 sm:contents">
        {facetColumns.map((column) => (
          <DataTableFacetedFilter
            key={column.id}
            column={column}
            title={column.columnDef.meta?.label ?? column.id}
            options={column.columnDef.meta?.facet?.options}
            counted={!server}
          />
        ))}
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2"
            onClick={() => {
              table.resetColumnFilters();
              table.setGlobalFilter("");
            }}
          >
            Reset
            <XIcon />
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {children}
          <DataTableViewOptions table={table} />
        </div>
      </div>
    </ListHead>
  );
}

function DataTableFacetedFilter<TData extends RowData, TValue>({
  column,
  title,
  options,
  counted,
}: {
  readonly column: Column<DataTableFeatures, TData, TValue>;
  readonly title: string;
  readonly options: ReadonlyArray<FacetOption> | undefined;
  /** Show how many rows hold each option (not for a list the server filters). */
  readonly counted: boolean;
}) {
  const facets = column.getFacetedUniqueValues();
  const selected = new Set((column.getFilterValue() as Array<string> | undefined) ?? []);
  const choices: ReadonlyArray<FacetOption> =
    options ??
    Array.from(facets.keys())
      .filter((v): v is string => typeof v === "string" && v !== "")
      .sort()
      .map((v) => ({ value: v, label: v }));

  const toggle = (value: string) => {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    column.setFilterValue(next.size ? Array.from(next) : undefined);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          onPointerEnter={preloadFilterMenu}
          onFocus={preloadFilterMenu}
          className="h-8 border-dashed"
          aria-label={
            selected.size > 0
              ? `Filter by ${title} (${selected.size} selected)`
              : `Filter by ${title}`
          }
        >
          <PlusCircleIcon />
          {title}
          {selected.size > 0 && (
            <>
              <Separator orientation="vertical" className="mx-0.5 h-4" />
              {selected.size > 2 ? (
                <Badge variant="secondary" className="rounded-sm px-1 font-normal">
                  {selected.size} selected
                </Badge>
              ) : (
                choices
                  .filter((o) => selected.has(o.value))
                  .map((o) => (
                    <Badge
                      key={o.value}
                      variant="secondary"
                      className="rounded-sm px-1 font-normal"
                    >
                      {o.label}
                    </Badge>
                  ))
              )}
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <FacetedFilterMenu
          title={title}
          choices={choices}
          selected={selected}
          counts={counted ? facets : undefined}
          onToggle={toggle}
          onClear={() => column.setFilterValue(undefined)}
        />
      </PopoverContent>
    </Popover>
  );
}

function DataTableViewOptions<TData extends RowData>({
  table,
}: {
  readonly table: DataTableInstance<TData>;
}) {
  const columns = table.getAllLeafColumns().filter((c) => c.getCanHide());
  useFitMenu(table);
  const fit = useFitColumns(table);
  const leftOut = columns.filter((c) => c.getIsVisible() && fit.hidden.has(c.id)).length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <Settings2Icon />
          View
          {leftOut > 0 && (
            <Badge variant="secondary" className="rounded-sm px-1 font-normal">
              {leftOut} hidden
            </Badge>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        {leftOut > 0 && (
          <p className="text-muted-foreground px-2 pb-1.5 text-xs">
            Left out to fit the screen: tick one to show it.
          </p>
        )}
        <DropdownMenuSeparator />
        {columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            checked={column.getIsVisible() && !fit.hidden.has(column.id)}
            onCheckedChange={(value) => {
              if (value && fit.hidden.has(column.id)) return fit.keep([column.id]);
              if (!value) fit.release(column.id);
              column.toggleVisibility(!!value);
            }}
            onSelect={(e) => e.preventDefault()}
          >
            {column.columnDef.meta?.label ?? column.id}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
