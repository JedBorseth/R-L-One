import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useContext, useMemo, useRef, useState } from "react";
import { csvColumnsOf, ListRows } from "@/components/data-table/export-context";
import { ExportRowsButton } from "@/components/data-table/export-csv-button";
import { actedOn, useFitColumns, useFitToWidth } from "@/components/data-table/fit";
import { TableFrame } from "@/components/data-table/frozen";
import { MoreRowsToCome, useGrowingRows } from "@/components/data-table/growing";
import {
  clickableRowClass,
  clickableRowProps,
  followLinkIn,
} from "@/components/data-table/row-click";
import { Button } from "@/components/ui/button";
import type { CsvColumn, CsvValue } from "@/lib/csv";
import { firstRows } from "@/lib/first-rows";
import { cn } from "@/lib/utils";

export interface Column<T> {
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Right-align numbers. */
  numeric?: boolean;
  className?: string;
  /**
   * How readily the column is left out when the table is too wide for the screen: 3 first,
   * then 2, then 1, and 0 last of all. A note under the table names what was left out and shows
   * it again. Leave it out for a column the screen is no use without.
   */
  priority?: 0 | 1 | 2 | 3;
  /** Never left out, in a table that sets no priorities, which otherwise leaves out from the right. */
  keep?: boolean;
  /** Long text (a description, a name): wraps onto more lines rather than widen the table. */
  wrap?: boolean;
  /** Only the heading wraps, onto two lines: for a narrow column of figures with a long name. */
  wrapHeading?: boolean;
  /** What the column means, shown when the heading is pointed at. */
  hint?: string;
  /**
   * What the column sorts by: its heading becomes a button that sorts the rows, once the table
   * has every row there is (in `PagedView`, not while the server has more to send). Empty values
   * come last either way. Not used with `groupBy`, whose order is the groups'. An instant is
   * given as it is, so the file of a table with `exportAs` has its date and time.
   */
  sort?: (row: T) => string | number | Date | null | undefined;
  /**
   * For a column the server sorts the whole list by, so it can be sorted while there are more
   * rows to come: how the rows are sorted now, and what its heading does.
   */
  serverSort?: { readonly sorted: "asc" | "desc"; readonly onSort: () => void };
  /**
   * What the column writes to the file of a table with `exportAs`, when that is not what it
   * sorts by: a value, or columns of their own for a cell that shows several facts. A column
   * with no `sort` needs it to be in the file at all.
   */
  csv?: ((row: T) => CsvValue | undefined) | ReadonlyArray<CsvColumn<T>>;
}

/**
 * A name for each column that stays its own when others come and go (a page adds one once its
 * rows have something to put in it): the heading, or for one without words the place from the
 * nearer end. By place alone, a column added before the row's menu would start its cells again
 * and close the menu under the pointer.
 */
export const columnIds = (columns: ReadonlyArray<{ readonly header: ReactNode }>) => {
  const seen = new Map<string, number>();
  return columns.map(({ header }, i) => {
    const fromEnd = columns.length - 1 - i;
    const name =
      typeof header === "string" && header !== ""
        ? header
        : i < fromEnd
          ? `start-${i}`
          : `end-${fromEnd}`;
    const before = seen.get(name) ?? 0;
    seen.set(name, before + 1);
    return before === 0 ? name : `${name} (${before + 1})`;
  });
};

interface Sorting {
  /** The column's name (`columnIds`). */
  readonly column: string;
  readonly desc: boolean;
}

/** An instant as a number, to sort by. */
const sortable = (value: string | number | Date | null | undefined) =>
  value instanceof Date ? value.getTime() : value;

const sortText = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The rows in the order of `by`, those with nothing in the column last. */
const sortRows = <T,>(
  rows: ReadonlyArray<T>,
  by: NonNullable<Column<T>["sort"]>,
  desc: boolean,
): ReadonlyArray<T> => {
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  return rows
    .map((row) => ({ row, value: sortable(by(row)) }))
    .sort((a, b) => {
      if (blank(a.value) || blank(b.value)) return Number(blank(a.value)) - Number(blank(b.value));
      const order =
        typeof a.value === "number" && typeof b.value === "number"
          ? a.value - b.value
          : sortText.compare(String(a.value), String(b.value));
      return desc ? -order : order;
    })
    .map(({ row }) => row);
};

