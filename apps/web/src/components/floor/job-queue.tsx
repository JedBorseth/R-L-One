import type { FloorJob, FloorLineMachine, FloorMachine } from "@rl-one/domain";
import { ChevronRightIcon, KeyboardIcon, ScanBarcodeIcon, StickyNoteIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { sheetText } from "@/components/planning/model";
import { BoardStockFlag, boardSummaryText } from "@/components/production/job-board";
import { shownStep } from "@/components/production/job-step-text";
import { dueTone } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { daysBetween, formatDue, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { JobFlags } from "./job-flags";
import { kindSolid, timerLabel } from "./kinds";
import { minutesText } from "./pace";
import { Alert, bigButton, card, FloorDialog, Keypad, NumberField, pressCard } from "./touch";

/** The machine's work: what is running, what to run now, and the next two weeks. */
export function JobQueue({
  machine,
  onOpen,
  onFind,
}: {
  readonly machine: FloorMachine;
  readonly onOpen: (job: FloorJob) => void;
  /** Opens a job by its number; says why when it can't. */
  readonly onFind: (woNo: number) => Promise<string | null>;
}) {
  const [finding, setFinding] = useState(false);
  const { timer, timedJob, today } = machine;
  const now = machine.jobs.filter((j) => j.operationId !== timer?.operationId);
  const later = machine.upcoming.filter((j) => j.operationId !== timer?.operationId);
  const sizeOf = lineSize(machine);
  const left = workLeft(now);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">
            {now.length === 0
              ? "Nothing left for today"
              : `${now.length} ${now.length === 1 ? "job" : "jobs"} for today`}
          </h2>
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-base">
            {now.length > 0 && (
              <span className="text-foreground font-medium tabular">
                {formatInteger(left.qty)} to run
                {left.minutes > 0 && <> · about {minutesText(left.minutes)}</>}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <ScanBarcodeIcon className="size-5 shrink-0" />
              Press a job, or scan its job sheet
            </span>
          </p>
        </div>
        <Button
          variant="outline"
          className={cn(bigButton, "bg-card h-14 shrink-0 px-5")}
          onClick={() => setFinding(true)}
        >
          <KeyboardIcon />
          Job number
        </Button>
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
          <ol className="grid gap-2">
            {now.map((job, i) => (
              <li key={job.operationId}>
                <JobCard job={job} today={today} place={i + 1} size={sizeOf(job)} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={cn(card, "text-muted-foreground p-5 text-lg")}>
            {timer ? "Nothing else is planned" : "Nothing is planned"} on this machine for today.
            {later.length > 0 ? " The next jobs are below." : " Scan a job sheet to work on a job."}
          </p>
        )}
      </section>

      {byDay(later).map(([day, jobs]) => (
        <section key={day} aria-label={dayHeading(day, today)} className="space-y-2">
          <h3 className="text-muted-foreground flex items-baseline justify-between gap-3 pt-2 text-lg font-semibold">
            {dayHeading(day, today)}
            <span className="text-base font-normal tabular">
              {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
              {workLeft(jobs).minutes > 0 && <> · about {minutesText(workLeft(jobs).minutes)}</>}
            </span>
          </h3>
          <ol className="grid gap-2">
            {jobs.map((job) => (
              <li key={job.operationId}>
                <JobCard job={job} today={today} size={sizeOf(job)} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        </section>
      ))}

      {finding && <FindJobDialog onFind={onFind} onClose={() => setFinding(false)} />}
    </div>
  );
}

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
export const minutesLeft = (job: FloorJob) =>
  job.runSpeed > 0
    ? (job.setupHours > 0 ? 0 : job.setupMinutes) + (job.remainingQty / job.runSpeed) * 60
    : null;

export const workLeft = (jobs: ReadonlyArray<FloorJob>) => ({
  qty: jobs.reduce((sum, j) => sum + j.remainingQty, 0),
  minutes: jobs.reduce((sum, j) => sum + (minutesLeft(j) ?? 0), 0),
});

export const byDay = (jobs: ReadonlyArray<FloorJob>) => {
  const days = new Map<string, Array<FloorJob>>();
  for (const job of jobs) {
    const day = job.plannedOn!;
    days.set(day, [...(days.get(day) ?? []), job]);
  }
  return [...days];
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

/** What a machine is set up with for a job: its sheet, board, die and print. */
export function JobFacts({ job, className }: { readonly job: FloorJob; className?: string }) {
  const board = job.board && job.board.state !== "not_needed" ? job.board : null;
  return (
    <span
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-0.5 text-base empty:hidden",
        className,
      )}
    >
      {job.sheetWidth16ths !== null && job.sheetLength16ths !== null && (
        <Fact label="Sheet">
          {sheetText({ width16ths: job.sheetWidth16ths, length16ths: job.sheetLength16ths })}
        </Fact>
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
  readonly place?: number;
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
      <span className="flex shrink-0 flex-col items-end justify-between text-right">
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
            "block text-base font-medium",
            tone === "critical"
              ? "text-critical-ink"
              : tone === "warning"
                ? "text-warning-ink"
                : "text-muted-foreground",
          )}
        >
          {tone === "critical" ? "" : "Due "}
          {formatDue(job.jobDueOn, today)}
        </span>
      </span>
      <ChevronRightIcon className="text-muted-foreground size-7 shrink-0 self-center" />
    </button>
  );
}

/** For a job sheet whose bar code will not scan. */
function FindJobDialog({
  onFind,
  onClose,
}: {
  readonly onFind: (woNo: number) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const find = async () => {
    if (text.length < 4 || busy) return;
    setBusy(true);
    setError(null);
    const refused = await onFind(Number(text));
    setBusy(false);
    if (refused === null) onClose();
    else setError(refused);
  };
  return (
    <FloorDialog title="Find a job" onClose={onClose} className="sm:max-w-md">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void find();
        }}
      >
        <NumberField
          id="floor-job-number"
          label="Job number"
          value={text}
          active
          autoFocus
          onChange={setText}
        />
        {error && <Alert>{error}</Alert>}
        <Keypad value={text} onChange={setText} />
        <Button type="submit" className={bigButton} disabled={text.length < 4 || busy}>
          Open job
        </Button>
      </form>
    </FloorDialog>
  );
}
