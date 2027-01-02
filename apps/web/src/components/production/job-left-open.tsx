import { useAtomValue } from "@effect/atom-react";
import type { OrderLineJob } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { JobLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { useToday } from "@/lib/today";
import { whoCan } from "@/lib/who-can";
import { queryIf } from "@/rpc/allowed";
import { orderLineJobsQuery } from "@/rpc/production";

const CancelJobDialog = openedLater(() =>
  import("./job-plan-dialogs").then((m) => m.CancelJobDialog),
);

/*
 * An order line set to be made can ship from stock instead. Its job then has nothing to make, but
 * stays open, on the planning board, with its board bought or not, until somebody cancels it. These
 * say so as it ships and afterwards, and offer to cancel it; nothing is cancelled by itself,
 * as the goods may still be wanted for stock.
 */

/** Nobody has started it: nothing is booked, issued or received on it. */
const untouched = (job: OrderLineJob) => job.status === "open";

/** What becomes of its board while it stays open; null when it needs none. */
const boardLeft = (job: OrderLineJob): string | null => {
  switch (job.boardState) {
    case "to_order":
      return "its board has not been ordered: once its order has shipped, Board to order leaves it out";
    case "ordered":
    case "late":
      return "its board is still on order";
    case "received":
      return "board is still held for it";
    case "from_stock":
      return "it still counts on its stock board";
    default:
      return null;
  }
};

/** Jobs to cancel first come first: those split from another, and a kit's components. */
const cancelOrder = (jobs: ReadonlyArray<OrderLineJob>) => [
  ...jobs.filter((j) => j.splitFrom !== null || j.kitWoNo !== null),
  ...jobs.filter((j) => j.splitFrom === null && j.kitWoNo === null),
];

const useOrderJobs = (orderNo: number): ReadonlyArray<OrderLineJob> => {
  const allowed = useAccess().canCall("listOrderLineJobs");
  const today = useToday();
  const result = useAtomValue(queryIf(allowed, () => orderLineJobsQuery(orderNo, today)));
  return AsyncResult.getOrElse(result, () => null) ?? [];
};

/** Before shipping: the jobs that shipping these lines in full leaves with nothing to make. */
export function ShippingLeavesJobsOpen({
  orderNo,
  lineIds,
}: {
  readonly orderNo: number;
  readonly lineIds: ReadonlyArray<number>;
}) {
  const mayCancel = useAccess().canCall("cancelWorksOrder");
  const jobs = cancelOrder(
    useOrderJobs(orderNo).filter((j) => untouched(j) && lineIds.includes(j.salesOrderLineId)),
  );
  if (jobs.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Jobs left open"
      className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-lg px-3.5 py-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <div className="grid gap-1">
        {jobs.map((job) => {
          const board = boardLeft(job);
          return (
            <p key={job.woNo}>
              <span className="font-medium">Job {job.woNo} to make these has not started.</span>{" "}
              Shipping them from stock leaves it open{board === null ? "" : `, and ${board}`}.
            </p>
          );
        })}
        <p className="opacity-90">
          {mayCancel
            ? "The BOL offers to cancel it once these have shipped."
            : `If it isn't wanted for stock, ask ${whoCan("production.edit")} to cancel it.`}
        </p>
      </div>
    </div>
  );
}

/** After shipping: the order's jobs nobody started, although their line has shipped in full. */
export function JobsLeftOpen({
  orderNo,
  customerName,
  lineIds,
}: {
  readonly orderNo: number;
  readonly customerName: string;
  /** Only these lines' jobs (a BOL's); every line's when left out. */
  readonly lineIds?: ReadonlyArray<number>;
}) {
  const mayCancel = useAccess().canCall("cancelWorksOrder");
  const all = useOrderJobs(orderNo);
  const jobs = cancelOrder(
    all.filter(
      (j) =>
        untouched(j) &&
        j.orderShipped === true &&
        (lineIds === undefined || lineIds.includes(j.salesOrderLineId)),
    ),
  );
  const [cancelling, setCancelling] = useState<OrderLineJob | null>(null);
  const [open, setOpen] = useState(false);
  /** The server cancels a job only once those split from it are gone. */
  const splitsOf = (job: OrderLineJob) =>
    all.filter((j) => j.splitFrom === job.woNo && j.status !== "cancelled").map((j) => j.woNo);
  return (
    <>
      {jobs.map((job) => {
        const board = boardLeft(job);
        const splits = splitsOf(job);
        return (
          <section
            key={job.woNo}
            aria-label={`Job ${job.woNo} still open`}
            className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-lg px-3.5 py-3 text-sm"
          >
            <TriangleAlertIcon className="size-4 shrink-0" />
            <p className="min-w-0 flex-1 basis-60">
              <JobLink woNo={job.woNo}>Job {job.woNo}</JobLink> is still open, though its order line
              has nothing left to ship and nobody started it
              {board === null ? "" : `: ${board}`}.{" "}
              {splits.length > 0
                ? `Cancel job ${splits.join(", ")}, split from it, first.`
                : mayCancel
                  ? "Cancel it unless the goods are still wanted for stock."
                  : `If it isn't wanted for stock, ask ${whoCan("production.edit")} to cancel it.`}
            </p>
            {mayCancel && splits.length === 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setCancelling(job);
                  setOpen(true);
                }}
              >
                Cancel job {job.woNo}
              </Button>
            )}
          </section>
        );
      })}
      {cancelling !== null && (
        <CancelJobDialog
          job={{
            woNo: cancelling.woNo,
            customerName,
            partNo: cancelling.partNo,
            boardHeld: cancelling.boardState === "received",
          }}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
