import { DownloadIcon } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useRef } from "react";
import {
  actedOn,
  type FitPriority,
  useFitColumns,
  useFitToWidth,
} from "@/components/data-table/fit";
import { TableFrame } from "@/components/data-table/frozen";
import { useGrowingRows } from "@/components/data-table/growing";
import { ariaSort, SortHeading, sortRows, useSorting } from "@/components/data-table/sort-heading";
// Not `openedLater`: it draws the Print button too, which the server has to send with the page.
import { PrintPdfDialog } from "@/components/pdf/report/viewer";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type CsvValue, cents, downloadCsv, toCsv } from "@/lib/csv";
import { firstRows } from "@/lib/first-rows";
import { text } from "@/lib/format";
import { cn } from "@/lib/utils";
import { noteText, type ReportNote } from "./report-notes";
import type { ReportPrint } from "./report-print";

const twoPlaces = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatHours = (value: number) => twoPlaces.format(value);

export const roundTo = (value: number, places = 2) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

export interface ReportColumn<T> {
  readonly header: string;
  /** The plain value: what the CSV holds and a "sum" total adds up. */
  readonly value: (row: T) => CsvValue;
  readonly cell?: (row: T) => ReactNode;
  /** What prints when several facts share one cell, a line each; blank ones are left out. */
  readonly lines?: (row: T) => ReadonlyArray<string>;
  readonly format?: (value: number) => string;
  readonly numeric?: boolean;
  /** Totals: "sum" adds up `value`; a function works the total out from the rows. */
  readonly total?: "sum" | ((rows: ReadonlyArray<T>) => number | null);
  readonly className?: string;
  /**
   * How readily the column is left out on screen when the report is too wide: 3 first, 0 last. One
   * with a total goes last whatever this says, unless it is 3: a total row of blanks says nothing.
   * "phone" is left out on a phone only. Printing and the CSV keep every column.
   */
  readonly priority?: FitPriority;
  /** Its cells may have two lines: see `Column.manyLines` (`components/data-table.tsx`). */
  readonly manyLines?: boolean;
  /** In the CSV and on paper only: on screen another column's cell says it. */
  readonly offScreen?: boolean;
}

/** Why a row reads late or not delivered: cut short where the table is tight, never left out. */
export const whyColumn = <T,>(value: (row: T) => string): ReportColumn<T> => ({
  header: "Why",
  value,
});

export interface ReportGrouping<T> {
  /** Rows with the same key form a group; groups sort by key (numbers in keys by value). */
  readonly key: (row: T) => string;
  readonly label: (rows: ReadonlyArray<T>) => ReactNode;
}

/** What a column's known values add up to; null when no row has one, which is no total of 0. */
export const sumKnown = <T,>(
  rows: ReadonlyArray<T>,
  value: (row: T) => CsvValue,
): number | null => {
  const known = rows.map(value).filter((v) => typeof v === "number");
  return known.length === 0 ? null : known.reduce((total, v) => total + v, 0);
};

const totalOf = <T,>(column: ReportColumn<T>, rows: ReadonlyArray<T>): number | null => {
  if (column.total === undefined) return null;
  return column.total === "sum" ? sumKnown(rows, column.value) : column.total(rows);
};

const show = <T,>(column: ReportColumn<T>, value: CsvValue | null): ReactNode => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") return column.format ? column.format(value) : String(value);
  return text(String(value));
};

/** How a column's cells are marked and drawn, in a row and in a total. */
const cellProps = <T,>({ header, numeric, className }: ReportColumn<T>, manyLines = false) => ({
  "data-col": header,
  "data-many-lines": manyLines ? "" : undefined,
  className: cn(numeric && "text-right tabular-nums", manyLines && "whitespace-normal", className),
});

function TotalsRow<T>({
  columns,
  rows,
  label,
  className,
}: {
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rows: ReadonlyArray<T>;
  readonly label: ReactNode;
  readonly className?: string;
}) {
  return (
    <TableRow className={cn("hover:bg-transparent font-medium", className)}>
      {columns.map((column, i) => {
        const total = totalOf(column, rows);
        return (
          <TableCell key={column.header} {...cellProps(column)}>
            {i === 0
              ? label
              : total === null && column.total !== "sum"
                ? null
                : show(column, total)}
          </TableCell>
        );
      })}
    </TableRow>
  );
}

/**
 * A report's rows with subtotals and a total, always of every row though a long report draws more
 * as the user scrolls. Headings sort within the groups. It prints whole.
 */
