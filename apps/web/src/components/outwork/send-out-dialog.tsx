import { useAtomSet } from "@effect/atom-react";
import { IsoDate } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatNumber, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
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
export function SendOutDialog({
  line,
  onClose,
}: {
  /** Null closes the dialog. */
  readonly line: SendOutLine | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        {line && <SendOutForm line={line} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function SendOutForm({
  line,
  onDone,
}: {
  readonly line: SendOutLine;
  readonly onDone: () => void;
}) {
  const send = useAtomSet(recordOutworkSendAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout records once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const defaultValues: { quantity: number | undefined; sentOn: string; notes: string } = {
    quantity: line.suggestedQty,
    sentOn: todayIso(),
    notes: "",
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(SendForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const quantity = value.quantity ?? 0;
      const exit = await send({
        payload: {
          poLineId: line.poLineId,
          quantity,
          sentOn: toIsoDate(value.sentOn),
          idempotencyKey,
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
        },
        reactivityKeys: outworkKeys,
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          quantity > 0
            ? `${formatNumber(quantity)} sent out on PO ${line.poNo}`
            : `${formatNumber(-quantity)} taken off what was sent on PO ${line.poNo}`,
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
        <DialogTitle>Send out</DialogTitle>
        <DialogDescription>
          PO {line.poNo} with {endOn(line.supplierName)}{" "}
          {line.sentQty > 0
            ? `${formatNumber(line.sentQty)} sent so far; a negative quantity corrects it.`
            : "Nothing sent yet."}
        </DialogDescription>
      </DialogHeader>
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
        <form.AppForm>
          <form.SubmitButton>Record</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
