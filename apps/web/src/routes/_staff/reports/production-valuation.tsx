import type { ValuationLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CheckboxFilter, SelectFilter } from "@/components/filters";
import { byMachine, orderColumns } from "@/components/report/production-columns";
import {
  ProductionFilters,
  productionParameters,
  reportInput,
} from "@/components/report/production-filters";
import { type ReportColumn, type ReportGrouping, roundTo } from "@/components/report/report";
import { count, hours, jobColumn, money, wholeSqFt } from "@/components/report/report-columns";
import { rangeFilename } from "@/components/report/report-filters";
import { noLabourRateNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { boolean, day, literal, searchParams, string } from "@/lib/search-params";
import { productionValuationQuery } from "@/rpc/production-reports";

const analyses = ["machine", "job"] as const;

export const Route = createFileRoute("/_staff/reports/production-valuation")({
  validateSearch: searchParams({
    from: day,
    to: day,
    machine: string,
    by: literal(analyses),
    fullCrew: boolean,
  }),
  component: ProductionValuationPage,
});

const hasNoRate = (l: ValuationLine) => l.noLabourRate && l.stdLabourHours > 0;

/**
 * OrderlineBOX's Production Valuation (PCKp063): the standard value of what was made, per
 * machine and job: standard machine and crew hours at the machine's labour and fixed
 * overhead rates.
 */
const columns: ReadonlyArray<ReportColumn<ValuationLine>> = [
  { header: "Machine", value: (l) => l.machineCode },
  jobColumn,
  ...orderColumns,
  { header: "Good", value: (l) => l.goodQty, ...count },
  { header: "Sq ft", value: (l) => l.areaSqFt, ...wholeSqFt },
  { header: "Std machine h", value: (l) => l.stdMachineHours, ...hours },
  { header: "Std labour h", value: (l) => l.stdLabourHours, ...hours },
  { header: "Labour value", value: (l) => (hasNoRate(l) ? "No rate" : l.labourValue), ...money },
  { header: "Fixed overhead", value: (l) => l.fixedOverheadValue, ...money },
  {
    header: "Total value",
    value: (l) => roundTo(l.labourValue + l.fixedOverheadValue),
    ...money,
  },
];

const groupBy: Record<(typeof analyses)[number], ReportGrouping<ValuationLine>> = {
  machine: byMachine,
  job: {
    key: (l) => String(l.woNo),
    label: (rows) => {
      const first = rows[0]!;
      return [`Job ${first.woNo}`, first.partNo, first.customerName].filter(Boolean).join(" · ");
    },
  },
};

function ProductionValuationPage() {
  const [search, setSearch] = useReportSearch(Route);
  const by = search.by ?? "machine";
  return (
    <ReportPage
      title="Production valuation"
      description="The standard labour and overhead value of what was made, by machine or by job."
      filename={rangeFilename("production-valuation", search)}
      atom={productionValuationQuery({
        ...reportInput(search),
        ...(search.fullCrew ? { fullCrewInSetup: true } : {}),
      })}
      content={(rows) => ({
        rows,
        columns,
        rowKey: (l: ValuationLine) => `${l.machineCode}-${l.woNo}`,
        groupBy: groupBy[by],
        notes: noLabourRateNotes(
          rows.filter(hasNoRate).map((l) => l.machineCode),
          "their hours are valued at $0.00 and the totals read too low",
        ),
        empty: "Nothing was made on these dates.",
      })}
      parameters={[
        ...productionParameters(search),
        ["By", by === "machine" ? "Machine" : "Job"],
        ["Setup crew", search.fullCrew ? "Full crew" : "One person"],
      ]}
      filters={
        <>
          <ProductionFilters search={search} setSearch={setSearch} />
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
        </>
      }
    />
  );
}