/** A heading that sorts: up, then down, then back to the order the rows came in. */
function SortHeading({
  children,
  sorted,
  right,
  onSort,
}: {
  readonly children: ReactNode;
  readonly sorted: "asc" | "desc" | undefined;
  readonly right: boolean | undefined;
  readonly onSort: () => void;
}) {
  const Icon =
    sorted === "asc" ? ArrowUpIcon : sorted === "desc" ? ArrowDownIcon : ChevronsUpDownIcon;
  return (
    <button
      type="button"
      onClick={onSort}
      className={cn(
        "hover:text-foreground -mx-1.5 inline-flex h-7 items-center gap-1 rounded px-1.5 transition-colors compact:h-6",
        sorted && "text-foreground",
        right && "flex-row-reverse",
      )}
    >
      {children}
      <Icon className={cn("size-3.5 print:hidden", !sorted && "opacity-40")} />
    </button>
  );
}

const followFirstLink = followLinkIn("a[href]");

/** Runs of rows with the same key, in order; one run of every row without a key. */
const groups = <T,>(rows: ReadonlyArray<T>, key: ((row: T) => string) | undefined) => {
  if (!key) return [{ key: undefined, rows }];
  const runs: Array<{ key: string; rows: Array<T> }> = [];
  for (const row of rows) {
    const k = key(row);
    const last = runs[runs.length - 1];
    if (last && last.key === k) last.rows.push(row);
    else runs.push({ key: k, rows: [row] });
  }
  return runs;
};

/**
 * A table of rows. `limit` is the page size the list RPC was called with: when the result
 * fills it, a note says more rows exist than are shown. A long table draws its first rows, and
 * more as the user scrolls (`useGrowingRows`).
 *
 * A row with something to open (its edit dialog, a detail sheet) passes `onRowClick`, so a
 * click anywhere on the row opens it, not only the button at the far end of a wide table.
 */
