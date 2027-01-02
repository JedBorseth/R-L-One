import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import { FilterBar } from "@/components/filters";
import { QueryView } from "@/components/query-view";
import { ReportActions, type ReportColumn, ReportTable } from "./report";
import type { ReportNote } from "./report-notes";
import { printTable, type ReportPrintTable } from "./report-print";
import { ReportNotes } from "./valuation-notes";

type Query<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
type Parameters = ReadonlyArray<readonly [string, string]>;

/** A report's table, and what goes with it on screen, on paper and in the CSV alike. */
interface ReportContent<T> extends ReportPrintTable<T> {
  /** The CSV's columns, where they aren't the table's. */
  readonly csvColumns?: ReadonlyArray<ReportColumn<T>>;
  /** What the figures leave out: over the table, printed and in the CSV. */
  readonly notes?: ReadonlyArray<ReportNote>;
  /** A smaller table over the report's own, printed too. */
  readonly first?: ReportPrintTable<unknown> | undefined;
  /** A figure to print beside what the report was run for. */
  readonly parameters?: Parameters;
}

interface ReportPageProps<A, T> {
  readonly title: string;
  readonly description: string;
  /** The CSV's and the PDF's, without the extension. */
  readonly filename: string;
  readonly atom: Query<A>;
  readonly content: (data: A) => ReportContent<T>;
  /** What the report was run for, as words: printed under its name. */
  readonly parameters: Parameters;
  /** More of them, which take a query of their own to word. */
  readonly useMoreParameters?: () => Parameters;
  readonly filters: ReactNode;
  /** What stands over the table: figures. */
  readonly summary?: ReactNode;
  /** More notes, for a report whose rows don't say what is left out. */
  readonly notesFrom?: Query<ReadonlyArray<ReportNote>>;
  /** What the screen alone shows over the notes and the table, and under them. */
  readonly above?: (data: A) => ReactNode;
  readonly below?: (data: A) => ReactNode;
  /** How to read the report: there before it has loaded. */
  readonly footer?: ReactNode;
  /** More space between its parts, for a report with a chart or a second table. */
  readonly roomy?: boolean;
}

const noNotes: Query<ReadonlyArray<ReportNote>> = Atom.make(AsyncResult.success([]));
const noParameters = (): Parameters => [];

/**
 * A report's page: a header with Print (a PDF with the parameters) and Download CSV, the filters
 * (screen only), what the figures leave out, and the table.
 */
export function ReportPage<A, T>(props: ReportPageProps<A, T>) {
  const { title, description, atom, content, notesFrom, above, below } = props;
  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title={title}
        description={description}
        actions={
          <ClientOnly
            fallback={<ReportActions filename="" columns={[]} rows={undefined} print={undefined} />}
          >
            <LoadedActions {...props} />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ListHead className="print:hidden">
          <FilterBar>{props.filters}</FilterBar>
        </ListHead>
        {props.summary}
        {notesFrom && (
          <QueryView atom={notesFrom} loading={null}>
            {(notes) => <ReportNotes notes={notes} />}
          </QueryView>
        )}
        <QueryView atom={atom}>
          {(data) => {
            const { rows, columns, rowKey, groupBy, empty, first, notes = [] } = content(data);
            return (
              <div className={props.roomy ? "space-y-6" : "space-y-4"}>
                {above?.(data)}
                {first && (
                  <ReportTable
                    label={first.label ?? title}
                    rows={first.rows}
                    columns={first.columns}
                    rowKey={first.rowKey}
                  />
                )}
                <ReportNotes notes={notes} />
                <ReportTable
                  label={title}
                  rows={rows}
                  columns={columns}
                  rowKey={rowKey}
                  groupBy={groupBy}
                  empty={empty}
                />
                {below?.(data)}
              </div>
            );
          }}
        </QueryView>
        {props.footer}
      </Panel>
    </Page>
  );
}

function LoadedActions<A, T>({
  title,
  description,
  filename,
  atom,
  content,
  parameters,
  useMoreParameters = noParameters,
  notesFrom = noNotes,
}: ReportPageProps<A, T>) {
  const result = useAtomValue(atom);
  const more = useAtomValue(notesFrom);
  const moreParameters = useMoreParameters();
  // Not before its notes: a copy never leaves out what the figures are missing.
  if (!AsyncResult.isSuccess(result) || !AsyncResult.isSuccess(more)) {
    return <ReportActions filename={filename} columns={[]} rows={undefined} print={undefined} />;
  }
  const report = content(result.value);
  return (
    <ReportActions
      filename={filename}
      columns={report.csvColumns ?? report.columns}
      rows={report.rows}
      print={{
        title,
        description,
        parameters: [...parameters, ...moreParameters, ...(report.parameters ?? [])],
        notes: [...more.value, ...(report.notes ?? [])],
        tables: [...(report.first ? [report.first] : []), printTable({ label: title, ...report })],
      }}
    />
  );
}
