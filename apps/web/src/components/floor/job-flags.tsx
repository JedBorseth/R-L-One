import type { FloorJob } from "@rl-one/domain";
import { formatDayMonth } from "@/lib/format";
import { Flag } from "./touch";

/** What an operator should know before picking a job. Renders nothing when all is well. */
export function JobFlags({ job, today }: { readonly job: FloorJob; readonly today: string }) {
  return (
    <span className="flex flex-wrap gap-2 empty:hidden">
      {job.boardMissing && <Flag tone="critical">No board issued</Flag>}
      {job.previousMachineCode !== null && (
        <Flag tone="serious">After {job.previousMachineCode}</Flag>
      )}
      {job.plannedOn !== null && job.plannedOn < today && (
        <Flag tone="warning">Behind, from {formatDayMonth(job.plannedOn)}</Flag>
      )}
      {job.kitJob && <Flag tone="neutral">Kit</Flag>}
      {job.handWork && !job.kitJob && <Flag tone="neutral">Hand work</Flag>}
    </span>
  );
}

/** Why a job cannot be started on the tablet, in the operator's words. */
export const blockedBy = (job: FloorJob): string | null =>
  job.boardMissing
    ? "The board for this job has not been issued, so it can't be started. Ask the office to issue it."
    : job.kitJob
      ? "Kits are put together by a crew. The office books them on the job's page."
      : job.handWork
        ? "Hand work is not timed. The office books the crew on the job's page."
        : null;
