import { useAtomValue } from "@effect/atom-react";
import type { ValuationLine } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { CheckboxFilter, SelectFilter } from "@/components/filters";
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
import { noLabourRateNotes } from "@/components/report/report-notes";
import { printTable } from "@/components/report/report-print";
import { ReportNotes } from "@/components/report/valuation-notes";
import { formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { boolean, day, literal, searchParams, string } from "@/lib/search-params";
import { productionValuationQuery } from "@/rpc/production-reports";

const analyses = ["machine", "job"] as const;
type Analysis = (typeof analyses)[number];

const valuationSearch = searchParams({
  from: day,
  to: day,
  machine: string,
  by: literal(analyses),
  fullCrew: boolean,
});

export const Route = createFileRoute("/_staff/reports/production-valuation")({
  validateSearch: valuationSearch,
  component: ProductionValuationPage,
});

type Line = ValuationLine;

/**
 * OrderlineBOX's Production Valuation (PCKp063): the standard value of what was made, per
 * machine and job: standard machine and crew hours at the machine's labour and fixed
 * overhead rates.
 */
const columns: ReadonlyArray<ReportColumn<Line>> = [
  { header: "Machine", value: (l) => l.machineCode },
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
  { header: "Customer PO", value: (l) => l.customerPo, className: "max-w-44 truncate" },
  {
    header: "Order",
    value: (l) => (l.orderNo === null ? "" : `${l.orderNo}/${l.lineNo}`),
  },
  { header: "Item", value: (l) => l.partNo },
  { header: "Customer ref", value: (l) => l.customerRef, className: "max-w-48 truncate" },
  { header: "Customer", value: (l) => l.customerName ?? "", className: "max-w-48 truncate" },
  { header: "Good", value: (l) => l.goodQty, numeric: true, format: formatInteger, total: "sum" },
  {
    header: "Sq ft",
    value: (l) => l.areaSqFt,
    numeric: true,
    format: (v) => formatNumber(roundTo(v, 0)),
    total: "sum",
  },
  {
    header: "Std machine h",
    value: (l) => l.stdMachineHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  {
    header: "Std labour h",
    value: (l) => l.stdLabourHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  {
    header: "Labour value",
    value: (l) => (l.noLabourRate && l.stdLabourHours > 0 ? "No rate" : l.labourValue),
    numeric: true,
    format: formatMoney,
    total: "sum",
  },
  {
    header: "Fixed overhead",
    value: (l) => l.fixedOverheadValue,
    numeric: true,
    format: formatMoney,
    total: "sum",
  },
  {
    header: "Total value",
    value: (l) => roundTo(l.labourValue + l.fixedOverheadValue),
    numeric: true,
    format: formatMoney,
    total: "sum",
  },
];

const groupBy: Record<Analysis, ReportGrouping<Line>> = {
  machine: {
    key: (l) => l.machineCode,
    label: (rows) => `${rows[0]!.machineCode} ${rows[0]!.machineDescription}`,
  },
  job: {
    key: (l) => String(l.woNo),
    label: (rows) => {
      const first = rows[0]!;
      return [`Job ${first.woNo}`, first.partNo, first.customerName].filter(Boolean).join(" · ");
    },
  },
};

const lineKey = (l: Line) => `${l.machineCode}-${l.woNo}`;

const notesOf = (rows: ReadonlyArray<Line>) =>
  noLabourRateNotes(
    rows.filter((l) => l.noLabourRate && l.stdLabourHours > 0).map((l) => l.machineCode),
    "their hours are valued at $0.00 and the totals read too low",
  );

function ProductionValuationPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = productionValuationQuery({
    ...reportInput(search),
    ...(search.fullCrew ? { fullCrewInSetup: true } : {}),
  });
  const by = search.by ?? "machine";

  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Dates", rangeText(search)],
    ["Machine", search.machine ?? "All"],
    ["By", by === "machine" ? "Machine" : "Job"],
    ["Setup crew", search.fullCrew ? "Full crew" : "One person"],
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title="Production valuation"
        description="The standard labour and overhead value of what was made, by machine or by job."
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
            value={search.by}
            options={[["job", "Job"]]}
            allLabel="Machine"
            onChange={(next) => setSearch({ by: next })}
          />
          <CheckboxFilter
            label="Full crew in setup"
            checked={search.fullCrew ?? false}
            onChange={(fullCrew) => setSearch({ fullCrew: fullCrew || undefined })}
          />
        </ProductionReportFilters>
        <QueryView atom={atom}>
          {(rows) => (
            <div className="space-y-4">
              <ReportNotes notes={notesOf(rows)} />
              <ReportTable
                label="Production valuation"
                rows={rows}
                columns={columns}
                rowKey={lineKey}
                groupBy={groupBy[by]}
                empty="Nothing was made on these dates."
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
  readonly atom: ReturnType<typeof productionValuationQuery>;
  readonly search: ProductionReportSearch;
  readonly facts: ReadonlyArray<readonly [string, string]>;
  /** How the screen groups the rows, as the print does. */
  readonly by: Analysis;
}) {
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  const { from, to } = reportInput(search);
  return (
    <ReportActions
      filename={`production-valuation-${from}-to-${to}`}
      columns={columns}
      rows={rows}
      print={
        rows && {
          title: "Production valuation",
          description:
            "The standard labour and overhead value of what was made, by machine or by job.",
          parameters: facts,
          notes: notesOf(rows),
          tables: [
            printTable({
              columns,
              rows,
              rowKey: lineKey,
              groupBy: groupBy[by],
              empty: "Nothing was made on these dates.",
            }),
          ],
        }
      }
    />
  );
}
