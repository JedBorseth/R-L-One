import type { WorksOrder } from "@rl-one/domain";
import { PackageCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";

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
    <div
      role="status"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <PackageCheckIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {formatInteger(waiting)} made and not booked to stock yet.
        {job.status === "complete" && " The job is complete: book its stock so it can ship."}
      </span>
      {onBook && (
        <Button size="sm" variant="outline" onClick={onBook}>
          Book to stock
        </Button>
      )}
    </div>
  );
}
