import { useAtomValue } from "@effect/atom-react";
import type { EfficiencyLine, MachineAvailability, ProductionEfficiency } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment } from "react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { SelectFilter } from "@/components/filters";
import { JobLink } from "@/components/links";
import { MachineSetupLink } from "@/components/production/no-speed";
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
import { date, formatInteger, formatNumber, formatPercent } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { costCentresAtom, productionEfficiencyQuery } from "@/rpc/production-reports";

const sequences = ["machine", "operator"] as const;
type Sequence = (typeof sequences)[number];

const efficiencySearch = searchParams({
  from: string,
  to: string,
  machine: string,
  costCentre: string,
  by: literal(sequences),
});

export const Route = createFileRoute("/_staff/reports/production-efficiency")({
  validateSearch: efficiencySearch,
  component: ProductionEfficiencyPage,
});

type Line = EfficiencyLine;

const sumOf = (rows: ReadonlyArray<Line>, pick: (l: Line) => number) =>
  rows.reduce((total, l) => total + pick(l), 0);

const stdHours = (l: Line) => l.stdSetupHours + l.stdRunHours;
const actualHours = (l: Line) => l.setupHours + l.runHours;

/** Something was made on a step with no run speed: there is no standard to set its time against. */
const noSpeed = (l: Line) => l.goodQty > 0 && l.stdRunHours === 0;

/**
 * Standard time over time booked (setup and run), percent, of the lines that have a standard;
 * null when none has, or nothing was booked on them.
 */
const efficiencyOf = (rows: ReadonlyArray<Line>) => {
  const measured = rows.filter((l) => !noSpeed(l));
  const actual = sumOf(measured, actualHours);
  return actual > 0 ? roundTo((sumOf(measured, stdHours) / actual) * 100, 1) : null;
};

const operatorText = (l: Line) =>
  l.operatorCode ? `${l.operatorCode}${l.operatorName ? ` ${l.operatorName}` : ""}` : "";

