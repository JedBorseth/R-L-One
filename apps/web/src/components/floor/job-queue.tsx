import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { FloorJob, FloorLineMachine, FloorMachine } from "@rl-one/domain";
import {
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronRightIcon,
  GripVerticalIcon,
  ScanBarcodeIcon,
  StickyNoteIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { ItemFlags } from "@/components/item-flags";
import { dueIn, sheetText } from "@/components/planning/model";
import { BoardStockFlag, boardSummaryText } from "@/components/production/job-board";
import { shownStep } from "@/components/production/job-step-text";
import { dueTone } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { daysBetween, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { JobFlags } from "./job-flags";
import { kindSolid, timerLabel } from "./kinds";
import { minutesText } from "./pace";
import { bigButton, card, pressCard } from "./touch";

/**
 * The machine's work: what is running, what to run now, and the next two weeks. The operator
 * can put today's jobs in their own order (Trello card 102): sheets not in yet, or work that
 * doesn't need a sharp blade before the blade is changed. Other days are planning's.
 */
export function JobQueue({
  machine,
  onOpen,
  onSaveOrder,
}: {
  readonly machine: FloorMachine;
  readonly onOpen: (job: FloorJob) => void;
  /** Saves today's run order; true once saved. */
  readonly onSaveOrder: (operationIds: ReadonlyArray<number>) => Promise<boolean>;
}) {
  const { timer, timedJob, today } = machine;
  const timed = new Set(machine.timers.map((t) => t.operationId));
  const todays = machine.jobs.filter((j) => !timed.has(j.operationId));
  const now = todays.filter((j) => !j.shippedInFull);
  // Nobody waits for these: after today's work, out of its count and its order.
  const shipped = todays.filter((j) => j.shippedInFull);
  const later = machine.upcoming.filter((j) => !timed.has(j.operationId));
  const sizeOf = lineSize(machine);
  const left = workLeft(now);
  const canArrange = useAccess().canCall("reorderFloorJobs");
  // The order being put together, by operation; null while not arranging.
  const [arranging, setArranging] = useState<ReadonlyArray<number> | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async (order: ReadonlyArray<number>) => {
    setSaving(true);
    const saved = await onSaveOrder(order);
    setSaving(false);
    if (saved) setArranging(null);
  };
  if (arranging !== null) {
    const byId = new Map(now.map((j) => [j.operationId, j]));
    // A job finished or moved meanwhile drops out; one added comes in at the end.
    const order = [
      ...arranging.filter((id) => byId.has(id)),
      ...now.map((j) => j.operationId).filter((id) => !arranging.includes(id)),
    ];
    return (
      <ArrangeList
        jobs={order.map((id) => byId.get(id)!)}
        today={today}
        saving={saving}
        onChange={(jobs) => setArranging(jobs.map((j) => j.operationId))}
        onSave={() => void save(arranging)}
        onCancel={() => setArranging(null)}
      />
    );
  }
  const listed = { today, sizeOf, onOpen };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">
            {now.length === 0 ? "Nothing left for today" : `${jobsText(now.length)} for today`}
          </h2>
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-base">
            {now.length > 0 && (
              <span className="text-foreground font-medium tabular">
                {formatInteger(left.qty)} to run
                {workTimeText(left) && <> · {workTimeText(left)}</>}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <ScanBarcodeIcon className="size-5 shrink-0" />
              Press a job, scan its job sheet, or search
            </span>
          </p>
        </div>
        {canArrange && now.length > 1 && (
          <Button
            variant="outline"
            className={cn(bigButton, "bg-card h-14 shrink-0 px-5")}
            onClick={() => setArranging(now.map((j) => j.operationId))}
          >
            <ArrowUpDownIcon />
            Change order
          </Button>
        )}
      </div>

      {timer && timedJob && (
        <button
          type="button"
          onClick={() => onOpen(timedJob)}
          className={cn(
            pressCard,
            kindSolid[timer.kind],
            "active:opacity-90 flex w-full items-center gap-4 px-5 py-3 active:bg-current/0",
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-base font-medium opacity-85">
              On the machine · {timerLabel(timer)}
              {sizeOf(timedJob) && <> · {sizeOf(timedJob)!.code}</>}
            </span>
            <span className="block truncate text-2xl font-semibold">
              <span className="font-mono">{timer.woNo}</span>
              {timer.customerName && <> · {timer.customerName}</>}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-2xl font-semibold tabular">
              {formatInteger(timedJob.remainingQty)}
            </span>
            <span className="block text-base opacity-85">to run</span>
          </span>
          <ChevronRightIcon className="size-8 shrink-0 opacity-80" />
        </button>
      )}

      <section aria-label="To run now" className="space-y-2">
        {now.length > 0 ? (
          <JobList jobs={now} numbered {...listed} />
        ) : (
          <p className={cn(card, "text-muted-foreground p-5 text-lg")}>
            {timer ? "Nothing else is planned" : "Nothing is planned"} on this machine for today.
            {later.length > 0 ? " The next jobs are below." : " Scan a job sheet to work on a job."}
          </p>
        )}
      </section>

      {shipped.length > 0 && (
        <LaterSection
          title="Order already shipped"
          aside={`${jobsText(shipped.length)}: ask the office before running`}
        >
          <JobList jobs={shipped} {...listed} />
        </LaterSection>
      )}

      {byDay(later).map(([day, jobs]) => (
        <LaterSection
          key={day}
          title={dayHeading(day, today)}
          aside={[jobsText(jobs.length), workTimeText(workLeft(jobs))].filter(Boolean).join(" · ")}
        >
          <JobList jobs={jobs} {...listed} />
        </LaterSection>
      ))}
    </div>
  );
}

function LaterSection({
  title,
  aside,
  children,
}: {
  readonly title: string;
  readonly aside: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-muted-foreground flex items-baseline justify-between gap-3 pt-2 text-lg font-semibold">
        {title}
        <span className="text-base font-normal tabular">{aside}</span>
      </h3>
      {children}
    </section>
  );
}

function JobList({
  jobs,
  numbered = false,
  sizeOf,
  ...card
}: {
  readonly jobs: ReadonlyArray<FloorJob>;
  /** Today's, each with its turn. */
  readonly numbered?: boolean;
  readonly sizeOf: ReturnType<typeof lineSize>;
  readonly today: string;
  readonly onOpen: (job: FloorJob) => void;
}) {
  return (
    <ol className="grid grid-cols-1 gap-2">
      {jobs.map((job, i) => (
        <li key={job.operationId}>
          <JobCard job={job} place={numbered ? i + 1 : undefined} size={sizeOf(job)} {...card} />
        </li>
      ))}
    </ol>
  );
}

export const jobsText = (count: number) => `${count} ${count === 1 ? "job" : "jobs"}`;

/**
 * Which of the line's machines a job runs on (the Jumbo's small, medium or large); null on a
 * machine on its own.
 */
export const lineSize = (machine: FloorMachine) => (job: FloorJob) =>
  machine.machines.length > 1
    ? (machine.machines.find((m) => m.code === job.machineCode) ?? {
        code: job.machineCode,
        description: "",
      })
    : null;

/** Minutes a step still needs: its setup unless one was booked, and its run at speed. */
const minutesLeft = (job: FloorJob) =>
  job.runSpeed > 0
    ? (job.setupHours > 0 ? 0 : job.setupMinutes) + (job.remainingQty / job.runSpeed) * 60
    : null;

export const workLeft = (jobs: ReadonlyArray<FloorJob>) => ({
  qty: jobs.reduce((sum, j) => sum + j.remainingQty, 0),
  minutes: jobs.reduce((sum, j) => sum + (minutesLeft(j) ?? 0), 0),
  /** Jobs whose machine has no run speed: they are in `qty` and not in `minutes`. */
  untimed: jobs.filter((j) => j.remainingQty > 0 && minutesLeft(j) === null).length,
});

/**
 * "about 1 h 31 min", with the jobs that time leaves out: "about 1 h 31 min + 3 jobs with no
 * time set". Empty when there is no work.
 */
export const workTimeText = ({ minutes, untimed }: ReturnType<typeof workLeft>): string => {
  const jobs = `${jobsText(untimed)} with no time set`;
  if (minutes <= 0) return untimed > 0 ? jobs : "";
  return `about ${minutesText(minutes)}${untimed > 0 ? ` + ${jobs}` : ""}`;
};

/** Jobs by the day they are planned, soonest first; each day's in the order they came. */
export const byDay = (jobs: ReadonlyArray<FloorJob>) => {
  const days = new Map<string, Array<FloorJob>>();
  for (const job of jobs) {
    const day = job.plannedOn!;
    days.set(day, [...(days.get(day) ?? []), job]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b));
};

const weekday = new Intl.DateTimeFormat("en-CA", {
  weekday: "long",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export const dayHeading = (iso: string, today: string) =>
  daysBetween(today, iso) === 1 ? "Tomorrow" : weekday.format(new Date(`${iso}T00:00:00Z`));

/** A label and its value, in one line of a job's facts. */
function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <span className="whitespace-nowrap">
      <span className="text-muted-foreground">{label} </span>
      <span className="text-foreground font-medium">{children}</span>
    </span>
  );
}

const sheetSize = (width16ths: number | null, length16ths: number | null) =>
  width16ths && length16ths ? { width16ths, length16ths } : null;

/** What a machine is set up with for a job: its sheet, board, die and print. */
export function JobFacts({ job }: { readonly job: FloorJob }) {
  const board = job.board && job.board.state !== "not_needed" ? job.board : null;
  const press = sheetSize(job.sheetWidth16ths, job.sheetLength16ths);
  // The sheet to fetch, as the forklift and the job's Board card say it: a stock sheet or an
  // order sheet can be larger than the one the machine runs.
  const sheet = (board && sheetSize(board.sheetWidth16ths, board.sheetLength16ths)) ?? press;
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-base empty:hidden">
      {sheet && <Fact label="Sheet">{sheetText(sheet)}</Fact>}
      {sheet && press && sheetText(press) !== sheetText(sheet) && (
        <Fact label="Cut to">{sheetText(press)}</Fact>
      )}
      {board && (
        <span className="flex min-w-0 items-center gap-1.5">
          <BoardStockFlag board={board} className="size-5" />
          <Fact label="Board">{boardSummaryText(board)}</Fact>
        </span>
      )}
      {job.dieRef && <Fact label="Die">{job.dieRef}</Fact>}
      {(job.printRef || job.colours.length > 0) && (
        <Fact label={job.printRef ? "Plate" : "Print"}>
          {[job.printRef, job.colours.join(", ")].filter(Boolean).join(" · ")}
        </Fact>
      )}
    </span>
  );
}

/** The ink of a due date that wants watching. */
export const dueInk = (tone: ReturnType<typeof dueTone>) =>
  tone === "critical" ? "text-critical-ink" : tone === "warning" ? "text-warning-ink" : undefined;

function JobCard({
  job,
  today,
  place,
  size,
  onOpen,
}: {
  readonly job: FloorJob;
  readonly today: string;
  /** Its turn today; a later day's job has none. */
  readonly place: number | undefined;
  /** Which of the line's machines it runs on, on a line of several. */
  readonly size: FloorLineMachine | null;
  readonly onOpen: (job: FloorJob) => void;
}) {
  const tone = dueTone(job.jobDueOn, job.jobStatus, today);
  const minutes = minutesLeft(job);
  const note = [job.specialRequirements, job.jobNotes].map((n) => n.trim()).find(Boolean);
  // Its job has an earlier step to run first: drawn back, and still opened by a press.
  const waits = shownStep(job.step)?.state === "later";
  return (
    <button
      type="button"
      onClick={() => onOpen(job)}
      className={cn(
        pressCard,
        "flex w-full items-stretch gap-3 p-3 pr-2",
        waits &&
          "bg-muted/50 outline-muted-foreground/50 shadow-none outline-2 outline-dashed -outline-offset-2",
      )}
    >
      {place !== undefined && (
        <span
          className={cn(
            "flex w-11 shrink-0 items-center justify-center rounded-xl text-xl font-semibold tabular",
            place === 1 && !waits ? "bg-primary text-primary-foreground" : "bg-muted",
          )}
        >
          {place}
        </span>
      )}
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-mono text-2xl font-semibold">{job.woNo}</span>
          <span className="truncate text-xl font-medium">{job.customerName ?? "Stock job"}</span>
          <ItemFlags ids={job.flagIds} className="gap-1 self-center [&>span]:size-4" />
          {size && (
            <span
              className="bg-info-soft text-info-ink self-center rounded-md px-2 py-0.5 text-base font-medium"
              title={size.description}
            >
              <span className="font-mono">{size.code}</span>
              {size.description && <> · {size.description}</>}
            </span>
          )}
        </span>
        <span className="text-muted-foreground block truncate text-base">
          <span className="text-foreground font-mono">{job.partNo}</span>
          {job.description && <> · {job.description}</>}
          {job.bookedQty > 0 && (
            <>
              {" · "}
              <span className="text-foreground">
                {formatInteger(job.bookedQty)} of {formatInteger(job.plannedQty)} done
              </span>
            </>
          )}
        </span>
        <JobFacts job={job} />
        {note && (
          <span className="text-warning-ink flex items-center gap-1.5 text-base font-medium">
            <StickyNoteIcon className="size-5 shrink-0" />
            <span className="truncate">{note}</span>
          </span>
        )}
        <JobFlags job={job} today={today} />
      </span>
      <span className="flex shrink-0 flex-col items-end justify-between text-right max-sm:shrink">
        <span>
          <span className="block text-2xl leading-tight font-semibold tabular">
            {formatInteger(job.remainingQty)}
          </span>
          <span className="text-muted-foreground block text-base">
            {minutes === null ? "to run" : `about ${minutesText(minutes)}`}
          </span>
        </span>
        <span
          className={cn(
            "block text-base font-medium first-letter:uppercase",
            dueInk(tone) ?? "text-muted-foreground",
          )}
        >
          {dueIn(job.jobDueOn, today)}
        </span>
      </span>
      {/* The whole card opens the job: a phone drops the arrow to keep it on the screen. */}
      <ChevronRightIcon className="text-muted-foreground size-7 shrink-0 self-center max-sm:hidden" />
    </button>
  );
}

/**
 * Today's jobs in the order the operator wants them: drag a job by its handle, or press its
 * arrows (easier in gloves); "Last" sends it to the end. Nothing changes until Save.
 */
function ArrangeList({
  jobs,
  today,
  saving,
  onChange,
  onSave,
  onCancel,
}: {
  readonly jobs: ReadonlyArray<FloorJob>;
  readonly today: string;
  readonly saving: boolean;
  readonly onChange: (jobs: ReadonlyArray<FloorJob>) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  const move = (from: number, to: number) => {
    const target = Math.min(Math.max(to, 0), jobs.length - 1);
    if (from === target) return;
    const next = [...jobs];
    const [job] = next.splice(from, 1);
    next.splice(target, 0, job!);
    onChange(next);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) move(Number(active.id), Number(over.id));
  };
  return (
    <section aria-label="Change today's order" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">Change today's order</h2>
          <p className="text-muted-foreground text-base">
            Drag a job by its handle, or use the arrows. The office sees the new order. Other days
            are planning's.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            className={cn(bigButton, "bg-card h-14 px-5")}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button className={cn(bigButton, "h-14 px-5")} disabled={saving} onClick={onSave}>
            <CheckIcon />
            Save order
          </Button>
        </div>
      </div>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <ol className="grid grid-cols-1 gap-2">
          {jobs.map((job, i) => (
            <ArrangeRow
              // The place is the row's identity while dragging.
              key={job.operationId}
              index={i}
              job={job}
              today={today}
              last={i === jobs.length - 1}
              onMove={(to) => move(i, to)}
            />
          ))}
        </ol>
      </DndContext>
    </section>
  );
}

function ArrangeRow({
  index,
  job,
  today,
  last,
  onMove,
}: {
  readonly index: number;
  readonly job: FloorJob;
  readonly today: string;
  readonly last: boolean;
  readonly onMove: (to: number) => void;
}) {
  const drag = useDraggable({ id: String(index) });
  const drop = useDroppable({ id: String(index) });
  const style = drag.transform
    ? { transform: `translate3d(0, ${drag.transform.y}px, 0)`, zIndex: 10 }
    : undefined;
  const arrow = "size-14 shrink-0 rounded-xl";
  return (
    <li
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      style={style}
      data-testid="arrange-row"
      className={cn(
        card,
        "flex items-center gap-3 p-2 pr-3",
        drop.isOver && !drag.isDragging && "ring-primary ring-2",
        drag.isDragging && "shadow-lg",
      )}
    >
      <button
        type="button"
        aria-label={`Drag job ${job.woNo}`}
        className="text-muted-foreground flex h-16 w-12 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl"
        {...drag.attributes}
        {...drag.listeners}
      >
        <GripVerticalIcon className="size-7" />
      </button>
      <span className="bg-muted flex w-11 shrink-0 items-center justify-center self-stretch rounded-xl text-xl font-semibold tabular">
        {index + 1}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-mono text-2xl font-semibold">{job.woNo}</span>
          <span className="truncate text-lg font-medium">{job.customerName ?? "Stock job"}</span>
          <ItemFlags ids={job.flagIds} className="self-center" />
        </span>
        <span className="text-muted-foreground block truncate text-base">
          {formatInteger(job.remainingQty)} to run · {dueIn(job.jobDueOn, today)}
          {job.dieRef && <> · die {job.dieRef}</>}
        </span>
      </span>
      {(
        [
          ["up", ArrowUpIcon, index - 1, index === 0],
          ["down", ArrowDownIcon, index + 1, last],
        ] as const
      ).map(([way, Icon, to, disabled]) => (
        <Button
          key={way}
          variant="outline"
          className={arrow}
          aria-label={`Move job ${job.woNo} ${way}`}
          disabled={disabled}
          onClick={() => onMove(to)}
        >
          <Icon className="size-7" />
        </Button>
      ))}
      <Button
        variant="outline"
        className={cn(arrow, "w-auto px-3 text-base")}
        aria-label={`Move job ${job.woNo} to the end`}
        disabled={last}
        onClick={() => onMove(Number.MAX_SAFE_INTEGER)}
      >
        <ArrowDownToLineIcon className="size-6" />
        Last
      </Button>
    </li>
  );
}
