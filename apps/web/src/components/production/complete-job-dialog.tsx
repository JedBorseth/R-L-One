import { useAtomSet } from "@effect/atom-react";
import type { LeftoverDisposition, WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatInteger } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { completeWorksOrderAtom, productionKey } from "@/rpc/production";
import { describeFailure } from "./status";

/**
 * A complete job whose order line needs nothing more but whose pallets still hold stock: it
 * goes to waste (its cost charged to the order) or back to free stock. Stock a line is still
 * owed, call-offs months away included, is not left over.
 */
export const needsCloseOut = (job: WorksOrder) =>
  job.status === "complete" && job.orderLineOutstandingQty <= 0 && job.leftoverQty > 0;

/**
 * Why completing an outstanding job is probably a slip: the server then asks for a reason. A
 * job completed before its board is issued could take no board or stock after.
 */
export const completionProblems = (job: WorksOrder): ReadonlyArray<string> =>
  job.status === "complete" || job.status === "cancelled"
    ? []
    : [
        ...(job.needsBoard && job.boardIssuedQty <= 0 ? ["Its board has not been issued."] : []),
        ...(job.nothingBooked ? ["Nothing has been booked on it."] : []),
      ];

/** An outstanding order's job whose line has shipped in full: there is nothing left to make. */
export const shippedInFull = (job: WorksOrder) =>
  (job.status === "open" || job.status === "in_progress") &&
  job.salesOrderLineId !== null &&
  job.orderLineStatus !== "cancelled" &&
  job.orderLineOutstandingQty <= 0;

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
  const [reason, setReason] = useState("");
  // Shipped in full says it all: the goods came from stock, so there is no slip to ask about.
  const problems = shippedInFull(job) ? [] : completionProblems(job);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const hasLeftover = job.leftoverQty > 0;
  const owed = job.orderLineOutstandingQty;
  const alreadyComplete = job.status === "complete";
  const line = job.orderNo === null ? "" : orderText({ ...job, orderNo: job.orderNo });

  const onConfirm = async () => {
    if (problems.length > 0 && reason.trim() === "") {
      setServerError("Say why the job is complete.");
      return;
    }
    setBusy(true);
    setServerError(null);
    const exit = await complete({
      payload: {
        woNo: job.woNo,
        ...(hasLeftover ? { leftover } : {}),
        ...(problems.length > 0 ? { reason: reason.trim() } : {}),
      },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(alreadyComplete ? `Job ${job.woNo} closed out` : `Job ${job.woNo} complete`, {
        description: hasLeftover
          ? `${formatInteger(job.leftoverQty)} ${leftover === "waste" ? "written off" : "put to stock"}`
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
        {problems.length > 0 && (
          <div className="grid gap-2">
            <div
              role="status"
              className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2"
            >
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
              <span>
                {problems.join(" ")} A complete job takes no more board or production until it is
                reopened.
              </span>
            </div>
            <Label htmlFor="complete-reason">Why is it complete?</Label>
            <Textarea
              id="complete-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Customer cancelled, made on another job…"
            />
          </div>
        )}
        {!alreadyComplete && shippedInFull(job) && (
          <p>
            The line on {line} has shipped in full.
            {completionProblems(job).length > 0 &&
              " The job is recorded as complete for that reason."}
          </p>
        )}
        {!alreadyComplete && <p>Every operation on the job will be ticked complete.</p>}
        {job.heldBoardQty > 0 && (
          <p>
            {formatInteger(job.heldBoardQty)} sheets of board still held for the job go back to free
            stock.
          </p>
        )}
        {owed > 0 && (
          <p>
            The line on {line} still has {formatInteger(owed)} to ship, so it stays open
            {job.onHandQty > 0 &&
              ` and keeps ${formatInteger(job.onHandQty - job.leftoverQty)} on the job's pallets`}
            .
            {job.onHandQty < owed &&
              " If no more is coming, change the line's quantity on the order to what will ship."}
          </p>
        )}
        {hasLeftover ? (
          <>
            <p>
              {formatInteger(job.leftoverQty)} finished {job.leftoverQty === 1 ? "piece" : "pieces"}{" "}
              on the job's pallets {job.leftoverQty === 1 ? "is" : "are"} more than the order needs.
            </p>
            <div className="grid gap-2">
              <span className="text-muted-foreground text-xs font-medium" id="leftover-label">
                The leftover stock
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
                  ? "It comes off the pallets and its cost is charged to the order."
                  : "It stays in stock, free for any order of this part."}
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
