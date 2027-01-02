import type { WorksOrder } from "@rl-one/domain";
import { PackageCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import { JobNotice } from "./job-notice";

/**
 * Says when goods the job made are not in stock yet, so a finished job does not drop out of
 * sight with its stock still on the floor.
 */
export function ToBookToStock({
  job,
  onBook,
}: {
  readonly job: WorksOrder;
  readonly onBook: (() => void) | undefined;
}) {
  const waiting = job.madeQty - job.bookedToStockQty;
  if (job.status === "cancelled" || job.sample !== null || waiting <= 0) return null;
  return (
    <JobNotice
      tone="warning"
      icon={PackageCheckIcon}
      action={
        onBook && (
          <Button size="sm" variant="outline" onClick={onBook}>
            Book to stock
          </Button>
        )
      }
    >
      {formatInteger(waiting)} made and not booked to stock yet.
      {job.status === "complete" && " The job is complete: book its stock so it can ship."}
    </JobNotice>
  );
}
