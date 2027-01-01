import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeCause } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { productionKey } from "@/rpc/production";
import { calendarKey, machinesKey } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";
import { lastKnown } from "./live";
import { Alert, FloorDialog } from "./touch";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const monthName = new Intl.DateTimeFormat("en-CA", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const weekdayName = new Intl.DateTimeFormat("en-CA", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

const iso = (date: Date) => date.toISOString().slice(0, 10) as IsoDate;

/** The first of the month `offset` months from `today`'s. */
const monthStart = (today: string, offset: number) => {
  const date = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date;
};

/**
 * A month of the machine's calendar, for the day of the week of a date and which days the
 * plant is closed: those are greyed out. Working days say how many jobs are planned on the
 * line, for the two weeks the tablet lists.
 */
export function FloorCalendar({
  machineCode,
  today,
  jobsByDay,
  onClose,
}: {
  /** The tablet's line: its own calendar, which may differ from the plant's. */
  readonly machineCode: string;
  readonly today: string;
  /** Jobs planned on the line each day, as far as the tablet lists them. */
  readonly jobsByDay: ReadonlyMap<string, number>;
  readonly onClose: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const first = monthStart(today, offset);
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1);
  last.setUTCDate(0);
  const from = iso(first);
  const to = iso(last);
  const atom = useMemo(
    () =>
      RlOneClient.query(
        "machineSchedule",
        { machineCode, from, to },
        { reactivityKeys: [productionKey, calendarKey, machinesKey] },
      ),
    [machineCode, from, to],
  );
  const result = useAtomValue(atom);
  const schedule = lastKnown(result)?.value;
  const days = schedule && schedule.from === from ? schedule.days : null;
  const byDay = new Map(
    (days ?? []).filter((d) => d.machineCode === machineCode).map((d) => [d.day, d]),
  );

  // Monday first: blanks before the 1st, then each day of the month.
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: Array<string | null> = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from(
      { length: last.getUTCDate() },
      (_, i) => `${from.slice(0, 8)}${String(i + 1).padStart(2, "0")}`,
    ),
  ];

  return (
    <FloorDialog
      title="Calendar"
      description={`${machineCode}'s working days. Grey days are closed.`}
      onClose={onClose}
      className="sm:max-w-3xl"
    >
      <div className="flex items-center justify-between gap-3">
        <Button
          variant="outline"
          className="size-14 rounded-xl"
          aria-label="Previous month"
          onClick={() => setOffset((o) => o - 1)}
        >
          <ChevronLeftIcon className="size-7" />
        </Button>
        <h3 className="text-2xl font-semibold" aria-live="polite">
          {monthName.format(first)}
        </h3>
        <Button
          variant="outline"
          className="size-14 rounded-xl"
          aria-label="Next month"
          onClick={() => setOffset((o) => o + 1)}
        >
          <ChevronRightIcon className="size-7" />
        </Button>
      </div>
      {AsyncResult.isFailure(result) && days === null ? (
        <Alert>Couldn't load the calendar. {describeCause(result.cause)}</Alert>
      ) : days === null ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <div className="space-y-1.5">
          <div className="grid grid-cols-7 gap-1.5" aria-hidden>
            {WEEKDAYS.map((d) => (
              <span key={d} className="text-muted-foreground text-center text-base font-semibold">
                {d}
              </span>
            ))}
          </div>
          <ol aria-label={monthName.format(first)} className="grid grid-cols-7 gap-1.5">
            {cells.map((day, i) => {
              if (day === null) return <li key={`blank-${i}`} aria-hidden />;
              const load = byDay.get(day as IsoDate);
              const closed = (load?.capacityHours ?? 0) <= 0;
              const isToday = day === today;
              const jobs = day < today ? 0 : (jobsByDay.get(day) ?? 0);
              return (
                <li
                  key={day}
                  aria-label={`${weekdayName.format(new Date(`${day}T00:00:00Z`))}${closed ? ", closed" : ""}${isToday ? ", today" : ""}`}
                  data-closed={closed || undefined}
                  className={cn(
                    "flex min-h-18 flex-col justify-between rounded-xl border-2 p-2",
                    closed
                      ? "bg-muted text-muted-foreground/60 border-transparent"
                      : "bg-card border-border",
                    isToday && "border-primary ring-primary ring-2",
                  )}
                >
                  <span className="text-xl font-semibold tabular">{Number(day.slice(8))}</span>
                  <span className="text-sm leading-tight">
                    {closed ? "Closed" : jobs > 0 ? `${jobs} ${jobs === 1 ? "job" : "jobs"}` : ""}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </FloorDialog>
  );
}
