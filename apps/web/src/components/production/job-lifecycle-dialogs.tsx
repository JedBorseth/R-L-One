import { useAtomValue } from "@effect/atom-react";
import {
  type IsoDate,
  longHours,
  type MaterialIssue,
  type ProductionBooking,
  type WorksOrder,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogFor, DialogHead } from "@/components/dialog-parts";
import { countDoubt, countOver } from "@/components/floor/count-check";
import { useAppForm, useFormDirty } from "@/components/form";
import { issuedQty, issueUnit } from "@/components/production/issue-units";
import { SaveDialog } from "@/components/save-dialog";
import { FormFrame, NumberBox, TextareaBox, TextBox } from "@/components/setup/form-parts";
import { useSharedEdit } from "@/components/shared-edit";
import { useSure } from "@/components/sure";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatInteger } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { describePartNo } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import {
  correctBookingAtom,
  productionKey,
  reopenWorksOrderAtom,
  reverseMaterialIssueAtom,
  updateWorksOrderAtom,
} from "@/rpc/production";
import { FormDialog, type JobDialogProps, JobLine } from "./job-dialog";
import { describeFailure } from "./status";

/**
 * Putting a job's mistakes right from its page: reopening a complete job, editing the job,
 * correcting a booking and returning board issued to it.
 */

/** Rounds away float noise in quantities and hours (both kept to 2 decimals). */
const round2 = (value: number) => Math.round(value * 100) / 100;

/* Reopen ------------------------------------------------------------------------------------- */

