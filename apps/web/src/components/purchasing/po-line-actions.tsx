import type { PurchaseOrder, PurchaseOrderLine } from "@rl-one/domain";
import { BanIcon, CheckCheckIcon, EllipsisIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";

const PoLineDialog = openedLater(() => import("./po-line-dialog").then((m) => m.PoLineDialog));

/** Edit, complete and cancel on a line of any PO. */
export function PoLineActions({
  order,
  line,
}: {
  readonly order: PurchaseOrder;
  readonly line: PurchaseOrderLine;
}) {
  const [dialog, setDialog] = useState<"edit" | "job" | "complete" | "cancel" | null>(null);
  const { canCall } = useAccess();
  const live = line.status === "open" || line.status === "part_received";
  // A printed PO is locked: its lines can still be completed or cancelled, not edited.
  const locked = order.printedAt !== null;
  // The job a sundry is bought for is ours alone, so it can change on a locked PO too.
  const jobOnly =
    locked &&
    order.type === "sundry" &&
    line.partId === null &&
    line.jobOperationId === null &&
    canCall("updatePurchaseOrderLine");
  if (line.status === "cancelled" || (locked && !live && !jobOnly)) return null;
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for line ${line.lineNo}`}
            title="Line actions"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {!locked && (
            <DropdownMenuItem onSelect={() => setDialog("edit")}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {jobOnly && (
            <DropdownMenuItem onSelect={() => setDialog("job")}>
              <PencilIcon />
              {line.worksOrderNo === null ? "Name a job" : "Change job"}
            </DropdownMenuItem>
          )}
          {live && (
            <DropdownMenuItem onSelect={() => setDialog("complete")}>
              <CheckCheckIcon />
              Complete
            </DropdownMenuItem>
          )}
          {live && line.receivedQty === 0 && (
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("cancel")}>
              <BanIcon />
              Cancel line
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <PoLineDialog order={order} line={line} dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
}
