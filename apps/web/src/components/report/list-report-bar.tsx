import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { ReportActions, type ReportColumn } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { qty, todayIso } from "@/lib/format";

/**
 * What a list that is also a report puts over its table: what it was run for and how many
 * rows it has, with Download CSV and Print. Print makes a landscape PDF of the CSV's columns
 * (components/pdf/report/); the CSV holds every row, as plain values.
 *
 * The list loads page by page (`wholeListAtom`), so the buttons wait for the last page: a
 * print or a file never holds part of the report.
 */
export function ListReportBar<T, A, E>({
  atom,
  name,
  title,
  criteria,
  rows,
  columns,
  rowKey,
}: {
  /** The list's own atom: it is `waiting` until its last page has come. */
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>;
  /** File name stem for the CSV, e.g. "inventory-by-location". */
  readonly name: string;
  /** The list's name, as its PDF is headed. */
  readonly title: string;
  /** What the report was run for, e.g. ["By warehouse bin", "Location ZZBAY"]. */
  readonly criteria: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<T>;
  /** The CSV's columns, which the PDF prints too. */
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rowKey: (row: T) => string;
}) {
  const result = useAtomValue(atom);
  const loadingMore = AsyncResult.isSuccess(result) && result.waiting;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-muted-foreground text-sm" data-testid="report-summary">
        {[
          ...criteria,
          loadingMore
            ? `${qty(rows.length)} rows so far, loading more…`
            : `${qty(rows.length)} ${rows.length === 1 ? "row" : "rows"}`,
        ].join(" · ")}
      </p>
      <div className="flex gap-2 print:hidden">
        <ReportActions
          filename={`${name}-${todayIso()}`}
          columns={columns}
          rows={loadingMore ? undefined : rows}
          print={
            loadingMore
              ? undefined
              : {
                  title,
                  eyebrow: "Stock",
                  parameters: criteria.map((c) => ["", c] as const),
                  tables: [printTable({ columns, rows, rowKey, empty: "Nothing matches." })],
                }
          }
        />
      </div>
    </div>
  );
}
