import {
  type EfficiencyLine,
  efficiencyOf,
  hasNoSpeed,
  type MachineAvailability,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { SelectFilter } from "@/components/filters";
import {
  byOperator,
  dayColumn,
  machineText,
  operatorText,
  stepText,
} from "@/components/report/production-columns";
import {
  CodeFilter,
  ProductionFilters,
  productionParameters,
  reportInput,
} from "@/components/report/production-filters";
import {
  formatHours,
  type ReportColumn,
  type ReportGrouping,
  roundTo,
} from "@/components/report/report";
import { count, hours, jobColumn } from "@/components/report/report-columns";
import { rangeFilename } from "@/components/report/report-filters";
import { noSpeedNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { formatNumber, formatPercent } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { costCentresAtom, productionEfficiencyQuery } from "@/rpc/production-reports";

export const Route = createFileRoute("/_staff/reports/production-efficiency")({
  validateSearch: searchParams({
    from: day,
    to: day,
    machine: string,
    costCentre: string,
    by: literal(["machine", "operator"] as const),
  }),
  component: ProductionEfficiencyPage,
});

type Line = EfficiencyLine;
type Availability = ReadonlyMap<string, MachineAvailability>;

/** Efficiency as a percentage; null when no step has both a standard and hours. */
const percentOf = (lines: ReadonlyArray<Line>) => {
  const { rate } = efficiencyOf(lines);
  return rate === null ? null : roundTo(rate * 100, 1);
};

const efficiencyColumns = (availability: Availability): ReadonlyArray<ReportColumn<Line>> => [
  { header: "Machine", value: (l) => l.machineCode },
  dayColumn,
  {
    header: "Hrs avail",
    value: (l) => availability.get(l.machineCode)?.days.find((d) => d.day === l.day)?.hours ?? null,
    numeric: true,
    format: formatHours,
  },
  { header: "Operator", value: operatorText },
  jobColumn,
  { header: "Operation", value: stepText },
  { header: "Qty", value: (l) => l.goodQty, ...count },
  { header: "Std setup", value: (l) => roundTo(l.stdSetupHours), ...hours },
  { header: "Act setup", value: (l) => l.setupHours, ...hours },
  { header: "Std run", value: (l) => (hasNoSpeed(l) ? null : roundTo(l.stdRunHours)), ...hours },
  { header: "Act run", value: (l) => l.runHours, ...hours },
  { header: "Down", value: (l) => l.downHours, ...hours },
  {
    header: "Efficiency %",
    value: (l) => percentOf([l]),
    numeric: true,
    format: (v) => `${formatNumber(v)}%`,
    total: percentOf,
  },
];

/** "AOS Small casemaker · 168.00 h available · 12% used". */
const byMachine = (availability: Availability): ReportGrouping<Line> => ({
  key: (l) => l.machineCode,
  label: (rows) => {
    const first = rows[0]!;
    const available = availability.get(first.machineCode)?.availableHours;
    const used = rows.reduce((sum, l) => sum + l.setupHours + l.runHours, 0);
    return [
      machineText(first),
      available !== undefined && `${formatHours(available)} h available`,
      available && available > 0 && `${formatPercent(used / available)} used`,
    ]
      .filter(Boolean)
      .join(" · ");
  },
});

function ProductionEfficiencyPage() {
  const [search, setSearch] = useReportSearch(Route);
  const byOperators = search.by === "operator";
  return (
    <ReportPage
      title="Production efficiency"
      description="Standard time from each job's route against the time booked, job by job, and how much of each machine's working hours were used. A job counted with no time booked is left out of the percentages. Hand work booked by crew has no hours, so it is left out. A step with no run speed shows a dash."
      filename={rangeFilename("production-efficiency", search)}
      atom={productionEfficiencyQuery({
        ...reportInput(search),
        ...(search.costCentre ? { costCentreCode: search.costCentre } : {}),
      })}
      content={({ lines, machines }) => {
        const availability = new Map(machines.map((m) => [m.machineCode, m]));
        return {
          rows: lines,
          columns: efficiencyColumns(availability),
          rowKey: (l: Line) => `${l.machineCode}-${l.day}-${l.operatorCode}-${l.woNo}-${l.seq}`,
          groupBy: byOperators ? byOperator : byMachine(availability),
          notes: noSpeedNotes(lines),
          empty: "Nothing was booked on these dates.",
        };
      }}
      parameters={[
        ...productionParameters(search),
        ["Cost centre", search.costCentre ?? "All"],
        ["By", byOperators ? "Operator" : "Machine"],
      ]}
      filters={
        <>
          <ProductionFilters search={search} setSearch={setSearch} />
          <ClientOnly fallback={null}>
            <CodeFilter
              label="Cost centre"
              allLabel="All cost centres"
              atom={costCentresAtom}
              value={search.costCentre}
              onChange={(costCentre) => setSearch({ costCentre })}
            />
          </ClientOnly>
          <SelectFilter
            label="By"
            value={search.by}
            options={[["operator", "Operator"]]}
            allLabel="Machine"
            onChange={(next) => setSearch({ by: next })}
          />
        </>
      }
    />
  );
}
