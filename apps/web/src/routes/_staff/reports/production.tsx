import { useAtomValue } from "@effect/atom-react";
import type { ProductionReportLine } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Page, PageHeader, Panel } from "@/components/app/page";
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
  roundTo,
} from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { date, formatInteger, formatNumber } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { productionReportQuery } from "@/rpc/production-reports";

const groupings = ["day", "machine", "operator"] as const;
type Grouping = (typeof groupings)[number];

const productionReportSearch = searchParams({
  from: string,
  to: string,
  machine: string,
  group: literal(groupings),
});

export const Route = createFileRoute("/_staff/reports/production")({
  validateSearch: productionReportSearch,
  component: ProductionReportPage,
});

type Line = ProductionReportLine;

const sumOf = (rows: ReadonlyArray<Line>, pick: (l: Line) => number) =>
  rows.reduce((total, l) => total + pick(l), 0);

/** Good quantity per run hour; null without run time. */
const perRunHour = (good: number, run: number) => (run > 0 ? Math.round(good / run) : null);

const operatorText = (l: Line) =>
  l.operatorCode ? `${l.operatorCode}${l.operatorName ? ` ${l.operatorName}` : ""}` : "";

/**
 * OrderlineBOX's Production Report (PCKp073): what each operator booked on each machine,
 * job and day, with setup, run and down hours, passes and area.
 */
const columns: ReadonlyArray<ReportColumn<Line>> = [
  { header: "Date", value: (l) => l.day, cell: (l) => date(l.day) },
  {
    header: "Operator",
    value: (l) => [operatorText(l), ...(l.helperNames ?? [])].filter(Boolean).join(" + "),
  },
  {
    header: "Crew",
    value: (l) => l.crewSize ?? "",
    numeric: true,
  },
  { header: "Machine", value: (l) => l.machineCode },
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
  { header: "Op", value: (l) => [l.seq, l.operationCode].filter(Boolean).join(" ") },
  { header: "Customer PO", value: (l) => l.customerPo, className: "max-w-40 truncate" },
  {
    header: "Order",
    value: (l) => (l.orderNo === null ? "" : `${l.orderNo}/${l.lineNo}`),
  },
  { header: "Item", value: (l) => l.partNo },
  { header: "Customer ref", value: (l) => l.customerRef, className: "max-w-48 truncate" },
  { header: "Customer", value: (l) => l.customerName ?? "", className: "max-w-48 truncate" },
  {
    header: "Setup h",
    value: (l) => l.setupHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  { header: "Run h", value: (l) => l.runHours, numeric: true, format: formatHours, total: "sum" },
  { header: "Down h", value: (l) => l.downHours, numeric: true, format: formatHours, total: "sum" },
  { header: "Good", value: (l) => l.goodQty, numeric: true, format: formatInteger, total: "sum" },
  { header: "Scrap", value: (l) => l.scrapQty, numeric: true, format: formatInteger, total: "sum" },
  {
    header: "Good per run h",
    value: (l) => perRunHour(l.goodQty, l.runHours),
    numeric: true,
    format: formatInteger,
    // A crew's work has no hours: counting it would lift the rate.
    total: (rows) => {
      const timed = rows.filter((l) => l.crewSize === null);
      return perRunHour(
        sumOf(timed, (l) => l.goodQty),
        sumOf(timed, (l) => l.runHours),
      );
    },
  },
  {
    header: "Sq ft",
    value: (l) => l.areaSqFt,
    numeric: true,
    format: (v) => formatNumber(roundTo(v, 0)),
    total: "sum",
  },
];

const groupBy: Record<Grouping, ReportGrouping<Line>> = {
  day: { key: (l) => l.day, label: (rows) => date(rows[0]!.day) },
  machine: {
    key: (l) => l.machineCode,
    label: (rows) => `${rows[0]!.machineCode} ${rows[0]!.machineDescription}`,
  },
  operator: {
    key: (l) => l.operatorCode ?? "~",
    label: (rows) => operatorText(rows[0]!) || "No operator named",
  },
};

const groupLabels: ReadonlyArray<readonly [Grouping, string]> = [
  ["day", "Day"],
  ["machine", "Machine"],
  ["operator", "Operator"],
];

const lineKey = (l: Line) => `${l.day}-${l.operatorCode}-${l.crewSize}-${l.woNo}-${l.seq}`;

function ProductionReportPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = productionReportQuery(reportInput(search));
  const grouping = search.group ?? "day";

  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Dates", rangeText(search)],
    ["Machine", search.machine ?? "All"],
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title="Production report"
        description="Quantities and hours booked, by day, operator, machine and job."
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={columns} rows={undefined} print={undefined} />
            }
          >
            <Actions atom={atom} search={search} facts={facts} by={grouping} />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ProductionReportFilters search={search} setSearch={setSearch}>
          <SelectFilter
            label="Group by"
            value={search.group === "day" ? undefined : search.group}
            options={groupLabels.filter(([g]) => g !== "day")}
            allLabel="Day"
            onChange={(group) => setSearch({ group })}
          />
        </ProductionReportFilters>
        <QueryView atom={atom}>
          {(rows) => (
            <ReportTable
              label="Production report"
              rows={rows}
              columns={columns}
              rowKey={lineKey}
              groupBy={groupBy[grouping]}
              empty="Nothing was booked on these dates."
            />
          )}
        </QueryView>
      </Panel>
    </Page>
  );
}

function Actions({
  atom,
  search,
  facts,
  by,
}: {
  readonly atom: ReturnType<typeof productionReportQuery>;
  readonly search: ProductionReportSearch;
  readonly facts: ReadonlyArray<readonly [string, string]>;
  /** How the screen groups the rows, as the print does. */
  readonly by: Grouping;
}) {
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  const { from, to } = reportInput(search);
  return (
    <ReportActions
      filename={`production-report-${from}-to-${to}${search.machine ? `-${search.machine}` : ""}`}
      columns={columns}
      rows={rows}
      print={
        rows && {
          title: "Production report",
          description: "Quantities and hours booked, by day, operator, machine and job.",
          parameters: facts,
          tables: [
            printTable({
              columns,
              rows,
              rowKey: lineKey,
              groupBy: groupBy[by],
              empty: "Nothing was booked on these dates.",
            }),
          ],
        }
      }
    />
  );
}
