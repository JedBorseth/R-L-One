import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BoardOnOrder, CancelLineBoardPo, IsoDate, WorksOrder } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ShiftList, shiftsOf, usePlanSaved } from "@/components/planning/plan-shifts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import {
  cancelWorksOrderAtom,
  productionKey,
  replanPreviewQuery,
  replanWorksOrderAtom,
} from "@/rpc/production";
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

/**
 * "Re-plan dates": every step still to do, in order, back from the due date or from a start day.
 * It says which steps go where before it is saved, and Undo puts them back.
 */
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
      <DialogContent className="sm:max-w-[520px]">
        {open && <ReplanForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ReplanForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const id = useId();
  const replan = useAtomSet(replanWorksOrderAtom, { mode: "promiseExit" });
  const saved = usePlanSaved();
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = todayIso();
  const steps = stepsToPlan(job);
  const planned = steps.map((o) => o.plannedOn).filter((d) => d !== null);
  const first = [...planned].sort()[0] ?? null;
  const locked = steps.filter((o) => o.dateLocked && o.plannedOn !== null).length;
  const [from, setFrom] = useState<"due" | "start">("due");
  const [startOn, setStartOn] = useState<string>(first !== null && first > today ? first : today);

  const places = steps.map((o) => ({
    operationId: o.id,
    plannedOn: o.plannedOn,
    machineCode: o.machineCode,
  }));
  /** Where the steps were when the form opened, or when the planner last looked. */
  const [seen, setSeen] = useState(places);
  const movedSince = JSON.stringify(seen) !== JSON.stringify(places);
  const startValid = /^\d{4}-\d{2}-\d{2}$/.test(startOn);
  const valid = from === "due" || startValid;
  const payload =
    from === "due" ? { woNo: job.woNo } : { woNo: job.woNo, startOn: startOn as IsoDate };
  const settled = useSettled(valid ? payload : null, 200);
  const result = useAtomValue(queryIf(settled !== null, () => replanPreviewQuery(settled!)));
  const current = JSON.stringify(settled) === JSON.stringify(valid ? payload : null);
  const shifts = current && AsyncResult.isSuccess(result) ? (result.value ?? undefined) : undefined;
  const failed = current && AsyncResult.isFailure(result);
  /** The job's days as the re-plan leaves them. */
  const days = shifts
    ? steps
        .map((o) => shifts.find((s) => s.operationId === o.id)?.to ?? o.plannedOn)
        .filter((d) => d !== null)
    : [];
  const last = [...days].sort().at(-1) ?? null;

  const submit = async () => {
    setServerError(null);
    setBusy(true);
    const exit = await replan({
      payload: { ...payload, was: seen },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setServerError(describeFailure(exit));
      return;
    }
    const moved = shiftsOf(job.operations, exit.value, job.dueOn);
    saved(`Job ${job.woNo} re-planned`, { followed: moved, undo: moved });
    onDone();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && shifts !== undefined && shifts.length > 0 && !busy && !movedSince)
          void submit();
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
        <RadioGroup value={from} onValueChange={(v) => setFrom(v as "due" | "start")}>
          <div className="flex items-start gap-2.5">
            <RadioGroupItem value="due" id={`${id}-due`} className="mt-0.5" />
            <Label htmlFor={`${id}-due`} className="grid gap-0.5 font-normal">
              <span className="font-medium">Back from the due date, {formatDate(job.dueOn)}</span>
              <span className="text-muted-foreground text-xs">
                As a new job is planned: the last step ends the planning buffer before it, and never
                before today.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-2.5">
            <RadioGroupItem value="start" id={`${id}-start`} className="mt-0.5" />
            <Label htmlFor={`${id}-start`} className="grid gap-0.5 font-normal">
              <span className="font-medium">Forward from a start day</span>
              <span className="text-muted-foreground text-xs">
                The first step on that day, or its machine's next working day; each later one on its
                machine's next working day after the one before.
              </span>
            </Label>
          </div>
        </RadioGroup>
        {from === "start" && (
          <div className="grid gap-1.5 pl-6">
            <Label htmlFor={`${id}-on`}>Start on</Label>
            <Input
              id={`${id}-on`}
              type="date"
              value={startOn}
              aria-invalid={!startValid || undefined}
              onChange={(e) => setStartOn(e.target.value)}
              className="w-44"
            />
            {startValid && startOn < today && (
              <p className="text-warning-ink text-xs font-medium">That day has passed.</p>
            )}
          </div>
        )}
        {locked > 0 && (
          <p className="text-muted-foreground">
            {locked} step{locked === 1 ? " has a" : "s have"} locked date{locked === 1 ? "" : "s"}{" "}
            and stay{locked === 1 ? "s" : ""} where {locked === 1 ? "it is" : "they are"}.
          </p>
        )}
        {movedSince && (
          <div
            role="alert"
            className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5"
          >
            <p>
              Someone else changed this job's steps while you had this open. They are now on{" "}
              {steps
                .map(
                  (o) => `${o.machineCode} ${o.plannedOn ? formatDate(o.plannedOn) : "(no day)"}`,
                )
                .join(", ")}
              . What moves from there is below.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setSeen(places)}>
                Re-plan from there
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={onDone}>
                Leave them there
              </Button>
            </div>
          </div>
        )}
        <div
          role="status"
          aria-label="What moves"
          className="bg-muted/40 min-h-12 rounded-lg border px-3 py-2"
        >
          {!valid ? (
            <span className="text-muted-foreground">Choose a start day.</span>
          ) : failed ? (
            <span className="text-critical-ink">Couldn't work out the new days. Try again.</span>
          ) : shifts === undefined ? (
            <span className="text-muted-foreground">Working out the new days…</span>
          ) : shifts.length === 0 ? (
            `Nothing moves: the steps are already on ${steps.length === 1 ? "that day" : "those days"}.`
          ) : (
            <ShiftList shifts={shifts} />
          )}
          {last !== null && last > job.dueOn && (
            <p className="text-critical-ink mt-1 font-medium">
              Its last step would be on {formatDate(last)}, after the job is due (
              {formatDate(job.dueOn)}).
            </p>
          )}
        </div>
      </div>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!shifts || shifts.length === 0 || busy || movedSince}>
          {busy && <Loader2Icon className="animate-spin" />}
          Re-plan
        </Button>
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
  readonly job: Pick<WorksOrder, "woNo" | "customerName" | "partNo"> &
    (Pick<WorksOrder, "heldBoardQty"> | { readonly boardHeld: boolean });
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
          {"boardHeld" in job
            ? job.boardHeld && " The board held for it goes back to free stock."
            : job.heldBoardQty > 0 &&
              ` The board held for it (${formatInteger(job.heldBoardQty)}) goes back to free stock.`}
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