export function DataTable<T>({
  rows: given,
  columns: all,
  rowKey,
  label,
  empty = "Nothing to show.",
  limit,
  rowProps,
  onRowClick,
  linkRows = false,
  groupBy,
  expand,
  drawAll = false,
  printAll = false,
  exportAs,
  exportColumns = all,
}: {
  rows: ReadonlyArray<T>;
  columns: ReadonlyArray<Column<T>>;
  rowKey: (row: T) => string | number;
  /** The table's name for screen readers, where no heading names it. */
  label?: string;
  empty?: ReactNode;
  limit?: number;
  /** Extra props for a row: a highlight, a name for screen readers, a data attribute. */
  rowProps?: (row: T) => {
    readonly className?: string;
    readonly "aria-label"?: string;
    readonly "data-testid"?: string;
  };
  /**
   * What clicking a row opens (usually what its Edit button opens). Clicks on buttons, links
   * and fields inside the row still do their own thing; Enter and Space open a focused row.
   * Leave it out (or pass undefined, say for a user who cannot edit) and rows do nothing.
   */
  onRowClick?: ((row: T) => void) | undefined;
  /**
   * For a list of records whose first column links to the record: a click anywhere on a row
   * follows that link (Ctrl- and middle-click open a new tab), as if the link were clicked.
   */
  linkRows?: boolean;
  /**
   * Groups the rows, in the order given, under a heading row each time `key` changes: sort
   * the rows by the same key first.
   */
  groupBy?: {
    readonly key: (row: T) => string;
    readonly label: (rows: ReadonlyArray<T>) => ReactNode;
  };
  /**
   * Gives rows a line under them that a button at their start opens: what a row is too short
   * for (its history, its lines, hints). It takes the table's whole width and never widens it.
   */
  expand?: {
    /** Names the button for screen readers: "History of job 1". */
    readonly label: (row: T) => string;
    /** Null for a row with nothing more to show, which gets no button. */
    readonly detail: (row: T) => ReactNode;
    /** Every row starts open, for a short list worked through line by line. */
    readonly startOpen?: boolean;
    readonly testId?: (row: T) => string;
  };
  /** Draws every row at once, for a table that is filled in rather than read down. */
  drawAll?: boolean;
  /**
   * For a list that is printed as a report: columns left out to fit the screen are still
   * printed, since paper has room the window did not.
   */
  printAll?: boolean;
  /**
   * Puts Export CSV above the table; this is the file's name without its date ("returns").
   * The file has every row of the list and every column (its `csv`, else its `sort`), those
   * left out to fit the screen too. For a table that shows its list's rows as they came: in a
   * `PagedView` the rows not loaded yet are fetched for the file.
   */
  exportAs?: string | undefined;
  /** The file's columns, where the table shows its rows another way (one cell on a phone). */
  exportColumns?: ReadonlyArray<Column<T>>;
}) {
  const [sorting, setSorting] = useState<Sorting | undefined>(undefined);
  /** Rows somebody opened, or closed where they start open. */
  const [toggled, setToggled] = useState<ReadonlySet<string | number>>(new Set());
  const moreToCome = useContext(MoreRowsToCome);
  const list = useContext(ListRows);
  const canSort = !moreToCome && !groupBy;
  const ids = columnIds(all);
  const idOf = (i: number) => ids[i] ?? String(i);
  const sortBy = sorting && canSort ? all[ids.indexOf(sorting.column)]?.sort : undefined;
  const rows = useMemo(
    () => (sortBy && sorting ? sortRows(given, sortBy, sorting.desc) : given),
    // The columns are often made anew each render: which one sorts is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [given, sorting, sortBy === undefined],
  );
  const serverSortOf = (column: Column<T>) =>
    sortBy === undefined ? column.serverSort : undefined;
  const canSortBy = (column: Column<T>) =>
    column.serverSort !== undefined || (column.sort !== undefined && canSort);
  const sortedAs = (column: string) =>
    sortBy === undefined || sorting?.column !== column
      ? undefined
      : sorting.desc
        ? ("desc" as const)
        : ("asc" as const);
  const nextSort = (column: string) =>
    setSorting((now) =>
      now?.column !== column
        ? { column, desc: false }
        : now.desc
          ? undefined
          : { column, desc: true },
    );
  const instance = useRef({});
  const scroller = useRef<HTMLDivElement>(null);
  const fit = useFitColumns(instance.current);
  useFitToWidth(
    instance.current,
    scroller,
    all.map((column, i) => ({
      id: idOf(i),
      priority: column.priority,
      numeric: column.numeric,
      keep:
        column.keep === true ||
        typeof column.header !== "string" ||
        column.header === "" ||
        actedOn(column.header),
    })),
    rows.length > 0,
  );
  const leftOutOf = (i: number) => fit.hidden.has(idOf(i));
  const shown = all.flatMap((column, i) =>
    leftOutOf(i) && !printAll ? [] : [{ column, i, id: idOf(i) }],
  );
  /** With `printAll` a left-out column stays in the table, hidden until it is printed. */
  const lastOnScreen = all.findLastIndex((_, i) => !leftOutOf(i));
  const leftOutClass = (i: number, heading = false) =>
    printAll && leftOutOf(i)
      ? "hidden print:table-cell"
      : printAll && i === lastOnScreen && i !== all.length - 1
        ? heading
          ? "rounded-r-md border-r pr-(--row-px-edge) print:rounded-none print:border-r-0"
          : "pr-(--row-px-edge)"
        : undefined;
  const leftOut = all.flatMap((_, i) => (leftOutOf(i) ? [i] : []));
  const growing = useGrowingRows(rows.length, {
    id: all.map((column) => (typeof column.header === "string" ? column.header : "")).join(),
  });
  const { drawn, foot } = drawAll ? { drawn: rows.length, foot: null } : growing;
  if (rows.length === 0) {
    return <p className="text-muted-foreground py-10 text-center text-sm">{empty}</p>;
  }
  return (
    <div className="min-w-0 space-y-2">
      {exportAs !== undefined && (
        <div className="flex justify-end print:hidden">
          <ExportRowsButton
            rows={rows}
            columns={csvColumnsOf(exportColumns)}
            filename={exportAs}
            fetchAll={moreToCome ? list.fetchAll : undefined}
            loading={list.loading ?? false}
          />
        </div>
      )}
      <TableFrame
        scrollerRef={scroller}
        footer={
          leftOut.length > 0 && (
            <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 text-xs print:hidden">
              <span>
                Left out to fit the screen:{" "}
                {leftOut
                  .map((i) => all[i]?.header)
                  .filter((header) => typeof header === "string")
                  .join(", ")}
              </span>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => fit.keep(leftOut.map(idOf))}
              >
                Show them
              </Button>
            </p>
          )
        }
      >
        <table
          aria-label={label}
          className={cn(
            "w-full caption-bottom border-separate border-spacing-0 text-sm compact:text-[13px]",
            printAll && "print:text-[10px]",
          )}
        >
          <thead>
            <tr>
              {expand && (
                <th
                  data-col="details"
                  className="bg-muted/40 h-(--row-head-h) w-8 rounded-l-md border-y border-l px-1 compact:rounded-l-none compact:border-r compact:border-foreground/15 compact:bg-muted print:hidden"
                >
                  <span className="sr-only">Details</span>
                </th>
              )}
              {shown.map(({ column, i, id }) => (
                <th
                  // By the column's own name, so a column that stays keeps its cell (and what
                  // is typed in it) when others are added, left out or brought back.
                  key={id}
                  data-col={id}
                  title={column.hint}
                  aria-sort={
                    canSortBy(column)
                      ? {
                          asc: "ascending" as const,
                          desc: "descending" as const,
                          none: "none" as const,
                        }[sortedAs(id) ?? serverSortOf(column)?.sorted ?? "none"]
                      : undefined
                  }
                  className={cn(
                    "text-muted-foreground bg-muted/40 h-(--row-head-h) border-y px-(--row-px) text-left text-xs font-medium whitespace-nowrap first:rounded-l-md first:border-l first:pl-(--row-px-edge) last:rounded-r-md last:border-r last:pr-(--row-px-edge) compact:border-r compact:border-foreground/15 compact:bg-muted compact:text-foreground/75 compact:first:rounded-l-none compact:last:rounded-r-none",
                    column.numeric && "text-right",
                    column.wrap && "whitespace-normal",
                    column.wrapHeading &&
                      "leading-tight whitespace-normal [&_button]:h-auto [&_button]:py-0.5 [&_button]:text-inherit",
                    leftOutClass(i, true),
                    column.className,
                  )}
                >
                  {canSortBy(column) ? (
                    <SortHeading
                      sorted={sortedAs(id) ?? serverSortOf(column)?.sorted}
                      right={column.numeric}
                      onSort={() => {
                        if (column.serverSort === undefined) return nextSort(id);
                        setSorting(undefined);
                        // Sorted by another column, this one first goes back to the list's order.
                        if (sortBy === undefined) column.serverSort.onSort();
                      }}
                    >
                      {column.header}
                    </SortHeading>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {firstRows(groups(rows, groupBy?.key), drawn).map((group, g) => (
              <Fragment key={g}>
                {groupBy && (
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={shown.length + (expand ? 1 : 0)}
                      className="border-border/70 bg-muted/30 h-(--row-h-dense) border-b px-(--row-px) text-left font-semibold first:pl-(--row-px-edge) compact:border-x compact:border-foreground/15"
                    >
                      {groupBy.label(group.rows)}
                    </th>
                  </tr>
                )}
                {group.drawn.map((row) => {
                  const { className, ...props } = rowProps?.(row) ?? {};
                  const key = rowKey(row);
                  const detail = expand?.detail(row) ?? null;
                  const open = detail !== null && toggled.has(key) !== (expand?.startOpen ?? false);
                  const line = (
                    <tr
                      key={key}
                      {...props}
                      {...(onRowClick
                        ? clickableRowProps(() => onRowClick(row))
                        : linkRows
                          ? { onClick: followFirstLink, onAuxClick: followFirstLink }
                          : {})}
                      className={cn(
                        "transition-colors hover:bg-muted/50",
                        onRowClick && clickableRowClass,
                        linkRows && !onRowClick && "cursor-pointer",
                        className,
                      )}
                    >
                      {expand && (
                        <td
                          data-col="details"
                          className="border-border/70 h-(--row-h) w-8 border-b px-1 compact:border-x compact:border-foreground/15 print:hidden"
                        >
                          {detail !== null && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="size-6"
                              aria-label={expand.label(row)}
                              aria-expanded={open}
                              onClick={() =>
                                setToggled((were) => {
                                  const now = new Set(were);
                                  if (!now.delete(key)) now.add(key);
                                  return now;
                                })
                              }
                            >
                              {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                            </Button>
                          )}
                        </td>
                      )}
                      {shown.map(({ column, i, id }) => (
                        <td
                          key={id}
                          data-col={id}
                          className={cn(
                            "border-border/70 h-(--row-h) border-b px-(--row-px) whitespace-nowrap first:pl-(--row-px-edge) last:pr-(--row-px-edge) compact:border-r compact:border-foreground/15 compact:first:border-l",
                            column.numeric && "text-right tabular",
                            column.wrap && "min-w-32 whitespace-normal",
                            leftOutClass(i),
                            column.className,
                          )}
                        >
                          {column.cell(row)}
                        </td>
                      ))}
                    </tr>
                  );
                  if (!open) return line;
                  return (
                    <Fragment key={key}>
                      {line}
                      <tr data-detail="" data-testid={expand?.testId?.(row)}>
                        <td
                          colSpan={shown.length + 1}
                          className="border-border/70 bg-muted/20 border-b px-(--row-px-edge) py-3 compact:border-x compact:border-foreground/15"
                        >
                          <div className="[contain:inline-size] print:[contain:none]">{detail}</div>
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </TableFrame>
      {foot}
      {limit !== undefined && rows.length >= limit && (
        <p className="text-muted-foreground text-xs">
          Showing the first {limit}. Narrow the filters to see the rest.
        </p>
      )}
    </div>
  );
}
