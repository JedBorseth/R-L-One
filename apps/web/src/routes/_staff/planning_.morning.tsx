import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DailyTasks, IsoDate, Machine, ReferenceCode } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GripVerticalIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { mondayOf } from "@/components/planning/model";
import {
  type DailySheet,
  emptyLine,
  type ListItem,
  lineOrder,
  machineOf,
  machineTone,
  type RunOrders,
  rowId,
  runOrders,
  type SheetLine,
  type SheetPerson,
  sheetFromPlan,
  swapMachines,
  type TempLabour,
  tempTotal,
  trackFromPlan,
} from "@/components/planning/morning";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addDays, dateTime, formatDate, formatInteger, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import {
  clearDailyTasksAtom,
  dailyTasksQuery,
  machineScheduleQuery,
  machinesAtom,
  operatorsAtom,
  planArrearsQuery,
  saveDailyTasksAtom,
  usualMachinesQuery,
  weekCrewQuery,
} from "@/rpc/production";

/**
 * Daily tasks: the sheet of who does what on a day, as the planner hands it out. It starts
 * from the last sheet kept (whoever was taken off stays off), the week's crew, each
 * operator's usual machine and the day's run order; every line can be changed by hand
 * (machines dragged between lines, anything typed over) without touching the plan or the
 * crew. Beside it: jobs to keep on track, temp labour, and room to write things in by pen.
 */

