import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, Machine, MachineSchedule } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  GaugeIcon,
  LayersIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { ColumnChart, RankChart } from "@/components/charts/charts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  addDays,
  formatDayMonth,
  formatInteger,
  formatNumber,
  formatPercent,
  todayIso,
} from "@/lib/format";
import { machineScheduleQuery, machinesAtom } from "@/rpc/production";
import { type Board, buildBoard, ScheduleBoard } from "./schedule-board";

/** Working days on the board. */
const BOARD_DAYS = 10;
/** How far back to look for operations still not done ("Behind"). */
const LOOKBACK_DAYS = 28;

const emptyMachines: ReadonlyArray<Machine> = [];

export function ScheduleView() {
  const today = todayIso();
  const [start, setStart] = useState(today);
  const [hideIdle, setHideIdle] = useState(false);
  const isCurrent = start === today;
  const from = addDays(start, isCurrent ? -LOOKBACK_DAYS : 0) as IsoDate;
  const to = addDays(start, 21) as IsoDate;
  const result = useAtomValue(machineScheduleQuery(from, to));
  const machinesResult = useAtomValue(machinesAtom);
  const machines = AsyncResult.isSuccess(machinesResult) ? machinesResult.value : emptyMachines;

  return AsyncResult.builder(result)
    .onInitial(() => <ScheduleSkeleton />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load the schedule"
          description="The server didn't answer. Reload the page to try again."
        />
      </Panel>
    ))
    .onSuccess((schedule) => (
      <ScheduleContent
        schedule={schedule}
        machines={machines}
        start={start}
        today={today}
        hideIdle={hideIdle}
        onHideIdle={setHideIdle}
        onStart={setStart}
      />
    ))
    .render();
}

function ScheduleContent({
  schedule,
  machines,
  start,
  today,
  hideIdle,
  onHideIdle,
  onStart,
}: {
  readonly schedule: MachineSchedule;
  readonly machines: ReadonlyArray<Machine>;
  readonly start: string;
  readonly today: string;
  readonly hideIdle: boolean;
  readonly onHideIdle: (value: boolean) => void;
  readonly onStart: (value: string) => void;
}) {
  const board = useMemo(
    () => buildBoard(schedule, machines, start, BOARD_DAYS),
    [schedule, machines, start],
  );
  const first = board.days[0];
  const last = board.days[board.days.length - 1];

  return (
    <div className="flex flex-col gap-6">
      <ScheduleStats board={board} />
      <Panel
        title="Machine schedule"
        description={
          first && last
            ? `${formatDayMonth(first)} – ${formatDayMonth(last)} · ${board.days.length} working days · planned crew-hours against each machine's hours`
            : "Planned operations by machine and day"
        }
        action={
          <div className="flex items-center gap-3">
            <label
              htmlFor="schedule-hide-idle"
              className="text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex"
            >
              <Checkbox
                id="schedule-hide-idle"
                checked={hideIdle}
                onCheckedChange={(v) => onHideIdle(v === true)}
              />
              Hide idle machines
            </label>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                aria-label="Earlier days"
                disabled={start <= today}
                onClick={() => {
                  const prev = addDays(start, -14);
                  onStart(prev < today ? today : prev);
                }}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                disabled={start === today}
                onClick={() => onStart(today)}
              >
                Today
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                aria-label="Later days"
                disabled={!last}
                onClick={() => last && onStart(addDays(last, 1))}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
        }
      >
        <ScheduleBoard board={board} today={today} hideIdle={hideIdle} />
        <Legend />
      </Panel>
      <ScheduleCharts board={board} />
    </div>
  );
}

