import type { FloorJob, FloorMachine } from "@rl-one/domain";
import { ChevronRightIcon, KeyboardIcon, ScanBarcodeIcon } from "lucide-react";
import { useState } from "react";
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
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">Jobs</h2>
          <p className="text-muted-foreground flex items-center gap-2 text-base">
            <ScanBarcodeIcon className="size-5 shrink-0" />
            Press a job, or scan its job sheet
          </p>
        </div>
        <Button
          variant="outline"
          className={cn(bigButton, "bg-card shrink-0 px-5")}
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
            "active:opacity-90 flex w-full items-center gap-4 p-5 active:bg-current/0",
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-base font-medium opacity-85">
              On the machine · {timerLabel(timer)}
            </span>
            <span className="block truncate text-2xl font-semibold">
              <span className="font-mono">{timer.woNo}</span>
              {timer.customerName && <> · {timer.customerName}</>}
            </span>
          </span>
          <ChevronRightIcon className="size-8 shrink-0 opacity-80" />
        </button>
      )}

      <section aria-label="To run now" className="space-y-3">
        {now.length > 0 ? (
          <ol className="grid gap-3">
            {now.map((job, i) => (
              <li key={job.operationId}>
                <JobCard job={job} today={today} place={i + 1} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={cn(card, "text-muted-foreground p-6 text-lg")}>
            {timer ? "Nothing else is planned" : "Nothing is planned"} on this machine for today.
            {later.length > 0 ? " The next jobs are below." : " Scan a job sheet to work on a job."}
          </p>
        )}
      </section>

      {byDay(later).map(([day, jobs]) => (
        <section key={day} aria-label={dayHeading(day, today)} className="space-y-3">
          <h3 className="text-muted-foreground text-lg font-semibold">{dayHeading(day, today)}</h3>
          <ol className="grid gap-3">
            {jobs.map((job) => (
              <li key={job.operationId}>
                <JobCard job={job} today={today} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        </section>
      ))}

      {finding && <FindJobDialog onFind={onFind} onClose={() => setFinding(false)} />}
    </div>
  );
}

const byDay = (jobs: ReadonlyArray<FloorJob>) => {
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

const dayHeading = (iso: string, today: string) =>
  daysBetween(today, iso) === 1 ? "Tomorrow" : weekday.format(new Date(`${iso}T00:00:00Z`));

function JobCard({
  job,
  today,
  place,
  onOpen,
}: {
  readonly job: FloorJob;
  readonly today: string;
  /** Its turn today; a later day's job has none. */
  readonly place?: number;
  readonly onOpen: (job: FloorJob) => void;
}) {
  const tone = dueTone(job.jobDueOn, job.jobStatus, today);
  const minutes =
    job.runSpeed > 0
      ? (job.setupHours > 0 ? 0 : job.setupMinutes) + (job.remainingQty / job.runSpeed) * 60
      : null;
  // Its job has an earlier step to run first: drawn back, and still opened by a press.
  const waits = shownStep(job.step)?.state === "later";
  return (
    <button
      type="button"
      onClick={() => onOpen(job)}
      className={cn(
        pressCard,
        "flex w-full items-stretch gap-4 p-4 pr-3",
        waits &&
          "bg-muted/50 outline-muted-foreground/50 shadow-none outline-2 outline-dashed -outline-offset-2",
      )}
    >
      {place !== undefined && (
        <span
          className={cn(
            "flex w-14 shrink-0 items-center justify-center rounded-xl text-2xl font-semibold tabular",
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
        </span>
        <span className="text-muted-foreground block truncate text-base">
          <span className="text-foreground font-mono">{job.partNo}</span>
          {job.description && <> · {job.description}</>}
          {job.sheetWidth16ths !== null && job.sheetLength16ths !== null && (
            <>
              {" · sheet "}
              {sheetText({ width16ths: job.sheetWidth16ths, length16ths: job.sheetLength16ths })}
            </>
          )}
        </span>
        {job.board && job.board.state !== "not_needed" && (
          <span className="text-muted-foreground flex items-center gap-2 truncate text-base">
            <BoardStockFlag board={job.board} className="size-5" />
            <span className="truncate">Board {boardSummaryText(job.board)}</span>
          </span>
        )}
        <JobFlags job={job} today={today} />
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-2xl font-semibold tabular">
          {formatInteger(job.remainingQty)}
        </span>
        <span className="text-muted-foreground block text-base">
          {minutes === null ? "to run" : `about ${minutesText(minutes)}`}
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
