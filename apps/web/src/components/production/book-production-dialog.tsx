import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { JobOperation, JobRollPlan, WorksOrder } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { TriangleAlertIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DialogHead } from "@/components/dialog-parts";
import { countDoubt, countOver } from "@/components/floor/count-check";
import { useAppForm } from "@/components/form";
import {
  ChoiceBox,
  FormFrame,
  NumberBox,
  TextareaBox,
  TextBox,
  TickBox,
} from "@/components/setup/form-parts";
import { formatLinFt, formatRollWidth } from "@/components/stock/roll-figures";
import { useSure } from "@/components/sure";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { formatInteger, formatNumber, todayIso } from "@/lib/format";
import { given } from "@/lib/given";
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
import { FormDialog, JobCounts, type JobDialogProps, JobLine } from "./job-dialog";
import { isBookable } from "./job-rules";
import { bookingDoubt, madeOnPayload, madeOnProblem, madeOnText } from "./made-on";
import { completePayload, isComplete, runTogetherWith, shortOfPlan } from "./operation-complete";
import { codeOptions, NONE, reasonOptions } from "./reason-options";
import { describeFailure } from "./status";

/** The labour hours a crew's work is costed at; null when the operation has no run speed. */
export const crewHours = (op: JobOperation, crewSize: number, goodQty: number) =>
  op.runSpeed > 0 ? (crewSize * goodQty) / op.runSpeed : null;

const nonNegative = (message: string) =>
  Schema.Number.annotate({ message }).check(Schema.isGreaterThanOrEqualTo(0, { message }));
const optionalHours = Schema.UndefinedOr(nonNegative("Enter hours like 1.5, not below 0"));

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

type BookValues = Omit<typeof BookFormSchema.Type, "goodQty"> & {
  readonly goodQty: number | undefined;
};

