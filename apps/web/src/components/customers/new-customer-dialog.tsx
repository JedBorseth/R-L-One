import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CreateCustomerInput, type Customer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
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
import { describeCustomerError, failureOf } from "./customer-meta";

const NO_REP = "__none";

/** What the dialog checks before it calls `createCustomer` (the server checks again). */
const NewCustomerForm = Schema.Struct({
  code: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "Use 1–10 letters or digits" }),
  ),
  name: Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty({ message: "Enter a name" })),
  accountType: Schema.Literals(["customer", "prospect"]),
  repCode: Schema.String,
  phone: Schema.String,
  email: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
  ),
  postcode: Schema.String,
});

const decodeInput = Schema.decodeUnknownSync(CreateCustomerInput);

/** "New customer" in the page header: a dialog that creates the account and opens it. */
export function NewCustomerDialog({
  onCreated,
}: {
  readonly onCreated: (customer: Customer) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="h-8">
          <PlusIcon />
          New customer
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New customer</DialogTitle>
          <DialogDescription>
            Open an account or a prospect. You can fill in the rest on its record.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <NewCustomerFields
            onCancel={() => setOpen(false)}
            onCreated={(customer) => {
              setOpen(false);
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
  // Codes the server said are taken; read by the code field's own check.
  const takenCodes = useRef(new Set<string>());
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: {
      code: "",
      name: "",
      accountType: "customer" as "customer" | "prospect",
      repCode: NO_REP,
      phone: "",
      email: "",
      postcode: "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(NewCustomerForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const payload = decodeInput({
        code: value.code,
        name: value.name.trim(),
        accountType: value.accountType,
        ...(value.repCode !== NO_REP ? { repCode: value.repCode } : {}),
        ...(value.phone.trim() ? { phone: value.phone.trim() } : {}),
        ...(value.email.trim() ? { email: value.email.trim() } : {}),
        ...(value.postcode.trim() ? { postcode: value.postcode.trim().toUpperCase() } : {}),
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
