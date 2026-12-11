import type { IsoDate, MachineSchedule, ScheduledOperation } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { CustomerLink, JobLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { addDays, date, qty, text, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { RlOneClient } from "@/rpc-client";

const ScheduleSearch = Schema.Struct({
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
  machine: Schema.optional(Schema.String),
  complete: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/schedule")({
  validateSearch: Schema.toStandardSchemaV1(ScheduleSearch),
  component: SchedulePage,
});

const MAX_DAYS = 92;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const weekday = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" });

const operationColumns: ReadonlyArray<Column<ScheduledOperation>> = [
  { header: "Date", cell: (o) => date(o.plannedOn) },
  { header: "Run order", cell: (o) => o.sequenceOnDay ?? "—", numeric: true },
  { header: "Machine", cell: (o) => o.machineCode },
  {
    header: "Job",
    cell: (o) => (
      <span>
        <JobLink woNo={o.woNo} />
        <span className="text-muted-foreground"> / {o.seq}</span>
      </span>
    ),
  },
  {
    header: "Customer",
    cell: (o) => (o.customerCode ? <CustomerLink code={o.customerCode} /> : "Stock"),
  },
  { header: "Part", cell: (o) => <span className="font-mono text-xs">{o.partNo}</span> },
  { header: "Description", cell: (o) => text(o.description), className: "max-w-xs truncate" },
  { header: "Remaining", cell: (o) => qty(o.remainingQty), numeric: true },
  { header: "Est. hours", cell: (o) => qty(o.estimatedHours), numeric: true },
  { header: "Job due", cell: (o) => date(o.jobDueOn) },
  {
    header: "",
    cell: (o) => (
      <span className="flex gap-1">
        {o.late && (
          <StatusBadge status="late" className="bg-red-100 text-red-900 dark:bg-red-900/40" />
        )}
        {o.completedAt && <StatusBadge status="complete" />}
        {o.dateLocked && <StatusBadge status="locked" />}
      </span>
    ),
  },
];

function SchedulePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const from = search.from ?? todayIso();
  const to = search.to ?? addDays(from, 13);
  const span = daysBetween(from, to);
  const machines = RlOneClient.query("listMachines", {});

  return (
    <Page
      title="Machine schedule"
      description="Production plan, works order plan and machine view (PCKe026, PCKe012, PCKt020x)."
    >
      <Section title="Plan">
        <div className="space-y-4">
          <FilterBar>
            <DateFilter label="From" value={from} onChange={(v) => setSearch({ from: v })} />
            <DateFilter label="To" value={to} onChange={(v) => setSearch({ to: v })} />
            <QueryView atom={machines} loading={null}>
              {(list) => (
                <SelectFilter
                  label="Machine"
                  value={search.machine}
                  allLabel="All machines"
                  options={list.map((m) => [m.code, `${m.code} — ${m.description}`] as const)}
                  onChange={(machine) => setSearch({ machine })}
                />
              )}
            </QueryView>
            <CheckboxFilter
              label="Include complete"
              checked={search.complete ?? false}
              onChange={(complete) => setSearch({ complete: complete || undefined })}
            />
          </FilterBar>
          {span < 0 ? (
            <ErrorMessage message="The end date is before the start date." />
          ) : span > MAX_DAYS ? (
            <ErrorMessage message={`Pick at most ${MAX_DAYS} days.`} />
          ) : (
            <ScheduleView
              from={from}
              to={to}
              machine={search.machine}
              complete={search.complete ?? false}
            />
          )}
        </div>
      </Section>
      <ReadOnlyNote>
        View only for now: planning an operation (date, run order, lock) is done through the backend
        until this screen has drag-and-drop.
      </ReadOnlyNote>
    </Page>
  );
}

function ScheduleView({
  from,
  to,
  machine,
  complete,
}: {
  from: string;
  to: string;
  machine: string | undefined;
  complete: boolean;
}) {
  const atom = RlOneClient.query("machineSchedule", {
    from: from as IsoDate,
    to: to as IsoDate,
    ...(machine ? { machineCode: machine } : {}),
    ...(complete ? { includeComplete: true } : {}),
  });
  return (
    <QueryView atom={atom}>
      {(schedule) => (
        <div className="space-y-6">
          <LoadGrid schedule={schedule} />
          <div>
            <h3 className="mb-2 text-sm font-medium">Planned operations</h3>
            <DataTable
              rows={schedule.operations}
              columns={operationColumns}
              rowKey={(o) => o.operationId}
              empty="Nothing planned in these dates."
            />
          </div>
        </div>
      )}
    </QueryView>
  );
}

/** Rows are machines, columns are days; each cell is planned hours over capacity. */
function LoadGrid({ schedule }: { schedule: MachineSchedule }) {
  const days = [...new Set(schedule.days.map((d) => d.day))].sort();
  const machines = [...new Set(schedule.days.map((d) => d.machineCode))].sort();
  if (machines.length === 0) {
    return <p className="text-muted-foreground py-6 text-center text-sm">No machines to show.</p>;
  }
  const cell = new Map(schedule.days.map((d) => [`${d.machineCode}|${d.day}`, d]));

  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-muted/50">
            <th className="sticky left-0 bg-muted/50 px-2 py-1.5 text-left font-medium">Machine</th>
            {days.map((day) => (
              <th key={day} className="px-2 py-1.5 text-right font-medium whitespace-nowrap">
                <div className="text-muted-foreground font-normal">{weekday(day)}</div>
                {day.slice(5)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {machines.map((code) => (
            <tr key={code} className="border-t">
              <th className="bg-background sticky left-0 px-2 py-1.5 text-left font-mono font-medium">
                {code}
              </th>
              {days.map((day) => {
                const load = cell.get(`${code}|${day}`);
                if (!load) {
                  return (
                    <td key={day} className="text-muted-foreground px-2 py-1.5 text-right">
                      —
                    </td>
                  );
                }
                const closed = load.capacityHours === 0;
                const over = load.plannedHours > load.capacityHours;
                return (
                  <td
                    key={day}
                    title={`${load.operationCount} operations`}
                    className={cn(
                      "px-2 py-1.5 text-right tabular-nums whitespace-nowrap",
                      closed && load.plannedHours === 0 && "text-muted-foreground",
                      over &&
                        "bg-red-50 font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300",
                    )}
                  >
                    {closed && load.plannedHours === 0
                      ? "closed"
                      : `${qty(load.plannedHours)} / ${qty(load.capacityHours)}`}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted-foreground border-t px-2 py-1.5 text-xs">
        Planned hours / capacity hours. Red cells are over capacity.
      </p>
    </div>
  );
}
