import type { Machine, MachineDayLoad, MachineSchedule, ScheduledOperation } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon, CalendarClockIcon } from "lucide-react";
import { useState } from "react";
import { Code, EmptyMessage } from "@/components/app/page";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatCompact,
  formatDate,
  formatDayMonth,
  formatInteger,
  formatNumber,
  formatPercent,
} from "@/lib/format";
import { cn } from "@/lib/utils";

/* -------------------------------------------------------------------------------------------- */
/* Shaping the schedule into a machine × day board                                               */
/* -------------------------------------------------------------------------------------------- */

export interface BoardCell {
  readonly day: string;
  readonly operations: ReadonlyArray<ScheduledOperation>;
  readonly plannedHours: number;
  readonly capacityHours: number;
}

export interface BoardRow {
  readonly machineCode: string;
  readonly description: string;
  /** Operations planned before the first day and still not done. */
  readonly carriedOver: ReadonlyArray<ScheduledOperation>;
  readonly cells: ReadonlyArray<BoardCell>;
  readonly plannedHours: number;
  readonly capacityHours: number;
  readonly operationCount: number;
}

export interface Board {
  readonly days: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<BoardRow>;
  readonly hasCarriedOver: boolean;
}

const isWeekday = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};

/**
 * The next `count` working days from `start` (days on which any machine has hours; weekdays
 * when the calendar has none), one row per machine in board order.
 */
export function buildBoard(
  schedule: MachineSchedule,
  machines: ReadonlyArray<Machine>,
  start: string,
  count: number,
): Board {
  const capacityByDay = new Map<string, number>();
  for (const load of schedule.days) {
    capacityByDay.set(load.day, (capacityByDay.get(load.day) ?? 0) + load.capacityHours);
  }
  const allDays = [...capacityByDay.keys()].filter((d) => d >= start).sort();
  const anyCapacity = [...capacityByDay.values()].some((h) => h > 0);
  const days = allDays
    .filter((d) => (anyCapacity ? (capacityByDay.get(d) ?? 0) > 0 : isWeekday(d)))
    .slice(0, count);
  const lastDay = days[days.length - 1] ?? start;

  const loadOf = new Map<string, MachineDayLoad>();
  for (const load of schedule.days) loadOf.set(`${load.machineCode}|${load.day}`, load);

  const opsOf = new Map<string, Array<ScheduledOperation>>();
  const carried = new Map<string, Array<ScheduledOperation>>();
  for (const op of schedule.operations) {
    if (op.completedAt !== null) continue;
    if (op.plannedOn < start) {
      const list = carried.get(op.machineCode) ?? [];
      list.push(op);
      carried.set(op.machineCode, list);
      continue;
    }
    if (op.plannedOn > lastDay) continue;
    const key = `${op.machineCode}|${op.plannedOn}`;
    const list = opsOf.get(key) ?? [];
    list.push(op);
    opsOf.set(key, list);
  }

  const byCode = new Map(machines.map((m) => [m.code, m]));
  const codes = [...new Set(schedule.days.map((l) => l.machineCode))].sort((a, b) => {
    const ma = byCode.get(a);
    const mb = byCode.get(b);
    const sa = ma?.planningSeq ?? Number.MAX_SAFE_INTEGER;
    const sb = mb?.planningSeq ?? Number.MAX_SAFE_INTEGER;
    return sa - sb || a.localeCompare(b);
  });

  const rows = codes.map((machineCode): BoardRow => {
    const cells = days.map((day): BoardCell => {
      const operations = opsOf.get(`${machineCode}|${day}`) ?? [];
      const load = loadOf.get(`${machineCode}|${day}`);
      return {
        day,
        operations,
        plannedHours: operations.reduce((s, o) => s + o.estimatedHours, 0),
        capacityHours: load?.capacityHours ?? 0,
      };
    });
    return {
      machineCode,
      description: byCode.get(machineCode)?.description ?? "",
      carriedOver: carried.get(machineCode) ?? [],
      cells,
      plannedHours: cells.reduce((s, c) => s + c.plannedHours, 0),
      capacityHours: cells.reduce((s, c) => s + c.capacityHours, 0),
      operationCount: cells.reduce((s, c) => s + c.operations.length, 0),
    };
  });

  return { days, rows, hasCarriedOver: rows.some((r) => r.carriedOver.length > 0) };
}

/* -------------------------------------------------------------------------------------------- */
/* The board                                                                                     */
/* -------------------------------------------------------------------------------------------- */

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });
const weekdayOf = (iso: string) => weekday.format(new Date(`${iso}T00:00:00Z`));

const MAX_CHIPS = 3;

