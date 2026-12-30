import { useAtomValue } from "@effect/atom-react";
import type { MachineOutput, ProductionWaste, WasteLine } from "@rl-one/domain";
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
  ReportActions,
  type ReportColumn,
  type ReportGrouping,
  ReportTable,
} from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { date, formatInteger, formatNumber, formatPercent } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { productionWasteQuery } from "@/rpc/production-reports";

const groupings = ["machine", "reason"] as const;
type Grouping = (typeof groupings)[number];

const wasteSearch = searchParams({
  from: string,
  to: string,
  machine: string,
  group: literal(groupings),
});

export const Route = createFileRoute("/_staff/reports/waste")({
  validateSearch: wasteSearch,
  component: WastePage,
});

type Line = WasteLine;

const reasonText = (l: Line) =>
  l.reasonCode ? (l.reasonDescription ?? l.reasonCode) : "No reason given";
const operatorText = (l: Line) =>
  l.operatorCode ? `${l.operatorCode}${l.operatorName ? ` ${l.operatorName}` : ""}` : "";

/** Scrap as a share of all that was made; null when nothing was. */
const scrapRate = (good: number, scrap: number) =>
  good + scrap > 0 ? scrap / (good + scrap) : null;

const columns: ReadonlyArray<ReportColumn<Line>> = [
  { header: "Date", value: (l) => l.day, cell: (l) => date(l.day) },
  { header: "Machine", value: (l) => l.machineCode },
  { header: "Reason", value: reasonText },
  { header: "Operator", value: operatorText },
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
  { header: "Op", value: (l) => [l.seq, l.operationCode].filter(Boolean).join(" ") },
  { header: "Customer PO", value: (l) => l.customerPo, className: "max-w-32 truncate" },
  { header: "Item", value: (l) => l.partNo, className: "max-w-48 truncate" },
  { header: "Scrap", value: (l) => l.scrapQty, numeric: true, format: formatInteger, total: "sum" },
  {
    header: "Scrap sq ft",
    value: (l) => l.scrapAreaSqFt,
    numeric: true,
    format: formatNumber,
    total: "sum",
  },
];

const machineColumns: ReadonlyArray<ReportColumn<MachineOutput>> = [
  { header: "Machine", value: (m) => m.machineCode },
  { header: "Description", value: (m) => m.machineDescription },
  { header: "Good", value: (m) => m.goodQty, numeric: true, format: formatInteger, total: "sum" },
  { header: "Scrap", value: (m) => m.scrapQty, numeric: true, format: formatInteger, total: "sum" },
  {
    header: "Scrap %",
    value: (m) => scrapRate(m.goodQty, m.scrapQty),
    numeric: true,
    format: formatPercent,
    total: (rows) =>
      scrapRate(
        rows.reduce((t, m) => t + m.goodQty, 0),
        rows.reduce((t, m) => t + m.scrapQty, 0),
      ),
  },
];

const groupBy = (by: Grouping, report: ProductionWaste): ReportGrouping<Line> => {
  if (by === "reason") {
    return { key: (l) => l.reasonCode ?? "~", label: (rows) => reasonText(rows[0]!) };
  }
  const output = new Map(report.machines.map((m) => [m.machineCode, m]));
  return {
    key: (l) => l.machineCode,
    label: (rows) => {
      const first = rows[0]!;
      const m = output.get(first.machineCode);
      const rate = m ? scrapRate(m.goodQty, m.scrapQty) : null;
      return [
        `${first.machineCode} ${first.machineDescription}`,
        rate === null ? null : `${formatPercent(rate)} scrap`,
      ]
        .filter(Boolean)
        .join(" · ");
    },
  };
};

const DESCRIPTION =
  "Scrap booked against jobs, by machine and by waste reason. Scrap % is scrap over good plus scrap on the machine, whatever the reason.";

const lineKey = (l: Line) =>
  `${l.day}-${l.machineCode}-${l.reasonCode}-${l.operatorCode}-${l.woNo}-${l.seq}`;

/**
 * Waste by machine and reason: the scrap booked over a range, and each machine's scrap
 * rate. OrderlineBOX records scrap on its bookings with no report of it by reason.
 */
function WastePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = productionWasteQuery(reportInput(search));
  const by = search.group ?? "machine";

  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Dates", rangeText(search)],
    ["Machine", search.machine ?? "All"],
    ["By", by === "reason" ? "Reason" : "Machine"],
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title="Waste"
        description={DESCRIPTION}
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={columns} rows={undefined} print={undefined} />
            }
          >
            <Actions atom={atom} search={search} facts={facts} by={by} />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ProductionReportFilters search={search} setSearch={setSearch}>
          <SelectFilter
            label="By"
            value={search.group}
            options={[["reason", "Reason"]]}
            allLabel="Machine"
            onChange={(next) => setSearch({ group: next })}
          />
        </ProductionReportFilters>
        <QueryView atom={atom}>
          {(report) => (
            <div className="space-y-6">
              {report.machines.length > 0 && (
                <ReportTable
                  label="Scrap by machine"
                  rows={report.machines}
                  columns={machineColumns}
                  rowKey={(m) => m.machineCode}
                />
              )}
              <ReportTable
                label="Waste"
                rows={report.lines}
                columns={columns}
                rowKey={lineKey}
                groupBy={groupBy(by, report)}
                empty="No scrap was booked on these dates."
              />
            </div>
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
  readonly atom: ReturnType<typeof productionWasteQuery>;
  readonly search: ProductionReportSearch;
  readonly facts: ReadonlyArray<readonly [string, string]>;
  /** How the screen groups the rows, as the print does. */
  readonly by: Grouping;
}) {
  const result = useAtomValue(atom);
  const report = AsyncResult.isSuccess(result) ? result.value : undefined;
  const { from, to } = reportInput(search);
  return (
    <ReportActions
      filename={`waste-${from}-to-${to}`}
      columns={columns}
      rows={report?.lines}
      print={
        report && {
          title: "Waste",
          description: DESCRIPTION,
          parameters: facts,
          tables: [
            ...(report.machines.length > 0
              ? [
                  printTable({
                    label: "Scrap by machine",
                    columns: machineColumns,
                    rows: report.machines,
                    rowKey: (m) => m.machineCode,
                  }),
                ]
              : []),
            printTable({
              label: "Waste",
              columns,
              rows: report.lines,
              rowKey: lineKey,
              groupBy: groupBy(by, report),
              empty: "No scrap was booked on these dates.",
            }),
          ],
        }
      }
    />
  );
}
