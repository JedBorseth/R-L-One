import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CalendarDay, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalendarRangeIcon, CopyIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { CalendarDayDialog } from "@/components/setup/calendar-day-dialog";

import { dayClassLabel } from "@/components/setup/day-class";
import { closedDaysWords, plantClosedDays } from "@/components/setup/plant-year";
import {
  BoardLeadSection,
  PlanningBufferSection,
  WorkingWeekSection,
} from "@/components/setup/working-week";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { addDays, date, qty } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { day, searchParams, string } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import {
  allMachinesAtom,
  calendarKey,
  copyMachineCalendarMutation,
  deleteCalendarDayMutation,
} from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

const CalendarRangeDialog = openedLater(() =>
  import("@/components/setup/calendar-range-dialog").then((m) => m.CalendarRangeDialog),
);

const calendarSearch = searchParams({
  machine: string,
  from: day,
  to: day,
});

export const Route = createFileRoute("/_staff/setup/calendar")({
  validateSearch: calendarSearch,
  component: CalendarPage,
});

const baseColumns: ReadonlyArray<Column<CalendarDay>> = [
  { header: "Day", cell: (d) => date(d.day), sort: (d) => d.day },
  {
    header: "Machine",
    cell: (d) => (d.machineCode ? <span className="font-mono">{d.machineCode}</span> : "Plant"),
    sort: (d) => d.machineCode ?? "Plant",
  },
  {
    header: "Hours",
    cell: (d) => (d.hours === 0 ? "Closed" : qty(d.hours)),
    numeric: true,
    sort: (d) => d.hours,
  },
  {
    header: "Kind",
    cell: (d) => dayClassLabel(d.dayClass),
    sort: (d) => dayClassLabel(d.dayClass),
  },
  {
    header: "Note",
    cell: (d) => <OneLine fill>{d.note}</OneLine>,
    sort: (d) => d.note,
    className: fillColumn,
  },
];

function CalendarPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const today = useToday();
  const from = search.from ?? today;
  // A year, so the list is never short of holidays that are there.
  const to = search.to ?? addDays(from, 365);
  const machine = search.machine?.trim().toUpperCase();
  const machineCode = machine && /^[A-Z0-9]{1,6}$/.test(machine) ? machine : undefined;

  const atom = RlOneClient.query(
    "listCalendarDays",
    {
      ...(machineCode ? { machineCode, includePlant: true } : { everyMachine: true }),
      from: from as IsoDate,
      to: to as IsoDate,
    },
    { reactivityKeys: [calendarKey] },
  );

  const [dialog, setDialog] = useState<{ day: CalendarDay | null } | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);

  // Changing the calendar is planning work: it needs production.edit, not setup.edit.
  const access = useAccess();
  const canSet = access.canCall("setCalendarDay");
  const canDelete = access.canCall("deleteCalendarDay");
  const canSetRange = access.canCall("setCalendarDays");
  const canCopy = access.canCall("copyMachineCalendar");
  const columns: ReadonlyArray<Column<CalendarDay>> = [
    ...baseColumns,
    ...(canSet || canDelete
      ? [
          {
            header: "",
            cell: (d: CalendarDay) => (
              <div className="flex justify-end gap-2">
                {canSet && (
                  <Button variant="outline" size="sm" onClick={() => setDialog({ day: d })}>
                    Change
                  </Button>
                )}
                {canDelete && <RemoveButton day={d} />}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Production calendar"
      history="calendar"
      description="The working week, and the days that differ from it: holidays, closed days and overtime, for the plant or one machine."
      actions={
        <>
          {canCopy && machineCode && <CopyToAllButton machineCode={machineCode} from={from} />}
          {canSetRange && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => setRangeOpen(true)}>
              <CalendarRangeIcon />
              Set a range
            </Button>
          )}
          {canSet && (
            <Button size="sm" className="h-8" onClick={() => setDialog({ day: null })}>
              <PlusIcon />
              Set a day
            </Button>
          )}
        </>
      }
    >
      <CalendarRangeDialog open={rangeOpen} machineCode={machineCode} onOpenChange={setRangeOpen} />
      <CalendarDayDialog
        open={dialog !== null}
        day={dialog?.day ?? null}
        machineCode={machineCode}
        onOpenChange={(open) => !open && setDialog(null)}
      />
      <WorkingWeekSection machineCode={machineCode} />
      <Section title="Days that differ">
        <div className="space-y-4">
          <PlantYears today={today} onAdd={canSet ? () => setDialog({ day: null }) : undefined} />
          <FilterBar>
            <SearchFilter
              label="Machine"
              placeholder="Blank for every one"
              value={search.machine ?? ""}
              onChange={(value) => setSearch({ machine: value || undefined })}
              className="grid w-full gap-1.5 sm:w-44"
            />
            <DateFilter
              label="From"
              value={from}
              onChange={(value) => setSearch({ from: value })}
            />
            <DateFilter label="To" value={to} onChange={(value) => setSearch({ to: value })} />
            <PeriodFilter from={from} to={to} onChange={setSearch} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(d) => d.id}
                onRowClick={canSet ? (day) => setDialog({ day }) : undefined}
                empty={
                  machineCode
                    ? `No exceptions in this range for ${machineCode} or the plant: every day follows the working week.`
                    : "No exceptions in this range for the plant or any machine: every day follows the working week."
                }
              />
            )}
          </QueryView>
        </div>
      </Section>
      <PlanningBufferSection />
      <BoardLeadSection />
    </Page>
  );
}

