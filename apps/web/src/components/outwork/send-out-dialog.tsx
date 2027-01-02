import { IsoDate } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { describeFailure } from "@/components/production/status";
import { Refusal } from "@/components/refusal";
import { formatNumber, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import { outworkKeys, recordOutworkSendAtom } from "@/rpc/outwork";

export interface SendOutLine {
  readonly poLineId: number;
  readonly poNo: number;
  readonly supplierName: string;
  readonly sentQty: number;
  readonly suggestedQty: number | undefined;
}

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

const SendForm = Schema.Struct({
  quantity: Schema.Number.annotate({ message: "Enter the quantity" }).check(
    Schema.makeFilter((n) => (n === 0 ? "Enter the quantity" : undefined)),
  ),
  sentOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Pick the day it went" }),
  ),
  notes: Schema.String,
});

/** Records what went out to the supplier against its purchase order line. */
export const SendOutDialog = ({
  line,
  onClose,
}: {
  /** Null closes the dialog. */
  readonly line: SendOutLine | null;
  readonly onClose: () => void;
}) => (
  <DialogFor on={line} onClose={onClose} className="sm:max-w-[440px]">
    {(shown) => <SendOutForm line={shown} onDone={onClose} />}
  </DialogFor>
);

function SendOutForm({
  line,
  onDone,
}: {
  readonly line: SendOutLine;
  readonly onDone: () => void;
}) {
  const save = useSave(recordOutworkSendAtom, outworkKeys, describeFailure);
  // One key per dialog: a double submit or a retry after a timeout records once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useAppForm({
    defaultValues: { quantity: line.suggestedQty, sentOn: todayIso(), notes: "" },
    validators: { onChange: Schema.toStandardSchemaV1(SendForm) },
    onSubmit: async ({ value }) => {
      const quantity = value.quantity ?? 0;
      const saved = await save.run({
        poLineId: line.poLineId,
        quantity,
        sentOn: toIsoDate(value.sentOn),
        idempotencyKey,
        ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
      });
      if (!saved) return;
      toast.success(
        quantity > 0
          ? `${formatNumber(quantity)} sent out on PO ${line.poNo}`
          : `${formatNumber(-quantity)} taken off what was sent on PO ${line.poNo}`,
      );
      onDone();
    },
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form onSubmit={submits(() => form.handleSubmit())} className="grid gap-5">
      <DialogHead title="Send out">
        PO {line.poNo} with {endOn(line.supplierName)}{" "}
        {line.sentQty > 0
          ? `${formatNumber(line.sentQty)} sent so far; a negative quantity corrects it.`
          : "Nothing sent yet."}
      </DialogHead>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="quantity">
            {(f) => <f.NumberField label="Quantity sent" step="any" autoFocus />}
          </form.AppField>
          <form.AppField name="sentOn">
            {(f) => <f.TextField label="Sent on" type="date" />}
          </form.AppField>
        </div>
        <form.AppField name="notes">
          {(f) => (
            <f.TextareaField label="Notes" rows={2} placeholder="Pallets, carrier, packing slip" />
          )}
        </form.AppField>
      </div>
      <Refusal message={save.error} />
      <DialogButtons onCancel={onDone}>
        <form.AppForm>
          <form.SubmitButton>Record</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
