import { DownloadIcon } from "lucide-react";
import { Fragment, type ReactNode, useMemo } from "react";
import { TableFrame } from "@/components/data-table/frozen";
import { PrintButton, PrintStyles } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type CsvValue, downloadCsv, toCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";

/**
 * Pieces every report screen shares (the OrderlineBOX reports people still use): a table
 * grouped with subtotals and a grand total, and Print and Download CSV buttons. The screen
 * itself prints, landscape, without the app chrome or the filters; the CSV holds the
 * table's rows as plain values, without the subtotals, ready for a spreadsheet.
 */

const twoPlaces = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Hours to two places ("1.25"). */
export const formatHours = (value: number) => twoPlaces.format(value);

/** `value` rounded to `places` decimals, for CSV values. */
export const roundTo = (value: number, places = 2) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** Letter landscape with narrow margins: wide report tables. */
export const REPORT_PAGE = "size: letter landscape; margin: 0.4in;";

export interface ReportColumn<T> {
  readonly header: string;
  /** The plain value: what the CSV holds and a "sum" total adds up. */
  readonly value: (row: T) => CsvValue;
  /** What the screen shows; by default `value`, numbers through `format`. */
  readonly cell?: (row: T) => ReactNode;
  /** How numbers in the column and its totals print. */
  readonly format?: (value: number) => string;
  readonly numeric?: boolean;
  /** Totals: "sum" adds up `value`; a function works the total out from the rows. */
  readonly total?: "sum" | ((rows: ReadonlyArray<T>) => number | null);
  readonly className?: string;
}

export interface ReportGrouping<T> {
  /** Rows with the same key form a group; groups sort by key (numbers in keys by value). */
  readonly key: (row: T) => string;
  /** The group's heading. */
  readonly label: (rows: ReadonlyArray<T>) => ReactNode;
}

const sum = <T,>(rows: ReadonlyArray<T>, value: (row: T) => CsvValue) =>
  rows.reduce((acc, row) => {
    const v = value(row);
    return acc + (typeof v === "number" ? v : 0);
  }, 0);

const totalOf = <T,>(column: ReportColumn<T>, rows: ReadonlyArray<T>): number | null => {
  if (column.total === undefined) return null;
  return column.total === "sum" ? sum(rows, column.value) : column.total(rows);
};

const show = <T,>(column: ReportColumn<T>, value: CsvValue | null): ReactNode => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") return column.format ? column.format(value) : String(value);
  return String(value);
};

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
          <TableCell
            key={column.header}
            className={cn(column.numeric && "text-right tabular-nums", column.className)}
          >
            {i === 0 ? label : total === null ? null : show(column, total)}
          </TableCell>
        );
      })}
    </TableRow>
  );
}

/** A report's rows, optionally grouped with a subtotal under each group, and a grand total. */
export function ReportTable<T>({
  rows,
  columns,
  rowKey,
  groupBy,
  empty = "Nothing to report for these dates.",
  label,
  rowProps,
}: {
  readonly rows: ReadonlyArray<T>;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rowKey: (row: T) => string;
  readonly groupBy?: ReportGrouping<T> | undefined;
  readonly empty?: ReactNode;
  /** The table's accessible name. */
  readonly label: string;
  /** Extra props for a row: a highlight, a data attribute. */
  readonly rowProps?: (row: T) => { readonly className?: string };
}) {
  const groups = useMemo(() => {
    if (!groupBy) return [{ key: "", rows }];
    const byKey = new Map<string, Array<T>>();
    for (const row of rows) {
      const key = groupBy.key(row);
      const group = byKey.get(key);
      if (group) group.push(row);
      else byKey.set(key, [row]);
    }
    return [...byKey]
      .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
      .map(([key, groupRows]) => ({ key, rows: groupRows }));
  }, [rows, groupBy]);
  const hasTotals = columns.some((c) => c.total !== undefined);

  if (rows.length === 0) {
    return <p className="text-muted-foreground py-6 text-center text-sm">{empty}</p>;
  }
  return (
    <TableFrame>
      <table aria-label={label} className="w-full caption-bottom text-sm print:text-[10px]">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column) => (
              <TableHead
                key={column.header}
                className={cn(column.numeric && "text-right", column.className)}
              >
                {column.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((group) => (
            <Fragment key={group.key}>
              {groupBy && (
                <TableRow className="bg-muted/40 hover:bg-muted/40 break-inside-avoid">
                  <TableCell colSpan={columns.length} className="font-semibold">
                    {groupBy.label(group.rows)}
                  </TableCell>
                </TableRow>
              )}
              {group.rows.map((row) => {
                const { className, ...props } = rowProps?.(row) ?? {};
                return (
                  <TableRow
                    key={rowKey(row)}
                    {...props}
                    className={cn("break-inside-avoid", className)}
                  >
                    {columns.map((column) => (
                      <TableCell
                        key={column.header}
                        className={cn(
                          column.numeric && "text-right tabular-nums",
                          column.className,
                        )}
                      >
                        {column.cell ? column.cell(row) : show(column, column.value(row))}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
              {groupBy && hasTotals && groups.length > 1 && (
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

/** The rows as CSV: one line per row, a column per report column. */
export const reportCsv = <T,>(columns: ReadonlyArray<ReportColumn<T>>, rows: ReadonlyArray<T>) =>
  toCsv(
    columns.map((c) => c.header),
    rows.map((row) => columns.map((c) => c.value(row))),
  );

/** Print (the screen, landscape) and Download CSV, for a report's page header. */
export function ReportActions<T>({
  filename,
  columns,
  rows,
}: {
  /** Without the extension. */
  readonly filename: string;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  /** Undefined while the report loads. */
  readonly rows: ReadonlyArray<T> | undefined;
}) {
  return (
    <>
      <PrintStyles page={REPORT_PAGE} />
      <Button
        variant="outline"
        disabled={!rows}
        onClick={() => rows && downloadCsv(`${filename}.csv`, reportCsv(columns, rows))}
      >
        <DownloadIcon />
        Download CSV
      </Button>
      <PrintButton disabled={!rows} printOnOpen={false} />
    </>
  );
}

/** The report's parameters, printed under its title (the filters do not print). */
export function ReportParameters({
  facts,
}: {
  readonly facts: ReadonlyArray<readonly [string, ReactNode]>;
}) {
  return (
    <p className="text-muted-foreground hidden text-xs print:block">
      {facts.map(([name, value], i) => (
        <Fragment key={name}>
          {i > 0 && " · "}
          {name}: <span className="text-foreground">{value}</span>
        </Fragment>
      ))}
    </p>
  );
}
