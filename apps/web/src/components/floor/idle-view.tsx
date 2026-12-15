import type { FloorJob, TimerKind } from "@rl-one/domain";
import { PauseIcon, PlayIcon, ScanBarcodeIcon, WrenchIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { sheetText } from "@/components/planning/model";
import {
  BoardStatusBadge,
  BoardStatusProvider,
  useBoardStatus,
} from "@/components/production/board-status";
import { dueTone, Meter } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { formatDayMonth, formatDue, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { bigButton } from "./touch";

/** Types or scans a job number when it is not in the list. */
export function JobNumberField({ onFind }: { readonly onFind: (text: string) => void }) {
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    onFind(text);
    setText("");
  };
  return (
    <form onSubmit={submit} className="flex gap-3">
      <div className="relative flex-1">
        <ScanBarcodeIcon className="text-muted-foreground absolute top-1/2 left-4 size-6 -translate-y-1/2" />
        <Input
          aria-label="Job number"
          placeholder="Scan or type a job number"
          autoComplete="off"
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-14 rounded-xl pl-13 text-lg md:text-lg"
        />
      </div>
      <Button type="submit" variant="outline" className="h-14 rounded-xl px-6 text-lg">
        Find
      </Button>
    </form>
  );
}

const flags = (job: FloorJob, today: string) => (
  <>
    {job.plannedOn !== null && job.plannedOn < today && (
      <StatusBadge tone="warning">Behind, from {formatDayMonth(job.plannedOn)}</StatusBadge>
    )}
    {job.boardMissing && <StatusBadge tone="critical">No board issued</StatusBadge>}
    <TabletBoardStatus woNo={job.woNo} />
    {job.kitJob && <StatusBadge tone="neutral">Kit</StatusBadge>}
    {job.handWork && !job.kitJob && <StatusBadge tone="neutral">Hand work</StatusBadge>}
    {job.previousMachineCode !== null && (
      <StatusBadge tone="serious">After {job.previousMachineCode}</StatusBadge>
    )}
  </>
);

/** The machine's jobs in the planning board's run order. */
export function JobList({
  jobs,
  today,
  selectedId,
  onSelect,
}: {
  readonly jobs: ReadonlyArray<FloorJob>;
  readonly today: string;
  readonly selectedId: number | null;
  readonly onSelect: (job: FloorJob) => void;
}) {
  if (jobs.length === 0) {
    return (
      <p className="bg-card text-muted-foreground shadow-card rounded-xl p-6 text-lg">
        Nothing is planned on this machine for today. Scan a job sheet to work on a job anyway.
      </p>
    );
  }
  return (
    <BoardStatusProvider>
      <ol className="grid gap-3" aria-label="Jobs for today">
        {jobs.map((job, i) => (
          <li key={job.operationId}>
            <button
              type="button"
              aria-pressed={job.operationId === selectedId}
              onClick={() => onSelect(job)}
              className={cn(
                "bg-card shadow-card focus-visible:ring-ring/50 flex w-full items-start gap-4 rounded-xl border-2 border-transparent p-4 text-left outline-none focus-visible:ring-[3px]",
                job.operationId === selectedId && "border-primary",
              )}
            >
              <span className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-lg text-lg font-semibold tabular">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-xl font-semibold">{job.woNo}</span>
                  <span className="text-lg font-medium tabular">
                    {formatInteger(job.remainingQty)}
                  </span>
                </span>
                <span className="block truncate text-base">{job.customerName ?? "Stock job"}</span>
                <span className="text-muted-foreground block truncate text-sm">
                  {job.description || job.partNo}
                </span>
                <span className="mt-2 flex flex-wrap gap-2 empty:hidden">{flags(job, today)}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </BoardStatusProvider>
  );
}

/** Where the job's board is, when it needs watching (ordered, late, in, to order). */
function TabletBoardStatus({ woNo }: { readonly woNo: number }) {
  const status = useBoardStatus(woNo);
  return status && status.state !== "issued" ? <BoardStatusBadge status={status} /> : null;
}

const minutesText = (minutes: number) =>
  minutes < 60
    ? `${Math.round(minutes)} min`
    : `${Math.floor(minutes / 60)} h ${Math.round(minutes % 60)} min`;

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="text-lg font-medium">{children}</dd>
    </div>
  );
}

/** The picked job, and the buttons that start its clock. */
export function JobDetail({
  job,
  today,
  disabled,
  onStart,
  actions,
}: {
  readonly job: FloorJob;
  readonly today: string;
  readonly disabled: boolean;
  readonly onStart: (kind: TimerKind) => void;
  /** Board and stock for the job (`FloorJobActions`). */
  readonly actions?: ReactNode;
}) {
  const tone = dueTone(job.jobDueOn, job.jobStatus, today);
  const runMinutes = job.runSpeed > 0 ? (job.remainingQty / job.runSpeed) * 60 : null;
  const { canCall } = useAccess();
  const blocked = !canCall("startTimer")
    ? "You can look at jobs here, but your account can't book production. Ask an admin for the Shop floor role."
    : job.boardMissing
      ? canCall("issueMaterial")
        ? "The board for this job has not been issued, so it can't be started. Issue it first."
        : "The board for this job has not been issued, so it can't be started. Ask the office to issue it."
      : job.kitJob
        ? "Kits are put together by a crew. The office books them on the job's page."
        : job.handWork
          ? "Hand work is not timed. The office books the crew on the job's page."
          : null;
  return (
    <section
      aria-label={`Job ${job.woNo}`}
      className="bg-card shadow-card flex flex-1 flex-col gap-5 rounded-2xl p-5"
    >
      <div>
        <h2 className="text-3xl font-semibold tracking-[-0.02em]">
          Job <span className="font-mono">{job.woNo}</span>
        </h2>
        <p className="mt-1 text-xl">{job.customerName ?? "Stock job"}</p>
        <p className="text-muted-foreground text-lg">
          <span className="font-mono">{job.partNo}</span>
          {job.description && <> · {job.description}</>}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">{flags(job, today)}</div>
      </div>
      <div>
        <Meter
          value={job.plannedQty > 0 ? job.bookedQty / job.plannedQty : 0}
          label="Quantity booked"
          className="h-3"
        />
        <p className="mt-2 text-lg tabular">
          <strong>{formatInteger(job.remainingQty)}</strong> to run · {formatInteger(job.bookedQty)}{" "}
          of {formatInteger(job.plannedQty)} booked
          {job.scrappedQty > 0 && <> · {formatInteger(job.scrappedQty)} scrap</>}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Fact label="Due">
          <span className={cn(tone === "critical" && "text-critical-ink")}>
            {formatDue(job.jobDueOn, today)}
          </span>
        </Fact>
        <Fact label="Setup">{job.setupMinutes > 0 ? minutesText(job.setupMinutes) : "—"}</Fact>
        <Fact label="Run time">{runMinutes === null ? "—" : minutesText(runMinutes)}</Fact>
        <Fact label="Sheet">
          {job.sheetWidth16ths === null || job.sheetLength16ths === null
            ? "—"
            : sheetText({ width16ths: job.sheetWidth16ths, length16ths: job.sheetLength16ths })}
        </Fact>
      </dl>
      {[job.specialRequirements, job.jobNotes]
        .filter((note) => note.trim())
        .map((note) => (
          <p
            key={note}
            className="bg-warning-soft text-warning-ink rounded-xl px-4 py-3 text-lg whitespace-pre-wrap"
          >
            {note}
          </p>
        ))}
      {blocked ? (
        <p
          role="status"
          className="bg-critical-soft text-critical-ink mt-auto rounded-xl px-4 py-4 text-lg font-medium"
        >
          {blocked}
        </p>
      ) : (
        <div className="mt-auto grid grid-cols-2 gap-4">
          <Button
            className={cn(bigButton, "h-24 text-2xl")}
            disabled={disabled}
            onClick={() => onStart("setup")}
          >
            <WrenchIcon />
            Start setup
          </Button>
          <Button
            className={cn(bigButton, "bg-success hover:bg-success/90 h-24 text-2xl text-black")}
            disabled={disabled}
            onClick={() => onStart("run")}
          >
            <PlayIcon />
            Start run
          </Button>
          <Button
            variant="outline"
            className={cn(bigButton, "col-span-2")}
            disabled={disabled}
            onClick={() => onStart("down")}
          >
            <PauseIcon />
            Start downtime
          </Button>
        </div>
      )}
      {actions}
    </section>
  );
}
