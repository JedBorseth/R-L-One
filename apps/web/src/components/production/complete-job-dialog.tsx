import { useAtomSet } from "@effect/atom-react";
import type { LeftoverDisposition, WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatInteger } from "@/lib/format";
import { completeWorksOrderAtom, productionKey } from "@/rpc/production";
import { describeFailure } from "./status";

/**
 * An order's job with finished stock still on its pallets: completing it closes the order
 * line, and the stock goes to waste (its cost charged to the order) or back to free stock.
 */
export const hasLeftover = (job: WorksOrder) => job.salesOrderLineId !== null && job.onHandQty > 0;

/** "Complete job", or on a complete job with stock left, "Close out". */
export function CompleteJobDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        {open && <CompleteJobForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CompleteJobForm({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const complete = useAtomSet(completeWorksOrderAtom, { mode: "promiseExit" });
  const [leftover, setLeftover] = useState<LeftoverDisposition>("waste");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const closesLine = hasLeftover(job);
  const alreadyComplete = job.status === "complete";
  const line = `${job.orderNo}/${job.lineNo}`;

  const onConfirm = async () => {
    setBusy(true);
    setServerError(null);
    const exit = await complete({
      payload: { woNo: job.woNo, ...(closesLine ? { leftover } : {}) },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(alreadyComplete ? `Job ${job.woNo} closed out` : `Job ${job.woNo} complete`, {
        description: closesLine
          ? `Order line ${line} closed; ${formatInteger(job.onHandQty)} ${leftover === "waste" ? "written off" : "put to stock"}`
          : undefined,
      });
      onDone();
    } else {
      setServerError(describeFailure(exit));
    }
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{alreadyComplete ? "Close out job" : "Complete job"}</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 text-sm">
        {!alreadyComplete && <p>Every operation on the job is ticked complete.</p>}
        {closesLine ? (
          <>
            <p>
              Order line <span className="font-mono">{line}</span> closes
              {job.orderLineOutstandingQty > 0
                ? `, and the ${formatInteger(job.orderLineOutstandingQty)} still to despatch is cleared`
                : ""}
              . {formatInteger(job.onHandQty)} finished{" "}
              {job.onHandQty === 1 ? "piece is" : "pieces are"} still on the job's pallets.
            </p>
            <div className="grid gap-2">
              <span className="text-muted-foreground text-xs font-medium" id="leftover-label">
                The stock on hand
              </span>
              <ToggleGroup
                type="single"
                variant="outline"
                aria-labelledby="leftover-label"
                value={leftover}
                onValueChange={(v) => v && setLeftover(v as LeftoverDisposition)}
                className="w-full"
              >
                <ToggleGroupItem value="waste" className="flex-1">
                  Write off to waste
                </ToggleGroupItem>
                <ToggleGroupItem value="stock" className="flex-1">
                  Put to stock
                </ToggleGroupItem>
              </ToggleGroup>
              <p className="text-muted-foreground text-xs">
                {leftover === "waste"
                  ? "The pallets are emptied and their cost is charged to the order."
                  : "The pallets stay in stock, free for any order of this part."}
              </p>
            </div>
          </>
        ) : (
          job.salesOrderLineId === null &&
          job.onHandQty > 0 && (
            <p className="text-muted-foreground">
              A stock job keeps its {formatInteger(job.onHandQty)} on hand in stock.
            </p>
          )
        )}
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {serverError}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" onClick={onConfirm} disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          {alreadyComplete ? "Close out" : "Complete job"}
        </Button>
      </DialogFooter>
    </div>
  );
}
