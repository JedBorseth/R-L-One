import {
  type Column,
  type ColumnDef,
  type ReactTable,
  type Row,
  type RowData,
  type TableState,
  useTable,
} from "@tanstack/react-table";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ChevronsUpDownIcon,
  PlusCircleIcon,
  SearchIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { type DataTableFeatures, dataTableFeatures, type FacetOption } from "./features";

export type DataTableInstance<TData extends RowData> = ReactTable<DataTableFeatures, TData>;

type DataTableColumns<TData extends RowData> = ReadonlyArray<
  // biome-ignore lint/suspicious/noExplicitAny: column value types differ per column.
  ColumnDef<DataTableFeatures, TData, any>
>;

const emptyRows: never[] = [];

/**
 * A client-side table over already-loaded rows. Pass module-scope `columns` and a stable
 * `data` array (the AtomRpc result is stable between renders).
 */
export function useDataTable<TData extends RowData>({
  data,
  columns,
  pageSize = 25,
  initialState,
  getRowId,
}: {
  readonly data: ReadonlyArray<TData> | undefined;
  readonly columns: DataTableColumns<TData>;
  readonly pageSize?: number;
  readonly initialState?: Partial<TableState<DataTableFeatures>>;
  readonly getRowId?: (row: TData) => string;
}): DataTableInstance<TData> {
  const rows = (data ?? emptyRows) as Array<TData>;
  const initial = useMemo(
    () => ({ pagination: { pageIndex: 0, pageSize }, ...initialState }),
    // Initial state is read once by the table; later changes are deliberately ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return useTable({
    features: dataTableFeatures,
    columns: columns as Array<ColumnDef<DataTableFeatures, TData, unknown>>,
    data: rows,
    initialState: initial,
    globalFilterFn: "includesString",
    ...(getRowId ? { getRowId: (row: TData) => getRowId(row) } : {}),
  });
}

/* -------------------------------------------------------------------------------------------- */
/* Table body                                                                                    */
/* -------------------------------------------------------------------------------------------- */

const alignClass = (align: "left" | "right" | "center" | undefined) =>
  align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left";

