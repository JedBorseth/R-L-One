import { useAtomSet } from "@effect/atom-react";
import {
  CreateCustomerInput,
  type Customer,
  countryOfRegion,
  MAX_NAME,
  regionToSave,
} from "@rl-one/domain";
import { pipelineStages } from "@rl-one/domain/literals";
import { useStore } from "@tanstack/react-form";
import * as Schema from "effect/Schema";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { RegionField, regionCheck } from "@/components/region-field";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  createCustomerMutation,
  customerKeys,
  customersListKey,
  repCodesAtom,
} from "@/rpc/customers";
import {
  COUNTRY_OPTIONS,
  NO_CODE,
  namedOptions,
  taxCodeHint,
  taxSuggestionHint,
  usCurrencyHint,
  useCurrencyOptions,
  useListed,
  useTaxCodeOptions,
  useTaxSuggestion,
} from "./code-choices";
import { describeCustomerError, failureOf, pipelineStageOptions } from "./customer-meta";
import { FormDialog } from "./record-dialogs";
import {
  AddressText,
  boxesFor,
  type Checked,
  choicesOf,
  countryCheck,
  DialogForm,
  filled,
  linesOf,
  OptionalEmail,
  RegionBox,
  upperCase,
  valuesFrom,
} from "./record-form";
import { useMyRepCode } from "./rep-label";

/** What the dialog checks before it calls `createCustomer` (the server checks again). */
const NewCustomerForm = Schema.Struct({
  code: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "Use 1–10 letters or digits" }),
  ),
  name: Schema.String.check(
    Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter a name" }),
    Schema.isMaxLength(MAX_NAME, { message: `At most ${MAX_NAME} characters` }),
  ),
  accountType: Schema.Literals(["customer", "prospect"]),
  repCode: Schema.String,
  /** Where a prospect starts in the sales pipeline; a customer has none. */
  pipelineStage: Schema.String,
  phone: Schema.String,
  email: OptionalEmail,
  buyerName: Schema.String,
  buyerEmail: OptionalEmail,
  buyerPhone: Schema.String,
  address: AddressText,
  city: Schema.String,
  region: Schema.String,
  country: Schema.String,
  postcode: Schema.String,
  /** Goods go to the billing address; unticked, the ship-to fields make a delivery address. */
  shipsToBilling: Schema.Boolean,
  shipName: Schema.String,
  shipAddress: AddressText,
  shipCity: Schema.String,
  shipRegion: Schema.String,
  shipPostcode: Schema.String,
  taxCode: Schema.String,
  currencyCode: Schema.String,
});

type NewCustomer = typeof NewCustomerForm.Type;

const { Text, Area, Select, Tick, Box } = boxesFor<NewCustomer>({ autoComplete: "off" });

/** Only the parts of an address that were filled in. */
const addressPayload = (a: Pick<NewCustomer, "address" | "city" | "region" | "postcode">) => {
  const addressLines = linesOf(a.address);
  return {
    ...(addressLines.length > 0 && { addressLines }),
    ...filled({
      city: a.city.trim(),
      region: a.region.trim() && regionToSave(a.region, ""),
      // A US state is in the US, never the CA every address used to be saved with.
      country: countryOfRegion(a.region) === "US" ? "US" : "",
      postcode: a.postcode.trim().toUpperCase(),
    }),
  };
};

const decodeInput = Schema.decodeUnknownSync(CreateCustomerInput);

/** "New customer" in the page header, and the dialog it opens. */
export function NewCustomerButton({
  onCreated,
}: {
  readonly onCreated: (customer: Customer) => void;
}) {
  return (
    <NewCustomerDialog
      onCreated={onCreated}
      trigger={
        <Button size="sm" className="h-8">
          <PlusIcon />
          New customer
        </Button>
      }
    />
  );
}

/** Creates an account or a prospect. */
export function NewCustomerDialog({
  open,
  onOpenChange,
  onCreated,
  trigger,
}: {
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onCreated: (customer: Customer) => void;
  /** The button that opens it, which takes the focus back when it closes. */
  readonly trigger?: ReactNode;
}) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      className="sm:max-w-xl"
      title="New customer"
      hint="Open an account or a prospect. You can fill in the rest on its record."
    >
      {(close) => (
        <NewCustomerFields
          onCancel={close}
          onCreated={(customer) => {
            close();
            onCreated(customer);
          }}
        />
      )}
    </FormDialog>
  );
}

