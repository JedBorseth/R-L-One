import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PlanHoursDay } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { EmptyMessage } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { addDays, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { planHoursQuery } from "@/rpc/production";
import { hours, LoadBar, useBoard, weekdayOf } from "./board";
import type { Board } from "./model";

interface Figures {
  readonly steps: number;
  readonly doneSteps: number;
  readonly planned: number;
  readonly booked: number;
  readonly down: number;
  readonly capacity: number;
}

const nothing: Figures = { steps: 0, doneSteps: 0, planned: 0, booked: 0, down: 0, capacity: 0 };

const add = (a: Figures, b: Figures): Figures => ({
  steps: a.steps + b.steps,
  doneSteps: a.doneSteps + b.doneSteps,
  planned: a.planned + b.planned,
  booked: a.booked + b.booked,
  down: a.down + b.down,
  capacity: a.capacity + b.capacity,
});

/** The week's figures by machine and day: the board's machines and hours, and what was booked. */
export function hoursByLine(
  board: Pick<Board, "days" | "rows">,
  booked: ReadonlyArray<PlanHoursDay>,
) {
  const at = new Map(booked.map((h) => [`${h.machineCode}|${h.day}`, h]));
  const days = [
    ...new Set([
      ...board.days,
      // A Saturday somebody worked, on machines closed then.
      ...booked.filter((h) => h.bookedHours > 0 || h.steps > 0).map((h) => h.day as string),
    ]),
  ].sort();
  const extra = [...new Set(booked.map((h) => h.machineCode))].filter(
    (code) => !board.rows.some((r) => r.code === code),
  );
  const lines = [
    ...board.rows.map((r) => ({ code: r.code, description: r.description, cells: r.cells })),
    ...extra.sort().map((code) => ({ code, description: "", cells: [] })),
  ].map((line) => {
    const cells = days.map((day): Figures => {
      const h = at.get(`${line.code}|${day}`);
      const capacity = line.cells.find((c) => c.day === day)?.capacityHours ?? 0;
      return {
        steps: h?.steps ?? 0,
        doneSteps: h?.doneSteps ?? 0,
        planned: h?.plannedHours ?? 0,
        booked: h?.bookedHours ?? 0,
        down: h?.downHours ?? 0,
        capacity,
      };
    });
    return { ...line, cells, total: cells.reduce(add, nothing) };
  });
  return {
    days,
    lines,
    byDay: days.map((_, i) => lines.reduce((sum, l) => add(sum, l.cells[i] ?? nothing), nothing)),
    total: lines.reduce((sum, l) => add(sum, l.total), nothing),
  };
}

/** What the week's plan asked of each machine each day, and the hours booked on it that day. */
export function HoursBoard({ board }: { readonly board: Board }) {
  const { today } = useBoard();
  // The whole weeks shown: a Saturday the board leaves out may have been worked.
  const weeks = board.days.some((d) => d >= addDays(board.weekOf, 7)) ? 2 : 1;
  const result = useAtomValue(
    planHoursQuery(board.weekOf as IsoDate, addDays(board.weekOf, 7 * weeks - 1) as IsoDate),
  );
  if (AsyncResult.isFailure(result)) {
    return (
      <p className="text-critical-ink py-6 text-center text-sm">
        The hours couldn't load. Try reloading the page.
      </p>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-64 w-full" />;
  }
  const table = hoursByLine(board, result.value);
  if (table.lines.length === 0) {
    return <EmptyMessage title="No machines" description="Nothing is planned or booked here." />;
  }
  return (
    <Table aria-label="Hours planned and booked">
      <TableHeader>
        <TableRow>
          <TableHead className="pl-0">Machine</TableHead>
          {table.days.map((day) => (
            <TableHead key={day} className={cn("text-right", day === today && "text-brand-ink")}>
              {weekdayOf(day)} {formatDate(day)}
            </TableHead>
          ))}
          <TableHead className="pr-0 text-right">Week</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {table.lines.map((line) => (
          <TableRow key={line.code} data-hours-line={line.code}>
            <TableCell className="pl-0 align-top">
              <span className="font-mono text-xs font-semibold">{line.code}</span>
              <span className="text-muted-foreground block max-w-40 truncate text-xs">
                {line.description}
              </span>
            </TableCell>
            {line.cells.map((cell, i) => (
              <HoursCell key={table.days[i]} figures={cell} day={table.days[i] ?? ""} />
            ))}
            <HoursCell figures={line.total} />
          </TableRow>
        ))}
        <TableRow className="font-medium" data-hours-line="total">
          <TableCell className="pl-0 align-top">Every machine</TableCell>
          {table.byDay.map((cell, i) => (
            <HoursCell key={table.days[i]} figures={cell} day={table.days[i] ?? ""} />
          ))}
          <HoursCell figures={table.total} />
        </TableRow>
      </TableBody>
    </Table>
  );
}

function HoursCell({ figures, day }: { readonly figures: Figures; readonly day?: string }) {
  const { steps, doneSteps, planned, booked, down, capacity } = figures;
  if (steps === 0 && booked === 0 && down === 0) {
    return (
      <TableCell className="text-muted-foreground text-right align-top text-xs" data-day={day}>
        {capacity > 0 ? `${hours(capacity)}h free` : "–"}
      </TableCell>
    );
  }
  return (
    <TableCell className="text-right align-top text-xs tabular" data-day={day}>
      <span className="block">
        <span className="font-semibold">{hours(planned)}h</span> planned
      </span>
      <span className="block">
        <span className="font-semibold">{hours(booked)}h</span> booked
      </span>
      {down > 0 && <span className="text-warning-ink block">{hours(down)}h down</span>}
      <span className="text-muted-foreground block">
        {doneSteps} of {steps} done{capacity > 0 && ` · ${hours(capacity)}h open`}
      </span>
      <LoadBar ratio={planned > 0 ? booked / planned : 0} className="mt-1" />
    </TableCell>
  );
}