const dailySearch = searchParams({
  /** The day; omitted, today. */
  day: string,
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

/** The next working day after `day`: Monday after a Friday. */
const nextWorkday = (day: string) => {
  let next = addDays(day, 1);
  while ([0, 6].includes(new Date(`${next}T00:00:00Z`).getUTCDay())) next = addDays(next, 1);
  return next;
};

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
  const day = isIsoDate(search.day) ? search.day : todayIso();
  const title = `Daily tasks ${dayTitle(day)}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToPlanning />}>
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
  const today = todayIso();
  const tomorrow = nextWorkday(today);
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
      <Input
        type="date"
        aria-label="Day"
        className="h-9 w-40"
        value={day}
        onChange={(e) => {
          if (isIsoDate(e.target.value)) goTo(e.target.value);
        }}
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
      {day !== tomorrow && (
        <Button variant="ghost" className="h-9" onClick={() => goTo(tomorrow)}>
          {new Date(`${tomorrow}T00:00:00Z`).getUTCDay() === 1 ? "Monday" : "Tomorrow"}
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
    <PrintShell title={title} back={<BackToPlanning />} actions={<DayPicker day={day} />}>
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
  const [sheet, setSheet] = useState<DailySheet>(() => kept.sheet ?? fromPlan());
  const [changed, setChanged] = useState(kept.sheet !== null);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const save = useAtomSet(saveDailyTasksAtom, { mode: "promiseExit" });
  const clear = useAtomSet(clearDailyTasksAtom, { mode: "promiseExit" });
  const latest = useRef(sheet);
  latest.current = sheet;
  /** Changes made so far: a save says Saved only when nothing changed while it was on its way. */
  const edits = useRef(0);

  const saveNow = async () => {
    setDirty(false);
    setChanged(true);
    setSaveState("saving");
    const sent = edits.current;
    const exit = await save({ payload: { day: day as IsoDate, sheet: latest.current } });
    if (Exit.isFailure(exit)) setSaveState("failed");
    else if (edits.current === sent) setSaveState("saved");
  };
  // Kept a moment after the last change, so typing is not a save a key.
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(saveNow, 700);
    return () => window.clearTimeout(timer);
  }, [dirty, sheet]);
  // Leaving for another day or screen keeps a change still waiting to be saved. The editor is
  // made afresh for each day, so this runs once, on the way out.
  const unsaved = useRef(false);
  unsaved.current = dirty;
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(
    () => () => {
      if (!unsaved.current) return;
      void saveRef.current({ payload: { day: day as IsoDate, sheet: latest.current } });
    },
    [day],
  );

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
  const startAgain = async () => {
    setDirty(false);
    await clear({ payload: { day: day as IsoDate } });
    setSheet(fromPlan());
    setChanged(false);
    setSaveState("idle");
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null) return;
    setPeople((people) => swapMachines(people, String(active.id), String(over.id)));
  };

  const staffed = sheet.people.filter((p) => p.operator.trim() !== "").length;
  const machineCount = new Set(
    sheet.people
      .flatMap((p) => p.lines)
      .map((l) => (machineOf(l.machine, machines)?.code ?? l.machine.trim()).toUpperCase())
      .filter(Boolean),
  ).size;
  const temps = tempTotal(sheet.temp);

  return (
    <PrintShell
      title={title}
      back={<BackToPlanning />}
      actions={
        <>
          <DayPicker day={day} />
          <Button variant="outline" disabled={!changed} onClick={startAgain}>
            <RotateCcwIcon />
            Start again
          </Button>
          <PrintButton disabled={sheet.people.length === 0} printOnOpen={false} onPrint={saveNow} />
        </>
      }
    >
      <div className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-2 text-sm print:hidden">
        <p>
          Starts from the last sheet you kept, this week's crew, each person's usual machine and the
          day's run order. Change anything: it never changes the plan or the crew.
        </p>
        <SaveStatus state={saveState} kept={kept} />
      </div>
      <article
        aria-label="Daily tasks"
        className="print-document bg-card text-card-foreground shadow-card mx-auto w-full space-y-5 rounded-xl p-5 text-sm leading-snug sm:p-7 print:max-w-none print:space-y-3 print:rounded-none print:p-0 print:text-[11px] print:shadow-none"
      >
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-3xl font-bold tracking-[-0.02em] print:text-2xl">Daily tasks</h2>
            <p className="text-muted-foreground mt-0.5 text-[15px] print:text-xs">
              {dayTitle(day)}
            </p>
          </div>
          <dl className="flex gap-5 text-right">
            <Stat label="People" value={staffed} />
            <Stat label="Machines" value={machineCount} />
            <Stat label="Temps" value={temps} />
          </dl>
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] print:grid-cols-[minmax(0,1fr)_15rem] print:gap-4">
          <section aria-labelledby="who-does-what">
            <SectionTitle id="who-does-what" rule="from-sky-500 via-indigo-500 to-violet-500">
              Who does what
            </SectionTitle>
            <DndContext sensors={sensors} onDragEnd={onDragEnd}>
              <table className="w-full border-collapse" aria-label="Who does what">
                <thead>
                  <tr className="bg-muted/70 text-muted-foreground text-left text-xs font-semibold print:text-[10px]">
                    <th className="w-[24%] rounded-l-md px-2 py-1.5">Employee</th>
                    <th className="w-[26%] px-2 py-1.5">Machine</th>
                    <th className="rounded-r-md px-2 py-1.5">
                      <span className="flex justify-between">
                        Order / note
                        <span aria-hidden>✓</span>
                      </span>
                    </th>
                    <th className="w-8 print:hidden">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                {sheet.people.map((person) => (
                  <PersonRows
                    key={person.id}
                    person={person}
                    machines={machines}
                    orders={orders}
                    onOperator={(operator) => setPerson(person.id, (p) => ({ ...p, operator }))}
                    onLine={(lineId, patch) => setLine(person.id, lineId, patch)}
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
            </DndContext>
            <Button
              variant="outline"
              size="sm"
              className="mt-2 print:hidden"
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
          </section>

          <aside className="space-y-6 print:space-y-4">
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

            <section aria-labelledby="temp-labour">
              <SectionTitle id="temp-labour" rule="from-teal-500 via-cyan-500 to-sky-500">
                Temp labour
              </SectionTitle>
              <TempTable
                temp={sheet.temp}
                total={temps}
                onChange={(temp) => update((s) => ({ ...s, temp }))}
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
                blankLines={Math.max(5, 10 - sheet.reminders.length)}
                onChange={(reminders) => update((s) => ({ ...s, reminders }))}
              />
            </section>
          </aside>
        </div>
      </article>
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
  if (state === "failed") {
    return <span className="text-critical-ink">Couldn't save: check the connection</span>;
  }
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
  person,
  machines,
  orders,
  onOperator,
  onLine,
  onAddLine,
  onRemoveLine,
}: {
  readonly person: SheetPerson;
  readonly machines: ReadonlyArray<Machine>;
  readonly orders: RunOrders;
  readonly onOperator: (operator: string) => void;
  readonly onLine: (lineId: string, patch: Partial<SheetLine>) => void;
  readonly onAddLine: () => void;
  readonly onRemoveLine: (lineId: string) => void;
}) {
  const who = person.operator.trim();
  return (
    <tbody
      aria-label={who || "Nobody yet"}
      className="border-border/80 border-t-2 break-inside-avoid first-of-type:border-t-0"
    >
      {person.lines.map((line, i) => (
        <tr key={line.id} className={cn("align-top", i > 0 && "border-border/50 border-t")}>
          {i === 0 && (
            <th
              rowSpan={person.lines.length}
              scope="rowgroup"
              className="px-0.5 py-1 text-left font-semibold"
            >
              <SheetField
                label="Employee"
                value={person.operator}
                placeholder="Employee"
                list="daily-operators"
                className="font-semibold"
                printClassName="px-1.5 pt-0.5"
                onChange={onOperator}
              />
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground h-6 px-1.5 text-xs font-normal print:hidden"
                onClick={onAddLine}
              >
                <PlusIcon className="size-3" />
                Machine
              </Button>
            </th>
          )}
          <MachineCell
            line={line}
            machines={machines}
            who={who || "this line"}
            onChange={(machine) => onLine(line.id, { machine, order: null })}
          />
          <OrderCell
            line={line}
            order={lineOrder(line, machines, orders)}
            onOrder={(order) => onLine(line.id, { order })}
            onNote={(note) => onLine(line.id, { note })}
          />
          <td className="py-1 print:hidden">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`Remove ${line.machine.trim() || "line"} from ${who || "this line"}`}
              onClick={() => onRemoveLine(line.id)}
            >
              <XIcon />
            </Button>
          </td>
        </tr>
      ))}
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
  const drag = useDraggable({ id: line.id, disabled: line.machine.trim() === "" });
  const drop = useDroppable({ id: line.id });
  const machine = machineOf(line.machine, machines);
  const tone = machineTone(line.machine, machines, tones.length);
  return (
    <td
      ref={drop.setNodeRef}
      className={cn(
        "border-l-[3px] border-l-transparent py-1 pr-2 pl-1",
        tone !== undefined && tones[tone],
        drop.isOver && !drag.isDragging && "bg-brand/10 print:bg-transparent",
      )}
    >
      <div
        ref={drag.setNodeRef}
        className={cn("flex items-start gap-0.5", drag.isDragging && "opacity-60")}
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
          className="text-muted-foreground hover:text-foreground mt-1.5 shrink-0 cursor-grab disabled:cursor-default disabled:opacity-30 print:hidden"
          aria-label={`Move ${line.machine.trim() || "machine"} from ${who}`}
          disabled={line.machine.trim() === ""}
          {...drag.listeners}
          {...drag.attributes}
        >
          <GripVerticalIcon className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <Input
            aria-label="Machine"
            list="daily-machines"
            className={cn(cellInput, "font-mono")}
            value={line.machine}
            placeholder="Machine"
            onChange={(e) => onChange(e.target.value)}
          />
          {/* Printed by name, as the floor says it; the code when it has none. */}
          <span className="hidden px-1 pt-0.5 font-medium print:block">
            {machine?.description.trim() || line.machine}
          </span>
          {machine?.description && (
            <span className="text-muted-foreground block truncate px-1.5 text-xs print:hidden">
              {machine.description}
            </span>
          )}
        </div>
      </div>
    </td>
  );
}

function OrderCell({
  line,
  order,
  onOrder,
  onNote,
}: {
  readonly line: SheetLine;
  readonly order: string;
  readonly onOrder: (order: string) => void;
  readonly onNote: (note: string) => void;
}) {
  const jobs = order.split("\n").filter((l) => l.trim() !== "");
  return (
    <td className="py-1 pr-1">
      <Textarea
        aria-label="Order"
        className={cn(cellInput, "h-auto min-h-8 py-1")}
        value={order}
        placeholder={line.machine.trim() ? "Nothing planned" : "Order"}
        onChange={(e) => onOrder(e.target.value)}
      />
      <Input
        aria-label="Note"
        className={cn(cellInput, "text-muted-foreground h-7 text-xs md:text-xs")}
        value={line.note}
        placeholder="Note"
        onChange={(e) => onNote(e.target.value)}
      />
      {/* In print a job a line, each with a box to tick. */}
      <div className="hidden print:block">
        {(jobs.length > 0 ? jobs : [""]).map((job, i) => (
          <div
            key={i}
            className={cn(
              "flex min-h-5 items-start justify-between gap-2 px-1.5 py-0.5",
              i > 0 && "border-border/50 border-t border-dashed",
            )}
          >
            <span>{job}</span>
            <span className="border-foreground/60 mt-0.5 size-3 shrink-0 rounded-[2px] border" />
          </div>
        ))}
        {line.note.trim() && (
          <div className="text-muted-foreground px-1.5 text-[10px]">{line.note}</div>
        )}
      </div>
    </td>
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

function TempTable({
  temp,
  total,
  onChange,
}: {
  readonly temp: ReadonlyArray<TempLabour>;
  readonly total: number;
  readonly onChange: (temp: ReadonlyArray<TempLabour>) => void;
}) {
  const set = (id: string, patch: Partial<TempLabour>) =>
    onChange(temp.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  return (
    <div>
      <table className="w-full border-collapse" aria-label="Temp labour">
        <thead>
          <tr className="bg-muted/70 text-muted-foreground text-left text-xs font-semibold print:text-[10px]">
            <th className="rounded-l-md px-2 py-1.5">Machine</th>
            <th className="w-16 px-2 py-1.5">People</th>
            <th className="rounded-r-md px-2 py-1.5">Note</th>
            <th className="w-7 print:hidden">
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-border/70 divide-y">
          {temp.map((t) => (
            <tr key={t.id}>
              <td className="py-0.5">
                <SheetField
                  label="Temp machine"
                  value={t.machine}
                  list="daily-machines"
                  placeholder="Machine"
                  printClassName="px-1.5 py-1"
                  onChange={(machine) => set(t.id, { machine })}
                />
              </td>
              <td className="py-0.5">
                <SheetField
                  label="Temp people"
                  value={t.people}
                  placeholder="0"
                  className="tabular-nums"
                  printClassName="px-1.5 py-1 tabular-nums"
                  onChange={(people) => set(t.id, { people })}
                />
              </td>
              <td className="py-0.5">
                <SheetField
                  label="Temp note"
                  value={t.note}
                  placeholder="Note"
                  printClassName="px-1.5 py-1"
                  onChange={(note) => set(t.id, { note })}
                />
              </td>
              <td className="print:hidden">
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-7"
                  aria-label={`Remove temps on ${t.machine.trim() || "this line"}`}
                  onClick={() => onChange(temp.filter((x) => x.id !== t.id))}
                >
                  <XIcon />
                </Button>
              </td>
            </tr>
          ))}
          {/* Room to write one more in. */}
          <tr aria-hidden className="hidden print:table-row">
            <td className="h-6" colSpan={3} />
          </tr>
        </tbody>
        <tfoot>
          <tr className="border-foreground/70 border-t-2 font-semibold">
            <td className="px-2 py-1.5">Total</td>
            <td className="px-2 py-1.5 tabular-nums" aria-label="Temp total">
              {formatInteger(total)}
            </td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground mt-1 h-7 px-2 print:hidden"
        onClick={() => onChange([...temp, { id: rowId(), machine: "", people: "", note: "" }])}
      >
        <PlusIcon />
        Add temp labour
      </Button>
    </div>
  );
}