export function DataTable<TData extends RowData>({
  table,
  onRowClick,
  emptyState,
  className,
  dense,
}: {
  readonly table: DataTableInstance<TData>;
  readonly onRowClick?: (row: Row<DataTableFeatures, TData>) => void;
  readonly emptyState?: ReactNode;
  readonly className?: string;
  readonly dense?: boolean;
}) {
  const rows = table.getRowModel().rows;
  const columnCount = table.getVisibleLeafColumns().length;

  return (
    <div className={cn("relative w-full overflow-x-auto", className)}>
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <th
                  key={header.id}
                  colSpan={header.colSpan}
                  className={cn(
                    "text-muted-foreground bg-muted/40 h-9 border-y px-3 text-xs font-medium whitespace-nowrap first:rounded-l-md first:border-l first:pl-4 last:rounded-r-md last:border-r last:pr-4",
                    alignClass(header.column.columnDef.meta?.align),
                  )}
                >
                  {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columnCount} className="h-48 text-center">
                {emptyState ?? <span className="text-muted-foreground">No results.</span>}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  "group/row transition-colors hover:bg-muted/50",
                  onRowClick && "cursor-pointer",
                )}
              >
                {row.getVisibleCells().map((cell) => (
                  <td
                    key={cell.id}
                    className={cn(
                      "border-b border-border/70 px-3 whitespace-nowrap first:pl-4 last:pr-4",
                      dense ? "h-9" : "h-11",
                      alignClass(cell.column.columnDef.meta?.align),
                      cell.column.columnDef.meta?.align === "right" && "tabular",
                      cell.column.columnDef.meta?.cellClassName,
                    )}
                  >
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Placeholder rows while a list loads. */
export function DataTableSkeleton({ rows = 8, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="w-full" role="status" aria-busy="true" aria-label="Loading">
      <div className="bg-muted/40 flex h-9 items-center gap-6 rounded-md border px-4">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex h-11 items-center gap-6 border-b px-4">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton
              key={c}
              className={cn(
                "h-3.5 flex-1",
                c === 0 && "max-w-24",
                (r + c) % 3 === 0 && "opacity-60",
              )}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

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
        "hover:text-foreground -mx-1.5 inline-flex h-7 items-center gap-1 rounded px-1.5 transition-colors",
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
  const facetColumns = table.getAllLeafColumns().filter((c) => c.columnDef.meta?.facet);
  const filtered = table.state.columnFilters.length > 0 || globalFilter !== "";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-64">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          value={globalFilter}
          onChange={(e) => table.setGlobalFilter(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label="Search"
          className="h-8 pl-8"
        />
      </div>
      {facetColumns.map((column) => (
        <DataTableFacetedFilter
          key={column.id}
          column={column}
          title={column.columnDef.meta?.label ?? column.id}
          options={column.columnDef.meta?.facet?.options}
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
  );
}

function DataTableFacetedFilter<TData extends RowData, TValue>({
  column,
  title,
  options,
}: {
  readonly column: Column<DataTableFeatures, TData, TValue>;
  readonly title: string;
  readonly options: ReadonlyArray<FacetOption> | undefined;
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
        <Command>
          <CommandInput placeholder={title} />
          <CommandList>
            <CommandEmpty>No results.</CommandEmpty>
            <CommandGroup>
              {choices.map((option) => {
                const isSelected = selected.has(option.value);
                const Icon = option.icon;
                return (
                  <CommandItem key={option.value} onSelect={() => toggle(option.value)}>
                    <div
                      className={cn(
                        "flex size-4 items-center justify-center rounded-[4px] border",
                        isSelected
                          ? "bg-primary border-primary text-primary-foreground"
                          : "border-input [&_svg]:invisible",
                      )}
                    >
                      <CheckIcon className="text-primary-foreground size-3" />
                    </div>
                    {Icon && <Icon className="text-muted-foreground size-4" />}
                    <span>{option.label}</span>
                    <span className="text-muted-foreground ml-auto font-mono text-xs tabular">
                      {facets.get(option.value) ?? 0}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {selected.size > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    onSelect={() => column.setFilterValue(undefined)}
                    className="justify-center text-center"
                  >
                    Clear filters
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <Settings2Icon />
          View
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            checked={column.getIsVisible()}
            onCheckedChange={(value) => column.toggleVisibility(!!value)}
            onSelect={(e) => e.preventDefault()}
          >
            {column.columnDef.meta?.label ?? column.id}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Pagination                                                                                   */
/* -------------------------------------------------------------------------------------------- */

export function DataTablePagination<TData extends RowData>({
  table,
}: {
  readonly table: DataTableInstance<TData>;
}) {
  const { pageIndex, pageSize } = table.state.pagination;
  const total = table.getFilteredRowModel().rows.length;
  const from = total === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min(total, (pageIndex + 1) * pageSize);

  return (
    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="tabular">
        {from}–{to} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-4">
        <div className="hidden items-center gap-2 sm:flex">
          <span>Rows</span>
          <Select value={String(pageSize)} onValueChange={(v) => table.setPageSize(Number(v))}>
            <SelectTrigger size="sm" className="h-8 w-[4.5rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {[10, 25, 50, 100].map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="hidden size-8 lg:inline-flex"
            onClick={() => table.firstPage()}
            disabled={!table.getCanPreviousPage()}
            aria-label="First page"
          >
            <ChevronsLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            aria-label="Previous page"
          >
            <ChevronLeftIcon />
          </Button>
          <span className="text-foreground min-w-20 text-center text-sm font-medium tabular">
            {pageIndex + 1} / {Math.max(1, table.getPageCount())}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            aria-label="Next page"
          >
            <ChevronRightIcon />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="hidden size-8 lg:inline-flex"
            onClick={() => table.lastPage()}
            disabled={!table.getCanNextPage()}
            aria-label="Last page"
          >
            <ChevronsRightIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
