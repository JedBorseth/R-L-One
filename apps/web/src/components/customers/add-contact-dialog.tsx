import { useAtomSet } from "@effect/atom-react";
import { CreateContactInput, type CustomerCode } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { UserPlusIcon } from "lucide-react";
import { useState } from "react";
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
import { createContactMutation, customerKeys } from "@/rpc/customers";
import { describeCustomerError, failureOf } from "./customer-meta";

const NewContactForm = Schema.Struct({
  forename: Schema.String,
  surname: Schema.String.check(Schema.isNonEmpty({ message: "Enter a last name" })),
  jobTitle: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  email: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
  ),
  notes: Schema.String,
});

const decodeInput = Schema.decodeUnknownSync(CreateContactInput);

/** "Add contact" on a customer's record. */
export function AddContactDialog({
  customerCode,
  customerName,
  trigger,
}: {
  readonly customerCode: CustomerCode;
  readonly customerName: string;
  readonly trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm" className="h-8">
            <UserPlusIcon />
            Add contact
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add contact</DialogTitle>
          <DialogDescription>A person at {customerName}.</DialogDescription>
        </DialogHeader>
        {open && <ContactFields customerCode={customerCode} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ContactFields({
  customerCode,
  onDone,
}: {
  readonly customerCode: CustomerCode;
  readonly onDone: () => void;
}) {
  const createContact = useAtomSet(createContactMutation, { mode: "promiseExit" });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {
      forename: "",
      surname: "",
      jobTitle: "",
      phone: "",
      mobile: "",
      email: "",
      notes: "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(NewContactForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const trimmed = Object.fromEntries(
        Object.entries(value)
          .map(([k, v]) => [k, v.trim()] as const)
          .filter(([, v]) => v !== ""),
      );
      const payload = decodeInput({ ...trimmed, customerCode });
      const exit = await createContact({
        payload,
        reactivityKeys: [customerKeys(customerCode).contacts],
      });
      if (exit._tag === "Success") {
        toast.success(`${[exit.value.forename, exit.value.surname].join(" ").trim()} added`);
        onDone();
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
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="forename">
          {(f) => <f.TextField label="First name" autoFocus autoComplete="off" />}
        </form.AppField>
        <form.AppField name="surname">
          {(f) => <f.TextField label="Last name" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="jobTitle">
          {(f) => <f.TextField label="Job title" className="sm:col-span-2" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="phone">
          {(f) => <f.TextField label="Phone" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="mobile">
          {(f) => <f.TextField label="Mobile" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="email">
          {(f) => (
            <f.TextField label="Email" type="email" className="sm:col-span-2" autoComplete="off" />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={2} className="sm:col-span-2" />}
        </form.AppField>
      </div>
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
          <form.SubmitButton>Add contact</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
