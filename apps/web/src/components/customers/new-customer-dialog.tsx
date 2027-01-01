import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  CreateCustomerInput,
  type Customer,
  countryOfRegion,
  MAX_NAME,
  type PipelineStage,
  regionCountryMismatch,
  regionToSave,
} from "@rl-one/domain";
import { pipelineStages } from "@rl-one/domain/literals";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { RegionField, regionCheck } from "@/components/region-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  createCustomerMutation,
  customerKeys,
  customersListKey,
  repCodesAtom,
} from "@/rpc/customers";
import {
  COUNTRY_OPTIONS,
  taxCodeHint,
  taxSuggestionHint,
  usCurrencyHint,
  useCurrencyOptions,
  useTaxCodeOptions,
  useTaxSuggestion,
} from "./code-choices";
import { describeCustomerError, failureOf, pipelineStageOptions } from "./customer-meta";
import { useMyRepCode } from "./rep-label";

const NO_REP = "__none";
const NO_STAGE = "__none";

const EmailText = Schema.String.check(
  Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
);
const AddressText = Schema.String.check(
  Schema.makeFilter((s: string) => s.split("\n").filter((l) => l.trim()).length <= 4, {
    message: "At most 4 lines",
  }),
);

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
  email: EmailText,
  buyerName: Schema.String,
  buyerEmail: EmailText,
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

/** The form fields of one address: the account's own (billing) one or the ship-to. */
interface AddressNames {
  readonly address: "address" | "shipAddress";
  readonly city: "city" | "shipCity";
  readonly region: "region" | "shipRegion";
  readonly postcode: "postcode" | "shipPostcode";
}
const BILLING: AddressNames = {
  address: "address",
  city: "city",
  region: "region",
  postcode: "postcode",
};
const SHIP_TO: AddressNames = {
  address: "shipAddress",
  city: "shipCity",
  region: "shipRegion",
  postcode: "shipPostcode",
};

const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** Only the parts of an address that were filled in. */
const addressPayload = (a: {
  readonly address: string;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
}) => {
  const lines = linesOf(a.address);
  return {
    ...(lines.length > 0 ? { addressLines: lines } : {}),
    ...(a.city.trim() ? { city: a.city.trim() } : {}),
    ...(a.region.trim() ? { region: regionToSave(a.region, "") } : {}),
    // A US state is in the US, never the CA every address used to be saved with.
    ...(countryOfRegion(a.region) === "US" ? { country: "US" } : {}),
    ...(a.postcode.trim() ? { postcode: a.postcode.trim().toUpperCase() } : {}),
  };
};

const decodeInput = Schema.decodeUnknownSync(CreateCustomerInput);

