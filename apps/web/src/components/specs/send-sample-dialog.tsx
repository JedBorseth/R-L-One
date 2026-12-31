import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  type CustomerCode,
  type DeliveryAddress,
  IsoDate,
  type SpecSample,
  sampleSubject,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger, formatPlace, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { sendSpecSampleMutation, specSamplesKey } from "@/rpc/specs";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What `sendSpecSample` takes. */
interface SendSample {
  readonly id: number;
  readonly sentOn: IsoDate | null;
  readonly sentVia?: string;
  readonly sentReference?: string;
  readonly sentTo?: string;
}

const SendSampleForm = Schema.Struct({
  sentOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Pick the date it was sent" }),
  ),
  sentVia: Schema.String.check(Schema.isMaxLength(60, { message: "60 characters at most" })),
  sentReference: Schema.String.check(Schema.isMaxLength(60, { message: "60 characters at most" })),
  sentTo: Schema.String.check(Schema.isMaxLength(500, { message: "500 characters at most" })),
});

/** A name and address as the packing slip prints it, a line each. */
const addressText = (
  name: string,
  contactName: string,
  at: Pick<DeliveryAddress, "addressLines" | "city" | "region" | "postcode" | "country">,
) =>
  [name, contactName && `Attn: ${contactName}`, ...at.addressLines, ...formatPlace(at)]
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");

interface ShipTo {
  readonly key: string;
  readonly label: string;
  readonly text: string;
}

/**
 * Where a sample can go, first where the customer's orders go: the default delivery address, or
 * the account's own when it has none.
 */
export const shipToChoices = (
  customer: Customer | null,
  addresses: ReadonlyArray<DeliveryAddress>,
): ReadonlyArray<ShipTo> => {
  const sites = [...addresses]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.number - b.number)
    .map((a) => ({
      key: String(a.id),
      label: [a.shortName || a.name, a.city].filter(Boolean).join(", "),
      text: addressText(a.name || (customer?.name ?? ""), a.contactName, a),
    }));
  const own = customer
    ? [
        {
          key: "own",
          label: "The account's address",
          text: addressText(customer.name, "", customer),
        },
      ]
    : [];
  return addresses.some((a) => a.isDefault) ? [...sites, ...own] : [...own, ...sites];
};

/** Records that a sample went to the customer, or corrects what was recorded. */
export function SendSampleDialog({
  sample,
  onOpenChange,
}: {
  readonly sample: SpecSample | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={sample !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {sample && <SendSampleBody sample={sample} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SendSampleBody({
  sample,
  onDone,
}: {
  readonly sample: SpecSample;
  readonly onDone: () => void;
}) {
  const { can, canCall } = useAccess();
  const code = sample.customerCode as CustomerCode;
  // Staff who can't see contacts can't see where it goes: they record only that it went.
  const seesAddresses = can("contacts.view");
  const customer = useAtomValue(
    queryIf(seesAddresses && canCall("getCustomer"), () => customerAtom(code)),
  );
  const addresses = useAtomValue(
    queryIf(seesAddresses && canCall("listDeliveryAddresses"), () => deliveryAddressesAtom(code)),
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {sample.sentOn === null ? "Mark sample as sent" : "Correct sending"}
        </DialogTitle>
        <DialogDescription>
          Sample {sample.sampleNo} of {sampleSubject(sample)}
          {sample.quantity > 0 ? ` (${formatInteger(sample.quantity)} off)` : ""}, requested{" "}
          {date(sample.requestedOn)}.
        </DialogDescription>
      </DialogHeader>
      {AsyncResult.isInitial(customer) || AsyncResult.isInitial(addresses) ? (
        <div role="status" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-56 rounded-lg" />
        </div>
      ) : (
        <SendSampleFields
          sample={sample}
          seesAddresses={seesAddresses}
          choices={shipToChoices(
            AsyncResult.isSuccess(customer) ? customer.value : null,
            AsyncResult.isSuccess(addresses) ? (addresses.value ?? []) : [],
          )}
          onDone={onDone}
        />
      )}
    </>
  );
}

function SendSampleFields({
  sample,
  seesAddresses,
  choices,
  onDone,
}: {
  readonly sample: SpecSample;
  readonly seesAddresses: boolean;
  readonly choices: ReadonlyArray<ShipTo>;
  readonly onDone: () => void;
}) {
  const send = useAtomSet(sendSpecSampleMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const [takingBack, setTakingBack] = useState(false);
  const save = async (payload: SendSample, done: string) => {
    setServerError(null);
    const exit = await send({ payload, reactivityKeys: [specSamplesKey] });
    if (Exit.isSuccess(exit)) {
      toast.success(done, {
        description: `For ${sampleSubject(exit.value)}`,
      });
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };
  const form = useAppForm({
    defaultValues: {
      sentOn: sample.sentOn ?? todayIso(),
      sentVia: sample.sentVia,
      sentReference: sample.sentReference,
      sentTo: sample.sentTo || (choices[0]?.text ?? ""),
    },
    validators: { onChange: Schema.toStandardSchemaV1(SendSampleForm) },
    onSubmit: ({ value }) =>
      save(
        {
          id: sample.id,
          sentOn: toIsoDate(value.sentOn),
          sentVia: value.sentVia.trim(),
          sentReference: value.sentReference.trim(),
          ...(seesAddresses ? { sentTo: value.sentTo.trim() } : {}),
        },
        `Sample ${sample.sampleNo} marked as sent`,
      ),
  });
  const takeBack = async () => {
    setTakingBack(true);
    await save({ id: sample.id, sentOn: null }, `Sample ${sample.sampleNo} is not sent after all`);
    setTakingBack(false);
  };

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="sentOn">
          {(f) => <f.TextField label="Sent on" type="date" />}
        </form.AppField>
        <form.AppField name="sentVia">
          {(f) => <f.TextField label="Sent by" placeholder="e.g. courier, our truck, the rep" />}
        </form.AppField>
        <form.AppField name="sentReference">
          {(f) => <f.TextField label="Tracking no." className="sm:col-span-2" />}
        </form.AppField>
        {seesAddresses && (
          <>
            {choices.length > 1 && (
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="sample-ship-to">Use an address on file</FieldLabel>
                <Select
                  onValueChange={(key) => {
                    const choice = choices.find((c) => c.key === key);
                    if (choice) form.setFieldValue("sentTo", choice.text);
                  }}
                >
                  <SelectTrigger id="sample-ship-to" className="w-full">
                    <SelectValue placeholder="Choose an address…" />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((c) => (
                      <SelectItem key={c.key} value={c.key}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <form.AppField name="sentTo">
              {(f) => (
                <f.TextareaField
                  label="Ship to"
                  rows={5}
                  className="sm:col-span-2"
                  description="Printed on the packing slip as it is here."
                />
              )}
            </form.AppField>
          </>
        )}
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {serverError}
        </div>
      )}

      <DialogFooter>
        {sample.sentOn !== null && (
          <Button
            type="button"
            variant="outline"
            className="sm:mr-auto"
            disabled={takingBack}
            onClick={takeBack}
          >
            Not sent after all
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>
            {sample.sentOn === null ? "Mark as sent" : "Save changes"}
          </form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
