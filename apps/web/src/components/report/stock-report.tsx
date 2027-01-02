import { createContext, type ReactNode, useContext } from "react";
import { ListHead } from "@/components/data-table/frozen";
import { Page } from "@/components/page";
import { Card, CardContent } from "@/components/ui/card";
import type { CsvValue } from "@/lib/csv";
import { date, money, price, qty, text, todayIso } from "@/lib/format";
import { ReportActions, type ReportColumn, ReportTable } from "./report";
import type { ReportNote } from "./report-notes";
import { printTable, textOfNode } from "./report-print";
import { ReportNotes } from "./valuation-notes";

/**
 * The stock reports (go-live questionnaire R1) on the shared report pieces: a column names
 * its value and a format, the page prints landscape without the filters, and a line saying
 * what the report was run for prints above the table in its PDF.
 */

export type StockReportFormat = "text" | "qty" | "money" | "price" | "date";

export interface StockReportColumn<T> {
  readonly header: string;
  /** The plain value: what the CSV holds. */
  readonly value: (row: T) => CsvValue;
  /** What the screen shows; by default `value` in `format`. */
  readonly cell?: (row: T) => ReactNode;
  readonly format?: StockReportFormat;
  /**
   * Add the column up in a total row, on screen and in print; or the total itself, for a report
   * that lists only its first rows and knows what all of them come to.
   */
  readonly total?: boolean | number;
  readonly className?: string;
  /** How readily it is left out on a narrow screen (`ReportColumn.priority`). */
  readonly priority?: 1 | 2 | 3 | "phone";
}

const numberFormats = {
  qty: (value: number) => qty(value),
  money: (value: number) => money(value),
  price: (value: number) => price(value),
} as const;

const asReportColumn = <T,>(column: StockReportColumn<T>): ReportColumn<T> => {
  const format = column.format ?? "text";
  const cell =
    column.cell ??
    (format === "date"
      ? (row: T) => date(column.value(row) as string | null)
      : format === "text"
        ? (row: T) => text(column.value(row) as string | null)
        : undefined);
  return {
    header: column.header,
    value: column.value,
    ...(cell ? { cell } : {}),
    ...(format === "qty" || format === "money" || format === "price"
      ? { numeric: true, format: numberFormats[format] }
      : {}),
    ...(typeof column.total === "number"
      ? { total: () => column.total as number }
      : column.total
        ? { total: "sum" as const }
        : {}),
    ...(column.className ? { className: column.className } : {}),
    ...(column.priority ? { priority: column.priority } : {}),
  };
};

/** The report's name and what it shows, for its printed copy. */
const StockReportContext = createContext<{ readonly title: string; readonly description: string }>({
  title: "Stock report",
  description: "",
});

/** The page around a stock report: title, what it shows, its filters (screen only), body. */
export function StockReportPage({
  title,
  description,
  actions,
  filters,
  children,
}: {
  readonly title: string;
  readonly description: ReactNode;
  readonly actions?: ReactNode;
  readonly filters: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <StockReportContext.Provider value={{ title, description: textOfNode(description) }}>
      <Page title={title} description={description} actions={actions}>
        <ListHead className="print:hidden">{filters}</ListHead>
        {children}
      </Page>
    </StockReportContext.Provider>
  );
}

/**
 * A stock report's result: what it was run for (this line prints), Download CSV and Print,
 * an optional summary, and the table.
 */
export function StockReportResult<T>({
  name,
  title,
  rows,
  columns,
  rowKey,
  criteria,
  notes = [],
  summary,
  empty,
}: {
  /** File name stem for the CSV, e.g. "material-stock". */
  readonly name: string;
  /** The table's accessible name; by default `name`. */
  readonly title?: string;
  readonly rows: ReadonlyArray<T>;
  readonly columns: ReadonlyArray<StockReportColumn<T>>;
  readonly rowKey: (row: T) => string | number;
  /** What the report was run for, e.g. ["As at 12/14/26", "Stock board only"]. */
  readonly criteria: ReadonlyArray<string>;
  /** What the figures leave out: over the table, printed and in the CSV. */
  readonly notes?: ReadonlyArray<ReportNote>;
  readonly summary?: ReactNode;
  readonly empty: string;
}) {
  const reportColumns = columns.map(asReportColumn);
  const report = useContext(StockReportContext);
  const key = (row: T) => String(rowKey(row));
  return (
    <Card className="gap-4 print:border-0 print:shadow-none">
      <CardContent className="space-y-4 print:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground text-sm">
            {[...criteria, `${rows.length} ${rows.length === 1 ? "row" : "rows"}`].join(" · ")}
          </p>
          <div className="flex gap-2 print:hidden">
            <ReportActions
              filename={`${name}-${todayIso()}`}
              columns={reportColumns}
              rows={rows}
              print={{
                title: report.title,
                description: report.description,
                parameters: criteria.map((c) => ["", c] as const),
                notes,
                tables: [printTable({ columns: reportColumns, rows, rowKey: key, empty })],
              }}
            />
          </div>
        </div>
        {summary}
        <ReportNotes notes={notes} />
        <ReportTable
          rows={rows}
          columns={reportColumns}
          rowKey={key}
          label={title ?? name}
          empty={empty}
        />
      </CardContent>
    </Card>
  );
}

/** A big figure and its label, for report summaries. */
export function ReportFigure({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