export function ScheduleBoard({
  board,
  today,
  hideIdle,
}: {
  readonly board: Board;
  readonly today: string;
  readonly hideIdle: boolean;
}) {
  const rows = hideIdle
    ? board.rows.filter((r) => r.operationCount > 0 || r.carriedOver.length > 0)
    : board.rows;
  if (board.days.length === 0 || rows.length === 0) {
    return (
      <EmptyMessage
        icon={CalendarClockIcon}
        title={board.rows.length === 0 ? "No machines on the board" : "Nothing planned"}
        description={
          board.rows.length === 0
            ? "Machines that are planning resources show here once they are set up."
            : "No operations are planned on these days. Plan jobs from their job page."
        }
      />
    );
  }
  const dayTotals = board.days.map((_, i) =>
    rows.reduce((s, r) => s + (r.cells[i]?.operations.length ?? 0), 0),
  );
  const carriedCount = rows.reduce((s, r) => s + r.carriedOver.length, 0);

  return (
    <div className="relative -mx-5 overflow-x-auto px-5 pb-1">
      <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
        <caption className="sr-only">
          Machine schedule: planned operations by machine and day
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="bg-card text-muted-foreground sticky left-0 z-20 w-44 shadow-[-1.25rem_0_0_0_var(--color-card)] min-w-40 border-b pr-3 pb-2 text-left align-bottom text-xs font-medium"
            >
              Machine
            </th>
            {board.hasCarriedOver && (
              <th
                scope="col"
                className="bg-serious-soft/50 w-36 min-w-34 rounded-tl-md border-b px-2 pt-1 pb-2 text-left align-bottom text-xs font-normal"
              >
                <div className="text-serious-ink flex items-center gap-1 font-medium">
                  <AlertTriangleIcon className="size-3.5" />
                  Behind
                </div>
                <div className="text-serious-ink/80 tabular">
                  {carriedCount} op{carriedCount === 1 ? "" : "s"} past date
                </div>
              </th>
            )}
            {board.days.map((day, i) => {
              const isToday = day === today;
              const monday = weekdayOf(day) === "Mon" && i > 0;
              return (
                <th
                  key={day}
                  scope="col"
                  className={cn(
                    "min-w-34 border-b px-2 pt-1 pb-2 text-left align-bottom text-xs font-normal",
                    monday && "border-l",
                    isToday && "bg-brand-soft/60 rounded-t-md",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "font-medium",
                        isToday ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {weekdayOf(day)}
                    </span>
                    {isToday && (
                      <span className="bg-brand text-brand-foreground rounded px-1 text-[10px] font-semibold tracking-wide uppercase">
                        Today
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-foreground text-[13px] font-semibold tracking-[-0.01em]">
                      {formatDayMonth(day)}
                    </span>
                    <span className="text-muted-foreground tabular">
                      {dayTotals[i] ? `${dayTotals[i]} op${dayTotals[i] === 1 ? "" : "s"}` : ""}
                    </span>
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const util = row.capacityHours > 0 ? row.plannedHours / row.capacityHours : 0;
            return (
              <tr key={row.machineCode} className="group/machine">
                <th
                  scope="row"
                  className="bg-card group-hover/machine:bg-[color-mix(in_oklab,var(--color-muted)_40%,var(--color-card))] sticky left-0 z-10 border-b shadow-[-1.25rem_0_0_0_var(--color-card)] py-2.5 pr-3 text-left align-top font-normal transition-colors"
                >
                  <div className="flex h-full flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
                        {row.machineCode}
                      </span>
                      <span className="text-muted-foreground ml-auto text-[11px] tabular">
                        {formatNumber(Math.round(row.plannedHours * 10) / 10)}h ·{" "}
                        {formatPercent(util)}
                      </span>
                    </div>
                    <span className="text-muted-foreground line-clamp-2 text-xs leading-snug">
                      {row.description || "—"}
                    </span>
                    <LoadBar ratio={util} className="mt-1" />
                  </div>
                </th>
                {board.hasCarriedOver && (
                  <td className="bg-serious-soft/25 border-b p-1.5 align-top">
                    <ChipStack operations={row.carriedOver} today={today} behind />
                  </td>
                )}
                {row.cells.map((cell, i) => {
                  const closed = cell.capacityHours <= 0;
                  const isToday = cell.day === today;
                  const monday = weekdayOf(cell.day) === "Mon" && i > 0;
                  return (
                    <td
                      key={cell.day}
                      className={cn(
                        "group-hover/machine:bg-muted/30 h-[4.5rem] border-b p-1.5 align-top transition-colors",
                        monday && "border-l",
                        isToday && "bg-brand-soft/25",
                        closed &&
                          "bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_1px,transparent_1px_7px)]",
                      )}
                    >
                      <div className="flex flex-col gap-1.5">
                        {closed ? (
                          cell.operations.length === 0 && (
                            <span className="text-muted-foreground pt-7 text-center text-[11px]">
                              Closed
                            </span>
                          )
                        ) : (
                          <CellLoad planned={cell.plannedHours} capacity={cell.capacityHours} />
                        )}
                        <ChipStack operations={cell.operations} today={today} />
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Planned vs available hours for one machine-day: a hairline bar plus the numbers. */
function CellLoad({ planned, capacity }: { readonly planned: number; readonly capacity: number }) {
  const ratio = capacity > 0 ? planned / capacity : 0;
  if (planned <= 0) {
    return (
      <div className="text-muted-foreground/70 px-0.5 text-right text-[10.5px] tabular">
        {formatNumber(capacity)}h free
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      <LoadBar ratio={ratio} className="flex-1" />
      <span
        className={cn(
          "text-[10.5px] tabular",
          ratio > 1 ? "text-critical-ink font-semibold" : "text-muted-foreground",
        )}
      >
        {formatNumber(Math.round(planned * 10) / 10)}/{formatNumber(capacity)}h
      </span>
    </div>
  );
}

function LoadBar({ ratio, className }: { readonly ratio: number; readonly className?: string }) {
  const pct = Math.min(1, ratio) * 100;
  return (
    <div className={cn("bg-muted h-1 rounded-full", className)} aria-hidden>
      <div
        className={cn(
          "h-full rounded-full",
          ratio > 1 ? "bg-critical" : ratio > 0.9 ? "bg-warning" : "bg-foreground/45",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function ChipStack({
  operations,
  today,
  behind,
}: {
  readonly operations: ReadonlyArray<ScheduledOperation>;
  readonly today: string;
  readonly behind?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (operations.length === 0) return null;
  const shown = operations.slice(0, MAX_CHIPS);
  const more = operations.length - shown.length;
  return (
    <div className="flex flex-col gap-1">
      {shown.map((op) => (
        <OperationChip key={op.operationId} op={op} today={today} behind={behind} />
      ))}
      {more > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground hover:bg-muted rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium transition-colors"
            >
              +{more} more
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-2">
            <div className="text-muted-foreground mb-1.5 px-1 text-xs font-medium">
              {operations.length} operations
            </div>
            <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
              {operations.map((op) => (
                <OperationChip key={op.operationId} op={op} today={today} behind={behind} />
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function OperationChip({
  op,
  today,
  behind,
}: {
  readonly op: ScheduledOperation;
  readonly today: string;
  readonly behind?: boolean | undefined;
}) {
  const progress = op.plannedQty > 0 ? op.bookedQty / op.plannedQty : 0;
  const overdue = op.jobDueOn < today;
  const flagged = op.late || overdue || behind;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/production/$woNo"
          params={{ woNo: String(op.woNo) }}
          className={cn(
            "bg-card hover:border-foreground/25 focus-visible:ring-ring/50 group/chip relative block overflow-hidden rounded-md border py-1 pr-1.5 pl-2 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.02)] transition-[border-color,box-shadow] outline-none hover:shadow-sm focus-visible:ring-[3px]",
            op.jobStatus === "in_progress" && "border-info/40",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-[3px]",
              flagged ? "bg-critical" : op.bookedQty > 0 ? "bg-info" : "bg-brand/70",
            )}
          />
          <span className="flex items-center justify-between gap-1.5">
            <span className="font-mono text-[11.5px] font-semibold">{op.woNo}</span>
            <span className="text-muted-foreground text-[11px] tabular">
              {formatCompact(op.remainingQty > 0 ? op.remainingQty : op.plannedQty)}
            </span>
          </span>
          <span className="text-muted-foreground block truncate text-[11px] leading-tight">
            {op.customerName ?? "Stock"}
          </span>
          {flagged && (
            <span className="text-critical-ink mt-0.5 block text-[10px] font-semibold tracking-wide uppercase">
              {behind ? "Behind" : overdue ? "Overdue" : "After due"}
            </span>
          )}
          {progress > 0 && (
            <span aria-hidden className="bg-muted absolute inset-x-0 bottom-0 h-[2px]">
              <span
                className="bg-info block h-full"
                style={{ width: `${Math.min(1, progress) * 100}%` }}
              />
            </span>
          )}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-64">
        <div className="space-y-1 py-0.5">
          <div className="flex items-center gap-2">
            <Code className="text-background text-xs">Job {op.woNo}</Code>
            <span className="opacity-70">
              op {op.seq}
              {op.operationCode ? ` · ${op.operationCode}` : ""}
            </span>
          </div>
          <div className="font-medium">{op.customerName ?? "Stock job"}</div>
          <div className="opacity-80">
            {op.partNo}
            {op.description ? ` — ${op.description}` : ""}
          </div>
          <div className="tabular opacity-80">
            {formatInteger(op.bookedQty)} / {formatInteger(op.plannedQty)} booked ·{" "}
            {formatNumber(Math.round(op.estimatedHours * 10) / 10)}h left
          </div>
          <div className="opacity-80">
            Planned {formatDate(op.plannedOn)} · due {formatDate(op.jobDueOn)}
            {op.dateLocked ? " · locked" : ""}
          </div>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
