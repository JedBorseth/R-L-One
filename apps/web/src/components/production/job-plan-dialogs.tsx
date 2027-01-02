import { useAtomValue } from "@effect/atom-react";
import {
  BoardOnOrder,
  type CancelLineBoardPo,
  type IsoDate,
  type WorksOrder,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ShiftList, shiftsOf, usePlanSaved } from "@/components/planning/plan-shifts";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import {
  cancelWorksOrderAtom,
  productionKey,
  replanPreviewQuery,
  replanWorksOrderAtom,
} from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { FormDialog, type JobDialogProps } from "./job-dialog";
import { stepsToPlan } from "./job-rules";
import { describeFailure } from "./status";

/** Re-planning a job's dates and cancelling it from the job's page (OrderlineBOX `PCKt024`). */

/**
 * "Re-plan dates": every step still to do, in order, back from the due date or from a start day.
 * It says which steps go where before it is saved, and Undo puts them back.
 */
export const ReplanJobDialog = ({ job, ...dialog }: JobDialogProps) => (
  <FormDialog {...dialog} className="sm:max-w-[520px]">
    {(close) => <ReplanForm job={job} onDone={close} />}
  </FormDialog>
);

/** One of the two ways to re-plan, and what it does. */
const Way = ({
  id,
  value,
  title,
  children,
}: {
  readonly id: string;
  readonly value: "due" | "start";
  readonly title: string;
  readonly children: string;
}) => (
  <div className="flex items-start gap-2.5">
    <RadioGroupItem value={value} id={`${id}-${value}`} className="mt-0.5" />
    <Label htmlFor={`${id}-${value}`} className="grid gap-0.5 font-normal">
      <span className="font-medium">{title}</span>
      <span className="text-muted-foreground text-xs">{children}</span>
    </Label>
  </div>
);

function ReplanForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const id = useId();
  const replan = useSave(replanWorksOrderAtom, [productionKey], describeFailure);
  const saved = usePlanSaved();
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

  const canSave = valid && shifts !== undefined && shifts.length > 0 && !movedSince;

  const submit = async () => {
    if (!canSave || replan.busy) return;
    const planned = await replan.run({ ...payload, was: seen });
    if (!planned) return;
    const moved = shiftsOf(job.operations, planned.value, job.dueOn);
    saved(`Job ${job.woNo} re-planned`, { followed: moved, undo: moved });
    onDone();
  };

  return (
    <form onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title="Re-plan dates">
        Job {job.woNo} · due {formatDate(job.dueOn)}
      </DialogHead>
      <div className="grid gap-3 text-sm">
        <RadioGroup value={from} onValueChange={(v) => setFrom(v as "due" | "start")}>
          <Way id={id} value="due" title={`Back from the due date, ${formatDate(job.dueOn)}`}>
            As a new job is planned: the last step ends the planning buffer before it, and never
            before today.
          </Way>
          <Way id={id} value="start" title="Forward from a start day">
            The first step on that day, or its machine's next working day; each later one on its
            machine's next working day after the one before.
          </Way>
        </RadioGroup>
        {from === "start" && (
          <Labelled tight id={`${id}-on`} label="Start on" className="pl-6">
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
          </Labelled>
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
              <Button size="sm" variant="outline" onClick={() => setSeen(places)}>
                Re-plan from there
              </Button>
              <Button size="sm" variant="outline" onClick={onDone}>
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
      <Refusal message={replan.error} />
      <DialogButtons
        onCancel={onDone}
        save="Re-plan"
        busy={replan.busy}
        disabled={!shifts || shifts.length === 0 || movedSince}
      />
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
  const mayCancelBoard = useAccess().can("purchasing.edit");
  const [onOrder, setOnOrder] = useState<BoardOnOrder | null>(null);
  const cancel = useSave(cancelWorksOrderAtom, [productionKey, purchasingKey, stockKey], (exit) => {
    const why = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null;
    if (!(why instanceof BoardOnOrder)) return describeFailure(exit);
    setOnOrder(why);
    return null;
  });

  const onConfirm = async (boardPo?: CancelLineBoardPo) => {
    const cancelled = await cancel.run({
      woNo: job.woNo,
      ...(boardPo === undefined ? {} : { boardPo }),
    });
    if (!cancelled) return;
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
  };

  const cancellable =
    onOrder?.lines.some((l) => l.receivedQty === 0 && l.printedOn === null) ?? false;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        cancel.refuse(null);
        setOnOrder(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[460px]">
        <DialogHead title={<>Cancel job {job.woNo}?</>}>
          {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogHead>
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
                  {(l.receivedQty > 0 || l.printedOn !== null) && (
                    <span className="text-muted-foreground">
                      {" "}
                      ·{" "}
                      {l.receivedQty > 0
                        ? `${formatInteger(l.receivedQty)} received, so the rest comes in as free stock`
                        : `printed ${formatDate(l.printedOn!)} and locked, so it comes in as free stock`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {cancellable && !mayCancelBoard && (
              <p className="text-muted-foreground text-xs">
                Cancelling board on a PO needs purchasing permission. Keep it as free stock, or ask
                purchasing to cancel it first.
              </p>
            )}
          </div>
        )}
        <Refusal message={cancel.error} />
        {/* Keyed: once its board is named the button is another one, never pressed by the same key. */}
        <DialogButtons
          key={onOrder ? "board" : "job"}
          onCancel={() => onOpenChange(false)}
          cancel="Keep job"
          destructive
          busy={cancel.busy}
          save={
            onOrder
              ? mayCancelBoard && cancellable
                ? "Cancel job and board"
                : undefined
              : "Cancel job"
          }
          onSave={() => onConfirm(onOrder ? "cancel" : undefined)}
        >
          {onOrder && (
            <Button variant="outline" onClick={() => onConfirm("keep")} disabled={cancel.busy}>
              Cancel job, keep board
            </Button>
          )}
        </DialogButtons>
      </DialogContent>
    </Dialog>
  );
}
