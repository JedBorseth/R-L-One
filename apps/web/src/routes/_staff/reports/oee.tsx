import { useAtomValue } from "@effect/atom-react";
import type { MachineOee } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Page, PageHeader, Panel } from "@/components/app/page";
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
  ReportTable,
} from "@/components/report/report";
import type { ReportNote } from "@/components/report/report-notes";
import { printTable } from "@/components/report/report-print";
import { ReportNotes } from "@/components/report/valuation-notes";
import { formatInteger, formatPercent } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { productionOeeQuery } from "@/rpc/production-reports";

const oeeSearch = searchParams({ from: day, to: day, machine: string });

export const Route = createFileRoute("/_staff/reports/oee")({
  validateSearch: oeeSearch,
  component: OeePage,
});

type Row = MachineOee;

const sumOf = (rows: ReadonlyArray<Row>, pick: (r: Row) => number) =>
  rows.reduce((t, r) => t + pick(r), 0);

/** Whole percent; the CSV keeps the fraction. */
const percent = (value: number) => formatPercent(value);

/** The totals row's OEE: each machine's weighted by planned hours, as the server's plant OEE. */
const weightedOee = (rows: ReadonlyArray<Row>) => {
  const rated = rows.filter((r) => r.oee !== null);
  const planned = sumOf(rated, (r) => r.plannedHours);
  // To four places, as the server rounds the plant OEE shown above the table.
  return planned > 0
    ? Math.round((sumOf(rated, (r) => (r.oee ?? 0) * r.plannedHours) / planned) * 1e4) / 1e4
    : null;
};

/** Machines that made something with no run speed on any of their steps: no OEE to work out. */
const notesOf = (rows: ReadonlyArray<Row>): ReadonlyArray<ReportNote> => {
  const without = rows.filter((r) => r.goodQty + r.scrapQty > 0 && r.standardRunHours === 0);
  return without.length === 0
    ? []
    : [
        {
          text: `${without.length === 1 ? "1 machine has" : `${formatInteger(without.length)} machines have`} no OEE and ${without.length === 1 ? "is" : "are"} left out of the plant's: the steps had no run speed. Set one in Setup, Machines:`,
          machines: without.map((r) => r.machineCode),
        },
      ];
};

const DESCRIPTION =
  "Overall equipment effectiveness: how much of each machine's planned time went into good work at its standard speed.";

const columns: ReadonlyArray<ReportColumn<Row>> = [
  { header: "Machine", value: (r) => r.machineCode },
  { header: "Description", value: (r) => r.machineDescription, className: "max-w-48 truncate" },
  { header: "Days", value: (r) => r.daysWorked, numeric: true, format: formatInteger },
  {
    header: "Hrs avail",
    value: (r) => r.availableHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  {
    header: "Planned h",
    value: (r) => r.plannedHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  {
    header: "Setup h",
    value: (r) => r.setupHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  { header: "Run h", value: (r) => r.runHours, numeric: true, format: formatHours, total: "sum" },
  { header: "Down h", value: (r) => r.downHours, numeric: true, format: formatHours, total: "sum" },
  { header: "Good", value: (r) => r.goodQty, numeric: true, format: formatInteger, total: "sum" },
  { header: "Scrap", value: (r) => r.scrapQty, numeric: true, format: formatInteger, total: "sum" },
  {
    header: "Availability",
    value: (r) => r.availability,
    numeric: true,
    format: percent,
    total: (rows) => {
      const planned = sumOf(rows, (r) => r.plannedHours);
      return planned > 0 ? (planned - sumOf(rows, (r) => r.downHours)) / planned : null;
    },
  },
  {
    header: "Performance",
    value: (r) => r.performance,
    numeric: true,
    format: percent,
  },
  {
    header: "Quality",
    value: (r) => r.quality,
    numeric: true,
    format: percent,
    total: (rows) => {
      const good = sumOf(rows, (r) => r.goodQty);
      const made = good + sumOf(rows, (r) => r.scrapQty);
      return made > 0 ? good / made : null;
    },
  },
  {
    header: "OEE",
    value: (r) => r.oee,
    cell: (r) => <OeeCell value={r.oee} />,
    numeric: true,
    format: percent,
    total: weightedOee,
  },
];

/** The OEE with a bar beside it, so a weak machine stands out down the column. */
function OeeCell({ value }: { readonly value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className="bg-muted h-1 w-12 overflow-hidden rounded-full">
        <span
          className="bg-chart-1 block h-full rounded-full"
          style={{ width: `${Math.min(100, value * 100)}%` }}
        />
      </span>
      <span className="font-medium">{formatPercent(value)}</span>
    </span>
  );
}

/**
 * OEE by machine: availability x performance x quality over a date range, worked out as
 * rl-erp does on RL One's bookings and working calendar. OrderlineBOX has no OEE.
 */
function OeePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = productionOeeQuery(reportInput(search));

  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Dates", rangeText(search)],
    ["Machine", search.machine ?? "All"],
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title="OEE by machine"
        description={DESCRIPTION}
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={columns} rows={undefined} print={undefined} />
            }
          >
            <Actions atom={atom} search={search} facts={facts} />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ProductionReportFilters search={search} setSearch={setSearch} />
        <QueryView atom={atom}>
          {(report) => (
            <div className="space-y-4">
              {report.plantOee !== null && (
                <p className="text-sm">
                  Plant OEE <span className="font-semibold">{formatPercent(report.plantOee)}</span>{" "}
                  <span className="text-muted-foreground">
                    (weighted by planned hours; world class is about 85%, sheet plants typically run
                    45–65%)
                  </span>
                </p>
              )}
              <ReportNotes notes={notesOf(report.machines)} />
              <ReportTable
                label="OEE by machine"
                rows={report.machines}
                columns={columns}
                rowKey={(r) => r.machineCode}
                empty="Nothing was booked on these dates."
              />
              <OeeHelp />
            </div>
          )}
        </QueryView>
      </Panel>
    </Page>
  );
}