const efficiencyColumns = (
  availability: ReadonlyMap<string, MachineAvailability>,
): ReadonlyArray<ReportColumn<Line>> => [
  { header: "Machine", value: (l) => l.machineCode },
  { header: "Date", value: (l) => l.day, cell: (l) => date(l.day) },
  {
    header: "Hrs avail",
    value: (l) => availability.get(l.machineCode)?.days.find((d) => d.day === l.day)?.hours ?? null,
    numeric: true,
    format: formatHours,
  },
  { header: "Operator", value: operatorText },
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
  { header: "Operation", value: (l) => [l.seq, l.operationCode].filter(Boolean).join(" ") },
  { header: "Qty", value: (l) => l.goodQty, numeric: true, format: formatInteger, total: "sum" },
  {
    header: "Std setup",
    value: (l) => roundTo(l.stdSetupHours),
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  {
    header: "Act setup",
    value: (l) => l.setupHours,
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  {
    header: "Std run",
    value: (l) => (noSpeed(l) ? null : roundTo(l.stdRunHours)),
    numeric: true,
    format: formatHours,
    total: "sum",
  },
  { header: "Act run", value: (l) => l.runHours, numeric: true, format: formatHours, total: "sum" },
  { header: "Down", value: (l) => l.downHours, numeric: true, format: formatHours, total: "sum" },
  {
    header: "Efficiency %",
    value: (l) => efficiencyOf([l]),
    numeric: true,
    format: (v) => `${formatNumber(v)}%`,
    total: efficiencyOf,
  },
];

/** "AOS Small casemaker · 168.00 h available · 12% used". */
const machineLabel = (rows: ReadonlyArray<Line>, machine: MachineAvailability | undefined) => {
  const first = rows[0]!;
  const used = sumOf(rows, actualHours);
  const parts = [`${first.machineCode} ${first.machineDescription}`];
  if (machine) {
    parts.push(`${formatHours(machine.availableHours)} h available`);
    if (machine.availableHours > 0) {
      parts.push(`${formatPercent(used / machine.availableHours)} used`);
    }
  }
  return parts.join(" · ");
};

const groupBy = (
  by: Sequence,
  availability: ReadonlyMap<string, MachineAvailability>,
): ReportGrouping<Line> =>
  by === "machine"
    ? {
        key: (l) => l.machineCode,
        label: (rows) => machineLabel(rows, availability.get(rows[0]!.machineCode)),
      }
    : {
        key: (l) => l.operatorCode ?? "~",
        label: (rows) => operatorText(rows[0]!) || "No operator named",
      };

const DESCRIPTION =
  "Standard time from each job's route against the time booked, and how much of each machine's working hours were used. Hand work booked by crew has no hours, so it is left out. A step with no run speed shows a dash.";

const lineKey = (l: Line) => `${l.machineCode}-${l.day}-${l.operatorCode}-${l.woNo}-${l.seq}`;

const availabilityOf = (report: ProductionEfficiency | undefined) =>
  new Map((report?.machines ?? []).map((m) => [m.machineCode, m]));

function ProductionEfficiencyPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = productionEfficiencyQuery({
    ...reportInput(search),
    ...(search.costCentre ? { costCentreCode: search.costCentre } : {}),
  });
  const by = search.by ?? "machine";

  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Dates", rangeText(search)],
    ["Machine", search.machine ?? "All"],
    ["Cost centre", search.costCentre ?? "All"],
    ["By", by === "machine" ? "Machine" : "Operator"],
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title="Production efficiency"
        description={DESCRIPTION}
        actions={
          <ClientOnly
            fallback={
              <ReportActions
                filename=""
                columns={efficiencyColumns(new Map())}
                rows={undefined}
                print={undefined}
              />
            }
          >
            <Actions atom={atom} search={search} facts={facts} by={by} />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ProductionReportFilters search={search} setSearch={setSearch}>
          <ClientOnly fallback={null}>
            <CostCentreSelect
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
        </ProductionReportFilters>
        <QueryView atom={atom}>
          {(report) => {
            const availability = availabilityOf(report);
            return (
              <>
                <NoSpeedNote lines={report.lines} />
                <ReportTable
                  label="Production efficiency"
                  rows={report.lines}
                  columns={efficiencyColumns(availability)}
                  rowKey={lineKey}
                  groupBy={groupBy(by, availability)}
                  empty="Nothing was booked on these dates."
                />
              </>
            );
          }}
        </QueryView>
      </Panel>
    </Page>
  );
}

/** Why some lines have a dash for their efficiency, and where to set the speed. */
function NoSpeedNote({ lines }: { readonly lines: ReadonlyArray<Line> }) {
  const without = lines.filter(noSpeed);
  if (without.length === 0) return null;
  const machines = [...new Set(without.map((l) => l.machineCode))].sort();
  return (
    <p role="note" className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm">
      {formatInteger(without.length)} line{without.length === 1 ? " shows" : "s show"} a dash and{" "}
      {without.length === 1 ? "is" : "are"} left out of the efficiency totals: the steps had no run
      speed, so there is no standard time to measure against. Set one in Setup, Machines:{" "}
      {machines.map((code, i) => (
        <Fragment key={code}>
          {i > 0 && ", "}
          <MachineSetupLink machineCode={code} className="font-mono font-medium" />
        </Fragment>
      ))}
      .
    </p>
  );
}

function CostCentreSelect({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const result = useAtomValue(costCentresAtom);
  const codes = AsyncResult.isSuccess(result) ? result.value : [];
  const options: Array<readonly [string, string]> = codes.map((c) => [
    c.code,
    `${c.code} ${c.description}`,
  ]);
  if (value && !options.some(([code]) => code === value)) options.unshift([value, value]);
  return (
    <SelectFilter
      label="Cost centre"
      value={value}
      options={options}
      onChange={onChange}
      allLabel="All cost centres"
    />
  );
}

function Actions({
  atom,
  search,
  facts,
  by,
}: {
  readonly atom: ReturnType<typeof productionEfficiencyQuery>;
  readonly search: ProductionReportSearch;
  readonly facts: ReadonlyArray<readonly [string, string]>;
  /** How the screen groups the rows, as the print does. */
  readonly by: Sequence;
}) {
  const result = useAtomValue(atom);
  const report = AsyncResult.isSuccess(result) ? result.value : undefined;
  const { from, to } = reportInput(search);
  const availability = availabilityOf(report);
  const columns = efficiencyColumns(availability);
  return (
    <ReportActions
      filename={`production-efficiency-${from}-to-${to}`}
      columns={columns}
      rows={report?.lines}
      print={
        report && {
          title: "Production efficiency",
          description: DESCRIPTION,
          parameters: facts,
          tables: [
            printTable({
              columns,
              rows: report.lines,
              rowKey: lineKey,
              groupBy: groupBy(by, availability),
              empty: "Nothing was booked on these dates.",
            }),
          ],
        }
      }
    />
  );
}
