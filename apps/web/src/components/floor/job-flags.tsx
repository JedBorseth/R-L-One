import type { FloorJob } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import {
  boardStatusText,
  boardStatusTone,
  inkStateTone,
  inkStatusText,
  toolingStateTone,
  toolingStatusText,
  useBoardStatus,
} from "@/components/production/board-status";
import {
  bookingWarning,
  bookingWarningShort,
  bookingWarningText,
} from "@/components/production/booking-warning";
import { holdText } from "@/components/production/job-hold-text";
import { sampleText } from "@/components/production/job-sample";
import { StepIcon, stepChip } from "@/components/production/job-step";
import { shownStep, stepSentence } from "@/components/production/job-step-text";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Flag } from "./touch";

/**
 * Which of the job's steps this machine has, and whether it is the one to run now, in words big
 * enough to choose a job by. Nothing on a job of one step.
 */
export function StepBadge({ job, className }: { readonly job: FloorJob; className?: string }) {
  const step = shownStep(job.step);
  if (step === null) return null;
  return (
    <span
      data-step={step.state}
      className={cn(
        "inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border-2 px-3 py-1 text-lg leading-tight",
        stepChip[step.state],
        className,
      )}
    >
      <StepIcon state={step.state} className="size-5" />
      {stepSentence(step)}
    </span>
  );
}

/** What an operator should know before picking a job: its step, then anything in the way. */
export function JobFlags({ job, today }: { readonly job: FloorJob; readonly today: string }) {
  // Where its board is, while that needs watching (to order, due, late, in).
  const board = useBoardStatus(job.woNo);
  const warning = floorBookingWarning(job);
  return (
    <span className="flex flex-wrap items-center gap-2 empty:hidden">
      {job.rush && <Flag tone="critical">Rush</Flag>}
      {job.shippedInFull && (
        <Flag tone="warning">
          {job.orderClosedShort ? "Order closed short" : "Order shipped in full"}
        </Flag>
      )}
      {job.hold && <Flag tone="critical">{holdText(job.hold)}</Flag>}
      {job.sample && <Flag tone="info">{sampleText(job.sample)}</Flag>}
      <StepBadge job={job} />
      {job.jobSheetVoidNote !== "" && (
        <Flag tone="critical">
          <span data-testid="job-sheet-void-flag">{job.jobSheetVoidNote}: use the new sheet</span>
        </Flag>
      )}
      {job.boardMissing && <Flag tone="critical">No board issued</Flag>}
      {warning && (
        <Flag tone="warning">{bookingWarningShort(warning, job.previousMachineCode)}</Flag>
      )}
      {board && board.state !== "issued" && board.state !== "not_needed" && (
        <Flag tone={boardStatusTone(board)}>{boardStatusText(board)}</Flag>
      )}
      {board?.tooling.map((t, i) => (
        <Flag key={`${t.kind}-${t.poNo ?? "new"}-${i}`} tone={toolingStateTone[t.state]}>
          {toolingStatusText(t)}
        </Flag>
      ))}
      {board?.ink.map((ink, i) => (
        <Flag key={`ink-${ink.colour}-${i}`} tone={inkStateTone[ink.state]}>
          {inkStatusText(ink)}
        </Flag>
      ))}
      {job.plannedOn !== null && job.plannedOn < today && (
        <Flag tone="warning">Behind, from {formatDate(job.plannedOn)}</Flag>
      )}
      {job.kitJob && <Flag tone="neutral">Kit</Flag>}
      {job.handWork && !job.kitJob && <Flag tone="neutral">Hand work</Flag>}
      {job.manualTime && !job.handWork && !job.kitJob && <Flag tone="neutral">Time by hand</Flag>}
    </span>
  );
}

/**
 * Why the old system would refuse a booking on the job's step (PCKt003): its sheet is not
 * printed, or nothing has reached the step. The tablet warns and books anyway.
 */
export const floorBookingWarning = (job: FloorJob) =>
  bookingWarning(job.jobSheetPrinted, job.loadedQty);

/**
 * The warning beside the controls that start or stop a timer on the job: one short line, so the
 * big buttons keep their room on a small tablet. Nothing when the step is fine to book.
 */
export function BookingWarningNote({
  job,
  what,
  who,
  className,
}: {
  readonly job: FloorJob | null;
  /** What pressing the button does: "start" or "book". */
  readonly what: string;
  /** Who puts it right: "See planning." */
  readonly who?: string | undefined;
  className?: string;
}) {
  const warning = job === null ? null : floorBookingWarning(job);
  if (warning === null) return null;
  return (
    <p
      role="status"
      data-testid="booking-warning"
      className={cn(
        "bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-1.5 text-base font-medium",
        className,
      )}
    >
      <TriangleAlertIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <span>
        {bookingWarningText(warning, what)}
        {who && <span className="font-semibold"> {who}</span>}
      </span>
    </p>
  );
}