/** How each figure is worked out, under the table and on the printout. */
function OeeHelp() {
  return (
    <dl className="text-muted-foreground grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
      <dt className="text-foreground font-medium">Hrs avail</dt>
      <dd>
        Working hours in the range from the working calendar: Tuesday to Friday, and a catch-up
        Monday or overtime day only when the machine ran on it.
      </dd>
      <dt className="text-foreground font-medium">Planned h</dt>
      <dd>
        The calendar's hours on each day the machine had setup, run or down hours booked (the hours
        booked, on a day the calendar has closed), never less than the hours booked. Days it stood
        unstaffed are left out, as operators run one machine at a time.
      </dd>
      <dt className="text-foreground font-medium">Availability</dt>
      <dd>(Planned − down hours) ÷ planned.</dd>
      <dt className="text-foreground font-medium">Performance</dt>
      <dd>
        Good plus scrap at each operation's run speed, over the run hours booked. Setup hours are
        not run time. Operations without a run speed are left out. Over 100% counts as 100% in OEE
        and means the standard speed is probably set too low.
      </dd>
      <dt className="text-foreground font-medium">Quality</dt>
      <dd>Good ÷ (good + scrap).</dd>
      <dt className="text-foreground font-medium">OEE</dt>
      <dd>
        Availability × performance × quality. Hand work booked by crew has no hours, so it is left
        out.
      </dd>
    </dl>
  );
}

function Actions({
  atom,
  search,
  facts,
}: {
  readonly atom: ReturnType<typeof productionOeeQuery>;
  readonly search: ProductionReportSearch;
  readonly facts: ReadonlyArray<readonly [string, string]>;
}) {
  const result = useAtomValue(atom);
  const report = AsyncResult.isSuccess(result) ? result.value : undefined;
  const { from, to } = reportInput(search);
  return (
    <ReportActions
      filename={`oee-${from}-to-${to}`}
      columns={columns}
      rows={report?.machines}
      print={
        report && {
          title: "OEE by machine",
          description: DESCRIPTION,
          parameters: [
            ...facts,
            ...(report.plantOee !== null
              ? ([["Plant OEE", formatPercent(report.plantOee)]] as const)
              : []),
          ],
          notes: notesOf(report.machines),
          tables: [
            printTable({
              columns,
              rows: report.machines,
              rowKey: (r) => r.machineCode,
              empty: "Nothing was booked on these dates.",
            }),
          ],
        }
      }
    />
  );
}
