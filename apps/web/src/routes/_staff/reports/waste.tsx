import type { MachineOutput, ProductionWaste, WasteLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SelectFilter } from "@/components/filters";
import {
  byReason,
  machineText,
  reasonColumns,
  reasonKey,
} from "@/components/report/production-columns";
import {
  ProductionFilters,
  productionParameters,
  reportInput,
} from "@/components/report/production-filters";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { count } from "@/components/report/report-columns";
import { rangeFilename } from "@/components/report/report-filters";
import { ReportPage } from "@/components/report/report-page";
import { printTable } from "@/components/report/report-print";
import { useReportSearch } from "@/components/report/use-report-search";
import { formatNumber, formatPercent } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { productionWasteQuery } from "@/rpc/production-reports";

export const Route = createFileRoute("/_staff/reports/waste")({
  validateSearch: searchParams({
    from: day,
    to: day,
    machine: string,
    group: literal(["machine", "reason"] as const),
  }),
  component: WastePage,
});

/** Scrap as a share of all that was made; null when nothing was. */
const scrapRate = (good: number, scrap: number) =>
  good + scrap > 0 ? scrap / (good + scrap) : null;

const columns: ReadonlyArray<ReportColumn<WasteLine>> = [
  ...reasonColumns,
  { header: "Scrap", value: (l) => l.scrapQty, ...count },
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
  { header: "Good", value: (m) => m.goodQty, ...count },
  { header: "Scrap", value: (m) => m.scrapQty, ...count },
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

/** Each machine with its scrap rate. */
const byMachine = ({ machines }: ProductionWaste): ReportGrouping<WasteLine> => ({
  key: (l) => l.machineCode,
  label: (rows) => {
    const first = rows[0]!;
    const m = machines.find((machine) => machine.machineCode === first.machineCode);
    const rate = m ? scrapRate(m.goodQty, m.scrapQty) : null;
    return `${machineText(first)}${rate === null ? "" : ` · ${formatPercent(rate)} scrap`}`;
  },
});

/**
 * Waste by machine and reason: the scrap booked over a range, and each machine's scrap
 * rate. OrderlineBOX records scrap on its bookings with no report of it by reason.
 */
function WastePage() {
  const [search, setSearch] = useReportSearch(Route);
  const byReasons = search.group === "reason";
  return (
    <ReportPage
      title="Waste"
      description="Scrap booked against jobs, by machine and by waste reason. Scrap % is scrap over good plus scrap on the machine, whatever the reason."
      filename={rangeFilename("waste", search)}
      atom={productionWasteQuery(reportInput(search))}
      roomy
      content={(report) => ({
        rows: report.lines,
        columns,
        rowKey: reasonKey,
        groupBy: byReasons ? byReason : byMachine(report),
        empty: "No scrap was booked on these dates.",
        first:
          report.machines.length > 0
            ? printTable({
                label: "Scrap by machine",
                columns: machineColumns,
                rows: report.machines,
                rowKey: (m) => m.machineCode,
              })
            : undefined,
      })}
      parameters={[...productionParameters(search), ["By", byReasons ? "Reason" : "Machine"]]}
      filters={
        <>
          <ProductionFilters search={search} setSearch={setSearch} />
          <SelectFilter
            label="By"
            value={search.group}
            options={[["reason", "Reason"]]}
            allLabel="Machine"
            onChange={(next) => setSearch({ group: next })}
          />
        </>
      }
    />
  );
}