/** "New customer" in the page header, and the dialog it opens. */
export function NewCustomerButton({
  onCreated,
}: {
  readonly onCreated: (customer: Customer) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <NewCustomerDialog
      open={open}
      onOpenChange={setOpen}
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
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (customer: Customer) => void;
  /** The button that opens it, which takes the focus back when it closes. */
  readonly trigger?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New customer</DialogTitle>
          <DialogDescription>
            Open an account or a prospect. You can fill in the rest on its record.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <NewCustomerFields
            onCancel={() => onOpenChange(false)}
            onCreated={(customer) => {
              onOpenChange(false);
              onCreated(customer);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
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
  const reps = AsyncResult.getOrElse(useAtomValue(repCodesAtom), () => []);
  // A rep's own accounts start as theirs.
  const myRep = useMyRepCode();
  const taxCodes = useTaxCodeOptions();
  const suggestTax = useTaxSuggestion(taxCodes.options);
  /** The tax code last filled in from the address; "" while none has been. */
  const suggested = useRef("");
  const currencies = useCurrencyOptions("CAD");
  /** A customer account needs its tax code before its first invoice; a prospect can wait. */
  const taxCodeError = (taxCode: string, accountType: string) =>
    accountType === "customer" && taxCode === "" && taxCodes.options.length > 0
      ? "Pick the customer's tax code"
      : undefined;
  // Codes the server said are taken; read by the code field's own check.
  const takenCodes = useRef(new Set<string>());
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: {
      code: "",
      name: "",
      accountType: "customer" as "customer" | "prospect",
      repCode: myRep && reps.some((r) => r.code === myRep) ? myRep : NO_REP,
      pipelineStage: pipelineStages[0] as string,
      phone: "",
      email: "",
      buyerName: "",
      buyerEmail: "",
      buyerPhone: "",
      address: "",
      city: "",
      region: "",
      country: "CA",
      postcode: "",
      shipsToBilling: true,
      shipName: "",
      shipAddress: "",
      shipCity: "",
      shipRegion: "",
      shipPostcode: "",
      taxCode: "",
      currencyCode: "CAD",
    },
    validators: { onChange: Schema.toStandardSchemaV1(NewCustomerForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const payload = decodeInput({
        code: value.code,
        name: value.name.trim(),
        accountType: value.accountType,
        ...(value.repCode !== NO_REP ? { repCode: value.repCode } : {}),
        ...(value.accountType === "prospect" && value.pipelineStage !== NO_STAGE
          ? { pipelineStage: value.pipelineStage as PipelineStage }
          : {}),
        ...(value.phone.trim() ? { phone: value.phone.trim() } : {}),
        ...(value.email.trim() ? { email: value.email.trim() } : {}),
        ...(value.buyerName.trim()
          ? {
              buyer: {
                name: value.buyerName.trim(),
                email: value.buyerEmail.trim(),
                phone: value.buyerPhone.trim(),
              },
            }
          : {}),
        ...addressPayload(value),
        country: value.country,
        ...(value.taxCode ? { taxCode: value.taxCode } : {}),
        currencyCode: value.currencyCode,
        ...(value.shipsToBilling
          ? {}
          : {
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
  /** A US account (a US state, or trading in US dollars): its country is US. */
  const followUs = () => form.setFieldValue("country", "US");

  /** Street lines, city, province and postcode of the billing address or the ship-to. */
  const addressInputs = (label: string, names: AddressNames) => (
    <>
      <form.AppField
        name={names.address}
        validators={{
          // A separate ship-to needs at least a street or a postcode.
          onSubmit: ({ value, fieldApi }) =>
            names === SHIP_TO &&
            !fieldApi.form.getFieldValue("shipsToBilling") &&
            value.trim() === "" &&
            fieldApi.form.getFieldValue("shipPostcode").trim() === ""
              ? "Enter where the goods ship to"
              : undefined,
        }}
      >
        {(field) => (
          <field.TextareaField
            label={`${label} street address`}
            description="One line per row, up to 4."
            rows={2}
          />
        )}
      </form.AppField>
      <div
        className={
          names === BILLING
            ? "grid gap-4 sm:grid-cols-2"
            : "grid gap-4 sm:grid-cols-[1fr_13rem_9rem]"
        }
      >
        <form.AppField name={names.city}>
          {(field) => <field.TextField label="City" autoComplete="off" />}
        </form.AppField>
        <form.AppField
          name={names.region}
          validators={regionCheck(names === BILLING ? "country" : null)}
        >
          {() => (
            <form.Subscribe selector={(s) => [s.values.country, s.values[names.postcode]] as const}>
              {([country, postcode]) =>
                names === BILLING ? (
                  <RegionField
                    country={country}
                    onCountry={(c) => form.setFieldValue("country", c)}
                    postcode={postcode}
                  />
                ) : (
                  <RegionField postcode={postcode} />
                )
              }
            </form.Subscribe>
          )}
        </form.AppField>
        <form.AppField name={names.postcode}>
          {(field) => (
            <field.TextField
              label={`${label} postcode`}
              autoComplete="off"
              transform={(v) => v.toUpperCase()}
            />
          )}
        </form.AppField>
        {names === BILLING && (
          <form.AppField
            name="country"
            validators={{
              onChangeListenTo: ["region"],
              onChange: ({ value, fieldApi }) =>
                regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined,
              onSubmit: ({ value, fieldApi }) =>
                regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined,
            }}
          >
            {(field) => <field.SelectField label="Country" options={COUNTRY_OPTIONS} />}
          </form.AppField>
        )}
      </div>
    </>
  );

  /** A buyer's email or phone belongs to someone: ask who. */
  const buyerNameError = ({
    value,
    fieldApi,
  }: {
    readonly value: string;
    readonly fieldApi: {
      readonly form: { getFieldValue: (name: "buyerEmail" | "buyerPhone") => string };
    };
  }) =>
    value.trim() === "" &&
    (fieldApi.form.getFieldValue("buyerEmail").trim() !== "" ||
      fieldApi.form.getFieldValue("buyerPhone").trim() !== "")
      ? "Enter the buyer's name"
      : undefined;
  /** A field shows its error once touched: the name counts as touched after the other two. */
  const showBuyerNameError = () =>
    form.setFieldMeta("buyerName", (meta) => ({ ...meta, isTouched: true }));

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
        <form.AppField
          name="code"
          validators={{
            onChange: ({ value }) =>
              takenCodes.current.has(value) ? "That account code is already taken" : undefined,
          }}
        >
          {(field) => (
            <field.TextField
              label="Code"
              autoFocus
              autoComplete="off"
              maxLength={10}
              placeholder="ACME01"
              className="[&_input]:font-mono [&_input]:uppercase"
              transform={(v) => v.toUpperCase().replace(/[^A-Z0-9]/g, "")}
            />
          )}
        </form.AppField>
        <form.AppField name="name">
          {(field) => <field.TextField label="Name" autoComplete="off" />}
        </form.AppField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="accountType">
          {(field) => (
            <field.SelectField
              label="Type"
              options={[
                { value: "customer", label: "Customer" },
                { value: "prospect", label: "Prospect" },
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="repCode">
          {(field) => (
            <field.SelectField
              label="Rep"
              options={[
                { value: NO_REP, label: "No rep" },
                ...reps.map((r) => ({
                  value: r.code,
                  label: r.description ? `${r.description} (${r.code})` : r.code,
                })),
              ]}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values.accountType}>
          {(accountType) =>
            accountType === "prospect" && (
              <form.AppField name="pipelineStage">
                {(field) => (
                  <field.SelectField
                    label="Stage"
                    options={[{ value: NO_STAGE, label: "None" }, ...pipelineStageOptions]}
                  />
                )}
              </form.AppField>
            )
          }
        </form.Subscribe>
        <form.AppField name="phone">
          {(field) => <field.TextField label="Company phone" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="email">
          {(field) => <field.TextField label="Company email" type="email" autoComplete="off" />}
        </form.AppField>
        <form.AppField
          name="taxCode"
          validators={{
            onChangeListenTo: ["accountType"],
            onChange: ({ value, fieldApi }) =>
              taxCodeError(value, fieldApi.form.getFieldValue("accountType")),
            onSubmit: ({ value, fieldApi }) =>
              taxCodeError(value, fieldApi.form.getFieldValue("accountType")),
          }}
        >
          {(field) => (
            <form.Subscribe
              selector={({ values }) =>
                suggestTax({ region: values.region, country: values.country })
              }
            >
              {(suggestion) => (
                <field.SelectField
                  label="Tax code"
                  placeholder="Choose…"
                  options={taxCodes.options}
                  description={
                    taxCodes.loaded && taxCodes.options.length === 0
                      ? "No tax codes are set up yet (Setup > Codes): invoices can't be issued until it's set."
                      : (taxSuggestionHint(suggestion, field.state.value) ??
                        taxCodeHint(taxCodes.options, field.state.value))
                  }
                />
              )}
            </form.Subscribe>
          )}
        </form.AppField>
        <form.AppField
          name="currencyCode"
          listeners={{
            // US dollars are for US customers, unless the address says it is in Canada.
            onChange: ({ value }) =>
              value === "USD" &&
              countryOfRegion(form.getFieldValue("region")) !== "CA" &&
              followUs(),
          }}
        >
          {(field) => (
            <form.Subscribe selector={(s) => s.values.country}>
              {(country) => (
                <field.SelectField
                  label="Currency"
                  options={currencies}
                  description={
                    field.state.value === "USD"
                      ? "Ordered and invoiced in US dollars, at the US$ selling divisor on Setup."
                      : usCurrencyHint(country, field.state.value)
                  }
                />
              )}
            </form.Subscribe>
          )}
        </form.AppField>
      </div>
      <FieldSet className="gap-4">
        <FieldLegend className="mb-0">Buyer</FieldLegend>
        <FieldDescription className="-mt-3">
          Who orders from us. Saved as the account's first contact.
        </FieldDescription>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField
            name="buyerName"
            validators={{
              onChangeListenTo: ["buyerEmail", "buyerPhone"],
              onChange: buyerNameError,
            }}
          >
            {(field) => <field.TextField label="Buyer's name" autoComplete="off" />}
          </form.AppField>
          <form.AppField name="buyerEmail" listeners={{ onBlur: showBuyerNameError }}>
            {(field) => <field.TextField label="Buyer's email" type="email" autoComplete="off" />}
          </form.AppField>
          <form.AppField name="buyerPhone" listeners={{ onBlur: showBuyerNameError }}>
            {(field) => <field.TextField label="Buyer's phone" type="tel" autoComplete="off" />}
          </form.AppField>
        </div>
      </FieldSet>
      <FieldSet className="gap-4">
        <FieldLegend className="mb-0">Billing address (bill-to)</FieldLegend>
        <FieldDescription className="-mt-3">
          Invoices and quotes are addressed here.
        </FieldDescription>
        {addressInputs("Billing", BILLING)}
        <form.AppField name="shipsToBilling">
          {(field) => (
            <field.CheckboxField
              label="Ships to the billing address"
              description="Untick when the goods go somewhere else, such as a warehouse or plant."
            />
          )}
        </form.AppField>
      </FieldSet>
      <form.Subscribe selector={(s) => s.values.shipsToBilling}>
        {(shipsToBilling) =>
          !shipsToBilling && (
            <FieldSet className="gap-4">
              <FieldLegend className="mb-0">Ship-to address</FieldLegend>
              <FieldDescription>
                Saved as the default delivery address: new orders and quotes ship here and freight
                is priced to it. Add more on the record's Delivery addresses tab.
              </FieldDescription>
              <form.AppField name="shipName">
                {(field) => (
                  <field.TextField
                    label="Site or consignee name"
                    autoComplete="off"
                    placeholder="The company's name"
                  />
                )}
              </form.AppField>
              {addressInputs("Ship-to", SHIP_TO)}
            </FieldSet>
          )
        }
      </form.Subscribe>
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Add customer</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