/** What the year's list says: how many days the plant is closed, and which. */
function PlantYears({
  today,
  onAdd,
}: {
  readonly today: string;
  readonly onAdd: (() => void) | undefined;
}) {
  const year = Number(today.slice(0, 4));
  // Next year's from July: orders and plans start to reach it.
  const years = today.slice(5) >= "07-01" ? [year, year + 1] : [year];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ul aria-label="The plant's closed days" className="grid gap-1 text-sm">
        {years.map((y) => (
          <PlantYear key={y} year={y} />
        ))}
        <li className="text-muted-foreground">
          A day not listed is taken as open when RL One works out due dates and plans.
        </li>
      </ul>
      {onAdd && (
        <Button size="sm" variant="outline" className="h-8" onClick={onAdd}>
          <PlusIcon />
          Add a closed day
        </Button>
      )}
    </div>
  );
}

function PlantYear({ year }: { readonly year: number }) {
  const days = useAtomValue(
    RlOneClient.query(
      "listCalendarDays",
      {
        everyMachine: true,
        from: `${year}-01-01` as IsoDate,
        to: `${year}-12-31` as IsoDate,
      },
      { reactivityKeys: [calendarKey] },
    ),
  );
  const machines = useAtomValue(allMachinesAtom);
  if (!AsyncResult.isSuccess(days) || !AsyncResult.isSuccess(machines)) return null;
  const closed = plantClosedDays(days.value, machines.value);
  return (
    <li className={closed.length === 0 ? "text-warning-ink font-medium" : undefined}>
      {closedDaysWords(year, closed)}
    </li>
  );
}

/**
 * Gives every other active machine this machine's calendar from `from` on: its dated days
 * and its weekday hours (OrderlineBOX's "Apply To All Machines").
 */
function CopyToAllButton({
  machineCode,
  from,
}: {
  readonly machineCode: string;
  readonly from: string;
}) {
  const copy = useAtomSet(copyMachineCalendarMutation, { mode: "promiseExit" });
  return (
    <ConfirmButton
      variant="outline"
      size="sm"
      className="h-8"
      title={`Copy ${machineCode}'s calendar to every machine?`}
      description={`Every other active machine gets ${machineCode}'s weekday hours and its days from ${date(from)} on, in place of its own.`}
      confirmLabel="Copy to every machine"
      onConfirm={async () => {
        const exit = await copy({
          payload: { machineCode, from: from as IsoDate },
          reactivityKeys: [calendarKey],
        });
        if (Exit.isSuccess(exit)) {
          toast.success(`${machineCode}'s calendar copied to ${exit.value.machines} machines`, {
            description: `${exit.value.days} day${exit.value.days === 1 ? "" : "s"} and ${exit.value.weekdays} weekday${exit.value.weekdays === 1 ? "" : "s"} each`,
          });
        }
        return exit;
      }}
    >
      <CopyIcon />
      Copy to every machine
    </ConfirmButton>
  );
}

/** Removes an exception, so the day follows the working week again. */
function RemoveButton({ day }: { readonly day: CalendarDay }) {
  const remove = useAtomSet(deleteCalendarDayMutation, { mode: "promiseExit" });
  const who = day.machineCode ?? "the plant";
  return (
    <ConfirmButton
      variant="ghost"
      size="sm"
      title={`Remove the exception on ${date(day.day)}?`}
      description={`The day follows the working week again for ${who}.`}
      confirmLabel="Remove"
      onConfirm={async () => {
        const exit = await remove({ payload: { id: day.id }, reactivityKeys: [calendarKey] });
        if (Exit.isSuccess(exit)) {
          toast.success(`${date(day.day)} follows the working week again for ${who}`);
        }
        return exit;
      }}
    >
      Remove
    </ConfirmButton>
  );
}