export function ReportTable<T>({
  rows,
  columns: all,
  rowKey,
  groupBy,
  empty = "Nothing to report for these dates.",
  label,
  rowProps,
  scrollX,
}: {
  readonly rows: ReadonlyArray<T>;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rowKey: (row: T) => string;
  readonly groupBy?: ReportGrouping<T> | undefined;
  readonly empty?: ReactNode;
  readonly label: string;
  readonly rowProps?: (row: T) => { readonly className?: string };
  /** It may scroll sideways on purpose: its name in apps/e2e/tests/sideways.ts. */
  readonly scrollX?: string;
}) {
  const columns = useMemo(() => all.filter((column) => !column.offScreen), [all]);
  const instance = useRef({});
  const scroller = useRef<HTMLDivElement>(null);
  const fit = useFitColumns(instance.current);
  useFitToWidth(
    instance.current,
    scroller,
    columns.map((column) => ({
      id: column.header,
      priority:
        column.total !== undefined && (column.priority === 1 || column.priority === 2)
          ? 0
          : column.priority,
      numeric: column.numeric,
      keep: actedOn(column.header) || column.total !== undefined,
    })),
    rows.length > 0,
  );
  const leftOut = columns.filter((column) => fit.hidden.has(column.header));
  const sorts = useSorting();
  const { sorting } = sorts;
  const sortColumn = columns.find((column) => column.header === sorting?.column);
  const groups = useMemo(() => {
    const inOrder =
      sorting && sortColumn
        ? sortRows(
            rows,
            (row) => {
              const value = sortColumn.value(row);
              return typeof value === "boolean" ? Number(value) : value;
            },
            sorting.desc,
          )
        : rows;
    if (!groupBy) return [{ key: "", rows: inOrder }];
    const byKey = new Map<string, Array<T>>();
    for (const row of inOrder) {
      const key = groupBy.key(row);
      const group = byKey.get(key);
      if (group) group.push(row);
      else byKey.set(key, [row]);
    }
    return [...byKey]
      .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
      .map(([key, groupRows]) => ({ key, rows: groupRows }));
    // The columns are often made anew each render: which one sorts is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, groupBy, sorting, sortColumn === undefined]);
  const { drawn, foot } = useGrowingRows(rows.length, { id: label, className: "mt-2" });
  const hasTotals = columns.some((c) => c.total !== undefined);

  if (rows.length === 0) {
    return <p className="text-muted-foreground py-6 text-center text-sm">{empty}</p>;
  }
  return (
    <TableFrame
      scrollerRef={scroller}
      scrollX={scrollX}
      footer={
        <>
          {foot}
          {leftOut.length > 0 && (
            <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 text-xs print:hidden">
              <span>
                Left out to fit the screen (printed and in the CSV):{" "}
                {leftOut.map((column) => column.header).join(", ")}
              </span>
              <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={fit.keepAll}>
                Show them
              </Button>
            </p>
          )}
        </>
      }
    >
      <table aria-label={label} className="w-full caption-bottom text-sm print:text-[10px]">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column) => (
              <TableHead
                key={column.header}
                data-col={column.header}
                aria-sort={column.header === "" ? undefined : ariaSort(sorts.by(column.header))}
                className={cn(column.numeric && "text-right", column.className)}
              >
                {column.header !== "" && (
                  <SortHeading
                    sorted={sorts.by(column.header)}
                    right={column.numeric}
                    onSort={() => sorts.next(column.header)}
                  >
                    {column.header}
                  </SortHeading>
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {firstRows(groups, drawn).map((group) => (
            <Fragment key={group.key}>
              {groupBy && (
                <TableRow className="bg-muted/40 hover:bg-muted/40 break-inside-avoid">
                  <TableCell colSpan={columns.length} className="font-semibold">
                    {groupBy.label(group.rows)}
                  </TableCell>
                </TableRow>
              )}
              {group.drawn.map((row) => {
                const { className, ...props } = rowProps?.(row) ?? {};
                return (
                  <TableRow
                    key={rowKey(row)}
                    {...props}
                    className={cn("break-inside-avoid", className)}
                  >
                    {columns.map((column) => (
                      <TableCell key={column.header} {...cellProps(column, column.manyLines)}>
                        {column.cell ? column.cell(row) : show(column, column.value(row))}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
              {groupBy &&
                hasTotals &&
                groups.length > 1 &&
                group.drawn.length === group.rows.length && (
                  <TotalsRow
                    columns={columns}
                    rows={group.rows}
                    label="Subtotal"
                    className="text-muted-foreground"
                  />
                )}
            </Fragment>
          ))}
        </TableBody>
        {hasTotals && (
          <TableFooter>
            <TotalsRow columns={columns} rows={rows} label="Total" />
          </TableFooter>
        )}
      </table>
    </TableFrame>
  );
}

/** Whether a column prints dollars and cents, not a unit price, whose decimals the file keeps. */
const inCents = (format: ReportColumn<unknown>["format"]) => format?.(1.23456).endsWith("$1.23");

/** The rows as CSV, money to the cent, as it prints; the notes follow after an empty line. */
export const reportCsv = <T,>(
  columns: ReadonlyArray<ReportColumn<T>>,
  rows: ReadonlyArray<T>,
  notes: ReadonlyArray<ReportNote> = [],
) =>
  toCsv(
    columns.map((c) => c.header),
    [
      ...rows.map((row) =>
        columns.map((c) => (inCents(c.format) ? cents(c.value(row)) : c.value(row))),
      ),
      ...(notes.length === 0 ? [] : [[], ...notes.map((note) => [`Note: ${noteText(note)}`])]),
    ],
  );

export function ReportActions<T>({
  filename,
  columns,
  rows,
  print,
}: {
  readonly filename: string;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  /** Undefined while the report loads. */
  readonly rows: ReadonlyArray<T> | undefined;
  readonly print: ReportPrint | undefined;
}) {
  // Made when the dialog opens, from what the screen holds then.
  const make =
    print === undefined
      ? null
      : () => import("@/components/pdf/report/render").then((m) => m.renderReportPdf(print));
  return (
    <>
      <Button
        variant="outline"
        disabled={!rows}
        onClick={() =>
          rows && downloadCsv(`${filename}.csv`, reportCsv(columns, rows, print?.notes))
        }
      >
        <DownloadIcon />
        Download CSV
      </Button>
      <PrintPdfDialog
        title={print?.title ?? "Print"}
        fileName={filename || (print?.title ?? "report")}
        make={make}
        disabled={!rows}
      />
    </>
  );
}
