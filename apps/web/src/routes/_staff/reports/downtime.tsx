import { useAtomValue } from "@effect/atom-react";
import type { DowntimeLine } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { RankChart } from "@/components/charts/charts";
import { SelectFilter } from "@/components/filters";
import { JobLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import {
  ProductionReportFilters,
  type ProductionReportSearch,
  rangeText,
  reportInput,
} from "@/components/report/production-filters";
import {
  formatHours,
  ReportActions,
  type ReportColumn,
  type ReportGrouping,
  ReportTable,
} from "@/components/report/report";
import { noLabourRateNotes } from "@/components/report/report-notes";
import { printTable } from "@/components/report/report-print";
import { ReportNotes } from "@/components/report/valuation-notes";
import { useAccess } from "@/lib/access";
import { date, formatInteger, formatMoney } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { productionDowntimeQuery } from "@/rpc/production-reports";

const groupings = ["reason", "machine"] as const;
type Grouping = (typeof groupings)[number];

const downtimeSearch = searchParams({
  from: day,
  to: day,
  machine: string,
  group: literal(groupings),
});

export const Route = createFileRoute("/_staff/reports/downtime")({
  validateSearch: downtimeSearch,
  component: DowntimePage,
});

type Line = DowntimeLine;

const reasonText = (l: Line) =>
  l.reasonCode ? (l.reasonDescription ?? l.reasonCode) : "No reason given";
const machineText = (l: Line) => `${l.machineCode} ${l.machineDescription}`;
const operatorText = (l: Line) =>
  l.operatorCode ? `${l.operatorCode}${l.operatorName ? ` ${l.operatorName}` : ""}` : "";

const columnsFor = (showCosts: boolean): ReadonlyArray<ReportColumn<Line>> => [
  { header: "Date", value: (l) => l.day, cell: (l) => date(l.day) },
  { header: "Machine", value: (l) => l.machineCode },
  { header: "Reason", value: reasonText },
  { header: "Operator", value: operatorText },
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
  { header: "Op", value: (l) => [l.seq, l.operationCode].filter(Boolean).join(" ") },
  { header: "Customer PO", value: (l) => l.customerPo, className: "max-w-44 truncate" },
  { header: "Item", value: (l) => l.partNo, className: "max-w-48 truncate" },
  { header: "Stops", value: (l) => l.stops, numeric: true, format: formatInteger, total: "sum" },
  { header: "Down h", value: (l) => l.downHours, numeric: true, format: formatHours, total: "sum" },
  ...(showCosts
    ? [
        {
          header: "Cost",
          value: (l: Line) => (l.downCost === 0 && l.noLabourRate ? "No rate" : (l.downCost ?? 0)),
          numeric: true,
          format: formatMoney,
          total: "sum",
        } satisfies ReportColumn<Line>,
      ]
    : []),
];

const groupBy = (by: Grouping): ReportGrouping<Line> =>
  by === "reason"
    ? { key: (l) => l.reasonCode ?? "~", label: (rows) => reasonText(rows[0]!) }
    : { key: (l) => l.machineCode, label: (rows) => machineText(rows[0]!) };

/** Down hours by a key, biggest first. */
const ranked = (lines: ReadonlyArray<Line>, label: (l: Line) => string) => {
  const byLabel = new Map<string, number>();
  for (const l of lines) byLabel.set(label(l), (byLabel.get(label(l)) ?? 0) + l.downHours);
  return [...byLabel]
    .map(([name, value]) => ({ label: name, value: Math.round(value * 100) / 100 }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value);
};

const DESCRIPTION =
  "Down hours booked against jobs, by reason and by machine, biggest first. A correction counts on the day of the booking it corrects, for that booking's reason.";

const notesOf = (lines: ReadonlyArray<Line>, showCosts: boolean) =>
  showCosts
    ? noLabourRateNotes(
        lines.filter((l) => l.noLabourRate).map((l) => l.machineCode),
        "the cost of their down hours leaves the crew out and reads too low",
      )
    : [];

const lineKey = (l: Line) =>
  `${l.day}-${l.machineCode}-${l.reasonCode}-${l.operatorCode}-${l.woNo}-${l.seq}`;

/**
 * Downtime by reason and machine: the down hours booked over a range, biggest first, with
 * the bookings behind them. OrderlineBOX keeps downtime on its bookings but has no report
 * of it; this follows rl-erp's downtime pareto.
 */
function DowntimePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showCosts = useAccess().can("costs.view");
  const atom = productionDowntimeQuery(reportInput(search));
  const by = search.group ?? "reason";
  const columns = columnsFor(showCosts);

  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Dates", rangeText(search)],
    ["Machine", search.machine ?? "All"],
    ["By", by === "reason" ? "Reason" : "Machine"],
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title="Downtime"
        description={DESCRIPTION}
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={columns} rows={undefined} print={undefined} />
            }
          >
            <Actions
              atom={atom}
              search={search}
              facts={facts}
              by={by}
              columns={columns}
              showCosts={showCosts}
            />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ProductionReportFilters search={search} setSearch={setSearch}>
          <SelectFilter
            label="By"
            value={search.group}
            options={[["machine", "Machine"]]}
            allLabel="Reason"
            onChange={(next) => setSearch({ group: next })}
          />
        </ProductionReportFilters>
        <QueryView atom={atom}>
          {(lines) => {
            const reasons = ranked(lines, reasonText);
            const machines = ranked(lines, machineText);
            return (
              <div className="space-y-6">
                {lines.length > 0 && (
                  <div className="grid gap-6 lg:grid-cols-2 print:hidden">
                    <section aria-label="Down hours by reason" className="space-y-2">
                      <h2 className="text-sm font-semibold">By reason</h2>
                      <RankChart
                        data={reasons}
                        ariaLabel="Down hours by reason"
                        valueLabel="Down hours"
                        format={formatHours}
                        rowHeight={32}
                      />
                    </section>
                    <section aria-label="Down hours by machine" className="space-y-2">
                      <h2 className="text-sm font-semibold">By machine</h2>
                      <RankChart
                        data={machines}
                        ariaLabel="Down hours by machine"
                        valueLabel="Down hours"
                        format={formatHours}
                        rowHeight={32}
                      />
                    </section>
                  </div>
                )}
                <ReportNotes notes={notesOf(lines, showCosts)} />
                <ReportTable
                  label="Downtime"
                  rows={lines}
                  columns={columns}
                  rowKey={lineKey}
                  groupBy={groupBy(by)}
                  empty="No down hours were booked on these dates."
                />
                {showCosts && lines.length > 0 && (
                  <p className="text-muted-foreground text-xs">
                    Cost is the down hours at the machine's standard rates: the operation's crew at
                    the labour rate, plus the fixed overhead rate.
                  </p>
                )}
              </div>
            );
          }}
        </QueryView>
      </Panel>
    </Page>
  );
}

function Actions({
  atom,
  search,
  columns,
  facts,
  by,
  showCosts,
}: {
  readonly atom: ReturnType<typeof productionDowntimeQuery>;
  readonly search: ProductionReportSearch;
  readonly columns: ReadonlyArray<ReportColumn<Line>>;
  readonly facts: ReadonlyArray<readonly [string, string]>;
  /** How the screen groups the rows, as the print does. */
  readonly by: Grouping;
  readonly showCosts: boolean;
}) {
  const result = useAtomValue(atom);
  const lines = AsyncResult.isSuccess(result) ? result.value : undefined;
  const { from, to } = reportInput(search);
  return (
    <ReportActions
      filename={`downtime-${from}-to-${to}`}
      columns={columns}
      rows={lines}
      print={
        lines && {
          title: "Downtime",
          description: DESCRIPTION,
          parameters: facts,
          notes: notesOf(lines, showCosts),
          tables: [
            printTable({
              columns,
              rows: lines,
              rowKey: lineKey,
              groupBy: groupBy(by),
              empty: "No down hours were booked on these dates.",
            }),
          ],
        }
      }
    />
  );
}
