import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CalendarDay, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalendarRangeIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import type { Column } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { CalendarDayDialog } from "@/components/setup/calendar-day-dialog";
import { dayClassLabel } from "@/components/setup/day-class";
import { closedDaysWords, plantClosedDays } from "@/components/setup/plant-year";
import {
  AddButton,
  buttonsColumn,
  column,
  figures,
  ListOf,
  mono,
  useConfirmed,
  useRowDialog,
} from "@/components/setup/setup-parts";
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

const calendarDays = ({
  from,
  to,
  ...whose
}: {
  readonly machineCode?: string;
  readonly includePlant?: boolean;
  readonly everyMachine?: boolean;
  readonly from: string;
  readonly to: string;
}) =>
  RlOneClient.query(
    "listCalendarDays",
    { ...whose, from: from as IsoDate, to: to as IsoDate },
    { reactivityKeys: [calendarKey] },
  );

const baseColumns: ReadonlyArray<Column<CalendarDay>> = [
  column("Day", (d) => d.day, date),
  {
    header: "Machine",
    cell: (d) => (d.machineCode ? mono(d.machineCode) : "Plant"),
    sort: (d) => d.machineCode ?? "Plant",
  },
  figures(
    "Hours",
    (d) => d.hours,
    (hours) => (hours === 0 ? "Closed" : qty(hours)),
  ),
  column("Kind", (d) => dayClassLabel(d.dayClass)),
  column(
    "Note",
    (d) => d.note,
    (note) => <OneLine fill>{note}</OneLine>,
    {
      className: fillColumn,
    },
  ),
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

  const atom = calendarDays({
    ...(machineCode ? { machineCode, includePlant: true } : { everyMachine: true }),
    from,
    to,
  });

  const dialog = useRowDialog<CalendarDay>();
  const [rangeOpen, setRangeOpen] = useState(false);

  // Changing the calendar is planning work: it needs production.edit, not setup.edit.
  const access = useAccess();
  const canSet = access.canCall("setCalendarDay");
  const canDelete = access.canCall("deleteCalendarDay");
  const canSetRange = access.canCall("setCalendarDays");
  const canCopy = access.canCall("copyMachineCalendar");
  const columns: ReadonlyArray<Column<CalendarDay>> = [
    ...baseColumns,
    ...buttonsColumn<CalendarDay>(canSet || canDelete, (d) => (
      <>
        {canSet && (
          <Button variant="outline" size="sm" onClick={() => dialog.edit(d)}>
            Change
          </Button>
        )}
        {canDelete && <RemoveButton day={d} />}
      </>
    )),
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
          {canSet && <AddButton onClick={dialog.add}>Set a day</AddButton>}
        </>
      }
    >
      <CalendarRangeDialog open={rangeOpen} machineCode={machineCode} onOpenChange={setRangeOpen} />
      <CalendarDayDialog
        open={dialog.open}
        day={dialog.row}
        machineCode={machineCode}
        onOpenChange={dialog.onOpenChange}
      />
      <WorkingWeekSection machineCode={machineCode} />
      <Section title="Days that differ">
        <div className="space-y-4">
          <PlantYears today={today} onAdd={canSet ? dialog.add : undefined} />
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
          <ListOf
            atom={atom}
            columns={columns}
            rowKey={(d) => d.id}
            onEdit={canSet && dialog.edit}
            empty={`No exceptions in this range for ${machineCode ? `${machineCode} or the plant` : "the plant or any machine"}: every day follows the working week.`}
          />
        </div>
      </Section>
      <PlanningBufferSection />
      <BoardLeadSection />
    </Page>
  );
}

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
        <AddButton variant="outline" onClick={onAdd}>
          Add a closed day
        </AddButton>
      )}
    </div>
  );
}

function PlantYear({ year }: { readonly year: number }) {
  const days = useAtomValue(
    calendarDays({ everyMachine: true, from: `${year}-01-01`, to: `${year}-12-31` }),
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
 * Gives every other active machine this one's dated days and weekday hours (OrderlineBOX's "Apply
 * To All Machines").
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

function RemoveButton({ day }: { readonly day: CalendarDay }) {
  const remove = useConfirmed(deleteCalendarDayMutation, [calendarKey]);
  const who = day.machineCode ?? "the plant";
  return (
    <ConfirmButton
      variant="ghost"
      size="sm"
      title={`Remove the exception on ${date(day.day)}?`}
      description={`The day follows the working week again for ${who}.`}
      confirmLabel="Remove"
      onConfirm={() =>
        remove({ id: day.id }, `${date(day.day)} follows the working week again for ${who}`)
      }
    >
      Remove
    </ConfirmButton>
  );
}
