import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { Fragment, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { csvColumnsOf, ListRows } from "@/components/data-table/export-context";
import { ExportRowsButton } from "@/components/data-table/export-csv-button";
import {
  actedOn,
  type FitPriority,
  useFitColumns,
  useFitToWidth,
} from "@/components/data-table/fit";
import { TableFrame } from "@/components/data-table/frozen";
import { MoreRowsToCome, useGrowingRows } from "@/components/data-table/growing";
import { cellClass, headClass, LeftOut, tableClass } from "@/components/data-table/parts";
import {
  clickableRowClass,
  clickableRowProps,
  followLinkIn,
} from "@/components/data-table/row-click";
import { sortableWords, wordsIn } from "@/components/data-table/sort-by-cell";
import {
  ariaSort,
  SortHeading,
  type SortValue,
  sortRows,
  useSorting,
} from "@/components/data-table/sort-heading";
import { Button } from "@/components/ui/button";
import type { CsvColumn, CsvValue } from "@/lib/csv";
import { firstRows } from "@/lib/first-rows";
import { cn } from "@/lib/utils";

export interface Column<T> {
  header: ReactNode;
  cell: (row: T) => ReactNode;
  numeric?: boolean;
  className?: string;
  /**
   * How readily it is left out when the table is too wide: 3 first, 0 last. A note under the table
   * brings it back. Leave it out for a column the screen is no use without.
   */
  priority?: FitPriority;
  /** Never left out, in a table without priorities, which leaves out from the right. */
  keep?: boolean;
  /**
   * Its cells may have more than one line, and are never cut short: for words the column is for (a
   * machine, what a job waits for), with a `min-w-…` that keeps them to two. Names and notes are
   * cut instead (docs/ui.md, "One record, one line").
   */
  manyLines?: boolean;
  /** Only the heading wraps: a narrow column of figures with a long name. */
  wrapHeading?: boolean;
  hint?: string;
  /**
   * What it sorts by, when not what its cell says (`sortableWords`); `null` for one that makes no
   * sense to sort by. Nothing comes last either way. Give an instant as it is, so an exported file
   * has its date and time.
   */
  sort?: ((row: T) => SortValue) | null;
  /** Where the server sorts the whole list by it, so it works with more rows to come. */
  serverSort?: { readonly sorted: "asc" | "desc"; readonly onSort: () => void };
  /**
   * What it writes to the file of `exportAs`, when not what it sorts by: a value, or columns of
   * their own. A column with no `sort` needs it to be in the file at all.
   */
  csv?: ((row: T) => CsvValue | undefined) | ReadonlyArray<CsvColumn<T>>;
}

/**
 * A name for each column that stays its own when others come and go: its heading, or its place from
 * the nearer end. By place alone, a column added before the row's menu would close the menu under
 * the pointer.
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

const sortOf = <T,>(column: Column<T>): ((row: T) => SortValue) => {
  if (column.sort) return column.sort;
  const { csv, cell, numeric } = column;
  if (typeof csv === "function") {
    return (row) => {
      const value = csv(row);
      return typeof value === "boolean" ? Number(value) : value;
    };
  }
  return (row) => sortableWords(wordsIn(cell(row)), numeric);
};

const followFirstLink = followLinkIn("a[href]");

/** Runs of rows with the same key; one of every row without a key. */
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
 * A table of rows: the first of a long one, and more as the user scrolls (`useGrowingRows`). When
 * the result fills `limit`, the page size asked for, a note says there are more.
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
  exportAs,
  exportColumns = all,
}: {
  rows: ReadonlyArray<T>;
  columns: ReadonlyArray<Column<T>>;
  rowKey: (row: T) => string | number;
  label?: string;
  empty?: ReactNode;
  limit?: number;
  rowProps?: (row: T) => {
    readonly className?: string;
    readonly "aria-label"?: string;
    readonly "data-testid"?: string;
  };
  /**
   * What clicking a row opens, not only the button at its far end. Buttons, links and fields inside
   * still do their own thing; Enter and Space open a focused row.
   */
  onRowClick?: ((row: T) => void) | undefined;
  /** A click anywhere on a row follows the link in its first column. */
  linkRows?: boolean;
  /** A heading row each time `key` changes: sort the rows by it first. */
  groupBy?: {
    readonly key: (row: T) => string;
    readonly label: (rows: ReadonlyArray<T>) => ReactNode;
  };
  /**
   * A line under a row that a button at its start opens, the table's whole width and never widening
   * it.
   */
  expand?: {
    readonly label: (row: T) => string;
    /** Null for a row with nothing more, which gets no button. */
    readonly detail: (row: T) => ReactNode;
    readonly startOpen?: boolean;
    readonly testId?: (row: T) => string;
  };
  /** Every row at once, for a table that is filled in rather than read down. */
  drawAll?: boolean;
  /**
   * Puts Export CSV above the table, saving under this name. The file has every row and column,
   * those left out to fit and those a `PagedView` has still to load too.
   */
  exportAs?: string | undefined;
  /** The file's columns, where the table shows its rows another way. */
  exportColumns?: ReadonlyArray<Column<T>>;
}) {
  const sorts = useSorting();
  const { sorting } = sorts;
  /** Rows opened, or closed where they start open. */
  const [toggled, setToggled] = useState<ReadonlySet<string | number>>(new Set());
  const moreToCome = useContext(MoreRowsToCome);
  const list = useContext(ListRows);
  const canSort = !moreToCome || list.loadAll !== undefined;
  const ids = columnIds(all);
  /** Every column is drawn; one left out to fit is hidden on screen only (`fit.ts`). */
  const shown = all.map((column, i) => ({
    column,
    id: ids[i] ?? "",
    look: cn(
      cellClass,
      "h-(--row-h)",
      column.numeric && "text-right tabular",
      column.manyLines && "py-1 whitespace-normal",
      column.className,
    ),
  }));
  const sortColumn = sorting && canSort ? all[ids.indexOf(sorting.column)] : undefined;
  const { loadAll } = list;
  const waiting = sortColumn !== undefined && moreToCome;
  useEffect(() => {
    if (waiting) loadAll?.();
  }, [waiting, loadAll]);
  const rows = useMemo(
    () => {
      if (!sortColumn || !sorting || moreToCome) return given;
      const by = sortOf(sortColumn);
      return groups(given, groupBy?.key).flatMap((g) => sortRows(g.rows, by, sorting.desc));
    },
    // The columns are often made anew each render: which one sorts is what counts.
    [given, sorting, sortColumn === undefined, moreToCome],
  );
  // A table that is filled in keeps its order while somebody types.
  const canSortBy = (column: Column<T>) =>
    column.serverSort !== undefined ||
    (canSort &&
      column.sort !== null &&
      (column.sort !== undefined ||
        (!drawAll &&
          given.length > 1 &&
          typeof column.header === "string" &&
          column.header.trim() !== "")));
  const sortedAs = (column: Column<T>, id: string) =>
    sortColumn === undefined ? column.serverSort?.sorted : sorts.by(id);
  const instance = useRef({});
  const scroller = useRef<HTMLDivElement>(null);
  const fit = useFitColumns(instance.current);
  useFitToWidth(
    instance.current,
    scroller,
    shown.map(({ column, id }) => ({
      id,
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
  const leftOut = shown.filter(({ id }) => fit.hidden.has(id));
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
            <LeftOut
              names={leftOut.flatMap(({ column: { header } }) =>
                typeof header === "string" ? [header] : [],
              )}
              onShow={fit.keepAll}
            />
          )
        }
      >
        <table aria-label={label} className={tableClass}>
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
              {shown.map(({ column, id }) => (
                <th
                  // By name, so a column that stays keeps its cell, and what is typed in it.
                  key={id}
                  data-col={id}
                  title={column.hint}
                  data-no-sort={column.sort === null || undefined}
                  aria-sort={canSortBy(column) ? ariaSort(sortedAs(column, id)) : undefined}
                  className={cn(
                    headClass,
                    column.numeric ? "text-right" : "text-left",
                    column.wrapHeading &&
                      "leading-tight whitespace-normal [&_button]:h-auto [&_button]:py-0.5 [&_button]:text-inherit",
                    column.className,
                  )}
                >
                  {canSortBy(column) ? (
                    <SortHeading
                      sorted={sortedAs(column, id)}
                      right={column.numeric}
                      waiting={waiting && sorting?.column === id}
                      onSort={() => {
                        if (column.serverSort === undefined) return sorts.next(id);
                        sorts.clear();
                        // Sorted by another column, it goes back to the list's order first.
                        if (sortColumn === undefined) column.serverSort.onSort();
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
                      {shown.map(({ column, id, look }) => (
                        <td
                          key={id}
                          data-col={id}
                          data-many-lines={column.manyLines ? "" : undefined}
                          className={look}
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
