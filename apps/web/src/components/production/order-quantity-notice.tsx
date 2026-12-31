import type { WorksOrder } from "@rl-one/domain";
import { PencilIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { qty } from "@/lib/format";

/**
 * The order line takes another quantity since the job was raised, and the job still makes the
 * first one: a job that has started is not resized with its line, so somebody decides here.
 */
export function OrderQuantityNotice({
  job,
  onEdit,
}: {
  readonly job: Pick<WorksOrder, "quantity" | "orderLineQtyNow">;
  /** Opens Edit job; left out for staff who may not change it. */
  readonly onEdit?: (() => void) | undefined;
}) {
  const ordered = job.orderLineQtyNow ?? null;
  if (ordered === null) return null;
  return (
    <div
      role="status"
      aria-label="Order quantity changed"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <span className="min-w-0 flex-1">
        <span className="font-medium">The order now takes {qty(ordered)}.</span> This job still
        makes {qty(job.quantity)}, as it was ordered at first.
      </span>
      {onEdit && (
        <Button size="sm" variant="outline" onClick={onEdit}>
          <PencilIcon />
          Edit job
        </Button>
      )}
    </div>
  );
}
