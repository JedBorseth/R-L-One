import { useAtomSet } from "@effect/atom-react";
import {
  type Contact,
  CreateContactInput,
  type CustomerCode,
  UpdateContactInput,
} from "@rl-one/domain";
import type * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { EllipsisIcon, PencilIcon, Trash2Icon, UserPlusIcon } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { endOn } from "@/lib/sentence";
import {
  createContactMutation,
  customerKeys,
  deleteContactMutation,
  updateContactMutation,
} from "@/rpc/customers";
import { describeCustomerError, failureOf } from "./customer-meta";

const ContactForm = Schema.Struct({
  forename: Schema.String,
  surname: Schema.String.check(Schema.isNonEmpty({ message: "Enter a last name" })),
  salutation: Schema.String,
  jobTitle: Schema.String,
  position: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
  ),
  notes: Schema.String,
  excludeFromMailshots: Schema.Boolean,
  getsInvoices: Schema.Boolean,
  getsPriceLetters: Schema.Boolean,
  getsAcknowledgements: Schema.Boolean,
  getsPickupNotices: Schema.Boolean,
});
type ContactForm = typeof ContactForm.Type;

const decodeCreate = Schema.decodeUnknownSync(CreateContactInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateContactInput);

const fullName = (c: { readonly forename: string; readonly surname: string }) =>
  [c.forename, c.surname].join(" ").trim();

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
          <DialogDescription>A person at {endOn(customerName)}</DialogDescription>
        </DialogHeader>
        {open && <ContactFields customerCode={customerCode} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** Edit and delete on a row of the customer's contacts. */
export function ContactActions({ contact }: { readonly contact: Contact }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const setOpen = (which: "edit" | "delete") => (open: boolean) => setDialog(open ? which : null);
  const name = fullName(contact);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: stops row clicks reaching the table.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the buttons inside handle the keyboard.
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for ${name}`}
            title="Contact actions"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "edit"} onOpenChange={setOpen("edit")}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit contact</DialogTitle>
            <DialogDescription>{name}</DialogDescription>
          </DialogHeader>
          {dialog === "edit" && (
            <ContactFields
              customerCode={contact.customerCode}
              contact={contact}
              onDone={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={setOpen("delete")}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {name}?</DialogTitle>
            <DialogDescription>
              The contact is removed from the account. A contact named on an item can't be deleted.
            </DialogDescription>
          </DialogHeader>
          {dialog === "delete" && (
            <DeleteContactFields contact={contact} onDone={() => setDialog(null)} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DeleteContactFields({
  contact,
  onDone,
}: {
  readonly contact: Contact;
  readonly onDone: () => void;
}) {
  const deleteContact = useAtomSet(deleteContactMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setFormError(null);
    const exit = await deleteContact({
      payload: { id: contact.id },
      reactivityKeys: [customerKeys(contact.customerCode).contacts],
    });
    setBusy(false);
    if (exit._tag === "Success") {
      toast.success(`${fullName(contact)} deleted`);
      onDone();
      return;
    }
    setFormError(describeCustomerError(failureOf(exit)));
  };
  return (
    <div className="grid gap-5">
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={remove}>
          Delete
        </Button>
      </DialogFooter>
    </div>
  );
}

function ContactFields({
  customerCode,
  contact,
  onDone,
}: {
  readonly customerCode: CustomerCode;
  readonly contact?: Contact;
  readonly onDone: () => void;
}) {
  const createContact = useAtomSet(createContactMutation, { mode: "promiseExit" });
  const updateContact = useAtomSet(updateContactMutation, { mode: "promiseExit" });
  const [formError, setFormError] = useState<string | null>(null);
  /** The contact as the form opened: only what is changed here is saved over it. */
  const [defaultValues] = useState<ContactForm>(() => ({
    forename: contact?.forename ?? "",
    surname: contact?.surname ?? "",
    salutation: contact?.salutation ?? "",
    jobTitle: contact?.jobTitle ?? "",
    position: contact?.position ?? "",
    phone: contact?.phone ?? "",
    mobile: contact?.mobile ?? "",
    fax: contact?.fax ?? "",
    email: contact?.email ?? "",
    notes: contact?.notes ?? "",
    excludeFromMailshots: contact?.excludeFromMailshots ?? false,
    getsInvoices: contact?.getsInvoices ?? false,
    getsPriceLetters: contact?.getsPriceLetters ?? false,
    getsAcknowledgements: contact?.getsAcknowledgements ?? false,
    getsPickupNotices: contact?.getsPickupNotices ?? false,
  }));
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(ContactForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const {
        excludeFromMailshots,
        getsInvoices,
        getsAcknowledgements,
        getsPickupNotices,
        getsPriceLetters,
        ...text
      } = value;
      const ticks = {
        excludeFromMailshots,
        getsInvoices,
        getsAcknowledgements,
        getsPickupNotices,
        getsPriceLetters,
      };
      const trimmed = Object.fromEntries(
        Object.entries(text).map(([k, v]) => [k, v.trim()] as const),
      );
      const reactivityKeys = [customerKeys(customerCode).contacts];
      const exit: Exit.Exit<Contact, unknown> = contact
        ? await updateContact({
            payload: decodeUpdate({
              id: contact.id,
              ...Object.fromEntries(
                Object.entries({ ...trimmed, ...ticks }).filter(
                  ([key, v]) => v !== defaultValues[key as keyof ContactForm],
                ),
              ),
            }),
            reactivityKeys,
          })
        : await createContact({
            payload: decodeCreate({
              ...Object.fromEntries(Object.entries(trimmed).filter(([, v]) => v !== "")),
              ...Object.fromEntries(Object.entries(ticks).filter(([, ticked]) => ticked)),
              customerCode,
            }),
            reactivityKeys,
          });
      if (exit._tag === "Success") {
        toast.success(`${fullName(exit.value)} ${contact ? "saved" : "added"}`);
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
        <form.AppField name="salutation">
          {(f) => <f.TextField label="Salutation" autoComplete="off" placeholder="Mr, Ms…" />}
        </form.AppField>
        <form.AppField name="jobTitle">
          {(f) => <f.TextField label="Job title" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="position">
          {(f) => <f.TextField label="Position" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="phone">
          {(f) => <f.TextField label="Phone" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="mobile">
          {(f) => <f.TextField label="Mobile" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="fax">
          {(f) => <f.TextField label="Fax" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="email">
          {(f) => (
            <f.TextField label="Email" type="email" autoComplete="off" className="sm:col-span-2" />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={2} className="sm:col-span-2" />}
        </form.AppField>
        <fieldset className="grid gap-2 sm:col-span-2">
          <legend className="mb-2 text-sm font-medium">Emails to offer this contact for</legend>
          <form.AppField name="getsInvoices">
            {(f) => <f.CheckboxField label="Invoices and credit notes" />}
          </form.AppField>
          <form.AppField name="getsAcknowledgements">
            {(f) => <f.CheckboxField label="Order acknowledgements" />}
          </form.AppField>
          <form.AppField name="getsPickupNotices">
            {(f) => <f.CheckboxField label="Ready for pickup" />}
          </form.AppField>
          <form.AppField name="getsPriceLetters">
            {(f) => <f.CheckboxField label="Price increase letters" />}
          </form.AppField>
        </fieldset>
        <form.AppField name="excludeFromMailshots">
          {(f) => <f.CheckboxField label="Leave out of mailshots" className="sm:col-span-2" />}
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
          <form.SubmitButton>{contact ? "Save" : "Add contact"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