function NewCustomerFields({
  onCancel,
  onCreated,
}: {
  readonly onCancel: () => void;
  readonly onCreated: (customer: Customer) => void;
}) {
  const createCustomer = useAtomSet(createCustomerMutation, { mode: "promiseExit" });
  const reps = useListed(repCodesAtom);
  // A rep's own accounts start as theirs.
  const myRep = useMyRepCode();
  const taxCodes = useTaxCodeOptions();
  const suggestTax = useTaxSuggestion(taxCodes.options);
  /** The tax code last filled in from the address; "" while none has been. */
  const suggested = useRef("");
  const currencies = useCurrencyOptions("CAD");
  /** A customer account needs its tax code before its first invoice; a prospect can wait. */
  const taxCodeError = ({ value, fieldApi }: Checked<NewCustomer>) =>
    fieldApi.form.getFieldValue("accountType") === "customer" &&
    value === "" &&
    taxCodes.options.length > 0
      ? "Pick the customer's tax code"
      : undefined;
  // Codes the server said are taken; read by the code field's own check.
  const takenCodes = useRef(new Set<string>());
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    // Made again each time: an untouched form takes the rep once the list has come.
    defaultValues: valuesFrom(NewCustomerForm, undefined as NewCustomer | undefined, {
      accountType: "customer",
      repCode: myRep && reps.some((r) => r.code === myRep) ? myRep : NO_CODE,
      pipelineStage: pipelineStages[0] ?? "",
      country: "CA",
      shipsToBilling: true,
      currencyCode: "CAD",
    }),
    validators: { onChange: Schema.toStandardSchemaV1(NewCustomerForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const payload = decodeInput({
        code: value.code,
        name: value.name.trim(),
        accountType: value.accountType,
        ...(value.repCode !== NO_CODE && { repCode: value.repCode }),
        ...(value.accountType === "prospect" &&
          value.pipelineStage !== NO_CODE && { pipelineStage: value.pipelineStage }),
        ...filled({ phone: value.phone.trim(), email: value.email.trim() }),
        ...(value.buyerName.trim() && {
          buyer: {
            name: value.buyerName.trim(),
            email: value.buyerEmail.trim(),
            phone: value.buyerPhone.trim(),
          },
        }),
        ...addressPayload(value),
        country: value.country,
        ...filled({ taxCode: value.taxCode }),
        currencyCode: value.currencyCode,
        ...(!value.shipsToBilling && {
          shipTo: {
            name: value.shipName.trim() || value.name.trim(),
            ...addressPayload({
              address: value.shipAddress,
              city: value.shipCity,
              region: value.shipRegion,
              postcode: value.shipPostcode,
            }),
          },
        }),
      });
      const exit = await createCustomer({
        payload,
        reactivityKeys: [
          customersListKey,
          customerKeys(value.code).addresses,
          customerKeys(value.code).contacts,
        ],
      });
      if (exit._tag === "Success") {
        toast.success(`${exit.value.name} added`, { description: `Account ${exit.value.code}` });
        onCreated(exit.value);
        return;
      }
      const error = failureOf(exit);
      if (error?._tag === "CustomerCodeTaken") {
        takenCodes.current.add(value.code);
        // Re-run the code field's check so the message shows under it.
        await form.validateField("code", "change");
      } else {
        setFormError(describeCustomerError(error));
      }
    },
  });

  /** The code Setup > Tax by province has for the billing address as it stands; "" for none. */
  const suggestedNow = useStore(
    form.store,
    ({ values }) => suggestTax({ region: values.region, country: values.country })?.code ?? "",
  );
  /**
   * The tax code follows the billing address (Setup > Tax by province) until somebody picks one.
   * The hint under it says so when another one is picked. It follows what is suggested, not the
   * typing: the tax codes and the province table load after the form opens, and a province typed
   * before they arrive takes its code when they do.
   */
  useEffect(() => {
    const picked = form.getFieldValue("taxCode");
    if (picked !== suggested.current) return;
    suggested.current = suggestedNow;
    if (suggestedNow !== picked) form.setFieldValue("taxCode", suggestedNow);
  }, [form, suggestedNow]);
  /** A buyer's email or phone belongs to someone: ask who. */
  const buyerNameError = ({ value, fieldApi }: Checked<NewCustomer>) =>
    value.trim() === "" &&
    (fieldApi.form.getFieldValue("buyerEmail").trim() !== "" ||
      fieldApi.form.getFieldValue("buyerPhone").trim() !== "")
      ? "Enter the buyer's name"
      : undefined;
  /** A field shows its error once touched: the name counts as touched after the other two. */
  const showBuyerNameError = () =>
    form.setFieldMeta("buyerName", (meta) => ({ ...meta, isTouched: true }));

  const { accountType, region, country, shipsToBilling, shipPostcode } = useStore(
    form.store,
    (s) => s.values,
  );
  const suggestion = suggestTax({ region, country });

  return (
    <DialogForm form={form} error={formError} onCancel={onCancel} save="Add customer">
      <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
        <Text
          name="code"
          validators={{
            onChange: ({ value }) =>
              takenCodes.current.has(value) ? "That account code is already taken" : undefined,
          }}
          label="Code"
          autoFocus
          maxLength={10}
          placeholder="ACME01"
          className="[&_input]:font-mono [&_input]:uppercase"
          transform={(v) => v.toUpperCase().replace(/[^A-Z0-9]/g, "")}
        />
        <Text name="name" label="Name" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          name="accountType"
          label="Type"
          options={choicesOf({ customer: "Customer", prospect: "Prospect" })}
        />
        <Select
          name="repCode"
          label="Rep"
          options={[{ value: NO_CODE, label: "No rep" }, ...namedOptions(reps)]}
        />
        {accountType === "prospect" && (
          <Select
            name="pipelineStage"
            label="Stage"
            options={[{ value: NO_CODE, label: "None" }, ...pipelineStageOptions]}
          />
        )}
        <Text name="phone" label="Company phone" type="tel" />
        <Text name="email" label="Company email" type="email" />
        <Select
          name="taxCode"
          validators={{
            onChangeListenTo: ["accountType"],
            onChange: taxCodeError,
            onSubmit: taxCodeError,
          }}
          label="Tax code"
          placeholder="Choose…"
          options={taxCodes.options}
          hint={(taxCode) =>
            taxCodes.loaded && taxCodes.options.length === 0
              ? "No tax codes are set up yet (Setup > Codes): invoices can't be issued until it's set."
              : (taxSuggestionHint(suggestion, taxCode) ?? taxCodeHint(taxCodes.options, taxCode))
          }
        />
        <Select
          name="currencyCode"
          listeners={{
            // US dollars are for US customers, unless the address says it is in Canada.
            onChange: ({ value }) =>
              value === "USD" &&
              countryOfRegion(form.getFieldValue("region")) !== "CA" &&
              form.setFieldValue("country", "US"),
          }}
          label="Currency"
          options={currencies}
          hint={(currencyCode) =>
            currencyCode === "USD"
              ? "Ordered and invoiced in US dollars, at the US$ selling divisor on Setup."
              : usCurrencyHint(country, currencyCode)
          }
        />
      </div>
      <FieldSet className="gap-4">
        <FieldLegend className="mb-0">Buyer</FieldLegend>
        <FieldDescription className="-mt-3">
          Who orders from us. Saved as the account's first contact.
        </FieldDescription>
        <div className="grid gap-4 sm:grid-cols-3">
          <Text
            name="buyerName"
            validators={{
              onChangeListenTo: ["buyerEmail", "buyerPhone"],
              onChange: buyerNameError,
            }}
            label="Buyer's name"
          />
          <Text
            name="buyerEmail"
            listeners={{ onBlur: showBuyerNameError }}
            label="Buyer's email"
            type="email"
          />
          <Text
            name="buyerPhone"
            listeners={{ onBlur: showBuyerNameError }}
            label="Buyer's phone"
            type="tel"
          />
        </div>
      </FieldSet>
      <FieldSet className="gap-4">
        <FieldLegend className="mb-0">Billing address (bill-to)</FieldLegend>
        <FieldDescription className="-mt-3">
          Invoices and quotes are addressed here.
        </FieldDescription>
        <Area
          name="address"
          label="Billing street address"
          description="One line per row, up to 4."
          rows={2}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Text name="city" label="City" />
          <RegionBox />
          <Text name="postcode" label="Billing postcode" transform={upperCase} />
          <Select
            name="country"
            validators={countryCheck()}
            label="Country"
            options={COUNTRY_OPTIONS}
          />
        </div>
        <Tick
          name="shipsToBilling"
          label="Ships to the billing address"
          description="Untick when the goods go somewhere else, such as a warehouse or plant."
        />
      </FieldSet>
      {!shipsToBilling && (
        <FieldSet className="gap-4">
          <FieldLegend className="mb-0">Ship-to address</FieldLegend>
          <FieldDescription>
            Saved as the default delivery address: new orders and quotes ship here and freight is
            priced to it. Add more on the record's Delivery addresses tab.
          </FieldDescription>
          <Text name="shipName" label="Site or consignee name" placeholder="The company's name" />
          <Area
            name="shipAddress"
            validators={{
              // A separate ship-to needs at least a street or a postcode.
              onSubmit: ({ value, fieldApi }) =>
                !fieldApi.form.getFieldValue("shipsToBilling") &&
                value.trim() === "" &&
                fieldApi.form.getFieldValue("shipPostcode").trim() === ""
                  ? "Enter where the goods ship to"
                  : undefined,
            }}
            label="Ship-to street address"
            description="One line per row, up to 4."
            rows={2}
          />
          <div className="grid gap-4 sm:grid-cols-[1fr_13rem_9rem]">
            <Text name="shipCity" label="City" />
            <Box name="shipRegion" validators={regionCheck(null)}>
              <RegionField postcode={shipPostcode} />
            </Box>
            <Text name="shipPostcode" label="Ship-to postcode" transform={upperCase} />
          </div>
        </FieldSet>
      )}
    </DialogForm>
  );
}
