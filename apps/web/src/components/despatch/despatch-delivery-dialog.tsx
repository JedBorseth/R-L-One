import { useAtomSet } from "@effect/atom-react";
import { DELIVERY_METHOD_LABELS, type DespatchDetail, type FreightTerms } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import {
  CarrierDetailsField,
  CarrierDraftSchema,
  carrierDetailsOf,
  carrierDraftOf,
} from "@/components/delivery/carrier-details";
import { CarrierGapsWarning } from "@/components/delivery/carrier-gaps";
import {
  DeliveryTermsDraftSchema,
  DeliveryTermsField,
  draftOf,
  termsOf,
} from "@/components/delivery/delivery-terms";
import { useAppForm } from "@/components/form";
import { FreightReason, needsFreightReason } from "@/components/freight/freight-reason";
import { useSharedEdit } from "@/components/shared-edit";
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
import { endOn } from "@/lib/sentence";
import { despatchKey, setDespatchDeliveryAtom } from "@/rpc/despatch";

const DeliveryForm = Schema.Struct({
  delivery: DeliveryTermsDraftSchema,
  haulier: Schema.String.check(Schema.isMaxLength(200, { message: "At most 200 characters" })),
  carrier: CarrierDraftSchema,
});

/** "Change delivery" on a confirmed despatch: its method, window, freight terms, carrier and
 * what the carrier's BOL asks for. */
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
          <DialogTitle>Delivery for BOL {despatch.despatchNo}</DialogTitle>
          <DialogDescription>
            How these goods reach {endOn(despatch.customerName)} The customer's own terms don't
            change.
          </DialogDescription>
        </DialogHeader>
        {open && <DeliveryFields despatch={despatch} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const valuesOf = (d: DespatchDetail) => ({
  delivery: draftOf(d),
  haulier: d.haulier,
  carrier: carrierDraftOf(d),
});

function DeliveryFields({
  despatch,
  onDone,
}: {
  readonly despatch: DespatchDetail;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setDespatchDeliveryAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const [freightReason, setFreightReason] = useState("");
  /** Freight is billed, and the new terms say somebody else pays the carrier. */
  const asksWhy = (terms: FreightTerms) =>
    terms !== despatch.freightTerms &&
    (despatch.freightReason ?? "") === "" &&
    needsFreightReason(terms, despatch.freight?.amount);
  const form = useAppForm({
    defaultValues: valuesOf(despatch),
    validators: { onChange: Schema.toStandardSchemaV1(DeliveryForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const asks = asksWhy(value.delivery.freightTerms);
      if (asks && freightReason.trim() === "") {
        setError("Say why this load bills freight, or remove its freight first.");
        return;
      }
      const exit = await save({
        payload: {
          despatchNo: despatch.despatchNo,
          // Only what was changed, so a colleague's change made meanwhile stays.
          ...edit.changes((v) => ({
            ...termsOf(v.delivery),
            haulier: v.haulier.trim(),
            ...(value.delivery.deliveryMethod === "carrier" ? carrierDetailsOf(v.carrier) : {}),
          })),
          ...(asks ? { freightReason: freightReason.trim() } : {}),
        },
        reactivityKeys: [despatchKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success("Delivery saved");
        onDone();
      } else {
        edit.refused();
        setError(mutationErrorMessage(exit.cause));
      }
    },
  });
  const edit = useSharedEdit({
    record: despatch,
    valuesOf,
    values: useStore(form.store, (s) => s.values),
    onValues: (theirs) => {
      if (theirs.delivery !== undefined) form.setFieldValue("delivery", theirs.delivery);
      if (theirs.haulier !== undefined) form.setFieldValue("haulier", theirs.haulier);
      if (theirs.carrier !== undefined) form.setFieldValue("carrier", theirs.carrier);
    },
    fields: {
      delivery: {
        name: "Delivery terms",
        show: (terms) => DELIVERY_METHOD_LABELS[terms.deliveryMethod],
      },
      haulier: { name: "Carrier", show: (text) => text },
      carrier: { name: "The carrier's details" },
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
      <form.Subscribe selector={(s) => s.values.delivery.deliveryMethod === "carrier"}>
        {(byCarrier) =>
          byCarrier && <form.AppField name="carrier">{() => <CarrierDetailsField />}</form.AppField>
        }
      </form.Subscribe>
      <form.Subscribe selector={(s) => s.values}>
        {({ delivery, haulier, carrier }) => (
          <CarrierGapsWarning
            facts={{ ...delivery, haulier, freightBillTo: carrier.freightBillTo }}
          />
        )}
      </form.Subscribe>
      <form.Subscribe selector={(s) => s.values.delivery.freightTerms}>
        {(terms) =>
          asksWhy(terms) && (
            <FreightReason terms={terms} value={freightReason} onChange={setFreightReason} />
          )
        }
      </form.Subscribe>
      {edit.notice}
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
