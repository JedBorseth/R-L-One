import type { MachineOee } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import {
  ProductionFilters,
  productionParameters,
  reportInput,
} from "@/components/report/production-filters";
import type { ReportColumn } from "@/components/report/report";
import { count, hours } from "@/components/report/report-columns";
import { rangeFilename } from "@/components/report/report-filters";
import { counted, noteIf } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { formatInteger, formatPercent } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { productionOeeQuery } from "@/rpc/production-reports";

export const Route = createFileRoute("/_staff/reports/oee")({
  validateSearch: searchParams({ from: day, to: day, machine: string }),
  component: OeePage,
});

type Row = MachineOee;

const sumOf = (rows: ReadonlyArray<Row>, pick: (r: Row) => number) =>
  rows.reduce((t, r) => t + pick(r), 0);

/** Whole percent; the CSV keeps the fraction. */
const percent = { numeric: true, format: (value: number) => formatPercent(value) } as const;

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
const notesOf = (rows: ReadonlyArray<Row>) => {
  const without = rows.filter((r) => r.goodQty + r.scrapQty > 0 && r.standardRunHours === 0);
  const one = without.length === 1;
  return noteIf(
    without.length > 0,
    `${counted(without.length, "machine has", "machines have")} no OEE and ${one ? "is" : "are"} left out of the plant's: the steps had no run speed. Set one in Setup, Machines:`,
    without.map((r) => r.machineCode),
  );
};

const columns: ReadonlyArray<ReportColumn<Row>> = [
  { header: "Machine", value: (r) => r.machineCode },
  { header: "Description", value: (r) => r.machineDescription, className: "max-w-48 truncate" },
  { header: "Days", value: (r) => r.daysWorked, numeric: true, format: formatInteger },
  { header: "Hrs avail", value: (r) => r.availableHours, ...hours },
  { header: "Planned h", value: (r) => r.plannedHours, ...hours },
  { header: "Setup h", value: (r) => r.setupHours, ...hours },
  { header: "Run h", value: (r) => r.runHours, ...hours },
  { header: "Down h", value: (r) => r.downHours, ...hours },
  { header: "Good", value: (r) => r.goodQty, ...count },
  { header: "Scrap", value: (r) => r.scrapQty, ...count },
  {
    header: "Availability",
    value: (r) => r.availability,
    ...percent,
    total: (rows) => {
      const planned = sumOf(rows, (r) => r.plannedHours);
      return planned > 0 ? (planned - sumOf(rows, (r) => r.downHours)) / planned : null;
    },
  },
  { header: "Performance", value: (r) => r.performance, ...percent },
  {
    header: "Quality",
    value: (r) => r.quality,
    ...percent,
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
    ...percent,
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
  const [search, setSearch] = useReportSearch(Route);
  return (
    <ReportPage
      title="OEE by machine"
      description="Overall equipment effectiveness: how much of each machine's planned time went into good work at its standard speed."
      filename={rangeFilename("oee", search)}
      atom={productionOeeQuery(reportInput(search))}
      above={({ plantOee }) =>
        plantOee !== null && (
          <p className="text-sm">
            Plant OEE <span className="font-semibold">{formatPercent(plantOee)}</span>{" "}
            <span className="text-muted-foreground">
              (weighted by planned hours; world class is about 85%, sheet plants typically run
              45–65%)
            </span>
          </p>
        )
      }
      content={({ machines, plantOee }) => ({
        rows: machines,
        columns,
        rowKey: (r: Row) => r.machineCode,
        empty: "Nothing was booked on these dates.",
        notes: notesOf(machines),
        parameters: plantOee === null ? [] : [["Plant OEE", formatPercent(plantOee)]],
      })}
      below={() => <OeeHelp />}
      parameters={productionParameters(search)}
      filters={<ProductionFilters search={search} setSearch={setSearch} />}
    />
  );
}

/** How each figure is worked out, under the table. */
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
