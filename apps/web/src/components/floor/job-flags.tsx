import type { FloorJob } from "@rl-one/domain";
import {
  boardStateTone,
  boardStatusText,
  useBoardStatus,
} from "@/components/production/board-status";
import { sampleText } from "@/components/production/job-sample";
import { StepIcon, stepChip } from "@/components/production/job-step";
import { shownStep, stepSentence } from "@/components/production/job-step-text";
import { formatDayMonth } from "@/lib/format";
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
  return (
    <span className="flex flex-wrap items-center gap-2 empty:hidden">
      {job.sample && <Flag tone="info">{sampleText(job.sample)}</Flag>}
      <StepBadge job={job} />
      {job.boardMissing && <Flag tone="critical">No board issued</Flag>}
      {!job.jobSheetPrinted && <Flag tone="critical">Job sheet not printed</Flag>}
      {job.jobSheetPrinted && job.loadedQty <= 0 && (
        <Flag tone="warning">
          Nothing here yet from {job.previousMachineCode ?? "the step before"}
        </Flag>
      )}
      {board && board.state !== "issued" && (
        <Flag tone={boardStateTone[board.state]}>{boardStatusText(board)}</Flag>
      )}
      {job.plannedOn !== null && job.plannedOn < today && (
        <Flag tone="warning">Behind, from {formatDayMonth(job.plannedOn)}</Flag>
      )}
      {job.kitJob && <Flag tone="neutral">Kit</Flag>}
      {job.handWork && !job.kitJob && <Flag tone="neutral">Hand work</Flag>}
      {job.manualTime && !job.handWork && !job.kitJob && <Flag tone="neutral">Time by hand</Flag>}
    </span>
  );
}

/** Why a job cannot be started on the tablet, in the operator's words. */
export const blockedBy = (job: FloorJob, canIssue: boolean): string | null =>
  job.boardMissing
    ? `The board for this job has not been issued, so it can't be started. ${
        canIssue ? "Issue it first." : "Ask the office to issue it."
      }`
    : job.kitJob
      ? "Kits are put together by a crew. The office books them on the job's page."
      : job.handWork
        ? "Hand work is not timed. The office books the crew on the job's page."
        : job.manualTime
          ? "Time on this step is entered by hand, not timed. The office books it on the job's page."
          : !job.jobSheetPrinted
            ? "The job sheet for this job has not been printed, so it can't be started. Ask the office to print it."
            : job.loadedQty <= 0
              ? `Nothing has reached this step yet, so it can't be started. ${
                  job.previousMachineCode ?? "The step before it"
                } has to book some good first.`
              : null;
