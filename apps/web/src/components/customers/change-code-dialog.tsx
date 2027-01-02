import { type Customer, RenameCustomerInput } from "@rl-one/domain";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { toast } from "sonner";
import { recodeCustomerRecents } from "@/components/app/recent-records";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import { useSave } from "@/lib/use-save";
import { customersListKey, renameCustomerMutation } from "@/rpc/customers";
import { sayCustomerError } from "./customer-meta";
import { FormDialog } from "./record-dialogs";
import { boxesFor, DialogForm } from "./record-form";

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
  return (
    <FormDialog
      className="sm:max-w-md"
      trigger={
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Change code"
          title="Change code"
        >
          <PencilIcon className="size-3.5" />
        </Button>
      }
      title="Change account code"
      hint={
        <>
          For a code that was keyed wrong. {customer.name} keeps its contacts, items, quotes, orders
          and invoices, and takes the new code everywhere.
        </>
      }
    >
      {(close) => <ChangeCodeFields customer={customer} onDone={close} />}
    </FormDialog>
  );
}

const { Text } = boxesFor<typeof ChangeCodeForm.Type>();

function ChangeCodeFields({
  customer,
  onDone,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
}) {
  // The record's own queries are left alone: they are keyed by the old code, which is gone.
  const rename = useSave(renameCustomerMutation, [customersListKey], sayCustomerError);
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_staff" });
  const form = useAppForm({
    defaultValues: { newCode: "" },
    validators: { onChange: Schema.toStandardSchemaV1(ChangeCodeForm) },
    onSubmit: async ({ value }) => {
      const saved = await rename.run(decodeRename({ code: customer.code, newCode: value.newCode }));
      if (!saved) return;
      const { code } = saved.value;
      recodeCustomerRecents(user.id, customer.code, code);
      toast.success(`${customer.code} is now ${code}`);
      onDone();
      await navigate({ to: "/customers/$code", params: { code }, replace: true });
    },
  });

  return (
    <DialogForm form={form} error={rename.error} onCancel={onDone} save="Change code">
      <Text
        name="newCode"
        validators={{
          onChange: ({ value }) =>
            value === customer.code ? `The account is ${customer.code} already` : undefined,
        }}
        label="New account code"
        autoFocus
        autoComplete="off"
        maxLength={10}
        className="[&_input]:font-mono [&_input]:uppercase"
        transform={(v) => v.toUpperCase().replace(/[^A-Z0-9]/g, "")}
        description={`In place of ${customer.code}. Letters and digits, up to 10.`}
      />
    </DialogForm>
  );
}