function Legend() {
  return (
    <div className="text-muted-foreground mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
      <span className="flex items-center gap-1.5">
        <span className="bg-brand/70 h-3 w-[3px] rounded-full" /> Planned
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-info h-3 w-[3px] rounded-full" /> Started
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-critical h-3 w-[3px] rounded-full" /> Late (after due date or behind)
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-foreground/45 h-1 w-5 rounded-full" /> Load
        <span className="bg-warning ml-1 h-1 w-5 rounded-full" /> over 90%
        <span className="bg-critical ml-1 h-1 w-5 rounded-full" /> over capacity
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-5 rounded-sm border bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_1px,transparent_1px_4px)] opacity-40" />
        Closed
      </span>
    </div>
  );
}

function ScheduleStats({ board }: { readonly board: Board }) {
  const stats = useMemo(() => {
    let ops = 0;
    let planned = 0;
    let capacity = 0;
    let overloaded = 0;
    let late = 0;
    let behind = 0;
    for (const row of board.rows) {
      behind += row.carriedOver.length;
      for (const cell of row.cells) {
        ops += cell.operations.length;
        planned += cell.plannedHours;
        capacity += cell.capacityHours;
        if (cell.capacityHours > 0 && cell.plannedHours > cell.capacityHours) overloaded += 1;
        late += cell.operations.filter((o) => o.late).length;
      }
    }
    return { ops, planned, capacity, overloaded, late, behind };
  }, [board]);
  const utilisation = stats.capacity > 0 ? stats.planned / stats.capacity : 0;

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <StatCard
        label="Operations planned"
        icon={LayersIcon}
        value={formatInteger(stats.ops)}
        footer={<span>next {board.days.length} working days</span>}
      />
      <StatCard
        label="Planned hours"
        icon={ClockIcon}
        value={formatNumber(Math.round(stats.planned))}
        footer={<span>of {formatInteger(stats.capacity)} machine hours</span>}
      />
      <StatCard
        label="Utilisation"
        icon={GaugeIcon}
        value={formatPercent(utilisation)}
        footer={
          <span className={stats.overloaded > 0 ? "text-critical-ink font-medium" : undefined}>
            {stats.overloaded > 0
              ? `${stats.overloaded} machine-day${stats.overloaded === 1 ? "" : "s"} over capacity`
              : "no machine over capacity"}
          </span>
        }
      />
      <StatCard
        label="Late or behind"
        icon={TriangleAlertIcon}
        value={
          <span className={stats.late + stats.behind > 0 ? "text-critical-ink" : undefined}>
            {formatInteger(stats.late + stats.behind)}
          </span>
        }
        footer={
          <span>
            {formatInteger(stats.behind)} behind · {formatInteger(stats.late)} after due date
          </span>
        }
      />
    </div>
  );
}

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });

function ScheduleCharts({ board }: { readonly board: Board }) {
  const perDay = useMemo(
    () =>
      board.days.map((day, i) => ({
        label: `${weekday.format(new Date(`${day}T00:00:00Z`))} ${Number(day.slice(8))}`,
        value: board.rows.reduce((s, r) => s + (r.cells[i]?.operations.length ?? 0), 0),
      })),
    [board],
  );
  const byMachine = useMemo(
    () =>
      board.rows
        .filter((r) => r.plannedHours > 0)
        .map((r) => ({ label: r.machineCode, value: Math.round(r.plannedHours * 10) / 10 }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
    [board],
  );

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Panel
        title="Operations per day"
        description="Planned, not yet complete"
        className="lg:col-span-3"
      >
        <ColumnChart
          data={perDay}
          ariaLabel="Planned operations per working day"
          valueLabel="Operations"
          height={240}
        />
      </Panel>
      <Panel
        title="Load by machine"
        description="Planned crew-hours on the board"
        className="lg:col-span-2"
      >
        {byMachine.length > 0 ? (
          <RankChart
            data={byMachine}
            ariaLabel="Planned hours by machine"
            valueLabel="Hours"
            format={(v) => `${formatNumber(v)}h`}
          />
        ) : (
          <EmptyMessage title="No planned hours" description="Nothing is planned on these days." />
        )}
      </Panel>
    </div>
  );
}

export function ScheduleSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[108px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-[520px] rounded-xl" />
    </div>
  );
}
