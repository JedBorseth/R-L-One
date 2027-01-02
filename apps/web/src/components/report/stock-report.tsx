import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { createContext, type ReactNode, useContext } from "react";
import { ListHead } from "@/components/data-table/frozen";
import { FilterBar } from "@/components/filters";
import { Page } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Card, CardContent } from "@/components/ui/card";
import { todayIso } from "@/lib/format";
import { ReportActions, type ReportColumn, ReportTable } from "./report";
import type { ReportNote } from "./report-notes";
import { printTable } from "./report-print";
import { ReportNotes } from "./valuation-notes";

/** The report's name and what it shows, for its printed copy. */
const StockReportContext = createContext({ title: "Stock report", description: "" });

interface StockReportPageProps {
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode;
  readonly filters: ReactNode;
  readonly children?: ReactNode;
}

export function StockReportPage({
  title,
  description,
  actions,
  filters,
  children,
}: StockReportPageProps) {
  return (
    <StockReportContext.Provider value={{ title, description }}>
      <Page title={title} description={description} actions={actions}>
        <ListHead className="print:hidden">
          <FilterBar>{filters}</FilterBar>
        </ListHead>
        {children}
      </Page>
    </StockReportContext.Provider>
  );
}

interface StockReportResultProps<T> {
  readonly name: string;
  /** The table's accessible name; by default `name`. */
  readonly title?: string;
  readonly rows: ReadonlyArray<T>;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rowKey: (row: T) => string | number;
  /** What the report was run for, e.g. ["As at 12/14/26", "Stock board only"]. */
  readonly criteria: ReadonlyArray<string>;
  readonly notes?: ReadonlyArray<ReportNote>;
  readonly summary?: ReactNode;
  readonly empty: string;
}

/** A stock report of one table: its page, its query and what that answered. */
export function StockReport<A, T>({
  atom,
  result,
  children,
  ...page
}: StockReportPageProps & {
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
  readonly result: (data: A) => StockReportResultProps<T>;
}) {
  return (
    <StockReportPage {...page}>
      <QueryView atom={atom}>{(data) => <StockReportResult {...result(data)} />}</QueryView>
      {children}
    </StockReportPage>
  );
}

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
}: StockReportResultProps<T>) {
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
              columns={columns}
              rows={rows}
              print={{
                title: report.title,
                description: report.description,
                parameters: criteria.map((c) => ["", c] as const),
                notes,
                tables: [printTable({ columns, rows, rowKey: key, empty })],
              }}
            />
          </div>
        </div>
        {summary}
        <ReportNotes notes={notes} />
        <ReportTable
          rows={rows}
          columns={columns}
          rowKey={key}
          label={title ?? name}
          empty={empty}
        />
      </CardContent>
    </Card>
  );
}

export function ReportFigure({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
