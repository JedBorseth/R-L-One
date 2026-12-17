import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CreateCustomerInput, type Customer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { salesCoordinatorCodesAtom, useDefaultCoordinator } from "@/components/app/use-my-defaults";
import { useAppForm } from "@/components/form";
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
import { taxCodeHint, useCurrencyOptions, useTaxCodeOptions } from "./code-choices";
import { describeCustomerError, failureOf } from "./customer-meta";

const NO_REP = "__none";
const NO_COORDINATOR = "__none";

const AddressText = Schema.String.check(
  Schema.makeFilter((s: string) => s.split("\n").filter((l) => l.trim()).length <= 4, {
    message: "At most 4 lines",
  }),
);
const RegionText = Schema.String.check(
  Schema.isPattern(/^([A-Za-z]{2})?$/, { message: "Two letters, like ON" }),
);

/** What the dialog checks before it calls `createCustomer` (the server checks again). */
const NewCustomerForm = Schema.Struct({
  code: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "Use 1–10 letters or digits" }),
  ),
  name: Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty({ message: "Enter a name" })),
  accountType: Schema.Literals(["customer", "prospect"]),
  repCode: Schema.String,
  salesCoordinatorCode: Schema.String,
  phone: Schema.String,
  email: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
  ),
  address: AddressText,
  city: Schema.String,
  region: RegionText,
  postcode: Schema.String,
  /** Goods go to the billing address; unticked, the ship-to fields make a delivery address. */
  shipsToBilling: Schema.Boolean,
  shipName: Schema.String,
  shipAddress: AddressText,
  shipCity: Schema.String,
  shipRegion: RegionText,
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
    ...(a.region.trim() ? { region: a.region.trim().toUpperCase() } : {}),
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
  const coordinators = AsyncResult.getOrElse(useAtomValue(salesCoordinatorCodesAtom), () => []);
  const defaultCoordinator = useDefaultCoordinator();
  const taxCodes = useTaxCodeOptions();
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
      repCode: NO_REP,
      salesCoordinatorCode: NO_COORDINATOR,
      phone: "",
      email: "",
      address: "",
      city: "",
      region: "",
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
        ...(value.salesCoordinatorCode !== NO_COORDINATOR
          ? { salesCoordinatorCode: value.salesCoordinatorCode }
          : {}),
        ...(value.phone.trim() ? { phone: value.phone.trim() } : {}),
        ...(value.email.trim() ? { email: value.email.trim() } : {}),
        ...addressPayload(value),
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
        reactivityKeys: [customersListKey, customerKeys(value.code).addresses],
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
      <div className="grid gap-4 sm:grid-cols-[1fr_6rem_9rem]">
        <form.AppField name={names.city}>
          {(field) => <field.TextField label="City" autoComplete="off" />}
        </form.AppField>
        <form.AppField name={names.region}>
          {(field) => (
            <field.TextField
              label="Province"
              autoComplete="off"
              maxLength={2}
              transform={(v) => v.toUpperCase()}
            />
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
      </div>
    </>
  );

  // A new account starts with the user's own sales coordinator (their preferences), once
  // those load, unless someone has picked one already.
  useEffect(() => {
    if (
      defaultCoordinator === undefined ||
      form.getFieldValue("salesCoordinatorCode") !== NO_COORDINATOR
    )
      return;
    form.setFieldValue("salesCoordinatorCode", defaultCoordinator, { dontUpdateMeta: true });
  }, [defaultCoordinator]);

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
        {coordinators.length > 0 && (
          <form.AppField name="salesCoordinatorCode">
            {(field) => (
              <field.SelectField
                label="Sales coordinator"
                options={[
                  { value: NO_COORDINATOR, label: "No sales coordinator" },
                  ...coordinators.map((c) => ({
                    value: c.code,
                    label: c.description ? `${c.description} (${c.code})` : c.code,
                  })),
                ]}
              />
            )}
          </form.AppField>
        )}
        <form.AppField name="phone">
          {(field) => <field.TextField label="Phone" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="email">
          {(field) => <field.TextField label="Email" type="email" autoComplete="off" />}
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
            <field.SelectField
              label="Tax code"
              placeholder="Choose…"
              options={taxCodes.options}
              description={
                taxCodes.loaded && taxCodes.options.length === 0
                  ? "No tax codes are set up yet (Setup > Codes): invoices can't be issued until it's set."
                  : taxCodeHint(taxCodes.options, field.state.value)
              }
            />
          )}
        </form.AppField>
        <form.AppField name="currencyCode">
          {(field) => <field.SelectField label="Currency" options={currencies} />}
        </form.AppField>
      </div>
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
