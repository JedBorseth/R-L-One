import { useAtomSet } from "@effect/atom-react";
import type { BoardOnOrder, CancelLineBoardPo, IsoDate, WorksOrder } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { cancelWorksOrderAtom, productionKey, replanWorksOrderAtom } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { describeFailure } from "./status";

/** Re-planning a job's dates and cancelling it from the job's page (OrderlineBOX `PCKt024`). */

function ServerError({ message }: { readonly message: string | null }) {
  if (message === null) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

/** Steps a job still has to plan or run in-house. */
export const stepsToPlan = (job: WorksOrder) =>
  job.operations.filter((o) => o.completedAt === null && o.outsideProcessCode === null);

/** The job can be re-planned: it is open or running and has in-house steps still to do. */
export const canReplan = (job: WorksOrder) =>
  (job.status === "open" || job.status === "in_progress") && stepsToPlan(job).length > 0;

/**
 * A job can be cancelled while nothing was done on it: no bookings, board issued or stock
 * received. The server checks again (and refuses a job with a supplier).
 */
export const canCancel = (job: WorksOrder) =>
  (job.status === "open" || job.status === "in_progress") &&
  job.bookings.length === 0 &&
  job.materialIssues.length === 0 &&
  job.receipts.length === 0;

const ReplanSchema = Schema.Struct({
  startOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Choose a start day" }),
  ),
});

/** "Re-plan dates": every step still to do, in order, from a start day. */
export function ReplanJobDialog({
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
      <DialogContent className="sm:max-w-[480px]">
        {open && <ReplanForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ReplanForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const replan = useAtomSet(replanWorksOrderAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const steps = stepsToPlan(job);
  const planned = steps.map((o) => o.plannedOn).filter((d) => d !== null);
  const first = [...planned].sort()[0] ?? null;
  const locked = steps.filter((o) => o.dateLocked && o.plannedOn !== null).length;

  const form = useAppForm({
    defaultValues: { startOn: first ?? todayIso() },
    validators: { onChange: Schema.toStandardSchemaV1(ReplanSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await replan({
        payload: { woNo: job.woNo, startOn: value.startOn as IsoDate },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        const days = exit.value
          .filter((o) => o.completedAt === null && o.plannedOn !== null)
          .map((o) => o.plannedOn as string);
        const last = days.sort().at(-1) ?? null;
        toast.success(`Job ${job.woNo} re-planned`, {
          description: last ? `Its last step is on ${formatDate(last)}` : undefined,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Re-plan dates</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · due {formatDate(job.dueOn)}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 text-sm">
        <p>
          The first of the {steps.length} step{steps.length === 1 ? "" : "s"} still to do starts on
          this day, or its machine's next working day; each later step goes on its machine's next
          working day after the one before.
        </p>
        {locked > 0 && (
          <p className="text-muted-foreground">
            {locked} step{locked === 1 ? " has a" : "s have"} locked date{locked === 1 ? "" : "s"}{" "}
            and stay{locked === 1 ? "s" : ""} where {locked === 1 ? "it is" : "they are"}; the steps
            after follow on.
          </p>
        )}
        <form.AppField name="startOn">
          {(f) => <f.TextField label="Start on" type="date" />}
        </form.AppField>
      </div>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Re-plan</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/**
 * "Cancel job": takes a job nobody has worked on off production and planning. Board held for
 * it goes back to free stock. Board still on order for it is shown once the server names it
 * (`BoardOnOrder`), to cancel with the job or to keep as free stock.
 */
export function CancelJobDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useAtomSet(cancelWorksOrderAtom, { mode: "promiseExit" });
  const mayCancelBoard = useAccess().can("purchasing.edit");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [onOrder, setOnOrder] = useState<BoardOnOrder | null>(null);

  const onConfirm = async (boardPo?: CancelLineBoardPo) => {
    setBusy(true);
    setServerError(null);
    const exit = await cancel({
      payload: { woNo: job.woNo, ...(boardPo === undefined ? {} : { boardPo }) },
      reactivityKeys: [productionKey, purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${job.woNo} cancelled`, {
        description:
          boardPo === "cancel"
            ? "Its board on order was cancelled where nothing had come in."
            : boardPo === "keep"
              ? "Its board on order will come in as free stock."
              : undefined,
      });
      setOnOrder(null);
      onOpenChange(false);
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "BoardOnOrder") setOnOrder(error);
    else setServerError(describeFailure(exit));
  };

  const cancellable = onOrder?.lines.filter((l) => l.receivedQty === 0 && l.printedOn === null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setServerError(null);
        setOnOrder(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Cancel job {job.woNo}?</DialogTitle>
          <DialogDescription>
            {job.customerName ?? "Stock job"} · {job.partNo}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          The job comes off production and the planning board, and can't be reopened. Nothing has
          been booked, issued or received on it.
          {job.heldBoardQty > 0 && (
            <> The board held for it ({formatInteger(job.heldBoardQty)}) goes back to free stock.</>
          )}
        </p>
        {onOrder && (
          <div
            role="alert"
            className="bg-muted/40 grid gap-1.5 rounded-lg border px-4 py-3 text-sm"
          >
            <div className="font-medium">Board is on order for this job</div>
            <ul className="grid gap-1">
              {onOrder.lines.map((l) => (
                <li key={`${l.poNo}/${l.lineNo}`}>
                  PO {l.poNo} line {l.lineNo}: {formatInteger(l.quantity)} sheets
                  {l.receivedQty > 0 ? (
                    <span className="text-muted-foreground">
                      {" "}
                      · {formatInteger(l.receivedQty)} received, so the rest comes in as free stock
                    </span>
                  ) : l.printedOn !== null ? (
                    <span className="text-muted-foreground">
                      {" "}
                      · printed {formatDate(l.printedOn)} and locked, so it comes in as free stock
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {cancellable && cancellable.length > 0 && !mayCancelBoard && (
              <p className="text-muted-foreground text-xs">
                Cancelling board on a PO needs purchasing permission. Keep it as free stock, or ask
                purchasing to cancel it first.
              </p>
            )}
          </div>
        )}
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep job
          </Button>
          {onOrder ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onConfirm("keep")}
                disabled={busy}
              >
                Cancel job, keep board
              </Button>
              {mayCancelBoard && cancellable && cancellable.length > 0 && (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => onConfirm("cancel")}
                  disabled={busy}
                >
                  {busy && <Loader2Icon className="animate-spin" />}
                  Cancel job and board
                </Button>
              )}
            </>
          ) : (
            <Button type="button" variant="destructive" onClick={() => onConfirm()} disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Cancel job
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
