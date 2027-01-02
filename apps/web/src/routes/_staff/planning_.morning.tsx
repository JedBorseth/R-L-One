import {
  type CollisionDetection,
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DailyTasks, IsoDate, Machine, ReferenceCode, UpcomingJob } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { DateInput } from "@/components/date-input";
import { AreaHistoryButton } from "@/components/history/history-sheet";

import { mondayOf } from "@/components/planning/model";
import {
  addJob,
  type DailySheet,
  emptyLine,
  type JobInfo,
  jobsNotOnSheet,
  jobText,
  type ListItem,
  machineOf,
  machineTone,
  newTemp,
  type RunOrders,
  removeJob,
  rowId,
  runJobs,
  runOrders,
  type SheetJob,
  type SheetLine,
  type SheetPerson,
  sheetFromPlan,
  sheetJob,
  swapMachines,
  tempCount,
  trackFromPlan,
  withTempRows,
} from "@/components/planning/morning";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, dateTime, formatDate, formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { day, searchParams } from "@/lib/search-params";
import { useToday, useTodayOnce } from "@/lib/today";
import { cn } from "@/lib/utils";
import {
  clearDailyTasksAtom,
  dailyTasksQuery,
  machineScheduleQuery,
  machinesAtom,
  operatorsAtom,
  planArrearsQuery,
  saveDailyTasksAtom,
  upcomingJobsQuery,
  usualMachinesQuery,
  weekCrewQuery,
} from "@/rpc/production";

const PrintPdfDialog = openedLater(() =>
  import("@/components/pdf/report/viewer").then((m) => m.PrintPdfDialog),
);

/**
 * Daily tasks: the sheet of who does what on a day, as the planner hands it out. It starts
 * from the last sheet kept (whoever was taken off stays off), the week's crew, each
 * operator's usual machine and the day's run order; every line can be changed by hand
 * (machines dragged between lines, jobs due soon dragged onto a line, temps added, anything
 * typed over) without touching the plan or the crew. Under it: jobs to keep on track and room
 * to write things in by pen. Beside it on screen: the jobs due soon.
 */

const dailySearch = searchParams({
  /** The day; omitted, today. */
  day: day,
});

export const Route = createFileRoute("/_staff/planning_/morning")({
  validateSearch: dailySearch,
  component: DailyTasksPage,
});

const isIsoDate = (value: string | undefined): value is string =>
  value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value);

const longDate = new Intl.DateTimeFormat("en-CA", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
/** "Friday, December 18, 2026". */
const dayTitle = (day: string) => longDate.format(new Date(`${day}T00:00:00Z`));

/** "Tomorrow", or the day's name when the plant is shut until then (or it is a Monday). */
const nextDayLabel = (next: string, today: string) => {
  const weekday = new Date(`${next}T00:00:00Z`);
  return next === addDays(today, 1) && weekday.getUTCDay() !== 1
    ? "Tomorrow"
    : weekday.toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" });
};

/** Room for the sheet to spread out, with the jobs due soon beside it. */
const WIDE = "max-w-[100rem]";

function BackToPlanning() {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 h-7" asChild>
      <Link to="/planning">
        <ArrowLeftIcon />
        Planning
      </Link>
    </Button>
  );
}

