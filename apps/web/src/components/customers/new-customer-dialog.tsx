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
import { createCustomerMutation, customersListKey, repCodesAtom } from "@/rpc/customers";
import { useCurrencyOptions, useTaxCodeOptions } from "./code-choices";
import { describeCustomerError, failureOf } from "./customer-meta";

const NO_REP = "__none";
const NO_COORDINATOR = "__none";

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
  postcode: Schema.String,
  taxCode: Schema.String,
  currencyCode: Schema.String,
});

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
      <DialogContent className="sm:max-w-lg">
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
      postcode: "",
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
        ...(value.postcode.trim() ? { postcode: value.postcode.trim().toUpperCase() } : {}),
        ...(value.taxCode ? { taxCode: value.taxCode } : {}),
        currencyCode: value.currencyCode,
      });
      const exit = await createCustomer({ payload, reactivityKeys: [customersListKey] });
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
        <form.AppField name="postcode">
          {(field) => (
            <field.TextField
              label="Postcode"
              autoComplete="off"
              transform={(v) => v.toUpperCase()}
            />
          )}
        </form.AppField>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Email"
              type="email"
              autoComplete="off"
              className="sm:col-span-2"
            />
          )}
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
                  : "Zero-rated for an exempt customer."
              }
            />
          )}
        </form.AppField>
        <form.AppField name="currencyCode">
          {(field) => <field.SelectField label="Currency" options={currencies} />}
        </form.AppField>
      </div>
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
