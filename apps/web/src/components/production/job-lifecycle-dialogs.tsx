import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, MaterialIssue, ProductionBooking, WorksOrder } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { countDoubt, countOver } from "@/components/floor/count-check";
import { useAppForm, useFormDirty } from "@/components/form";
import { issuedQty, issueUnit } from "@/components/production/issue-units";
import { useSharedEdit } from "@/components/shared-edit";
import { useSure } from "@/components/sure";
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
import { formatDate, formatInteger } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { longHours } from "@/lib/surprising";
import { describePartNo } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import {
  correctBookingAtom,
  productionKey,
  reopenWorksOrderAtom,
  reverseMaterialIssueAtom,
  updateWorksOrderAtom,
} from "@/rpc/production";
import { formatDateTime } from "./job-detail-tables";
import { describeFailure } from "./status";

/**
 * Putting a job's mistakes right from its page: reopening a complete job, editing the job,
 * correcting a booking and returning board issued to it.
 */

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

function JobLine({ job }: { readonly job: WorksOrder }) {
  return (
    <>
      Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
    </>
  );
}

/** Rounds away float noise in quantities and hours (both kept to 2 decimals). */
const round2 = (value: number) => Math.round(value * 100) / 100;

/* Reopen ------------------------------------------------------------------------------------- */

