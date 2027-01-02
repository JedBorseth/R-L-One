import {
  type Contact,
  CreateContactInput,
  type CustomerCode,
  UpdateContactInput,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { UserPlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import {
  createContactMutation,
  customerKeys,
  deleteContactMutation,
  updateContactMutation,
} from "@/rpc/customers";
import { sayCustomerError } from "./customer-meta";
import { EditOrDelete, FormDialog, openButton } from "./record-dialogs";
import { boxesFor, filled, OptionalEmail, RecordForm, trimmed, valuesFrom } from "./record-form";

const ContactForm = Schema.Struct({
  forename: Schema.String,
  surname: Schema.String.check(Schema.isNonEmpty({ message: "Enter a last name" })),
  salutation: Schema.String,
  jobTitle: Schema.String,
  position: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: OptionalEmail,
  notes: Schema.String,
  excludeFromMailshots: Schema.Boolean,
  getsInvoices: Schema.Boolean,
  getsPriceLetters: Schema.Boolean,
  getsAcknowledgements: Schema.Boolean,
  getsPickupNotices: Schema.Boolean,
});
const { Text, Area, Tick } = boxesFor<typeof ContactForm.Type>();

const decodeCreate = Schema.decodeUnknownSync(CreateContactInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateContactInput);

const fullName = (c: { readonly forename: string; readonly surname: string }) =>
  [c.forename, c.surname].join(" ").trim();

/** "Add contact" on a customer's record. */
export function AddContactDialog({
  customerCode,
  customerName,
  trigger = openButton(UserPlusIcon, "Add contact"),
}: {
  readonly customerCode: CustomerCode;
  readonly customerName: string;
  readonly trigger?: ReactNode;
}) {
  return (
    <FormDialog
      trigger={trigger}
      className="sm:max-w-lg"
      title="Add contact"
      hint={<>A person at {endOn(customerName)}</>}
    >
      {(close) => <ContactFields customerCode={customerCode} onDone={close} />}
    </FormDialog>
  );
}

/** Edit and delete on a row of the customer's contacts. */
export function ContactActions({ contact }: { readonly contact: Contact }) {
  const { customerCode } = contact;
  const name = fullName(contact);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: stops row clicks reaching the table.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the buttons inside handle the keyboard.
    <div onClick={(e) => e.stopPropagation()}>
      <EditOrDelete
        label={`Actions for ${name}`}
        title="Contact actions"
        className="w-40"
        edit={{ title: "Edit contact", hint: name, className: "sm:max-w-lg" }}
        remove={{
          name,
          hint: "The contact is removed from the account. A contact named on an item can't be deleted.",
          done: name,
          id: contact.id,
          save: [deleteContactMutation, [customerKeys(customerCode).contacts], sayCustomerError],
        }}
      >
        {(close) => <ContactFields customerCode={customerCode} contact={contact} onDone={close} />}
      </EditOrDelete>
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
  const keys = [customerKeys(customerCode).contacts];
  const create = useSave(createContactMutation, keys, sayCustomerError);
  const update = useSave(updateContactMutation, keys, sayCustomerError);
  return (
    <RecordForm
      record={contact}
      valuesOf={(from: Contact | undefined) => valuesFrom(ContactForm, from, {})}
      schema={ContactForm}
      names={{ forename: "First name", surname: "Last name", getsInvoices: "Emails for invoices" }}
      onSave={(value, { changes }) =>
        contact
          ? update.run(decodeUpdate({ id: contact.id, ...changes(trimmed) }))
          : create.run(decodeCreate({ ...filled(trimmed(value)), customerCode }))
      }
      onSaved={(saved) => {
        toast.success(`${fullName(saved)} ${contact ? "saved" : "added"}`);
        onDone();
      }}
      error={create.error ?? update.error}
      onCancel={onDone}
      save={contact ? "Save" : "Add contact"}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Text name="forename" label="First name" autoFocus autoComplete="off" />
        <Text name="surname" label="Last name" autoComplete="off" />
        <Text name="salutation" label="Salutation" autoComplete="off" placeholder="Mr, Ms…" />
        <Text name="jobTitle" label="Job title" autoComplete="off" />
        <Text name="position" label="Position" autoComplete="off" />
        <Text name="phone" label="Phone" type="tel" autoComplete="off" />
        <Text name="mobile" label="Mobile" type="tel" autoComplete="off" />
        <Text name="fax" label="Fax" type="tel" autoComplete="off" />
        <Text
          name="email"
          label="Email"
          type="email"
          autoComplete="off"
          className="sm:col-span-2"
        />
        <Area name="notes" label="Notes" rows={2} className="sm:col-span-2" />
        <fieldset className="grid gap-2 sm:col-span-2">
          <legend className="mb-2 text-sm font-medium">Emails to offer this contact for</legend>
          <Tick name="getsInvoices" label="Invoices and credit notes" />
          <Tick name="getsAcknowledgements" label="Order acknowledgements" />
          <Tick name="getsPickupNotices" label="Ready for pickup" />
          <Tick name="getsPriceLetters" label="Price increase letters" />
        </fieldset>
        <Tick
          name="excludeFromMailshots"
          label="Leave out of mailshots"
          className="sm:col-span-2"
        />
      </div>
    </RecordForm>
  );
}
