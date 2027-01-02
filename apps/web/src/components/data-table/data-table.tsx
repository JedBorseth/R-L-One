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
import { PlusCircleIcon, SearchIcon, Settings2Icon, XIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { InfiniteList } from "@/lib/paged-list";
import { preloadable } from "@/lib/preloadable";
import { myPreferencesAtom } from "@/rpc/access";

export { DataTableSkeleton } from "@/components/data-table/data-table-skeleton";
export { LeftOut } from "./parts";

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
import { cellClass, headClass, LeftOut, tableClass } from "./parts";
import { clickableRowClass, clickableRowProps, followLinkIn } from "./row-click";
import { ariaSort, sortIcon } from "./sort-heading";
import {
  decodeFilters,
  decodeSorting,
  encodeFilters,
  encodeSorting,
  type TableSearch,
} from "./url-state";

// cmdk loads when a faceted filter is pointed at or opened, not with every table.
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

interface TextSearch {
  readonly asTyped: (text: string) => boolean;
  readonly anyOrder: (text: string) => boolean;
}

const DEFAULT_ROWS = 50;

/**
 * Rows a list held in the browser shows at first, and adds near its end: the user's own setting.
 */
export const useRowsAtATime = (): number =>
  AsyncResult.getOrElse(useAtomValue(myPreferencesAtom), () => undefined)?.listPageSize ??
  DEFAULT_ROWS;

/** How many rows each list last showed, so Back returns to one as long, scrolled where it was. */
const rowsShown = new Map<string, number>();

const columnId = (column: object): string => {
  const def = column as { readonly id?: string; readonly accessorKey?: string };
  return def.id ?? def.accessorKey ?? "";
};

/**
 * A table over rows already loaded, with module-scope `columns` and a stable `data`. It shows its
 * first rows, and `DataTableScrollRows` under it more. With `urlState` the search, filters and sort
 * live in the URL (`url-state.ts`), so Back brings them back: one such table a page.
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
  /** All a row can be found by, its words in any order; without it, as typed in one column. */
  readonly searchText?: (row: TData) => string;
  /**
   * The server searches, filters and sorts the list (`useInfiniteList`); the table only says what
   * to ask for (`useServerListQuery`). `sorts` names the columns it can sort by: the others are
   * sorted here, once `list` has loaded every row.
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
    // Read once by the table; later changes are deliberately ignored.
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
  // Another search, filter or sort starts from the first rows, as does a preference that arrives
  // late.
  const listed = stateKey(tableSearchOf(table, defaults));
  const started = useRef(`${listed} ${firstRows}`);
  useEffect(() => {
    const start = `${listed} ${firstRows}`;
    if (start === started.current) return;
    started.current = start;
    table.setPageSize(firstRows);
  }, [listed, firstRows]);
  const shown = table.state.pagination.pageSize;
  useEffect(() => {
    if (urlState) rowsShown.set(`${pathname} ${listed}`, shown);
  }, [urlState, listed, shown]);
  return table;
}

const fromSearch = (
  search: TableSearch,
  initialState: Partial<TableState<DataTableFeatures>> | undefined,
): Partial<TableState<DataTableFeatures>> => ({
  globalFilter: search.q ?? "",
  columnFilters:
    search.f !== undefined ? decodeFilters(search.f) : (initialState?.columnFilters ?? []),
  sorting: search.sort !== undefined ? decodeSorting(search.sort) : (initialState?.sorting ?? []),
});

type Defaults = Readonly<Record<"f" | "sort", string>>;

/** A state as the URL holds it: less what the list starts with. */
const lessDefaults = ({ q, f, sort }: TableSearch, defaults: Defaults): TableSearch => ({
  ...(q ? { q } : {}),
  ...(f !== undefined && f !== defaults.f ? { f } : {}),
  ...(sort !== undefined && sort !== defaults.sort ? { sort } : {}),
});

const tableSearchOf = <TData extends RowData>(
  { state }: DataTableInstance<TData>,
  defaults: Defaults,
): TableSearch =>
  lessDefaults(
    {
      q: state.globalFilter as string | undefined,
      f: encodeFilters(state.columnFilters),
      sort: encodeSorting(state.sorting),
    },
    defaults,
  );

/**
 * A URL write still waiting for the typing to stop. Leaving the search box writes it at once, so
 * clicking a row straight after typing keeps the search for Back. Kept under the table's store:
 * `useTable` hands out a new table each render.
 */
const pendingWrites = new WeakMap<object, () => void>();

/** The server-paged lists that have every row on screen: their tables draw them as they scroll. */
const wholeLists = new WeakMap<object, boolean>();

const stateKey = (s: TableSearch) => JSON.stringify([s.q, s.f, s.sort]);

function useUrlSync<TData extends RowData>(
  table: DataTableInstance<TData>,
  enabled: boolean,
  search: TableSearch,
  defaults: Defaults,
) {
  const navigate = useNavigate();
  const current = tableSearchOf(table, defaults);
  const fromUrl = lessDefaults(search, defaults);
  const tableKey = stateKey(current);
  const urlKey = stateKey(fromUrl);
  const synced = useRef(urlKey);

  // The URL changed under the table (a link to the bare list, Back within the page): follow it.
  useEffect(() => {
    if (!enabled || urlKey === synced.current) return;
    synced.current = urlKey;
    if (urlKey === tableKey) return;
    table.setGlobalFilter(fromUrl.q ?? "");
    table.setColumnFilters(decodeFilters(fromUrl.f ?? defaults.f));
    table.setSorting(decodeSorting(fromUrl.sort ?? defaults.sort));
  }, [enabled, urlKey]);

  // The user changed the table: write the URL, replacing the entry, so Back still leaves the list.
  useEffect(() => {
    if (!enabled || tableKey === synced.current) return;
    // Only the search text changed: the user is typing.
    const [wasQ, ...was] = JSON.parse(synced.current) as Array<unknown>;
    const [isQ, ...is] = JSON.parse(tableKey) as Array<unknown>;
    const typing = wasQ !== isQ && JSON.stringify(was) === JSON.stringify(is);
    // Once the user has left this page, the write is dropped.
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
  }, [enabled, tableKey]);
}

const alignClass = (align: "left" | "right" | "center" | undefined) =>
  align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left";

/** A line under a row: its key, and its cells by column id. */
export interface SubRow {
  readonly key: string | number;
  readonly cells: Readonly<Record<string, ReactNode>>;
}

const followRowLink = followLinkIn("a[data-row-link]");

export function DataTable<TData extends RowData>({
  table,
  getRowLink,
  linkColumn,
  onRowClick,
  canClickRow,
  rowProps,
  emptyState,
  compactEmpty,
  dense,
  subRows,
}: {
  readonly table: DataTableInstance<TData>;
  /**
   * Where a row goes: its first data column is a real link, and a click elsewhere follows it.
   * Prefer it to `onRowClick` whenever what opens has an address.
   */
  readonly getRowLink?: (row: TData) => LinkProps;
  /** The column that carries the link, when the first one does not name the row. */
  readonly linkColumn?: string;
  /** For rows that open something not in the URL; Enter and Space open it too. */
  readonly onRowClick?: ((row: Row<DataTableFeatures, TData>) => void) | undefined;
  /** Which rows `onRowClick` opens, when not every one does. */
  readonly canClickRow?: ((row: TData) => boolean) | undefined;
  readonly rowProps?: ((row: TData) => { readonly className?: string }) | undefined;
  readonly emptyState?: ReactNode;
  /** The empty state on one short line, for a table among others. */
  readonly compactEmpty?: boolean;
  readonly dense?: boolean;
  /**
   * Lines under a row, in the same columns. A row with any is marked open; none for a closed one.
   */
  readonly subRows?: (row: TData) => ReadonlyArray<SubRow>;
}) {
  const rows = table.getRowModel().rows;
  const fit = useFitColumns(table);
  const shownColumns = table.getVisibleLeafColumns();
  const visibleColumns = shownColumns.filter((c) => !fit.hidden.has(c.id));
  // Display columns (a tick box, row actions) hold no value to link from.
  const linkColumnId = getRowLink
    ? (
        visibleColumns.find((c) => (linkColumn ? c.id === linkColumn : c.accessorFn)) ??
        visibleColumns[0]
      )?.id
    : undefined;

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

  const looks = new Map(
    shownColumns.map(({ id, columnDef: { meta } }) => [
      id,
      cn(
        cellClass,
        dense ? "h-(--row-h-dense)" : "h-(--row-h)",
        alignClass(meta?.align),
        meta?.align === "right" && "tabular",
        meta?.manyLines && "py-1 whitespace-normal",
        meta?.cellClassName,
      ),
    ]),
  );

  return (
    <TableFrame
      frameRef={frame}
      scrollerRef={scroller}
      footer={
        <>
          {inParts && growing.foot}
          {!fit.hasMenu && (
            <LeftOut
              columns={leftOut.map((c) => c.columnDef.meta?.label ?? c.id)}
              onShow={fit.keepAll}
            />
          )}
        </>
      }
    >
      <table className={tableClass}>
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <th
                  key={header.id}
                  data-col={header.column.id}
                  colSpan={header.colSpan}
                  aria-sort={
                    header.column.getCanSort() ? ariaSort(header.column.getIsSorted()) : undefined
                  }
                  className={cn(headClass, alignClass(header.column.columnDef.meta?.align))}
                >
                  {typeof header.column.columnDef.header === "string" ? (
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
                colSpan={shownColumns.length}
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
                  {row.getVisibleCells().map((cell) => (
                    <td
                      key={cell.id}
                      data-col={cell.column.id}
                      data-many-lines={cell.column.columnDef.meta?.manyLines ? "" : undefined}
                      className={looks.get(cell.column.id)}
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
              // Always in the fragment, so opening and closing keeps the row and its focus.
              return (
                <Fragment key={row.id}>
                  {main}
                  {lines.map((line) => (
                    <tr key={line.key} data-sub-row="" className="bg-brand-soft/30">
                      {shownColumns.map((column) => (
                        <td
                          key={column.id}
                          // Left out to fit with its column (`fit.ts`).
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

export function DataTableColumnHeader<TData extends RowData, TValue>({
  column,
  title,
}: {
  readonly column: Column<DataTableFeatures, TData, TValue>;
  readonly title: string;
}) {
  if (!column.getCanSort()) return <span>{title}</span>;
  const sorted = column.getIsSorted();
  const Icon = sortIcon(sorted);
  return (
    <button
      type="button"
      onClick={column.getToggleSortingHandler()}
      className={cn(
        "hover:text-foreground -mx-1.5 inline-flex h-7 compact:h-6 items-center gap-1 rounded px-1.5 transition-colors",
        sorted && "text-foreground",
        column.columnDef.meta?.align === "right" && "flex-row-reverse",
      )}
    >
      {title}
      <Icon className={sorted ? "size-3.5" : "size-3.5 opacity-40"} />
    </button>
  );
}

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
  // Where the server filters, only fixed options: the rows loaded don't hold every value.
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

const Mark = ({ children }: { readonly children: ReactNode }) => (
  <Badge variant="secondary" className="rounded-sm px-1 font-normal">
    {children}
  </Badge>
);

function DataTableFacetedFilter<TData extends RowData, TValue>({
  column,
  title,
  options,
  counted,
}: {
  readonly column: Column<DataTableFeatures, TData, TValue>;
  readonly title: string;
  readonly options: ReadonlyArray<FacetOption> | undefined;
  /** How many rows hold each option: not for a list the server filters. */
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
                <Mark>{selected.size} selected</Mark>
              ) : (
                choices
                  .filter((o) => selected.has(o.value))
                  .map((o) => <Mark key={o.value}>{o.label}</Mark>)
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
          {leftOut > 0 && <Mark>{leftOut} hidden</Mark>}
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