function DailyTasksPage() {
  const search = Route.useSearch();
  const today = useTodayOnce();
  const day = isIsoDate(search.day) ? search.day : today;
  const title = `Daily tasks ${dayTitle(day)}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToPlanning />} className={WIDE}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <DailyTasksLoader key={day} day={day} title={title} />
    </ClientOnly>
  );
}

function DayPicker({ day }: { readonly day: string }) {
  const navigate = Route.useNavigate();
  const today = useToday();
  // The next day the plant is open, by the production calendar.
  const tomorrow = useProposedDueDate(addDays(today, 1), 0);
  const goTo = (next: string) =>
    navigate({ search: { day: next === today ? undefined : next }, replace: true });
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="outline"
        size="icon"
        className="size-9"
        aria-label="Previous day"
        onClick={() => goTo(addDays(day, -1))}
      >
        <ChevronLeftIcon />
      </Button>
      <DateInput
        aria-label="Day"
        className="h-9 w-40"
        value={day}
        wait={900}
        onChange={(next) => next !== undefined && goTo(next)}
      />
      <Button
        variant="outline"
        size="icon"
        className="size-9"
        aria-label="Next day"
        onClick={() => goTo(addDays(day, 1))}
      >
        <ChevronRightIcon />
      </Button>
      {day !== today && (
        <Button variant="ghost" className="h-9" onClick={() => goTo(today)}>
          Today
        </Button>
      )}
      {tomorrow !== null && day !== tomorrow && (
        <Button variant="ghost" className="h-9" onClick={() => goTo(tomorrow)}>
          {nextDayLabel(tomorrow, today)}
        </Button>
      )}
    </div>
  );
}

function DailyTasksLoader({ day, title }: { readonly day: string; readonly title: string }) {
  const schedule = useAtomValue(machineScheduleQuery(day as IsoDate, day as IsoDate));
  const arrears = useAtomValue(planArrearsQuery(day as IsoDate));
  const machines = useAtomValue(machinesAtom);
  const crew = useAtomValue(weekCrewQuery(mondayOf(day) as IsoDate));
  const operators = useAtomValue(operatorsAtom);
  const usual = useAtomValue(usualMachinesQuery(day as IsoDate));
  const kept = useAtomValue(dailyTasksQuery(day as IsoDate));
  const shell = (body: ReactNode) => (
    <PrintShell
      title={title}
      back={<BackToPlanning />}
      actions={<DayPicker day={day} />}
      className={WIDE}
    >
      {body}
    </PrintShell>
  );
  if (
    AsyncResult.isFailure(schedule) ||
    AsyncResult.isFailure(arrears) ||
    AsyncResult.isFailure(machines) ||
    AsyncResult.isFailure(crew) ||
    AsyncResult.isFailure(operators) ||
    AsyncResult.isFailure(usual) ||
    AsyncResult.isFailure(kept)
  ) {
    return shell(
      <PrintNotice title="Couldn't load the plan" reasons={["Reload the page to try again."]} />,
    );
  }
  if (
    !AsyncResult.isSuccess(schedule) ||
    !AsyncResult.isSuccess(arrears) ||
    !AsyncResult.isSuccess(machines) ||
    !AsyncResult.isSuccess(crew) ||
    !AsyncResult.isSuccess(operators) ||
    !AsyncResult.isSuccess(usual) ||
    !AsyncResult.isSuccess(kept)
  ) {
    return shell(<DocumentSkeleton />);
  }
  const orders = runOrders(schedule.value.operations, machines.value);
  return (
    <DailyTasksEditor
      day={day}
      title={title}
      machines={machines.value}
      operators={operators.value}
      orders={orders}
      kept={kept.value}
      fromPlan={() =>
        sheetFromPlan({
          machines: machines.value,
          orders,
          crew: crew.value.assignments,
          operators: operators.value,
          usual: usual.value,
          track: trackFromPlan(day, [...arrears.value, ...schedule.value.operations]),
          previous: kept.value.previous?.sheet ?? null,
        })
      }
    />
  );
}

type SaveState = "idle" | "saving" | "saved" | "failed";

/** Nothing can be dragged on a sheet that may only be read. */
const noSensors: ReturnType<typeof useSensors> = [];

const isStale = (exit: Exit.Failure<unknown, unknown>) => {
  const failure = Cause.squash(exit.cause);
  return (
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    failure._tag === "InvalidState"
  );
};

/** What is being dragged: a line's machine, or a job due soon. */
type DragData = { readonly kind: "machine" } | { readonly kind: "job"; readonly job: UpcomingJob };

/** Drop where the pointer is; by keyboard, the nearest line. */
const sheetCollisions: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : closestCenter(args);
};

/** A line's jobs cell drops as `jobs:<line id>`; its machine cell as the line id. */
const lineOfDrop = (id: string) => id.replace(/^jobs:/, "");

function DailyTasksEditor({
  day,
  title,
  machines,
  operators,
  orders,
  kept,
  fromPlan,
}: {
  readonly day: string;
  readonly title: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly orders: RunOrders;
  readonly kept: DailyTasks;
  readonly fromPlan: () => DailySheet;
}) {
  const [sheet, setSheet] = useState<DailySheet>(() =>
    kept.sheet === null ? fromPlan() : withTempRows(kept.sheet),
  );
  const [changed, setChanged] = useState(kept.sheet !== null);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [dragged, setDragged] = useState<UpcomingJob | null>(null);
  const save = useAtomSet(saveDailyTasksAtom, { mode: "promiseExit" });
  const clear = useAtomSet(clearDailyTasksAtom, { mode: "promiseExit" });
  const latest = useRef(sheet);
  latest.current = sheet;
  const canEdit = useAccess().canCall("saveDailyTasks");
  const refresh = useAtomRefresh(dailyTasksQuery(day as IsoDate));
  const [failure, setFailure] = useState<{
    readonly message: string;
    /** Somebody else changed the sheet: theirs or this one, the planner says which. */
    readonly stale: boolean;
  } | null>(null);
  /** The kept sheet these changes are made on, by its time; null for none kept. */
  const version = useRef(kept.updatedAt);
  /** The newest kept sheet this screen knows of: a slow answer with an older one is ignored. */
  const newest = useRef(kept.updatedAt?.getTime() ?? 0);
  const takeKept = () => {
    version.current = kept.updatedAt;
    newest.current = Math.max(newest.current, kept.updatedAt?.getTime() ?? 0);
    setSheet(kept.sheet === null ? fromPlan() : withTempRows(kept.sheet));
    setChanged(kept.sheet !== null);
    setDirty(false);
    setFailure(null);
    setSaveState("idle");
  };
  const takingTheirs = useRef(false);
  // Another planner's change shows here while nothing typed here is waiting to be saved.
  useEffect(() => {
    if (takingTheirs.current) {
      takingTheirs.current = false;
      takeKept();
      return;
    }
    if (dirty || saveState === "saving" || saveState === "failed") return;
    if (kept.updatedAt !== null && kept.updatedAt.getTime() > newest.current) takeKept();
  }, [kept]);
  /** Changes made so far: a save says Saved only when nothing changed while it was on its way. */
  const edits = useRef(0);

  /** Whether this day has been left: what goes wrong then has no sheet to be said on. */
  const left = useRef(false);
  const sayLost = (exit: Exit.Exit<unknown, unknown>) =>
    toast.error(`The last change to the sheet for ${formatDate(day)} was not saved`, {
      description: describeExit(exit) ?? undefined,
    });

  /** Saves go one after the other, each on top of the one before. */
  const saves = useRef<Promise<void>>(Promise.resolve());
  const saveNow = ({ over = false }: { readonly over?: boolean } = {}) => {
    setDirty(false);
    setChanged(true);
    setSaveState("saving");
    saves.current = saves.current.then(async () => {
      const sent = edits.current;
      const exit = await save({
        payload: {
          day: day as IsoDate,
          sheet: latest.current,
          ...(over ? {} : { was: version.current }),
        },
      });
      if (Exit.isFailure(exit)) {
        if (left.current) sayLost(exit);
        setFailure({ message: describeExit(exit) ?? "Couldn't save", stale: isStale(exit) });
        setSaveState("failed");
        return;
      }
      version.current = exit.value.updatedAt;
      newest.current = Math.max(newest.current, exit.value.updatedAt.getTime());
      setFailure(null);
      if (edits.current === sent) setSaveState("saved");
    });
    return saves.current;
  };
  /** A sheet that is printed is kept, unless it already is as it stands. */
  const keepPrinted = () => {
    if (!canEdit || (version.current !== null && !dirty && saveState !== "failed")) {
      return saves.current;
    }
    return saveNow();
  };
  // Kept a moment after the last change, so typing is not a save a key.
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => void saveNow(), 700);
    return () => window.clearTimeout(timer);
  }, [dirty, sheet]);
  // Leaving for another day or screen keeps a change still waiting to be saved. The editor is
  // made afresh for each day, so this runs once, on the way out.
  const unsaved = useRef(false);
  // One whose save failed too: what was changed is not dropped with the page.
  unsaved.current = dirty || saveState === "failed";
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (!unsaved.current) return;
      void saves.current.then(async () => {
        const exit = await saveRef.current({
          payload: { day: day as IsoDate, sheet: latest.current, was: version.current },
        });
        if (Exit.isFailure(exit)) sayLost(exit);
      });
    };
  }, [day]);

  const update = (next: (sheet: DailySheet) => DailySheet) => {
    setSheet(next);
    setChanged(true);
    setDirty(true);
    setSaveState("saving");
    edits.current += 1;
  };
  const setPeople = (next: (people: ReadonlyArray<SheetPerson>) => ReadonlyArray<SheetPerson>) =>
    update((s) => ({ ...s, people: next(s.people) }));
  const setPerson = (id: string, patch: (p: SheetPerson) => SheetPerson) =>
    setPeople((people) => people.map((p) => (p.id === id ? patch(p) : p)));
  const setLine = (personId: string, lineId: string, patch: Partial<SheetLine>) =>
    setPerson(personId, (p) => ({
      ...p,
      lines: p.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
    }));
  const putJob = (lineId: string, job: UpcomingJob) =>
    setPeople((people) => addJob(people, lineId, sheetJob(job)));
  const startAgain = async () => {
    setDirty(false);
    await saves.current;
    const exit = await clear({ payload: { day: day as IsoDate } });
    if (Exit.isFailure(exit)) return exit;
    newest.current = Math.max(newest.current, kept.updatedAt?.getTime() ?? 0);
    version.current = null;
    setSheet(fromPlan());
    setChanged(false);
    setFailure(null);
    setSaveState("idle");
    return exit;
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );
  const onDragStart = ({ active }: DragStartEvent) => {
    const data = active.data.current as DragData | undefined;
    setDragged(data?.kind === "job" ? data.job : null);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    if (over === null) return;
    const lineId = lineOfDrop(String(over.id));
    const data = active.data.current as DragData | undefined;
    if (data?.kind === "job") putJob(lineId, data.job);
    else setPeople((people) => swapMachines(people, String(active.id), lineId));
  };

  const staffed = sheet.people.filter((p) => p.temp !== true && p.operator.trim() !== "").length;
  const machineCount = new Set(
    sheet.people
      .flatMap((p) => p.lines)
      .map((l) => (machineOf(l.machine, machines)?.code ?? l.machine.trim()).toUpperCase())
      .filter(Boolean),
  ).size;
  const temps = tempCount(sheet.people);

  return (
    <PrintShell
      title={title}
      back={<BackToPlanning />}
      className={WIDE}
      actions={
        <>
          <DayPicker day={day} />
          <AreaHistoryButton area="dailyTasks" title="Daily tasks" />
          {canEdit && (
            <ConfirmButton
              variant="outline"
              disabled={!changed}
              title={`Start the sheet for ${formatDate(day)} again?`}
              description="Everything changed on it, by anyone, is thrown away and it is filled in again from the plan."
              confirmLabel="Start again"
              onConfirm={startAgain}
            >
              <RotateCcwIcon />
              Start again
            </ConfirmButton>
          )}
          <PrintPdfDialog
            title={title}
            fileName={`daily-tasks-${day}`}
            disabled={sheet.people.length === 0}
            make={async () => {
              // A sheet that is printed is kept, as it was printed.
              await keepPrinted();
              const { renderMorningPdf } = await import("@/components/pdf/report/render");
              return renderMorningPdf({ day, sheet, machines, orders });
            }}
          />
        </>
      }
    >
      <div className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-2 text-sm print:hidden">
        <p>
          Starts from the last sheet you kept, this week's crew, each person's usual machine and the
          day's run order.{" "}
          {canEdit
            ? "Change anything: it never changes the plan or the crew."
            : "You can read and print it. Changing it needs the right to edit production."}
        </p>
        {saveState === "failed" && failure !== null ? (
          <div role="alert" className="text-critical-ink flex flex-wrap items-center gap-2">
            <span>
              {failure.message}
              {failure.stale && ". Your last change is not saved."}
            </span>
            {failure.stale && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDirty(false);
                  takingTheirs.current = true;
                  refresh();
                }}
              >
                Show theirs
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void saveNow({ over: failure.stale })}
            >
              {failure.stale ? "Keep mine" : "Try again"}
            </Button>
          </div>
        ) : (
          <SaveStatus state={saveState} kept={kept} />
        )}
      </div>
      <DndContext
        sensors={canEdit ? sensors : noSensors}
        collisionDetection={sheetCollisions}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragged(null)}
      >
        <fieldset
          disabled={!canEdit}
          className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_13rem] min-[1440px]:grid-cols-[minmax(0,1fr)_15rem] print:block [&_input:disabled]:opacity-100 [&_textarea:disabled]:opacity-100"
        >
          <article
            aria-label="Daily tasks"
            className="print-document bg-card text-card-foreground shadow-card w-full min-w-0 space-y-5 rounded-xl p-4 text-sm leading-snug sm:p-6 xl:max-[1440px]:p-3 print:max-w-none print:space-y-3 print:rounded-none print:p-0 print:text-[11px] print:shadow-none"
          >
            <header className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-3xl font-bold tracking-[-0.02em] print:text-2xl">
                  Daily tasks
                </h2>
                <p className="text-muted-foreground mt-0.5 text-[15px] print:text-xs">
                  {dayTitle(day)}
                </p>
              </div>
              <dl className="flex gap-5 text-right">
                <Stat label="People" value={staffed} />
                <Stat label="Temps" value={temps} />
                <Stat label="Machines" value={machineCount} />
              </dl>
            </header>

            <section aria-labelledby="who-does-what">
              <SectionTitle id="who-does-what" rule="from-sky-500 via-indigo-500 to-violet-500">
                Who does what
              </SectionTitle>
              <table
                className={cn("w-full border-collapse", "max-md:not-print:block")}
                aria-label="Who does what"
              >
                <thead className="max-md:not-print:hidden">
                  <tr className="bg-muted/70 text-muted-foreground text-left text-xs font-semibold print:text-[10px]">
                    <th className="w-[12.5rem] rounded-l-md px-2 py-1.5 xl:max-[1440px]:w-[11rem] print:w-[9rem]">
                      Employee
                    </th>
                    <th className="w-[7.5rem] px-2 py-1.5 xl:max-[1440px]:w-[6.875rem] print:w-[6rem]">
                      Machine
                    </th>
                    <th className="py-1.5 pr-1">
                      <span className={cn(jobGrid, "px-1")}>
                        <span>Job</span>
                        <span>Item</span>
                        <span>Due</span>
                        <span>Routing</span>
                        <span className="text-right">Qty</span>
                        <span aria-hidden className="text-center">
                          ✓
                        </span>
                      </span>
                    </th>
                    <th className="w-[4rem] rounded-r-md px-2 py-1.5 min-[1440px]:w-[5rem] 2xl:w-[16%] print:w-[16%]">
                      Note
                    </th>
                    <th className="w-14 print:hidden">
                      <span className="sr-only">Type or remove</span>
                    </th>
                  </tr>
                </thead>
                {sheet.people.map((person) => (
                  <PersonRows
                    key={person.id}
                    day={day}
                    person={person}
                    machines={machines}
                    orders={orders}
                    dragging={dragged !== null}
                    onOperator={(operator) => setPerson(person.id, (p) => ({ ...p, operator }))}
                    onLine={(lineId, patch) => setLine(person.id, lineId, patch)}
                    onRemoveJob={(lineId, jobId) =>
                      setPeople((people) => removeJob(people, lineId, jobId))
                    }
                    onAddLine={() =>
                      setPerson(person.id, (p) => ({ ...p, lines: [...p.lines, emptyLine()] }))
                    }
                    onRemoveLine={(lineId) =>
                      setPeople((people) =>
                        people.flatMap((p) => {
                          if (p.id !== person.id) return [p];
                          const lines = p.lines.filter((l) => l.id !== lineId);
                          return lines.length === 0 ? [] : [{ ...p, lines }];
                        }),
                      )
                    }
                  />
                ))}
              </table>
              <div className="mt-2 flex flex-wrap gap-2 print:hidden">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setPeople((people) => [
                      ...people,
                      { id: rowId(), operator: "", lines: [emptyLine()] },
                    ])
                  }
                >
                  <PlusIcon />
                  Add someone
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPeople((people) => [...people, newTemp(people)])}
                >
                  <UserPlusIcon />
                  Add temp
                </Button>
              </div>
            </section>

            <div className="grid gap-6 md:grid-cols-2 print:grid-cols-2 print:gap-4">
              <section aria-labelledby="keep-on-track">
                <SectionTitle id="keep-on-track" rule="from-rose-500 via-orange-400 to-amber-400">
                  Keep on track
                </SectionTitle>
                <ItemList
                  label="Keep on track"
                  items={sheet.track}
                  placeholder="Something to watch"
                  addLabel="Add to keep on track"
                  blankLines={2}
                  onChange={(track) => update((s) => ({ ...s, track }))}
                />
              </section>

              <section aria-labelledby="dont-forget">
                <SectionTitle id="dont-forget" rule="from-violet-500 via-fuchsia-500 to-rose-500">
                  Don't forget to do
                </SectionTitle>
                <ItemList
                  label="Don't forget to do"
                  items={sheet.reminders}
                  placeholder="Something not to forget"
                  addLabel="Add a reminder"
                  blankLines={Math.max(3, 6 - sheet.reminders.length)}
                  onChange={(reminders) => update((s) => ({ ...s, reminders }))}
                />
              </section>
            </div>
          </article>

          <DueSoon day={day} orders={orders} people={sheet.people} onAdd={putJob} />
        </fieldset>
        <DragOverlay dropAnimation={null}>
          {dragged !== null ? (
            <UpcomingCardBody job={dragged} day={day} className="w-64 rotate-1 shadow-lg" />
          ) : null}
        </DragOverlay>
      </DndContext>
      <datalist id="daily-machines">
        {machines
          .filter((m) => machineOf(m.code, machines)?.code === m.code)
          .map((m) => (
            <option key={m.code} value={m.code}>
              {m.description}
            </option>
          ))}
      </datalist>
      <datalist id="daily-operators">
        {operators
          .filter((o) => o.active)
          .map((o) => (
            <option key={o.code} value={o.description.trim() || o.code} />
          ))}
      </datalist>
    </PrintShell>
  );
}

function SaveStatus({ state, kept }: { readonly state: SaveState; readonly kept: DailyTasks }) {
  if (state === "saving") return <span>Saving…</span>;
  if (state === "saved") return <span className="text-success-ink">Saved</span>;
  if (kept.updatedAt !== null) {
    return (
      <span>
        Last changed {dateTime(kept.updatedAt)}
        {kept.updatedBy ? ` by ${kept.updatedBy}` : ""}
      </span>
    );
  }
  if (kept.previous !== null)
    return <span>Started from the sheet for {formatDate(kept.previous.day)}</span>;
  return null;
}

function Stat({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <div>
      <dt className="text-muted-foreground text-[11px] font-medium tracking-[0.06em] uppercase print:text-[9px]">
        {label}
      </dt>
      <dd className="text-xl font-semibold tabular-nums print:text-base">{formatInteger(value)}</dd>
    </div>
  );
}

function SectionTitle({
  id,
  rule,
  children,
}: {
  readonly id: string;
  /** The gradient under the title, as Tailwind `from-… via-… to-…`. */
  readonly rule: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="mb-2">
      <h3 id={id} className="text-[15px] font-semibold tracking-[-0.01em] print:text-[13px]">
        {children}
      </h3>
      <div className={cn("mt-1 h-[3px] rounded-full bg-gradient-to-r", rule)} />
    </div>
  );
}

/** A machine stripe's colour, by the kind of work it does. */
const tones = [
  "border-l-sky-500",
  "border-l-rose-500",
  "border-l-amber-500",
  "border-l-emerald-500",
  "border-l-violet-500",
  "border-l-teal-500",
  "border-l-orange-500",
  "border-l-fuchsia-500",
] as const;

const cellInput =
  "h-8 border-transparent bg-transparent px-1.5 shadow-none hover:border-input focus-visible:border-ring dark:bg-transparent print:hidden";

/** The columns of a job on a line, header and rows alike: job, item, due, routing, qty, tick. */
const jobGrid =
  "grid grid-cols-[3.25rem_minmax(3.5rem,1fr)_4rem_minmax(3.5rem,1.3fr)_3.25rem_1rem] items-baseline gap-x-1.5 max-md:not-print:grid-cols-[3.25rem_minmax(0,1fr)_4rem_3.25rem_1rem]";

/** An input on screen, its text in print. */
function SheetField({
  label,
  value,
  onChange,
  placeholder,
  className,
  printClassName,
  list,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string;
  readonly className?: string;
  readonly printClassName?: string;
  readonly list?: string;
}) {
  return (
    <>
      <Input
        aria-label={label}
        list={list}
        className={cn(cellInput, className)}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className={cn("hidden print:block", printClassName)}>{value}</span>
    </>
  );
}

function PersonRows({
  day,
  person,
  machines,
  orders,
  dragging,
  onOperator,
  onLine,
  onRemoveJob,
  onAddLine,
  onRemoveLine,
}: {
  readonly day: string;
  readonly person: SheetPerson;
  readonly machines: ReadonlyArray<Machine>;
  readonly orders: RunOrders;
  /** A job due soon is being dragged: the jobs cells show where it can go. */
  readonly dragging: boolean;
  readonly onOperator: (operator: string) => void;
  readonly onLine: (lineId: string, patch: Partial<SheetLine>) => void;
  readonly onRemoveJob: (lineId: string, jobId: string) => void;
  readonly onAddLine: () => void;
  readonly onRemoveLine: (lineId: string) => void;
}) {
  const who = person.operator.trim();
  return (
    <tbody
      aria-label={who || "Nobody yet"}
      className="border-border/80 border-t-2 break-inside-avoid first-of-type:border-t-0 max-md:not-print:block max-md:not-print:py-2"
    >
      {person.lines.map((line, i) => {
        const run = runJobs(line, machines, orders);
        return (
          <tr
            key={line.id}
            className={cn(
              "align-top max-md:not-print:grid max-md:not-print:grid-cols-[minmax(0,1fr)_auto]",
              i > 0 && "border-border/50 border-t",
            )}
          >
            {i === 0 && (
              <th
                rowSpan={person.lines.length}
                scope="rowgroup"
                className="px-0.5 py-0.5 text-left font-semibold max-md:not-print:col-span-2"
              >
                {/* The name has the whole cell, for a full name: the button is over its end while the
                    pointer or the keyboard is there, and always on a touch screen. */}
                <div className="group relative">
                  <div className="min-w-40 print:min-w-0" title={who || undefined}>
                    <SheetField
                      label="Employee"
                      value={person.operator}
                      placeholder={person.temp ? "Temp" : "Employee"}
                      list="daily-operators"
                      className="text-[13px] font-semibold md:text-[13px]"
                      printClassName="px-1.5 pt-0.5"
                      onChange={onOperator}
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground bg-card absolute inset-y-0 right-0 my-auto size-7 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 print:hidden"
                    aria-label={`Add a machine for ${who || "this person"}`}
                    title="Add a machine"
                    onClick={onAddLine}
                  >
                    <PlusIcon className="size-3.5" />
                  </Button>
                </div>
                {person.temp && (
                  <Badge variant="secondary" className="ml-1.5 h-4 px-1.5 text-[10px] font-medium">
                    Temp
                  </Badge>
                )}
              </th>
            )}
            <MachineCell
              line={line}
              machines={machines}
              who={who || "this line"}
              onChange={(machine) => onLine(line.id, { machine, order: null })}
            />
            <JobsCell
              day={day}
              line={line}
              who={who || "this line"}
              machine={machineOf(line.machine, machines)?.code ?? line.machine.trim().toUpperCase()}
              run={run}
              dragging={dragging}
              onOrder={(order) => onLine(line.id, { order })}
              onRemoveJob={(jobId) => onRemoveJob(line.id, jobId)}
            />
            <td className="py-0.5 pr-1 max-md:not-print:col-span-2">
              <SheetField
                label="Note"
                value={line.note}
                placeholder="Note"
                className="text-muted-foreground text-xs md:text-xs"
                printClassName="px-1.5 pt-0.5 text-[10px]"
                onChange={(note) => onLine(line.id, { note })}
              />
            </td>
            <td className="py-0.5 max-md:not-print:col-start-2 max-md:not-print:row-start-2 print:hidden">
              <div className="flex items-center">
                {line.order === null && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-7"
                    aria-label={`Type the order for ${who || "this line"}`}
                    title="Type the order instead"
                    onClick={() => onLine(line.id, { order: run.map(jobText).join("\n") })}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-auto size-7"
                  aria-label={`Remove ${line.machine.trim() || "line"} from ${who || "this line"}`}
                  onClick={() => onRemoveLine(line.id)}
                >
                  <XIcon />
                </Button>
              </div>
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}

function MachineCell({
  line,
  machines,
  who,
  onChange,
}: {
  readonly line: SheetLine;
  readonly machines: ReadonlyArray<Machine>;
  readonly who: string;
  readonly onChange: (machine: string) => void;
}) {
  const drag = useDraggable({
    id: line.id,
    disabled: line.machine.trim() === "",
    data: { kind: "machine" } satisfies DragData,
  });
  const drop = useDroppable({ id: line.id });
  const machine = machineOf(line.machine, machines);
  const tone = machineTone(line.machine, machines, tones.length);
  return (
    <td
      ref={drop.setNodeRef}
      className={cn(
        "border-l-[3px] border-l-transparent py-0.5 pr-1 pl-0.5",
        tone !== undefined && tones[tone],
        drop.isOver && !drag.isDragging && "bg-brand/10 print:bg-transparent",
      )}
    >
      <div
        ref={drag.setNodeRef}
        className={cn("flex items-center gap-0.5", drag.isDragging && "opacity-60")}
        style={
          drag.transform
            ? {
                transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`,
                position: "relative",
                zIndex: 10,
              }
            : undefined
        }
      >
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground shrink-0 cursor-grab disabled:cursor-default disabled:opacity-30 print:hidden"
          aria-label={`Move ${line.machine.trim() || "machine"} from ${who}`}
          disabled={line.machine.trim() === ""}
          {...drag.listeners}
          {...drag.attributes}
        >
          <GripVerticalIcon className="size-4" />
        </button>
        <div className="min-w-0 flex-1" title={machine?.description.trim() || undefined}>
          <Input
            aria-label="Machine"
            list="daily-machines"
            className={cn(cellInput, "font-mono text-[13px] md:text-[13px]")}
            value={line.machine}
            placeholder="Machine"
            onChange={(e) => onChange(e.target.value)}
          />
          {/* Printed by name, as the floor says it; the code when it has none. */}
          <span className="hidden px-1 pt-0.5 font-medium print:block">
            {machine?.description.trim() || line.machine}
          </span>
        </div>
      </div>
    </td>
  );
}

