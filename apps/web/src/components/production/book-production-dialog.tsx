import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { JobOperation, ReferenceCode, WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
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
import { formatInteger } from "@/lib/format";
import {
  bookProductionAtom,
  downtimeReasonsAtom,
  operatorsAtom,
  productionKey,
  wasteReasonsAtom,
} from "@/rpc/production";
import { describeFailure } from "./status";

/** Machine operations that are still open can take bookings. */
export const isBookable = (op: JobOperation) => op.completedAt === null;

const nonNegative = (message: string) =>
  Schema.Number.annotate({ message }).check(Schema.isGreaterThanOrEqualTo(0, { message }));
const optionalHours = Schema.UndefinedOr(nonNegative("Hours can't be negative"));

/** The select's value for "no reason" (a select item cannot have an empty value). */
const NONE = "none";

const codeOptions = (codes: ReadonlyArray<ReferenceCode>) =>
  codes.map((c) => ({ value: c.code, label: c.description || c.code }));

const BookFormSchema = Schema.Struct({
  operationId: Schema.String.check(Schema.isMinLength(1, { message: "Choose the operation" })),
  operatorCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose the operator" })),
  downtimeReasonCode: Schema.String,
  wasteReasonCode: Schema.String,
  completeOperation: Schema.Boolean,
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
  downtimeReasonCode: string;
  wasteReasonCode: string;
  completeOperation: boolean;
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
}: {
  readonly job: WorksOrder;
  /** Preselect this operation. */
  readonly operationId: number | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {open && (
          <BookProductionForm
            job={job}
            operationId={operationId}
            onDone={() => onOpenChange(false)}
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
  readonly onDone: () => void;
}) {
  const book = useAtomSet(bookProductionAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout books once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const bookable = useMemo(() => job.operations.filter(isBookable), [job.operations]);
  const lastSeq = Math.max(...job.operations.map((o) => o.seq));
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
    downtimeReasonCode: NONE,
    wasteReasonCode: NONE,
    completeOperation: false,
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
      const exit = await book({
        payload: {
          operationId: Number(value.operationId),
          goodQty: value.goodQty ?? 0,
          operatorCode: value.operatorCode,
          idempotencyKey,
          ...(value.completeOperation ? { completeOperation: true } : {}),
          ...(value.downHours && value.downtimeReasonCode !== NONE
            ? { downtimeReasonCode: value.downtimeReasonCode }
            : {}),
          ...(value.scrapQty && value.wasteReasonCode !== NONE
            ? { wasteReasonCode: value.wasteReasonCode }
            : {}),
          ...(value.scrapQty ? { scrapQty: value.scrapQty } : {}),
          ...(value.setupHours ? { setupHours: value.setupHours } : {}),
          ...(value.runHours ? { runHours: value.runHours } : {}),
          ...(value.downHours ? { downHours: value.downHours } : {}),
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Booked ${formatInteger(value.goodQty ?? 0)} good on ${op?.machineCode ?? "the operation"}`,
          { description: `Job ${job.woNo}` },
        );
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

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
                </div>
              );
            }}
          </form.Subscribe>
          <form.AppField name="operatorCode">
            {(f) => (
              <f.SelectField
                label="Operator"
                placeholder="Who ran it"
                options={codeOptions(operators)}
              />
            )}
          </form.AppField>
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
          <div className="grid grid-cols-3 gap-4">
            <form.AppField name="setupHours">
              {(f) => <f.NumberField label="Setup hours" min={0} step="0.25" placeholder="0" />}
            </form.AppField>
            <form.AppField name="runHours">
              {(f) => <f.NumberField label="Run hours" min={0} step="0.25" placeholder="0" />}
            </form.AppField>
            <form.AppField name="downHours">
              {(f) => <f.NumberField label="Down hours" min={0} step="0.25" placeholder="0" />}
            </form.AppField>
          </div>
          <form.Subscribe selector={(s) => (s.values.downHours ?? 0) > 0}>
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
          <form.Subscribe selector={(s) => s.values.operationId}>
            {(id) => {
              const last = bookable.find((o) => String(o.id) === id)?.seq === lastSeq;
              return (
                <form.AppField name="completeOperation">
                  {(f) => (
                    <f.CheckboxField
                      label="Operation complete"
                      description={
                        last
                          ? "This is the last operation: completing it completes the job. It also completes once its good quantity reaches the planned quantity."
                          : "Tick when the machine has finished its run."
                      }
                    />
                  )}
                </form.AppField>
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
        <Button type="button" variant="outline" onClick={onDone}>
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