/** "Reopen job": a complete job back in progress, to book overs or put a mistake right. */
export function ReopenJobDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const reopen = useAtomSet(reopenWorksOrderAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const lineClosed = job.orderLineStatus === "complete";

  const onConfirm = async () => {
    setBusy(true);
    setServerError(null);
    const exit = await reopen({ payload: { woNo: job.woNo }, reactivityKeys: [productionKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${job.woNo} reopened`);
      onOpenChange(false);
    } else {
      setServerError(describeFailure(exit));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setServerError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Reopen job</DialogTitle>
          <DialogDescription>
            <JobLine job={job} />
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          <p>
            The job goes back in progress. Its last step, and any step completing the job ticked, is
            unticked, so board can be issued and production, overs and stock booked again.
          </p>
          {(job.leftovers.length > 0 || lineClosed) && (
            <p className="text-muted-foreground">
              {job.leftovers.length > 0 && "Leftover stock already cleared stays where it went. "}
              {lineClosed &&
                job.orderNo !== null &&
                `The line on ${orderText({ ...job, orderNo: job.orderNo })} stays closed; anything more made goes to the job's pallets.`}
            </p>
          )}
          {job.completionReason && (
            <p className="text-muted-foreground">
              It was completed because: “{job.completionReason}”
            </p>
          )}
        </div>
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm} disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Reopen job
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* Edit job ----------------------------------------------------------------------------------- */

/** A job for more than this is a slipped digit; customer requests stop here too. */
export const MAX_JOB_QUANTITY = 10_000_000;

/** An imported job may be for part of a piece: that figure stays, a new one is whole. */
const editJobSchema = (job: WorksOrder) =>
  Schema.Struct({
    quantity: Schema.Number.annotate({ message: "Enter the quantity" }).check(
      Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
      Schema.isLessThanOrEqualTo(Math.max(MAX_JOB_QUANTITY, job.quantity), {
        message: `At most ${formatInteger(MAX_JOB_QUANTITY)} on one job`,
      }),
      Schema.makeFilter((n: number) => Number.isInteger(n) || n === job.quantity, {
        message: "Whole numbers only",
      }),
    ),
    dueOn: Schema.String.check(
      Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter a date" }),
    ),
    jobNotes: Schema.String,
    specialRequirements: Schema.String,
  });

interface EditJobValues {
  quantity: number | undefined;
  dueOn: string;
  jobNotes: string;
  specialRequirements: string;
}

const jobValues = (job: WorksOrder): EditJobValues => ({
  quantity: job.quantity,
  dueOn: job.dueOn,
  jobNotes: job.jobNotes,
  specialRequirements: job.specialRequirements,
});

/** "Edit job": its quantity, due date, notes and special requirements. */
export function EditJobDialog({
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
        {open && <EditJobForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function EditJobForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const update = useAtomSet(updateWorksOrderAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const [schema] = useState(() => Schema.toStandardSchemaV1(editJobSchema(job)));
  const form = useAppForm({
    defaultValues: jobValues(job),
    validators: { onChange: schema },
    onSubmit: async () => {
      setServerError(null);
      const { opened, ...changes } = shared.changes((v: EditJobValues) => ({
        quantity: v.quantity ?? job.quantity,
        dueOn: v.dueOn as IsoDate,
        jobNotes: v.jobNotes,
        specialRequirements: v.specialRequirements,
      }));
      if (Object.keys(changes).length === 0) {
        onDone();
        return;
      }
      const payload = { woNo: job.woNo, ...changes, opened };
      const exit = await update({ payload, reactivityKeys: [productionKey] });
      if (Exit.isSuccess(exit)) {
        toast.success(`Job ${job.woNo} saved`);
        onDone();
      } else {
        setServerError(describeFailure(exit));
        shared.refused();
      }
    },
  });
  const values = useStore(form.store, (state) => state.values);
  const shared = useSharedEdit({
    record: job,
    valuesOf: jobValues,
    values,
    onValues: (changed) => {
      for (const [name, value] of Object.entries(changed)) {
        form.setFieldValue(name as keyof EditJobValues, value as never);
      }
    },
    fields: {
      quantity: { name: "Quantity", show: (n) => (n === undefined ? "" : formatInteger(n)) },
      dueOn: { name: "Due", show: formatDate },
      jobNotes: { name: "Job notes", show: (text) => text },
      specialRequirements: { name: "Special requirements", show: (text) => text },
    },
  });

  useDirtyDialog(shared.dirty);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Edit job</DialogTitle>
        <DialogDescription>
          <JobLine job={job} />
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="quantity">
            {(f) => (
              <f.NumberField
                label="Quantity"
                min={0}
                step="any"
                description="Steps not yet complete plan for this many."
              />
            )}
          </form.AppField>
          <form.AppField name="dueOn">
            {(f) => <f.TextField label="Due" type="date" />}
          </form.AppField>
        </div>
        <form.AppField name="specialRequirements">
          {(f) => <f.TextareaField label="Special requirements" rows={2} />}
        </form.AppField>
        <form.AppField name="jobNotes">
          {(f) => <f.TextareaField label="Job notes" rows={3} />}
        </form.AppField>
      </div>
      {shared.notice}
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/* Edit booking ------------------------------------------------------------------------------- */

const nonNegative = (message: string) =>
  Schema.UndefinedOr(
    Schema.Number.annotate({ message }).check(Schema.isGreaterThanOrEqualTo(0, { message })),
  );

const EditBookingSchema = Schema.Struct({
  goodQty: Schema.Number.annotate({
    message: "Enter the good quantity, or 0 to cancel the booking",
  }).check(
    Schema.isGreaterThanOrEqualTo(0, { message: "Good can't be negative" }),
    Schema.isInt({ message: "Good is a whole number" }),
  ),
  scrapQty: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(0, { message: "Scrap can't be negative" }),
      Schema.isInt({ message: "Scrap is a whole number" }),
    ),
  ),
  setupHours: nonNegative("Setup can't be negative"),
  runHours: nonNegative("Run can't be negative"),
  downHours: nonNegative("Down can't be negative"),
  notes: Schema.String,
});

type Figure = "goodQty" | "scrapQty" | "setupHours" | "runHours" | "downHours";
const FIGURES: ReadonlyArray<Figure> = [
  "goodQty",
  "scrapQty",
  "setupHours",
  "runHours",
  "downHours",
];

type EditBookingValues = Record<Figure, number | undefined> & { notes: string };

/** A booking with its corrections added in: what it stands at now. */
const netBooking = (
  booking: ProductionBooking,
  bookings: ReadonlyArray<ProductionBooking>,
): Record<Figure, number> => {
  const rows = [booking, ...bookings.filter((b) => b.correctsId === booking.id)];
  const sum = (figure: Figure) => round2(rows.reduce((total, b) => total + b[figure], 0));
  return {
    goodQty: sum("goodQty"),
    scrapQty: sum("scrapQty"),
    setupHours: sum("setupHours"),
    runHours: sum("runHours"),
    downHours: sum("downHours"),
  };
};

/** Why a corrected booking looks wrong: what a new booking of the same figures is asked. */
export const correctionDoubt = (
  job: Pick<WorksOrder, "operations" | "woNo">,
  booking: Pick<ProductionBooking, "operationId">,
  was: Record<Figure, number>,
  now: Partial<Record<Figure, number | undefined>>,
  facts: Parameters<typeof countOver>[0]["facts"],
): string | null => {
  const goodQty = now.goodQty ?? 0;
  const scrapQty = now.scrapQty ?? 0;
  const longest = Math.max(
    ...(["setupHours", "runHours", "downHours"] as const).map((hours) =>
      (now[hours] ?? 0) > was[hours] ? (now[hours] ?? 0) : 0,
    ),
  );
  const op = job.operations.find((o) => o.id === booking.operationId);
  // Fewer than before is the usual correction, and never the slip.
  if (!op || (goodQty <= was.goodQty && scrapQty <= was.scrapQty)) return longHours(longest);
  const step = {
    ...op,
    bookedQty: op.bookedQty - was.goodQty,
    scrappedQty: op.scrappedQty - was.scrapQty,
  };
  return (
    countDoubt({
      woNo: job.woNo,
      plannedQty: op.plannedQty,
      bookedQty: step.bookedQty,
      goodQty,
      scrapQty,
    }) ??
    countOver({
      step,
      route: job.operations.filter((o) => o.seq >= op.seq || o.bookedQty === op.loadedQty),
      facts,
      goodQty,
      scrapQty,
    }) ??
    longHours(longest)
  );
};

/**
 * "Edit booking": the figures a booking should have had. The difference is booked as a
 * correction, so the original stays on record.
 */
export function EditBookingDialog({
  job,
  booking,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly booking: ProductionBooking | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={booking !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {booking !== null && (
          <EditBookingForm job={job} booking={booking} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditBookingForm({
  job,
  booking,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly booking: ProductionBooking;
  readonly onDone: () => void;
}) {
  const correct = useAtomSet(correctBookingAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // As the form opened: only what is changed from here is sent, and the server refuses it when
  // somebody else has corrected the booking since.
  const [was] = useState(() => netBooking(booking, job.bookings));
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const crew = booking.crewSize !== null;
  const { canCall } = useAccess();
  const facts = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(job.woNo))),
    () => null,
  );
  const sure = useSure();
  const defaultValues: EditBookingValues = { ...was, notes: "" };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(EditBookingSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const deltas: Partial<Record<Figure, number>> = {};
      for (const figure of FIGURES) {
        const delta = round2((value[figure] ?? 0) - was[figure]);
        if (delta !== 0) deltas[figure] = delta;
      }
      if (Object.keys(deltas).length === 0) {
        setServerError("Change at least one figure.");
        return;
      }
      if (!sure.ask(correctionDoubt(job, booking, was, value, facts))) return;
      const exit = await correct({
        payload: {
          bookingId: booking.id,
          ...deltas,
          was,
          idempotencyKey,
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success("Booking corrected", {
          description: `Job ${job.woNo}, step ${booking.seq} (${booking.machineCode}): now ${formatInteger(value.goodQty ?? 0)} good, ${formatInteger(value.scrapQty ?? 0)} scrap`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  const field = (name: Figure, label: ReactNode) => (
    <form.AppField name={name}>
      {(f) => <f.NumberField label={label} min={0} step="any" placeholder="0" />}
    </form.AppField>
  );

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
        <DialogTitle>Edit booking</DialogTitle>
        <DialogDescription>
          Step {booking.seq} on {booking.machineCode} · booked {formatDateTime(booking.bookedAt)}
          {booking.operatorCode ? ` by ${booking.operatorCode}` : ""}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <p className="text-muted-foreground text-sm">
          Enter what the booking should have been. The difference is booked as a correction and the
          original stays on record.
        </p>
        <div className="grid grid-cols-2 gap-4">
          {field("goodQty", "Good")}
          {field("scrapQty", "Scrap")}
        </div>
        {!crew && (
          <div className="grid grid-cols-3 gap-4">
            {field("setupHours", "Setup hours")}
            {field("runHours", "Run hours")}
            {field("downHours", "Down hours")}
          </div>
        )}
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Why" rows={2} placeholder="Miscounted, wrong job…" />}
        </form.AppField>
      </div>
      <ServerError message={serverError} />
      {sure.notice}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save correction</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/* Return to stock ---------------------------------------------------------------------------- */

/** "Return to stock": board issued to the job goes back to stock (onto the pallet it came off). */
export function ReturnIssueDialog({
  job,
  issue,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly issue: MaterialIssue | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={issue !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        {issue !== null && (
          <ReturnIssueForm job={job} issue={issue} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReturnIssueForm({
  job,
  issue,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly issue: MaterialIssue;
  readonly onDone: () => void;
}) {
  const reverse = useAtomSet(reverseMaterialIssueAtom, { mode: "promiseExit" });
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [serverError, setServerError] = useState<string | null>(null);
  const most = issue.returnableQty;
  const unit = issueUnit(issue);
  const whole = issue.isBoard && Number.isInteger(most);
  const schema = Schema.Struct({
    quantity: Schema.Number.annotate({ message: `Enter the ${unit.toLowerCase()} returned` }).check(
      Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
      Schema.isLessThanOrEqualTo(most, {
        message: `At most ${issuedQty(issue, most)} can go back`,
      }),
      ...(whole ? [Schema.isInt({ message: "Enter whole sheets" })] : []),
    ),
  });
  const defaultValues: { quantity: number | undefined } = { quantity: most };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(schema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const quantity = value.quantity ?? most;
      const exit = await reverse({
        payload: { issueId: issue.id, quantity, idempotencyKey },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Returned ${issuedQty(issue, quantity)} of ${describePartNo(issue.partNo)} to stock`,
          {
            description: `Job ${job.woNo}`,
          },
        );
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
        <DialogTitle>Return to stock</DialogTitle>
        <DialogDescription>
          {describePartNo(issue.partNo)}, issued {formatDateTime(issue.issuedAt)}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <form.AppField name="quantity">
          {(f) => (
            <f.NumberField
              label={`${unit} returned`}
              min={0}
              max={most}
              step="any"
              description={`Up to ${issuedQty(issue, most)}. This goes back to stock.`}
            />
          )}
        </form.AppField>
      </div>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Return to stock</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
