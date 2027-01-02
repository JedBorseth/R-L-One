import type { ProductionReportLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SelectFilter } from "@/components/filters";
import {
  byMachine,
  byOperator,
  dayColumn,
  operatorText,
  orderColumns,
  stepText,
} from "@/components/report/production-columns";
import {
  ProductionFilters,
  productionParameters,
  reportInput,
} from "@/components/report/production-filters";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { count, hours, jobColumn, wholeSqFt } from "@/components/report/report-columns";
import { rangeFilename } from "@/components/report/report-filters";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { date, formatInteger } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { productionReportQuery } from "@/rpc/production-reports";

const groupings = ["day", "machine", "operator"] as const;

export const Route = createFileRoute("/_staff/reports/production")({
  validateSearch: searchParams({
    from: day,
    to: day,
    machine: string,
    group: literal(groupings),
  }),
  component: ProductionReportPage,
});

type Line = ProductionReportLine;

/** Good quantity per run hour; null without run time. */
const perRunHour = (rows: ReadonlyArray<Line>) => {
  const run = rows.reduce((total, l) => total + l.runHours, 0);
  return run > 0 ? Math.round(rows.reduce((total, l) => total + l.goodQty, 0) / run) : null;
};

/**
 * OrderlineBOX's Production Report (PCKp073): what each operator booked on each machine,
 * job and day, with setup, run and down hours, passes and area.
 */
const columns: ReadonlyArray<ReportColumn<Line>> = [
  dayColumn,
  {
    header: "Operator",
    value: (l) => [operatorText(l), ...(l.helperNames ?? [])].filter(Boolean).join(" + "),
  },
  { header: "Crew", value: (l) => l.crewSize ?? "", numeric: true },
  { header: "Machine", value: (l) => l.machineCode },
  jobColumn,
  { header: "Op", value: stepText },
  ...orderColumns,
  { header: "Setup h", value: (l) => l.setupHours, ...hours },
  { header: "Run h", value: (l) => l.runHours, ...hours },
  { header: "Down h", value: (l) => l.downHours, ...hours },
  { header: "Good", value: (l) => l.goodQty, ...count },
  { header: "Scrap", value: (l) => l.scrapQty, ...count },
  {
    header: "Good per run h",
    value: (l) => perRunHour([l]),
    numeric: true,
    format: formatInteger,
    // A crew's work has no hours: counting it would lift the rate.
    total: (rows) => perRunHour(rows.filter((l) => l.crewSize === null)),
  },
  { header: "Sq ft", value: (l) => l.areaSqFt, ...wholeSqFt },
];

const groupBy: Record<(typeof groupings)[number], ReportGrouping<Line>> = {
  day: { key: (l) => l.day, label: (rows) => date(rows[0]!.day) },
  machine: byMachine,
  operator: byOperator,
};

function ProductionReportPage() {
  const [search, setSearch] = useReportSearch(Route);
  return (
    <ReportPage
      title="Production report"
      description="Quantities and hours booked, by day, operator, machine and job."
      filename={`${rangeFilename("production-report", search)}${search.machine ? `-${search.machine}` : ""}`}
      atom={productionReportQuery(reportInput(search))}
      content={(rows) => ({
        rows,
        columns,
        rowKey: (l: Line) => `${l.day}-${l.operatorCode}-${l.crewSize}-${l.woNo}-${l.seq}`,
        groupBy: groupBy[search.group ?? "day"],
        empty: "Nothing was booked on these dates.",
      })}
      parameters={productionParameters(search)}
      filters={
        <>
          <ProductionFilters search={search} setSearch={setSearch} />
          <SelectFilter
            label="Group by"
            value={search.group === "day" ? undefined : search.group}
            options={[
              ["machine", "Machine"],
              ["operator", "Operator"],
            ]}
            allLabel="Day"
            onChange={(group) => setSearch({ group })}
          />
        </>
      }
    />
  );
}
