import { useAtomSet } from "@effect/atom-react";
import { type Customer, RenameCustomerInput } from "@rl-one/domain";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { recodeCustomerRecents } from "@/components/app/recent-records";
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
import { customersListKey, renameCustomerMutation } from "@/rpc/customers";
import { describeCustomerError, failureOf } from "./customer-meta";

/** What the dialog checks before it calls `renameCustomer` (the server checks again). */
const ChangeCodeForm = Schema.Struct({
  newCode: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "Use 1–10 letters or digits" }),
  ),
});

const decodeRename = Schema.decodeUnknownSync(RenameCustomerInput);

/**
 * "Change code" beside the code on a customer's record: for a code keyed wrong. The old system
 * deletes the account and keys it again; here the account keeps everything and takes the new
 * code (docs/departures.md, "Account codes can change").
 */
export function ChangeCodeDialog({ customer }: { readonly customer: Customer }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Change code"
          title="Change code"
        >
          <PencilIcon className="size-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change account code</DialogTitle>
          <DialogDescription>
            For a code that was keyed wrong. {customer.name} keeps its contacts, items, quotes,
            orders and invoices, and takes the new code everywhere.
          </DialogDescription>
        </DialogHeader>
        {open && <ChangeCodeFields customer={customer} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ChangeCodeFields({
  customer,
  onDone,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
}) {
  const rename = useAtomSet(renameCustomerMutation, { mode: "promiseExit" });
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_staff" });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { newCode: "" },
    validators: { onChange: Schema.toStandardSchemaV1(ChangeCodeForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      // The record's own queries are left alone: they are keyed by the old code, which is gone.
      const exit = await rename({
        payload: decodeRename({ code: customer.code, newCode: value.newCode }),
        reactivityKeys: [customersListKey],
      });
      if (exit._tag === "Success") {
        recodeCustomerRecents(user.id, customer.code, exit.value.code);
        toast.success(`${customer.code} is now ${exit.value.code}`);
        onDone();
        await navigate({
          to: "/customers/$code",
          params: { code: exit.value.code },
          replace: true,
        });
        return;
      }
      setFormError(describeCustomerError(failureOf(exit)));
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
      <form.AppField
        name="newCode"
        validators={{
          onChange: ({ value }) =>
            value === customer.code ? `The account is ${customer.code} already` : undefined,
        }}
      >
        {(f) => (
          <f.TextField
            label="New account code"
            autoFocus
            autoComplete="off"
            maxLength={10}
            className="[&_input]:font-mono [&_input]:uppercase"
            transform={(v) => v.toUpperCase().replace(/[^A-Z0-9]/g, "")}
            description={`In place of ${customer.code}. Letters and digits, up to 10.`}
          />
        )}
      </form.AppField>
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Change code</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
