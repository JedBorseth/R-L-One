import { useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  type CustomerCode,
  type DeliveryAddress,
  type SpecSample,
  sampleSubject,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { boxesFor, dayText, trimmed } from "@/components/customers/record-form";
import { DialogFor, DialogHead } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatPlace, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { sendSpecSampleMutation, specSamplesKey } from "@/rpc/specs";
import { SampleForm, sampleLine, toIsoDate } from "./sample-form";

const atMost = (length: number) =>
  Schema.String.check(Schema.isMaxLength(length, { message: `${length} characters at most` }));

const SampleSending = Schema.Struct({
  sentOn: dayText("Pick the date it was sent"),
  sentVia: atMost(60),
  sentReference: atMost(60),
  sentTo: atMost(500),
});

const { Text, Area } = boxesFor<typeof SampleSending.Type>();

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

interface Sending {
  readonly sample: SpecSample;
  readonly onDone: () => void;
}

/** Records that a sample went to the customer, or corrects what was recorded. */
export function SendSampleDialog({
  sample,
  onOpenChange,
}: {
  readonly sample: SpecSample | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={sample} onClose={close} className="sm:max-w-lg">
      {(shown) => <SendSampleBody sample={shown} onDone={close} />}
    </DialogFor>
  );
}

function SendSampleBody({ sample, onDone }: Sending) {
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
      <DialogHead title={sample.sentOn === null ? "Mark sample as sent" : "Correct sending"}>
        {sampleLine(sample)}
      </DialogHead>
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
}: Sending & {
  readonly seesAddresses: boolean;
  readonly choices: ReadonlyArray<ShipTo>;
}) {
  const { run, error } = useSave(sendSpecSampleMutation, [specSamplesKey]);
  const [takingBack, setTakingBack] = useState(false);
  const save = async (sent: Omit<Parameters<typeof run>[0], "id">, done: string) => {
    const saved = await run({ id: sample.id, ...sent });
    if (!saved) return;
    toast.success(done, { description: `For ${sampleSubject(saved.value)}` });
    onDone();
  };
  const form = useAppForm({
    defaultValues: {
      sentOn: sample.sentOn ?? todayIso(),
      sentVia: sample.sentVia,
      sentReference: sample.sentReference,
      sentTo: sample.sentTo || (choices[0]?.text ?? ""),
    },
    validators: { onChange: Schema.toStandardSchemaV1(SampleSending) },
    onSubmit: ({ value }) => {
      const { sentOn, sentTo, ...how } = trimmed(value);
      return save(
        { sentOn: toIsoDate(sentOn), ...how, ...(seesAddresses ? { sentTo } : {}) },
        `Sample ${sample.sampleNo} marked as sent`,
      );
    },
  });
  const takeBack = async () => {
    setTakingBack(true);
    await save({ sentOn: null }, `Sample ${sample.sampleNo} is not sent after all`);
    setTakingBack(false);
  };

  return (
    <SampleForm
      form={form}
      error={error}
      save={
        <DialogFooter>
          {sample.sentOn !== null && (
            <Button
              variant="outline"
              className="sm:mr-auto"
              disabled={takingBack}
              onClick={takeBack}
            >
              Not sent after all
            </Button>
          )}
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>
            {sample.sentOn === null ? "Mark as sent" : "Save changes"}
          </form.SubmitButton>
        </DialogFooter>
      }
      onDone={onDone}
    >
      <Text name="sentOn" label="Sent on" type="date" />
      <Text name="sentVia" label="Sent by" placeholder="e.g. courier, our truck, the rep" />
      <Text name="sentReference" label="Tracking no." className="sm:col-span-2" />
      {seesAddresses && (
        <>
          {choices.length > 1 && (
            <FieldBox id="sample-ship-to" label="Use an address on file" className="sm:col-span-2">
              <Choice
                value={undefined}
                onChange={(key) => {
                  const choice = choices.find((c) => c.key === key);
                  if (choice) form.setFieldValue("sentTo", choice.text);
                }}
                options={choices.map((c) => [c.key, c.label])}
                placeholder="Choose an address…"
                id="sample-ship-to"
                className="w-full"
              />
            </FieldBox>
          )}
          <Area
            name="sentTo"
            label="Ship to"
            rows={5}
            className="sm:col-span-2"
            description="Printed on the packing slip as it is here."
          />
        </>
      )}
    </SampleForm>
  );
}