/** "Reopen job": a complete job back in progress, to book overs or put a mistake right. */
export function ReopenJobDialog({ job, ...dialog }: JobDialogProps) {
  const reopen = useSave(reopenWorksOrderAtom, [productionKey], describeFailure);
  const lineClosed = job.orderLineStatus === "complete";

  const onConfirm = async () => {
    if (!(await reopen.run({ woNo: job.woNo }))) return;
    toast.success(`Job ${job.woNo} reopened`);
    dialog.onOpenChange(false);
  };

  return (
    <SaveDialog
      {...dialog}
      className="sm:max-w-[480px]"
      title="Reopen job"
      intro={<JobLine job={job} />}
      save={reopen}
      cancel="Cancel"
      action="Reopen job"
      onSave={onConfirm}
    >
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
    </SaveDialog>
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
export const EditJobDialog = ({ job, ...dialog }: JobDialogProps) => (
  <FormDialog {...dialog} className="sm:max-w-[520px]">
    {(close) => <EditJobForm job={job} onDone={close} />}
  </FormDialog>
);

function EditJobForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const save = useSave(updateWorksOrderAtom, [productionKey], describeFailure);
  const [schema] = useState(() => Schema.toStandardSchemaV1(editJobSchema(job)));
  const form = useAppForm({
    defaultValues: jobValues(job),
    validators: { onChange: schema },
    onSubmit: async () => {
      save.refuse(null);
      const { opened, ...changes } = shared.changes((v: EditJobValues) => ({
        ...v,
        quantity: v.quantity ?? job.quantity,
        dueOn: v.dueOn as IsoDate,
      }));
      if (Object.keys(changes).length > 0) {
        const saved = await save.run({ woNo: job.woNo, ...changes, opened });
        if (!saved) return shared.refused();
        toast.success(`Job ${job.woNo} saved`);
      }
      onDone();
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
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title="Edit job">
          <JobLine job={job} />
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save="Save"
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4">
          <NumberBox
            of={form}
            name="quantity"
            label="Quantity"
            min={0}
            step="any"
            description="Steps not yet complete plan for this many."
          />
          <TextBox of={form} name="dueOn" label="Due" type="date" />
        </div>
        <TextareaBox of={form} name="specialRequirements" label="Special requirements" rows={2} />
        <TextareaBox of={form} name="jobNotes" label="Job notes" rows={3} />
      </div>
      {shared.notice}
    </FormFrame>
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

const FIGURES = ["goodQty", "scrapQty", "setupHours", "runHours", "downHours"] as const;
type Figure = (typeof FIGURES)[number];

type EditBookingValues = Record<Figure, number | undefined> & { notes: string };

/** A booking with its corrections added in: what it stands at now. */
const netBooking = (
  booking: ProductionBooking,
  bookings: ReadonlyArray<ProductionBooking>,
): Record<Figure, number> => {
  const rows = [booking, ...bookings.filter((b) => b.correctsId === booking.id)];
  return Object.fromEntries(
    FIGURES.map((figure) => [figure, round2(rows.reduce((total, b) => total + b[figure], 0))]),
  ) as Record<Figure, number>;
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
    <DialogFor on={booking} onClose={() => onOpenChange(false)} className="sm:max-w-[520px]">
      {(shown) => <EditBookingForm job={job} booking={shown} onDone={() => onOpenChange(false)} />}
    </DialogFor>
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
  const save = useSave(correctBookingAtom, [productionKey], describeFailure);
  // As the form opened: only what is changed from here is sent, and the server refuses it when
  // somebody else has corrected the booking since.
  const [was] = useState(() => netBooking(booking, job.bookings));
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { canCall } = useAccess();
  const facts = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(job.woNo))),
    () => null,
  );
  const sure = useSure();
  const form = useAppForm({
    defaultValues: { ...was, notes: "" } as EditBookingValues,
    validators: { onChange: Schema.toStandardSchemaV1(EditBookingSchema) },
    onSubmit: async ({ value }) => {
      save.refuse(null);
      const deltas: Partial<Record<Figure, number>> = {};
      for (const figure of FIGURES) {
        const delta = round2((value[figure] ?? 0) - was[figure]);
        if (delta !== 0) deltas[figure] = delta;
      }
      if (Object.keys(deltas).length === 0) return save.refuse("Change at least one figure.");
      if (!sure.ask(correctionDoubt(job, booking, was, value, facts))) return;
      const notes = value.notes.trim();
      const saved = await save.run({
        bookingId: booking.id,
        ...deltas,
        was,
        idempotencyKey,
        ...(notes ? { notes } : {}),
      });
      if (!saved) return;
      toast.success("Booking corrected", {
        description: `Job ${job.woNo}, step ${booking.seq} (${booking.machineCode}): now ${formatInteger(value.goodQty ?? 0)} good, ${formatInteger(value.scrapQty ?? 0)} scrap`,
      });
      onDone();
    },
  });

  const field = (name: Figure, label: string) => (
    <NumberBox of={form} name={name} label={label} min={0} step="any" placeholder="0" />
  );

  useDirtyDialog(useFormDirty(form));
  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title="Edit booking">
          Step {booking.seq} on {booking.machineCode} · booked {dateTime(booking.bookedAt)}
          {booking.operatorCode ? ` by ${booking.operatorCode}` : ""}
        </DialogHead>
      }
      error={save.error}
      notice={sure.notice}
      onCancel={onDone}
      save="Save correction"
    >
      <div className="grid gap-4">
        <p className="text-muted-foreground text-sm">
          Enter what the booking should have been. The difference is booked as a correction and the
          original stays on record.
        </p>
        <div className="grid grid-cols-2 gap-4">
          {field("goodQty", "Good")}
          {field("scrapQty", "Scrap")}
        </div>
        {booking.crewSize === null && (
          <div className="grid grid-cols-3 gap-4">
            {field("setupHours", "Setup hours")}
            {field("runHours", "Run hours")}
            {field("downHours", "Down hours")}
          </div>
        )}
        <TextareaBox
          of={form}
          name="notes"
          label="Why"
          rows={2}
          placeholder="Miscounted, wrong job…"
        />
      </div>
    </FormFrame>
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
    <DialogFor on={issue} onClose={() => onOpenChange(false)} className="sm:max-w-[440px]">
      {(shown) => <ReturnIssueForm job={job} issue={shown} onDone={() => onOpenChange(false)} />}
    </DialogFor>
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
  const save = useSave(reverseMaterialIssueAtom, [productionKey], describeFailure);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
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
  const form = useAppForm({
    defaultValues: { quantity: most } as { quantity: number | undefined },
    validators: { onChange: Schema.toStandardSchemaV1(schema) },
    onSubmit: async ({ value }) => {
      const quantity = value.quantity ?? most;
      if (!(await save.run({ issueId: issue.id, quantity, idempotencyKey }))) return;
      toast.success(
        `Returned ${issuedQty(issue, quantity)} of ${describePartNo(issue.partNo)} to stock`,
        { description: `Job ${job.woNo}` },
      );
      onDone();
    },
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title="Return to stock">
          {describePartNo(issue.partNo)}, issued {dateTime(issue.issuedAt)}
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save="Return to stock"
    >
      <div className="grid gap-3">
        <NumberBox
          of={form}
          name="quantity"
          label={`${unit} returned`}
          min={0}
          max={most}
          step="any"
          description={`Up to ${issuedQty(issue, most)}. This goes back to stock.`}
        />
      </div>
    </FormFrame>
  );
}
