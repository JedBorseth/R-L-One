import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { JobOperation, JobRollPlan, ReferenceCode, WorksOrder } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { TriangleAlertIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { countDoubt, countOver } from "@/components/floor/count-check";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { formatLinFt, formatRollWidth } from "@/components/stock/roll-figures";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { formatInteger, formatNumber, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import {
  bookProductionAtom,
  bookProductionBatchAtom,
  bookProductionToStockAtom,
  downtimeReasonsAtom,
  operatorsAtom,
  productionKey,
  wasteReasonsAtom,
} from "@/rpc/production";
import { jobRollsAtom, rollStockKey } from "@/rpc/roll-stock";
import { stockKey } from "@/rpc/stock";
import {
  palletCount,
  StockBookingFields,
  useStockBooked,
  useStockBooking,
} from "./book-to-stock-dialog";
import { bookingWarning, bookingWarningText } from "./booking-warning";
import { bookingDoubt, madeOnPayload, madeOnProblem, madeOnText } from "./made-on";
import { completePayload, isComplete, runTogetherWith, shortOfPlan } from "./operation-complete";
import { describeFailure } from "./status";

/**
 * Operations that are still open can take bookings, unless a supplier does them: that work is
 * received on its purchase order.
 */
export const isBookable = (op: JobOperation) =>
  op.completedAt === null && op.outsideProcessCode === null;

/** The labour hours a crew's work is costed at; null when the operation has no run speed. */
export const crewHours = (op: JobOperation, crewSize: number, goodQty: number) =>
  op.runSpeed > 0 ? (crewSize * goodQty) / op.runSpeed : null;

const nonNegative = (message: string) =>
  Schema.Number.annotate({ message }).check(Schema.isGreaterThanOrEqualTo(0, { message }));
const optionalHours = Schema.UndefinedOr(nonNegative("Enter hours like 1.5, not below 0"));

/** The select's value for "no reason" (a select item cannot have an empty value). */
const NONE = "none";

const codeOptions = (codes: ReadonlyArray<ReferenceCode>) =>
  codes.map((c) => ({ value: c.code, label: c.description || c.code }));

const BookFormSchema = Schema.Struct({
  operationId: Schema.String.check(Schema.isMinLength(1, { message: "Choose the operation" })),
  operatorCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose who" })),
  crewSize: Schema.UndefinedOr(
    Schema.Number.annotate({ message: "Enter how many people" }).check(
      Schema.isInt({ message: "Whole people only" }),
      Schema.isGreaterThanOrEqualTo(1, { message: "At least 1 person" }),
    ),
  ),
  downtimeReasonCode: Schema.String,
  wasteReasonCode: Schema.String,
  /** Undefined until somebody sets the box: it follows the good quantity. */
  completeOperation: Schema.UndefinedOr(Schema.Boolean),
  materialIssueComplete: Schema.Boolean,
  goodQty: nonNegative("Enter the good quantity (0 for time only)").check(
    Schema.isInt({ message: "Whole numbers only" }),
  ),
  scrapQty: Schema.UndefinedOr(
    nonNegative("Scrap can't be negative").check(Schema.isInt({ message: "Whole numbers only" })),
  ),
  setupHours: optionalHours,
  runHours: optionalHours,
  downHours: optionalHours,
  madeOn: Schema.String.check(Schema.isMinLength(1, { message: "Enter the day it was made" })),
  notes: Schema.String,
});

interface BookValues {
  operationId: string;
  operatorCode: string;
  crewSize: number | undefined;
  downtimeReasonCode: string;
  wasteReasonCode: string;
  completeOperation: boolean | undefined;
  materialIssueComplete: boolean;
  goodQty: number | undefined;
  scrapQty: number | undefined;
  setupHours: number | undefined;
  runHours: number | undefined;
  downHours: number | undefined;
  /** The day the work was done, today unless changed. */
  madeOn: string;
  notes: string;
}

export function BookProductionDialog({
  job,
  operationId,
  open,
  onOpenChange,
  onLastStepFinished,
}: {
  readonly job: WorksOrder;
  /** Preselect this operation. */
  readonly operationId: number | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /**
   * Given, the job's goods go to stock: booking its last operation complete books them to stock
   * in the same Book (the old system's Booking screen). Called after a booking that finishes
   * the last operation without them, which is then time to book them.
   */
  readonly onLastStepFinished?: (() => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        {open && (
          <BookProductionForm
            job={job}
            operationId={operationId}
            toStock={onLastStepFinished !== undefined}
            onDone={(finishedLast) => {
              onOpenChange(false);
              if (finishedLast) onLastStepFinished?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function BookProductionForm({
  job,
  operationId,
  toStock,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly operationId: number | null;
  /** The job's goods go to stock: the last operation booked complete books them too. */
  readonly toStock: boolean;
  /**
   * `finishedLast`: the booking finished the job's last operation with goods made and did not
   * book them to stock.
   */
  readonly onDone: (finishedLast?: boolean) => void;
}) {
  const book = useAtomSet(bookProductionAtom, { mode: "promiseExit" });
  const bookTogether = useAtomSet(bookProductionBatchAtom, { mode: "promiseExit" });
  const canBookTogether = useAccess().canCall("bookProductionBatch");
  /** Earlier steps ticked as run together with the one booked. */
  const [together, setTogether] = useState<ReadonlySet<number>>(new Set());
  const bookWithStock = useAtomSet(bookProductionToStockAtom, { mode: "promiseExit" });
  const stockBooked = useStockBooked();
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout books once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [stockIdempotencyKey] = useState(() => crypto.randomUUID());
  const bookable = useMemo(() => job.operations.filter(isBookable), [job.operations]);
  const lastSeq = Math.max(...job.operations.map((o) => o.seq));
  const isLast = (op: JobOperation) => op.seq === lastSeq;
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const downtimeReasons = AsyncResult.getOrElse(useAtomValue(downtimeReasonsAtom), () => []);
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
  // The rolls planned for the job (card 99): booking takes their feet off, as typed here.
  const canSeeRolls = useAccess().canCall("jobRolls");
  const rollResult = useAtomValue(queryIf(canSeeRolls, () => jobRollsAtom(job.woNo)));
  const rollPlans: ReadonlyArray<JobRollPlan> = AsyncResult.isSuccess(rollResult)
    ? (rollResult.value?.plans ?? [])
    : [];
  const canSeeFacts = useAccess().canCall("jobCheckFacts");
  const factsResult = useAtomValue(queryIf(canSeeFacts, () => jobCheckFactsQuery(job.woNo)));
  const checkFacts = AsyncResult.isSuccess(factsResult) ? factsResult.value : null;
  const [rollFeet, setRollFeet] = useState<Readonly<Record<number, string>>>({});
  const rollFeetRef = useRef({ rollPlans, rollFeet });
  rollFeetRef.current = { rollPlans, rollFeet };
  const firstBookable = bookable[0];
  const initial =
    operationId !== null && bookable.some((op) => op.id === operationId)
      ? operationId
      : firstBookable?.id;

  const defaultValues: BookValues = {
    operationId: initial !== undefined ? String(initial) : "",
    operatorCode: "",
    crewSize: undefined,
    downtimeReasonCode: NONE,
    wasteReasonCode: NONE,
    completeOperation: undefined,
    materialIssueComplete: false,
    goodQty: undefined,
    scrapQty: undefined,
    setupHours: undefined,
    runHours: undefined,
    downHours: undefined,
    madeOn: todayIso(),
    notes: "",
  };

  const sure = useSure();
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(BookFormSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const op = bookable.find((o) => String(o.id) === value.operationId);
      const crew = op?.handWork ?? false;
      if (crew && value.crewSize === undefined) {
        setServerError("Enter how many people are on the crew.");
        return;
      }
      const wrongDay = madeOnProblem(value.madeOn);
      if (wrongDay !== null) {
        setServerError(wrongDay);
        return;
      }
      const good = value.goodQty ?? 0;
      const { stock, show: withStock } = stockRef.current;
      if (withStock && stock.qty > 0 && stock.problem !== null) {
        setServerError(stock.problem);
        return;
      }
      const rollUsed: Array<{ planId: number; linFt: number }> = [];
      for (const plan of rollFeetRef.current.rollPlans) {
        const typed = rollFeetRef.current.rollFeet[plan.id];
        if (typed === undefined) continue;
        const ft = Number(typed.replace(/,/g, "").trim());
        if (!(Number.isFinite(ft) && ft >= 0)) {
          setServerError(`Enter the linear feet used off roll #${plan.palletId}, or 0`);
          return;
        }
        rollUsed.push({ planId: plan.id, linFt: Math.round(ft * 10) / 10 });
      }
      const booking = {
        operationId: Number(value.operationId),
        goodQty: good,
        ...(rollUsed.length > 0 ? { rollUsed } : {}),
        operatorCode: value.operatorCode,
        idempotencyKey,
        ...madeOnPayload(value.madeOn),
        ...(value.materialIssueComplete ? { materialIssueComplete: true } : {}),
        ...(op ? completePayload(value.completeOperation, good, { ...op, last: isLast(op) }) : {}),
        ...(crew && value.crewSize !== undefined ? { crewSize: value.crewSize } : {}),
        ...(!crew && value.downHours && value.downtimeReasonCode !== NONE
          ? { downtimeReasonCode: value.downtimeReasonCode }
          : {}),
        ...(value.scrapQty && value.wasteReasonCode !== NONE
          ? { wasteReasonCode: value.wasteReasonCode }
          : {}),
        ...(value.scrapQty ? { scrapQty: value.scrapQty } : {}),
        ...(!crew && value.setupHours ? { setupHours: value.setupHours } : {}),
        ...(!crew && value.runHours ? { runHours: value.runHours } : {}),
        ...(!crew && value.downHours ? { downHours: value.downHours } : {}),
        ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
      };
      const hours = crew ? [] : [value.setupHours, value.runHours, value.downHours];
      const typed = { woNo: job.woNo, raisedOn: job.raisedOn, hours };
      if (!sure.ask(bookingDoubt(value.madeOn, [typed]))) return;
      // The steps run together with it go first, in their order: each loads the next.
      const also = runTogetherWith(op, bookable).filter((o) => together.has(o.id));
      const [firstAlso, ...restAlso] = also.map((o) => ({
        operationId: o.id,
        goodQty: good,
        operatorCode: value.operatorCode,
        idempotencyKey: `${idempotencyKey}:${o.id}`,
        ...madeOnPayload(value.madeOn),
        ...completePayload(value.completeOperation, good, { ...o, last: false }),
        ...(crew && value.crewSize !== undefined ? { crewSize: value.crewSize } : {}),
      }));
      if (firstAlso !== undefined) {
        if (good <= 0) {
          setServerError("Enter the good quantity: it is booked on every step ticked.");
          return;
        }
        const earlier = await bookTogether({
          payload: { bookings: [firstAlso, ...restAlso] },
          reactivityKeys: [productionKey],
        });
        if (Exit.isFailure(earlier)) {
          setServerError(describeFailure(earlier));
          return;
        }
        const refused = earlier.value.find((result) => result.error !== null);
        if (refused) {
          const step = also[refused.index];
          setServerError(
            `Step ${step?.seq} (${step?.machineCode}) wasn't booked: ${refused.error}. ${op?.machineCode ?? "This step"} wasn't booked either. Untick it, or put it right and press Book again: what did book isn't booked twice.`,
          );
          return;
        }
      }
      const alsoText =
        also.length === 0 ? "" : ` · also ${also.map((o) => o.machineCode).join(", ")}`;
      if (withStock && stock.qty > 0) {
        // The last step and its goods into stock, in one transaction: both or neither.
        const both = await bookWithStock({
          payload: {
            booking,
            stock: { ...stock.payload(), idempotencyKey: stockIdempotencyKey },
          },
          reactivityKeys: [productionKey, stockKey, rollStockKey],
        });
        if (Exit.isFailure(both)) {
          setServerError(describeFailure(both));
          return;
        }
        onDone(false);
        stockBooked(stock, both.value.receipt.palletIds, {
          title: `Booked ${formatInteger(good)} good on ${op?.machineCode ?? "the operation"} and ${formatInteger(stock.qty)} to stock${madeOnText(value.madeOn)}`,
          description: `Job ${job.woNo}${alsoText} · ${palletCount(stock.split.quantities.length)}`,
        });
        return;
      }
      const exit = await book({
        payload: booking,
        reactivityKeys:
          rollFeetRef.current.rollPlans.length > 0
            ? [productionKey, stockKey, rollStockKey]
            : [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Booked ${formatInteger(good)} good on ${op?.machineCode ?? "the operation"}${madeOnText(value.madeOn)}`,
          { description: `Job ${job.woNo}${alsoText}` },
        );
        const finishedLast =
          op !== undefined &&
          isLast(op) &&
          op.bookedQty + good > 0 &&
          isComplete(value.completeOperation, good);
        // Booked with nothing to stock on purpose: Book to stock waits for it on the job.
        onDone(finishedLast && !withStock);
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  // The book-to-stock half: the last operation booked complete on a job whose goods go to
  // stock books them in the same Book, as the old system's Booking screen does on Update.
  const values = useStore(form.store, (s) => s.values);
  const chosenOp = bookable.find((o) => String(o.id) === values.operationId);
  const goodNow = values.goodQty ?? 0;
  const showStock =
    toStock &&
    job.sample === null &&
    chosenOp !== undefined &&
    isLast(chosenOp) &&
    chosenOp.bookedQty + goodNow > 0 &&
    isComplete(values.completeOperation, goodNow);
  const stock = useStockBooking(
    job,
    showStock
      ? { madeNow: goodNow, scrapNow: values.scrapQty ?? 0, finishesLastStep: true }
      : undefined,
    toStock,
  );
  // Read when Book is pressed, so the submit sees the stock half as it is now.
  const stockRef = useRef({ stock, show: showStock });
  stockRef.current = { stock, show: showStock };
  const boardToIssue = job.needsBoard && job.boardIssueCompletedAt === null;

  const handWorkOf = (id: string) => bookable.find((o) => String(o.id) === id)?.handWork ?? false;

  const options = bookable.map((op) => ({
    value: String(op.id),
    label: `${op.seq} · ${op.machineCode}${op.operationCode && op.operationCode !== op.machineCode ? ` (${op.operationCode})` : ""} — ${formatInteger(op.bookedQty)} of ${formatInteger(op.plannedQty)}`,
  }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Book production</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>

      {bookable.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Every operation on this job is complete, so there is nothing to book.
        </p>
      ) : (
        <div className="grid gap-4">
          <form.AppField name="operationId">
            {(f) => (
              <f.SelectField
                label="Operation"
                placeholder="Choose an operation"
                options={options}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.operationId}>
            {(id) => {
              const op = bookable.find((o) => String(o.id) === id);
              if (!op) return null;
              return (
                <div className="bg-muted/60 text-muted-foreground -mt-1 flex flex-wrap gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-xs">
                  <span>
                    <span className="text-foreground font-medium tabular">
                      {formatInteger(op.remainingQty)}
                    </span>{" "}
                    still to run
                  </span>
                  <span>
                    <span className="text-foreground font-medium tabular">
                      {formatInteger(op.scrappedQty)}
                    </span>{" "}
                    scrapped so far
                  </span>
                  <span>
                    <span className="text-foreground font-medium tabular">
                      {formatInteger(op.loadedQty)}
                    </span>{" "}
                    loaded
                  </span>
                </div>
              );
            }}
          </form.Subscribe>
          <form.Subscribe selector={(s) => s.values.operationId}>
            {(id) => {
              // The old system refuses this booking (PCKt003); RL One warns and books it.
              const op = bookable.find((o) => String(o.id) === id);
              const warning = op
                ? bookingWarning(job.jobSheetPrintedAt !== null, op.loadedQty)
                : null;
              return (
                warning && (
                  <p
                    role="status"
                    data-testid="booking-warning"
                    className="bg-warning-soft text-warning-ink -mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium"
                  >
                    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{bookingWarningText(warning)} Pressing Book still books it.</span>
                  </p>
                )
              );
            }}
          </form.Subscribe>
          {canBookTogether && runTogetherWith(chosenOp, bookable).length > 0 && (
            <fieldset className="grid gap-2 rounded-lg border px-3 py-2.5">
              <legend className="px-1 text-sm font-medium">Run together with it</legend>
              {runTogetherWith(chosenOp, bookable).map((o) => (
                <label
                  key={o.id}
                  htmlFor={`together-${o.id}`}
                  className="flex items-center gap-2 text-sm"
                >
                  <Checkbox
                    id={`together-${o.id}`}
                    checked={together.has(o.id)}
                    onCheckedChange={(on) =>
                      setTogether((was) => {
                        const next = new Set(was);
                        if (on === true) next.add(o.id);
                        else next.delete(o.id);
                        return next;
                      })
                    }
                  />
                  {o.seq} · {o.machineCode}
                  {o.operationCode && o.operationCode !== o.machineCode
                    ? ` (${o.operationCode})`
                    : ""}
                </label>
              ))}
              <p className="text-muted-foreground text-xs">
                Each step ticked gets the same operator and good quantity. Scrap and hours go on the
                step chosen above.
              </p>
            </fieldset>
          )}
          <form.Subscribe selector={(s) => handWorkOf(s.values.operationId)}>
            {(crew) => (
              <div className={crew ? "grid grid-cols-[1fr_8rem] gap-4" : undefined}>
                <form.AppField name="operatorCode">
                  {(f) => (
                    <f.SelectField
                      label={crew ? "Crew lead" : "Operator"}
                      placeholder={crew ? "Who led the crew" : "Who ran it"}
                      options={codeOptions(operators)}
                    />
                  )}
                </form.AppField>
                {crew && (
                  <form.AppField name="crewSize">
                    {(f) => <f.NumberField label="Crew size" min={1} step="1" placeholder="0" />}
                  </form.AppField>
                )}
              </div>
            )}
          </form.Subscribe>
          <div className="grid grid-cols-2 gap-4">
            <form.AppField name="goodQty">
              {(f) => <f.NumberField label="Good" min={0} step="1" placeholder="0" autoFocus />}
            </form.AppField>
            <form.AppField name="scrapQty">
              {(f) => <f.NumberField label="Scrap" min={0} step="1" placeholder="0" />}
            </form.AppField>
          </div>
          <form.Subscribe selector={(s) => (s.values.scrapQty ?? 0) > 0}>
            {(scrapped) =>
              scrapped && (
                <form.AppField name="wasteReasonCode">
                  {(f) => (
                    <f.SelectField
                      label="Waste reason"
                      options={[
                        { value: NONE, label: "No reason given" },
                        ...codeOptions(wasteReasons),
                      ]}
                    />
                  )}
                </form.AppField>
              )
            }
          </form.Subscribe>
          <form.Subscribe
            selector={(s) => [s.values.operationId, s.values.crewSize, s.values.goodQty] as const}
          >
            {([id, crewSize, goodQty]) => {
              const op = bookable.find((o) => String(o.id) === id);
              if (op?.handWork) {
                return <CrewStandard op={op} crewSize={crewSize} goodQty={goodQty} />;
              }
              return (
                <div className="grid grid-cols-3 gap-4">
                  <form.AppField name="setupHours">
                    {(f) => (
                      <f.NumberField label="Setup hours" min={0} step="0.25" placeholder="0" />
                    )}
                  </form.AppField>
                  <form.AppField name="runHours">
                    {(f) => <f.NumberField label="Run hours" min={0} step="0.25" placeholder="0" />}
                  </form.AppField>
                  <form.AppField name="downHours">
                    {(f) => (
                      <f.NumberField label="Down hours" min={0} step="0.25" placeholder="0" />
                    )}
                  </form.AppField>
                </div>
              );
            }}
          </form.Subscribe>
          <form.Subscribe
            selector={(s) => (s.values.downHours ?? 0) > 0 && !handWorkOf(s.values.operationId)}
          >
            {(down) =>
              down && (
                <form.AppField name="downtimeReasonCode">
                  {(f) => (
                    <f.SelectField
                      label="Downtime reason"
                      options={[
                        { value: NONE, label: "No reason given" },
                        ...codeOptions(downtimeReasons),
                      ]}
                    />
                  )}
                </form.AppField>
              )
            }
          </form.Subscribe>
          <form.Subscribe
            selector={(s) =>
              [
                s.values.operationId,
                s.values.goodQty,
                s.values.completeOperation,
                s.values.scrapQty,
              ] as const
            }
          >
            {([id, goodQty, chosen, scrapQty]) => {
              const op = bookable.find((o) => String(o.id) === id);
              // Ticked when the form opens; a good quantity has to be entered before it books.
              const unset = goodQty === undefined || isComplete(undefined, goodQty);
              const short =
                op && goodQty !== undefined && (chosen ?? unset) ? shortOfPlan(op, goodQty) : null;
              const doubt = op
                ? countDoubt({
                    woNo: job.woNo,
                    plannedQty: op.plannedQty,
                    bookedQty: op.bookedQty,
                    goodQty: goodQty ?? 0,
                    scrapQty: scrapQty ?? 0,
                  })
                : null;
              const over = op
                ? countOver({
                    step: op,
                    // Of the earlier steps, the one whose count reached this step: a box in two
                    // pieces has steps of the other piece too.
                    route: job.operations.filter(
                      (o) => o.seq >= op.seq || o.bookedQty === op.loadedQty,
                    ),
                    facts: checkFacts,
                    goodQty: goodQty ?? 0,
                    scrapQty: scrapQty ?? 0,
                  })
                : null;
              return (
                <div className="grid gap-2">
                  <form.AppField name="completeOperation">
                    {(f) => (
                      <f.CheckboxField
                        label="Operation complete"
                        unset={unset}
                        description={
                          op && isLast(op)
                            ? "This is the last operation: completing it completes the job. Untick it for a partial run."
                            : "Untick it for a partial run."
                        }
                      />
                    )}
                  </form.AppField>
                  {short && (
                    <p role="status" className="text-warning-ink text-sm">
                      {short}
                    </p>
                  )}
                  {doubt && (
                    <p role="status" className="text-warning-ink text-sm">
                      {doubt} Check it before you book.
                    </p>
                  )}
                  {over && (
                    <p role="status" className="text-warning-ink text-sm">
                      {over} Check it before you book.
                    </p>
                  )}
                </div>
              );
            }}
          </form.Subscribe>
          {rollPlans.length > 0 && (
            <section
              aria-label="Roll used"
              className="grid gap-3 rounded-lg border px-3 py-3"
              data-testid="booking-roll"
            >
              <div>
                <h3 className="text-sm font-medium">Roll used</h3>
                <p className="text-muted-foreground text-xs">
                  Book takes these feet off the roll planned for the job. Change them to what was
                  actually used; 0 leaves the roll unused.
                </p>
              </div>
              {rollPlans.map((plan) => (
                <div key={plan.id} className="grid grid-cols-[1fr_9rem] items-center gap-3">
                  <label htmlFor={`roll-used-${plan.id}`} className="text-sm">
                    {formatRollWidth(plan.widthIn)} roll #{plan.palletId}
                    <span className="text-muted-foreground block text-xs">
                      Planned {formatLinFt(plan.linFt)}
                    </span>
                  </label>
                  <Input
                    id={`roll-used-${plan.id}`}
                    aria-label={`Linear feet used off roll #${plan.palletId}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={rollFeet[plan.id] ?? String(plan.linFt)}
                    onChange={(e) => setRollFeet((was) => ({ ...was, [plan.id]: e.target.value }))}
                  />
                </div>
              ))}
            </section>
          )}
          {boardToIssue && (
            <form.AppField name="materialIssueComplete">
              {(f) => (
                <f.CheckboxField
                  label="Material issue complete"
                  description="All the board for this job has been used: no more is to be issued, so none shows as still to issue."
                />
              )}
            </form.AppField>
          )}
          {showStock && (
            <section
              aria-label="Into stock"
              className="grid gap-4 rounded-lg border px-3 py-3"
              data-testid="booking-stock"
            >
              <div>
                <h3 className="text-sm font-medium">Into stock</h3>
                <p className="text-muted-foreground text-xs">
                  Book also puts the finished goods into stock on these pallets. Make the quantity 0
                  to book them later with Book to stock.
                </p>
              </div>
              <StockBookingFields stock={stock} quantityLabel="Quantity to stock" />
            </section>
          )}
          <form.AppField name="madeOn">
            {(f) => (
              <f.TextField
                label="Made on"
                type="date"
                max={todayIso()}
                className="w-44"
                description="Reports count the work on this day."
              />
            )}
          </form.AppField>
          <form.AppField name="notes">
            {(f) => <f.TextareaField label="Notes" rows={2} placeholder="Optional" />}
          </form.AppField>
        </div>
      )}

      <Refusal message={serverError} />
      {sure.notice}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onDone()}>
          Cancel
        </Button>
        {bookable.length > 0 && (
          <form.AppForm>
            <form.SubmitButton>Book</form.SubmitButton>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}

/** What a crew booking is costed at: nobody times the crew (go-live questionnaire P10). */
function CrewStandard({
  op,
  crewSize,
  goodQty,
}: {
  readonly op: JobOperation;
  readonly crewSize: number | undefined;
  readonly goodQty: number | undefined;
}) {
  const hours = crewHours(op, crewSize ?? 0, goodQty ?? 0);
  return (
    <p className="text-muted-foreground text-xs" data-testid="crew-standard">
      {hours === null ? (
        <span className="text-warning-ink">
          {op.machineCode} has no run speed on this step, so its labour is costed at nothing. Set
          one in Setup, Machines.
        </span>
      ) : (
        <>
          No hours to enter: at {formatInteger(op.runSpeed)} an hour this is costed at{" "}
          <span className="text-foreground font-medium tabular">
            {formatNumber(Math.round(hours * 100) / 100)} labour hours
          </span>
          .
        </>
      )}
    </p>
  );
}
