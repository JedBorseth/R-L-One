import { useAtomSet } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import {
  DeliveryTermsDraftSchema,
  DeliveryTermsField,
  draftOf,
  termsOf,
} from "@/components/delivery/delivery-terms";
import { useAppForm } from "@/components/form";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { despatchKey, setDespatchDeliveryAtom } from "@/rpc/despatch";

const DeliveryForm = Schema.Struct({
  delivery: DeliveryTermsDraftSchema,
  haulier: Schema.String.check(Schema.isMaxLength(200, { message: "At most 200 characters" })),
});

/** "Change delivery" on a confirmed despatch: its method, window, freight terms and carrier. */
export function DespatchDeliveryDialog({
  despatch,
  open,
  onOpenChange,
}: {
  readonly despatch: DespatchDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Delivery for despatch {despatch.despatchNo}</DialogTitle>
          <DialogDescription>
            How these goods reach {despatch.customerName}. The customer's own terms don't change.
          </DialogDescription>
        </DialogHeader>
        {open && <DeliveryFields despatch={despatch} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function DeliveryFields({
  despatch,
  onDone,
}: {
  readonly despatch: DespatchDetail;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setDespatchDeliveryAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { delivery: draftOf(despatch), haulier: despatch.haulier },
    validators: { onChange: Schema.toStandardSchemaV1(DeliveryForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await save({
        payload: {
          despatchNo: despatch.despatchNo,
          ...termsOf(value.delivery),
          haulier: value.haulier.trim(),
        },
        reactivityKeys: [despatchKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success("Delivery saved");
        onDone();
      } else {
        setError(mutationErrorMessage(exit.cause));
      }
    },
  });
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="delivery">{() => <DeliveryTermsField />}</form.AppField>
      <form.AppField name="haulier">
        {(f) => (
          <f.TextField label="Carrier" placeholder="The freight company, when a carrier takes it" />
        )}
      </form.AppField>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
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