export const BookProductionDialog = ({
  job,
  operationId,
  onLastStepFinished,
  ...dialog
}: JobDialogProps & {
  /** Preselect this operation. */
  readonly operationId: number | null;
  /**
   * Given, the job's goods go to stock: booking its last operation complete books them to stock
   * in the same Book (the old system's Booking screen). Called after a booking that finishes
   * the last operation without them, which is then time to book them.
   */
  readonly onLastStepFinished?: (() => void) | undefined;
}) => (
  <FormDialog {...dialog} className="sm:max-w-[600px]">
    {(close) => (
      <BookProductionForm
        job={job}
        operationId={operationId}
        toStock={onLastStepFinished !== undefined}
        onDone={(finishedLast) => {
          close();
          if (finishedLast) onLastStepFinished?.();
        }}
      />
    )}
  </FormDialog>
);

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
  const { canCall } = useAccess();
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
  const rollResult = useAtomValue(queryIf(canCall("jobRolls"), () => jobRollsAtom(job.woNo)));
  const rollPlans: ReadonlyArray<JobRollPlan> = AsyncResult.isSuccess(rollResult)
    ? (rollResult.value?.plans ?? [])
    : [];
  const factsResult = useAtomValue(
    queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(job.woNo)),
  );
  const checkFacts = AsyncResult.isSuccess(factsResult) ? factsResult.value : null;
  const [rollFeet, setRollFeet] = useState<Readonly<Record<number, string>>>({});
  const rollFeetRef = useRef({ rollPlans, rollFeet });
  rollFeetRef.current = { rollPlans, rollFeet };
  const opOf = (id: string) => bookable.find((o) => String(o.id) === id);
  const initial = bookable.find((op) => op.id === operationId) ?? bookable[0];

  const defaultValues: BookValues = {
    operationId: initial ? String(initial.id) : "",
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
      const op = opOf(value.operationId);
      const crew = op?.handWork ?? false;
      if (crew && value.crewSize === undefined)
        return setServerError("Enter how many people are on the crew.");
      const wrongDay = madeOnProblem(value.madeOn);
      if (wrongDay !== null) return setServerError(wrongDay);
      const good = value.goodQty ?? 0;
      const { stock, show: withStock } = stockRef.current;
      if (withStock && stock.qty > 0 && stock.problem !== null)
        return setServerError(stock.problem);
      const rollUsed: Array<{ planId: number; linFt: number }> = [];
      for (const plan of rollFeetRef.current.rollPlans) {
        const typed = rollFeetRef.current.rollFeet[plan.id];
        if (typed === undefined) continue;
        const ft = Number(typed.replace(/,/g, "").trim());
        if (!(Number.isFinite(ft) && ft >= 0))
          return setServerError(`Enter the linear feet used off roll #${plan.palletId}, or 0`);
        rollUsed.push({ planId: plan.id, linFt: Math.round(ft * 10) / 10 });
      }
      const crewSize = crew ? value.crewSize : undefined;
      const booking = {
        operationId: Number(value.operationId),
        goodQty: good,
        operatorCode: value.operatorCode,
        idempotencyKey,
        ...madeOnPayload(value.madeOn),
        ...(op ? completePayload(value.completeOperation, good, { ...op, last: isLast(op) }) : {}),
        ...given({
          rollUsed: rollUsed.length > 0 ? rollUsed : undefined,
          materialIssueComplete: value.materialIssueComplete || undefined,
          crewSize,
          scrapQty: value.scrapQty || undefined,
          wasteReasonCode:
            value.scrapQty && value.wasteReasonCode !== NONE ? value.wasteReasonCode : undefined,
          notes: value.notes.trim() || undefined,
        }),
        // Nobody times a crew.
        ...(crew
          ? {}
          : given({
              setupHours: value.setupHours || undefined,
              runHours: value.runHours || undefined,
              downHours: value.downHours || undefined,
              downtimeReasonCode:
                value.downHours && value.downtimeReasonCode !== NONE
                  ? value.downtimeReasonCode
                  : undefined,
            })),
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
        ...(crewSize === undefined ? {} : { crewSize }),
      }));
      if (firstAlso !== undefined) {
        if (good <= 0)
          return setServerError("Enter the good quantity: it is booked on every step ticked.");
        const earlier = await bookTogether({
          payload: { bookings: [firstAlso, ...restAlso] },
          reactivityKeys: [productionKey],
        });
        if (Exit.isFailure(earlier)) return setServerError(describeFailure(earlier));
        const refused = earlier.value.find((result) => result.error !== null);
        if (refused) {
          const step = also[refused.index];
          return setServerError(
            `Step ${step?.seq} (${step?.machineCode}) wasn't booked: ${refused.error}. ${op?.machineCode ?? "This step"} wasn't booked either. Untick it, or put it right and press Book again: what did book isn't booked twice.`,
          );
        }
      }
      const alsoText =
        also.length === 0 ? "" : ` · also ${also.map((o) => o.machineCode).join(", ")}`;
      const booked = `Booked ${formatInteger(good)} good on ${op?.machineCode ?? "the operation"}`;
      if (withStock && stock.qty > 0) {
        // The last step and its goods into stock, in one transaction: both or neither.
        const both = await bookWithStock({
          payload: {
            booking,
            stock: { ...stock.payload(), idempotencyKey: stockIdempotencyKey },
          },
          reactivityKeys: [productionKey, stockKey, rollStockKey],
        });
        if (Exit.isFailure(both)) return setServerError(describeFailure(both));
        onDone(false);
        stockBooked(stock, both.value.receipt.palletIds, {
          title: `${booked} and ${formatInteger(stock.qty)} to stock${madeOnText(value.madeOn)}`,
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
      if (Exit.isFailure(exit)) return setServerError(describeFailure(exit));
      toast.success(`${booked}${madeOnText(value.madeOn)}`, {
        description: `Job ${job.woNo}${alsoText}`,
      });
      const finishedLast =
        op !== undefined &&
        isLast(op) &&
        op.bookedQty + good > 0 &&
        isComplete(value.completeOperation, good);
      // Booked with nothing to stock on purpose: Book to stock waits for it on the job.
      onDone(finishedLast && !withStock);
    },
  });

  // The book-to-stock half: the last operation booked complete on a job whose goods go to
  // stock books them in the same Book, as the old system's Booking screen does on Update.
  const values = useStore(form.store, (s) => s.values);
  const op = opOf(values.operationId);
  const crew = op?.handWork ?? false;
  const goodNow = values.goodQty ?? 0;
  const showStock =
    toStock &&
    job.sample === null &&
    op !== undefined &&
    isLast(op) &&
    op.bookedQty + goodNow > 0 &&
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

  const earlier = canCall("bookProductionBatch") ? runTogetherWith(op, bookable) : [];
  const stepName = (o: JobOperation) =>
    `${o.seq} · ${o.machineCode}${o.operationCode && o.operationCode !== o.machineCode ? ` (${o.operationCode})` : ""}`;
  // The old system refuses this booking (PCKt003); RL One warns and books it.
  const warning = op ? bookingWarning(job.jobSheetPrintedAt !== null, op.loadedQty) : null;
  // Ticked when the form opens; a good quantity has to be entered before it books.
  const unset = values.goodQty === undefined || isComplete(undefined, goodNow);
  const short =
    op && values.goodQty !== undefined && (values.completeOperation ?? unset)
      ? shortOfPlan(op, goodNow)
      : null;
  const counted = { goodQty: goodNow, scrapQty: values.scrapQty ?? 0 };
  const doubts = op
    ? [
        countDoubt({
          woNo: job.woNo,
          plannedQty: op.plannedQty,
          bookedQty: op.bookedQty,
          ...counted,
        }),
        countOver({
          step: op,
          // Of the earlier steps, the one whose count reached this step: a box in two
          // pieces has steps of the other piece too.
          route: job.operations.filter((o) => o.seq >= op.seq || o.bookedQty === op.loadedQty),
          facts: checkFacts,
          ...counted,
        }),
      ]
    : [];
  const hours = (name: "setupHours" | "runHours" | "downHours", label: string) => (
    <NumberBox of={form} name={name} label={label} min={0} step="0.25" placeholder="0" />
  );

  const options = bookable.map((op) => ({
    value: String(op.id),
    label: `${stepName(op)} — ${formatInteger(op.bookedQty)} of ${formatInteger(op.plannedQty)}`,
  }));

  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title="Book production">
          <JobLine job={job} />
        </DialogHead>
      }
      error={serverError}
      notice={sure.notice}
      onCancel={() => onDone()}
      save={bookable.length > 0 ? "Book" : undefined}
    >
      {bookable.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Every operation on this job is complete, so there is nothing to book.
        </p>
      ) : (
        <div className="grid gap-4">
          <ChoiceBox
            of={form}
            name="operationId"
            label="Operation"
            placeholder="Choose an operation"
            options={options}
          />
          {op && (
            <JobCounts
              className="-mt-1"
              counts={[
                [op.remainingQty, "still to run"],
                [op.scrappedQty, "scrapped so far"],
                [op.loadedQty, "loaded"],
              ]}
            />
          )}
          {warning && (
            <p
              role="status"
              data-testid="booking-warning"
              className="bg-warning-soft text-warning-ink -mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium"
            >
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{bookingWarningText(warning)} Pressing Book still books it.</span>
            </p>
          )}
          {earlier.length > 0 && (
            <fieldset className="grid gap-2 rounded-lg border px-3 py-2.5">
              <legend className="px-1 text-sm font-medium">Run together with it</legend>
              {earlier.map((o) => (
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
                  {stepName(o)}
                </label>
              ))}
              <p className="text-muted-foreground text-xs">
                Each step ticked gets the same operator and good quantity. Scrap and hours go on the
                step chosen above.
              </p>
            </fieldset>
          )}
          <div className={crew ? "grid grid-cols-[1fr_8rem] gap-4" : undefined}>
            <ChoiceBox
              of={form}
              name="operatorCode"
              label={crew ? "Crew lead" : "Operator"}
              placeholder={crew ? "Who led the crew" : "Who ran it"}
              options={codeOptions(operators)}
            />
            {crew && (
              <NumberBox
                of={form}
                name="crewSize"
                label="Crew size"
                min={1}
                step="1"
                placeholder="0"
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <NumberBox
              of={form}
              name="goodQty"
              label="Good"
              min={0}
              step="1"
              placeholder="0"
              autoFocus
            />
            <NumberBox of={form} name="scrapQty" label="Scrap" min={0} step="1" placeholder="0" />
          </div>
          {counted.scrapQty > 0 && (
            <ChoiceBox
              of={form}
              name="wasteReasonCode"
              label="Waste reason"
              options={reasonOptions(wasteReasons)}
            />
          )}
          {op?.handWork ? (
            <CrewStandard op={op} crewSize={values.crewSize} goodQty={values.goodQty} />
          ) : (
            <div className="grid grid-cols-3 gap-4">
              {hours("setupHours", "Setup hours")}
              {hours("runHours", "Run hours")}
              {hours("downHours", "Down hours")}
            </div>
          )}
          {(values.downHours ?? 0) > 0 && !crew && (
            <ChoiceBox
              of={form}
              name="downtimeReasonCode"
              label="Downtime reason"
              options={reasonOptions(downtimeReasons)}
            />
          )}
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
            {doubts.map(
              (doubt, i) =>
                doubt && (
                  // One place for each of the two questions.
                  <p key={i} role="status" className="text-warning-ink text-sm">
                    {doubt} Check it before you book.
                  </p>
                ),
            )}
          </div>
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
            <TickBox
              of={form}
              name="materialIssueComplete"
              label="Material issue complete"
              description="All the board for this job has been used: no more is to be issued, so none shows as still to issue."
            />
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
          <TextBox
            of={form}
            name="madeOn"
            label="Made on"
            type="date"
            max={todayIso()}
            className="w-44"
            description="Reports count the work on this day."
          />
          <TextareaBox of={form} name="notes" label="Notes" rows={2} placeholder="Optional" />
        </div>
      )}
    </FormFrame>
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