/** A job's route, the line's own machine picked out: "JLP **GL1** STR". */
function RouteText({ route, machine }: { readonly route: string; readonly machine: string }) {
  const steps = route.split(/\s+/).filter((s) => s !== "");
  if (steps.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="font-mono text-[11px] print:text-[10px]">
      {steps.map((step, i) => (
        <span
          key={`${step}-${i}`}
          className={cn(
            machine !== "" && step.toUpperCase() === machine
              ? "text-foreground font-semibold"
              : "text-muted-foreground",
          )}
        >
          {i > 0 && " "}
          {step}
        </span>
      ))}
    </span>
  );
}

/** One job on a line: job, item, due (overdue in red), routing and qty, then a tick box. */
function JobRow({
  day,
  job,
  machine,
  onRemove,
}: {
  readonly day: string;
  readonly job: JobInfo;
  readonly machine: string;
  readonly onRemove?: (() => void) | undefined;
}) {
  const overdue = job.dueOn < day;
  return (
    <li
      className={cn(jobGrid, "min-h-7 px-1 py-0.5 text-[13px] tabular-nums print:text-[11px]")}
      title={jobText(job)}
    >
      <span className="font-semibold">{job.woNo}</span>
      <span className="truncate" title={job.partNo}>
        {job.partNo}
      </span>
      <span className={cn(overdue && "text-critical-ink font-semibold print:font-bold")}>
        {formatDate(job.dueOn)}
      </span>
      <span className="min-w-0 max-md:not-print:hidden">
        <RouteText route={job.route} machine={machine} />
      </span>
      <span className="text-right">{formatInteger(job.quantity)}</span>
      <span className="flex justify-center">
        {onRemove ? (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground print:hidden"
            aria-label={`Take job ${job.woNo} off`}
            onClick={onRemove}
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
        <span className="border-foreground/60 mt-0.5 hidden size-3 shrink-0 rounded-[2px] border print:block" />
      </span>
    </li>
  );
}

function JobsCell({
  day,
  line,
  who,
  machine,
  run,
  dragging,
  onOrder,
  onRemoveJob,
}: {
  readonly day: string;
  readonly line: SheetLine;
  readonly who: string;
  /** The line's machine as the board knows it, upper case; empty with none. */
  readonly machine: string;
  readonly run: ReadonlyArray<JobInfo>;
  readonly dragging: boolean;
  readonly onOrder: (order: string | null) => void;
  readonly onRemoveJob: (jobId: string) => void;
}) {
  const drop = useDroppable({ id: `jobs:${line.id}` });
  const added: ReadonlyArray<SheetJob> = line.jobs ?? [];
  const typed = line.order !== null;
  const empty = !typed && run.length === 0 && added.length === 0;
  return (
    <td
      ref={drop.setNodeRef}
      aria-label={`Jobs for ${who}${line.machine.trim() ? ` on ${line.machine.trim()}` : ""}`}
      className={cn(
        "py-0.5 pr-1 max-md:not-print:col-span-2",
        dragging && "bg-muted/40 print:bg-transparent",
        drop.isOver && "bg-brand/10 ring-brand/40 ring-1 ring-inset print:bg-transparent",
      )}
    >
      {typed && (
        <div className="flex items-start gap-0.5">
          <div className="min-w-0 flex-1">
            <Textarea
              aria-label="Order"
              className={cn(cellInput, "h-auto min-h-8 py-1")}
              value={line.order ?? ""}
              placeholder="Order"
              onChange={(e) => onOrder(e.target.value)}
            />
            <div className="hidden px-1.5 py-0.5 whitespace-pre-line print:block">{line.order}</div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-7 shrink-0 print:hidden"
            aria-label={`Use the run order for ${who}`}
            title="Use the run order"
            onClick={() => onOrder(null)}
          >
            <RotateCcwIcon className="size-3.5" />
          </Button>
        </div>
      )}
      {(run.length > 0 || added.length > 0) && (
        <ul className="divide-border/50 divide-y divide-dashed">
          {run.map((job, i) => (
            <JobRow key={`run-${job.woNo}-${i}`} day={day} job={job} machine={machine} />
          ))}
          {added.map((job) => (
            <JobRow
              key={job.id}
              day={day}
              job={job}
              machine={machine}
              onRemove={() => onRemoveJob(job.id)}
            />
          ))}
        </ul>
      )}
      {empty && (
        <p className="text-muted-foreground flex min-h-7 items-center px-1.5 text-xs print:hidden">
          {line.machine.trim() ? "Nothing planned" : "Drag a job here"}
        </p>
      )}
    </td>
  );
}

/** How far ahead the jobs due soon look, in days from the sheet's day. */
const AHEAD = [7, 14, 30] as const;

/**
 * The jobs due soon that are not on the day yet, soonest first, overdue ones in red: drag one
 * onto a line, or pick the line from its menu.
 */
function DueSoon({
  day,
  orders,
  people,
  onAdd,
}: {
  readonly day: string;
  readonly orders: RunOrders;
  readonly people: ReadonlyArray<SheetPerson>;
  readonly onAdd: (lineId: string, job: UpcomingJob) => void;
}) {
  const [ahead, setAhead] = useState<number>(7);
  const [find, setFind] = useState("");
  const result = useAtomValue(upcomingJobsQuery(addDays(day, ahead) as IsoDate));
  const wanted = find.trim().toUpperCase();
  const jobs = AsyncResult.isSuccess(result)
    ? jobsNotOnSheet(result.value, orders, people).filter(
        (j) =>
          wanted === "" ||
          String(j.woNo).includes(wanted) ||
          j.partNo.toUpperCase().includes(wanted) ||
          j.route.toUpperCase().includes(wanted),
      )
    : [];
  const lines = people.flatMap((p) =>
    p.lines.map((l) => ({
      id: l.id,
      label: `${p.operator.trim() || "Nobody yet"} · ${l.machine.trim() || "no machine"}`,
    })),
  );
  return (
    <aside
      aria-labelledby="due-soon"
      className="bg-card shadow-card flex flex-col gap-2 rounded-xl p-3 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] print:hidden"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="due-soon" className="text-[15px] font-semibold tracking-[-0.01em]">
          Due soon
        </h3>
        {AsyncResult.isSuccess(result) && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {formatInteger(jobs.length)} {jobs.length === 1 ? "job" : "jobs"}
          </span>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        Open jobs not on the day yet, overdue first. Drag one onto someone's line.
      </p>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label="Due within"
        value={String(ahead)}
        onValueChange={(next) => next && setAhead(Number(next))}
      >
        {AHEAD.map((d) => (
          <ToggleGroupItem key={d} value={String(d)} className="h-7 flex-1 px-2 text-xs">
            {d} days
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="relative">
        <SearchIcon className="text-muted-foreground absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
        <Input
          aria-label="Find a job due soon"
          className="h-8 pl-7 text-sm"
          placeholder="Job, item or machine"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink text-xs">Couldn't load the jobs due soon.</p>
      ) : !AsyncResult.isSuccess(result) ? (
        <p className="text-muted-foreground text-xs">Loading…</p>
      ) : jobs.length === 0 ? (
        <p className="text-muted-foreground text-xs">Nothing else due in that time.</p>
      ) : (
        <ul
          aria-label="Due soon"
          className="-mx-1 min-h-0 flex-1 space-y-1.5 overflow-y-auto px-1 py-0.5"
        >
          {jobs.map((job) => (
            <UpcomingCard
              key={job.woNo}
              job={job}
              day={day}
              lines={lines}
              onAdd={(lineId) => onAdd(lineId, job)}
            />
          ))}
        </ul>
      )}
    </aside>
  );
}

function UpcomingCard({
  job,
  day,
  lines,
  onAdd,
}: {
  readonly job: UpcomingJob;
  readonly day: string;
  readonly lines: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly onAdd: (lineId: string) => void;
}) {
  const drag = useDraggable({
    id: `due:${job.woNo}`,
    data: { kind: "job", job } satisfies DragData,
  });
  return (
    <li aria-label={`Job ${job.woNo}`} className={cn(drag.isDragging && "opacity-40")}>
      <UpcomingCardBody
        job={job}
        day={day}
        handle={
          <button
            ref={drag.setNodeRef}
            type="button"
            className="text-muted-foreground hover:text-foreground -ml-0.5 shrink-0 cursor-grab"
            aria-label={`Move job ${job.woNo} onto a line`}
            {...drag.listeners}
            {...drag.attributes}
          >
            <GripVerticalIcon className="size-4" />
          </button>
        }
        action={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground size-6"
                aria-label={`Add job ${job.woNo} to the plan`}
                title="Add to plan"
              >
                <PlusIcon className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-60 overflow-y-auto">
              <DropdownMenuLabel>Add job {job.woNo} to…</DropdownMenuLabel>
              {lines.map((l) => (
                <DropdownMenuItem key={l.id} onSelect={() => onAdd(l.id)}>
                  {l.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </li>
  );
}

function UpcomingCardBody({
  job,
  day,
  handle,
  action,
  className,
}: {
  readonly job: UpcomingJob;
  readonly day: string;
  readonly handle?: ReactNode;
  readonly action?: ReactNode;
  readonly className?: string;
}) {
  const overdue = job.dueOn < day;
  return (
    <div
      className={cn(
        "bg-background flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs",
        overdue && "border-l-critical-ink border-l-[3px]",
        className,
      )}
    >
      {handle}
      <div className="min-w-0 flex-1 space-y-0.5 tabular-nums">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate">
            <span className="font-semibold">{job.woNo}</span>
            <span className="text-muted-foreground"> · </span>
            {job.partNo}
          </span>
          <span className={cn("shrink-0", overdue && "text-critical-ink font-semibold")}>
            {formatDate(job.dueOn)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground truncate font-mono text-[11px]">
            {job.route || "No route"}
          </span>
          <span className="shrink-0">{formatInteger(job.quantity)}</span>
        </div>
      </div>
      {action}
    </div>
  );
}

/** A list of free-text lines, then ruled blank lines to write on. */
function ItemList({
  label,
  items,
  placeholder,
  addLabel,
  blankLines,
  onChange,
}: {
  readonly label: string;
  readonly items: ReadonlyArray<ListItem>;
  readonly placeholder: string;
  readonly addLabel: string;
  readonly blankLines: number;
  readonly onChange: (items: ReadonlyArray<ListItem>) => void;
}) {
  return (
    <div>
      <ul aria-label={label} className="divide-border/70 divide-y">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-1 py-0.5">
            <div className="min-w-0 flex-1">
              <SheetField
                label={label}
                value={item.text}
                placeholder={placeholder}
                printClassName="px-1.5 py-1"
                onChange={(text) =>
                  onChange(items.map((i) => (i.id === item.id ? { ...i, text } : i)))
                }
              />
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground size-7 print:hidden"
              aria-label={`Remove ${item.text.trim() || "line"}`}
              onClick={() => onChange(items.filter((i) => i.id !== item.id))}
            >
              <XIcon />
            </Button>
          </li>
        ))}
        {Array.from({ length: blankLines }, (_, i) => (
          <li key={`blank-${i}`} aria-hidden className="h-7 print:h-6" />
        ))}
      </ul>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground mt-1 h-7 px-2 print:hidden"
        onClick={() => onChange([...items, { id: rowId(), text: "" }])}
      >
        <PlusIcon />
        {addLabel}
      </Button>
    </div>
  );
}
