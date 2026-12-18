import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { JobOperation, ReferenceCode, WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatInteger, formatNumber } from "@/lib/format";
import {
  bookProductionAtom,
  downtimeReasonsAtom,
  operatorsAtom,
  productionKey,
  wasteReasonsAtom,
} from "@/rpc/production";
import { bookingWarning, bookingWarningText } from "./booking-warning";
import { completePayload, isComplete, shortOfPlan } from "./operation-complete";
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
const optionalHours = Schema.UndefinedOr(nonNegative("Hours can't be negative"));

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
  goodQty: nonNegative("Enter the good quantity (0 for time only)"),
  scrapQty: Schema.UndefinedOr(nonNegative("Scrap can't be negative")),
  setupHours: optionalHours,
  runHours: optionalHours,
  downHours: optionalHours,
  notes: Schema.String,
});

interface BookValues {
  operationId: string;
  operatorCode: string;
  crewSize: number | undefined;
  downtimeReasonCode: string;
  wasteReasonCode: string;
  completeOperation: boolean | undefined;
  goodQty: number | undefined;
  scrapQty: number | undefined;
  setupHours: number | undefined;
  runHours: number | undefined;
  downHours: number | undefined;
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
  /** After a booking that finishes the job's last operation: time to book it to stock. */
  readonly onLastStepFinished?: (() => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {open && (
          <BookProductionForm
            job={job}
            operationId={operationId}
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
  onDone,
}: {
  readonly job: WorksOrder;
  readonly operationId: number | null;
  /** `finishedLast`: the booking finished the job's last operation with goods made. */
  readonly onDone: (finishedLast?: boolean) => void;
}) {
  const book = useAtomSet(bookProductionAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout books once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const bookable = useMemo(() => job.operations.filter(isBookable), [job.operations]);
  const lastSeq = Math.max(...job.operations.map((o) => o.seq));
  const isLast = (op: JobOperation) => op.seq === lastSeq;
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const downtimeReasons = AsyncResult.getOrElse(useAtomValue(downtimeReasonsAtom), () => []);
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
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
    goodQty: undefined,
    scrapQty: undefined,
    setupHours: undefined,
    runHours: undefined,
    downHours: undefined,
    notes: "",
  };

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
      const good = value.goodQty ?? 0;
      const exit = await book({
        payload: {
          operationId: Number(value.operationId),
          goodQty: good,
          operatorCode: value.operatorCode,
          idempotencyKey,
          ...(op
            ? completePayload(value.completeOperation, good, { ...op, last: isLast(op) })
            : {}),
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
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Booked ${formatInteger(good)} good on ${op?.machineCode ?? "the operation"}`,
          { description: `Job ${job.woNo}` },
        );
        const finishedLast =
          op !== undefined &&
          isLast(op) &&
          op.bookedQty + good > 0 &&
          isComplete(value.completeOperation, good);
        onDone(finishedLast);
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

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
              {(f) => <f.NumberField label="Good" min={0} step="any" placeholder="0" autoFocus />}
            </form.AppField>
            <form.AppField name="scrapQty">
              {(f) => <f.NumberField label="Scrap" min={0} step="any" placeholder="0" />}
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
              [s.values.operationId, s.values.goodQty, s.values.completeOperation] as const
            }
          >
            {([id, goodQty, chosen]) => {
              const op = bookable.find((o) => String(o.id) === id);
              // Ticked when the form opens; a good quantity has to be entered before it books.
              const unset = goodQty === undefined || isComplete(undefined, goodQty);
              const short =
                op && goodQty !== undefined && (chosen ?? unset) ? shortOfPlan(op, goodQty) : null;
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
                </div>
              );
            }}
          </form.Subscribe>
          <form.AppField name="notes">
            {(f) => <f.TextareaField label="Notes" rows={2} placeholder="Optional" />}
          </form.AppField>
        </div>
      )}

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
