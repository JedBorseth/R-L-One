import type { DowntimeLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { RankChart } from "@/components/charts/charts";
import { SelectFilter } from "@/components/filters";
import {
  byMachine,
  byReason,
  machineText,
  reasonColumns,
  reasonKey,
  reasonText,
} from "@/components/report/production-columns";
import {
  ProductionFilters,
  productionParameters,
  reportInput,
} from "@/components/report/production-filters";
import { formatHours, type ReportColumn, roundTo } from "@/components/report/report";
import { count, hours, money } from "@/components/report/report-columns";
import { rangeFilename } from "@/components/report/report-filters";
import { noLabourRateNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { productionDowntimeQuery } from "@/rpc/production-reports";

export const Route = createFileRoute("/_staff/reports/downtime")({
  validateSearch: searchParams({
    from: day,
    to: day,
    machine: string,
    group: literal(["reason", "machine"] as const),
  }),
  component: DowntimePage,
});

type Line = DowntimeLine;

const columns: ReadonlyArray<ReportColumn<Line>> = [
  ...reasonColumns,
  { header: "Stops", value: (l) => l.stops, ...count },
  { header: "Down h", value: (l) => l.downHours, ...hours },
];
const costColumn: ReportColumn<Line> = {
  header: "Cost",
  value: (l) => (l.downCost === 0 && l.noLabourRate ? "No rate" : (l.downCost ?? 0)),
  ...money,
};

/** Down hours by reason or by machine, biggest first. */
function DownHoursChart({
  by,
  lines,
  labelOf,
}: {
  readonly by: "reason" | "machine";
  readonly lines: ReadonlyArray<Line>;
  readonly labelOf: (l: Line) => string;
}) {
  const byLabel = new Map<string, number>();
  for (const l of lines) byLabel.set(labelOf(l), (byLabel.get(labelOf(l)) ?? 0) + l.downHours);
  const ranked = [...byLabel]
    .map(([label, downHours]) => ({ label, value: roundTo(downHours) }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value);
  return (
    <section aria-label={`Down hours by ${by}`} className="space-y-2">
      <h2 className="text-sm font-semibold">By {by}</h2>
      <RankChart
        data={ranked}
        ariaLabel={`Down hours by ${by}`}
        valueLabel="Down hours"
        format={formatHours}
        rowHeight={32}
      />
    </section>
  );
}

/**
 * Downtime by reason and machine: the down hours booked over a range, biggest first, with
 * the bookings behind them. OrderlineBOX keeps downtime on its bookings but has no report
 * of it; this follows rl-erp's downtime pareto.
 */
function DowntimePage() {
  const [search, setSearch] = useReportSearch(Route);
  const showCosts = useAccess().can("costs.view");
  const byMachines = search.group === "machine";
  return (
    <ReportPage
      title="Downtime"
      description="Down hours booked against jobs, by reason and by machine, biggest first. A correction counts on the day of the booking it corrects, for that booking's reason."
      filename={rangeFilename("downtime", search)}
      atom={productionDowntimeQuery(reportInput(search))}
      roomy
      above={(lines) =>
        lines.length > 0 && (
          <div className="grid gap-6 lg:grid-cols-2 print:hidden">
            <DownHoursChart by="reason" lines={lines} labelOf={reasonText} />
            <DownHoursChart by="machine" lines={lines} labelOf={machineText} />
          </div>
        )
      }
      content={(rows) => ({
        rows,
        columns: showCosts ? [...columns, costColumn] : columns,
        rowKey: reasonKey,
        groupBy: byMachines ? byMachine : byReason,
        notes: showCosts
          ? noLabourRateNotes(
              rows.filter((l) => l.noLabourRate).map((l) => l.machineCode),
              "the cost of their down hours leaves the crew out and reads too low",
            )
          : [],
        empty: "No down hours were booked on these dates.",
      })}
      below={(lines) =>
        showCosts &&
        lines.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Cost is the down hours at the machine's standard rates: the operation's crew at the
            labour rate, plus the fixed overhead rate.
          </p>
        )
      }
      parameters={[...productionParameters(search), ["By", byMachines ? "Machine" : "Reason"]]}
      filters={
        <>
          <ProductionFilters search={search} setSearch={setSearch} />
          <SelectFilter
            label="By"
            value={search.group}
            options={[["machine", "Machine"]]}
            allLabel="Reason"
            onChange={(next) => setSearch({ group: next })}
          />
        </>
      }
    />
  );
}
