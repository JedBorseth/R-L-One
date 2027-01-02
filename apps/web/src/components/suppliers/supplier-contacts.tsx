import {
  CreateSupplierContactInput,
  type SupplierContact,
  UpdateSupplierContactInput,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { StarIcon, UserPlusIcon } from "lucide-react";
import { toast } from "sonner";
import {
  EditOrDelete,
  FormDialog,
  openButton,
  useChange,
} from "@/components/customers/record-dialogs";
import {
  boxesFor,
  filled,
  OptionalEmail,
  RecordForm,
  trimmed,
  valuesFrom,
} from "@/components/customers/record-form";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import {
  createSupplierContactAtom,
  deleteSupplierContactAtom,
  supplierKey,
  updateSupplierContactAtom,
} from "@/rpc/suppliers";

const ContactForm = Schema.Struct({
  salutation: Schema.String,
  forename: Schema.String,
  surname: Schema.String.check(Schema.isPattern(/\S/, { message: "Enter a last name" })),
  jobTitle: Schema.String,
  contactCode: Schema.String.check(Schema.isMaxLength(6, { message: "At most 6 characters" })),
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: OptionalEmail,
  notes: Schema.String,
  isMain: Schema.Boolean,
  isRemittance: Schema.Boolean,
  getsPurchaseOrders: Schema.Boolean,
  getsQuoteRequests: Schema.Boolean,
});
const { Text, Area, Tick } = boxesFor<typeof ContactForm.Type>();

const decodeCreate = Schema.decodeUnknownSync(CreateSupplierContactInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateSupplierContactInput);

export const contactName = (c: {
  readonly salutation?: string;
  readonly forename: string;
  readonly surname: string;
}) => [c.salutation, c.forename, c.surname].filter(Boolean).join(" ");

/** "Add contact" on a supplier's page. */
export function AddSupplierContactDialog({
  supplierCode,
  supplierName,
  firstContact,
}: {
  readonly supplierCode: string;
  readonly supplierName: string;
  /** The supplier has no contacts yet: the new one starts as the main contact. */
  readonly firstContact: boolean;
}) {
  return (
    <FormDialog
      trigger={openButton(UserPlusIcon, "Add contact")}
      className="sm:max-w-lg"
      title="Add contact"
      hint={<>A person at {endOn(supplierName)}</>}
    >
      {(close) => (
        <ContactFields supplierCode={supplierCode} startAsMain={firstContact} onDone={close} />
      )}
    </FormDialog>
  );
}

/** Edit, make main and delete on a row of the supplier's contacts. */
export function SupplierContactActions({ contact }: { readonly contact: SupplierContact }) {
  const { id, supplierCode, isMain } = contact;
  const keys = [supplierKey(supplierCode)];
  const change = useChange(updateSupplierContactAtom, keys);
  const name = contactName(contact);
  return (
    <EditOrDelete
      label={`Actions for ${name}`}
      title="Contact actions"
      className="w-44"
      edit={{ title: "Edit contact", hint: name, className: "sm:max-w-lg" }}
      more={
        !isMain && [
          StarIcon,
          "Make main contact",
          () => change({ id, isMain: true }, `${name} is now the main contact`),
        ]
      }
      remove={{
        name,
        hint: "The contact is removed from the supplier.",
        done: name,
        id,
        save: [deleteSupplierContactAtom, keys],
      }}
    >
      {(close) => <ContactFields supplierCode={supplierCode} contact={contact} onDone={close} />}
    </EditOrDelete>
  );
}

function ContactFields({
  supplierCode,
  contact,
  startAsMain = false,
  onDone,
}: {
  readonly supplierCode: string;
  readonly contact?: SupplierContact;
  readonly startAsMain?: boolean;
  readonly onDone: () => void;
}) {
  const keys = [supplierKey(supplierCode)];
  const create = useSave(createSupplierContactAtom, keys);
  const update = useSave(updateSupplierContactAtom, keys);
  return (
    <RecordForm
      record={contact}
      valuesOf={(from: SupplierContact | undefined) =>
        valuesFrom(ContactForm, from, { isMain: from?.isMain ?? startAsMain })
      }
      schema={ContactForm}
      names={{ forename: "First name", surname: "Last name", isMain: "Main contact" }}
      onSave={(value, { changes }) =>
        contact
          ? update.run(decodeUpdate({ id: contact.id, ...changes(trimmed) }))
          : create.run(decodeCreate({ ...filled(trimmed(value)), supplierCode }))
      }
      onSaved={(saved) => {
        toast.success(`${contactName(saved)} ${contact ? "saved" : "added"}`);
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
        <Text name="phone" label="Phone" type="tel" autoComplete="off" />
        <Text name="mobile" label="Mobile" type="tel" autoComplete="off" />
        <Text name="fax" label="Fax" type="tel" autoComplete="off" />
        <Text name="email" label="Email" type="email" autoComplete="off" />
        <Text
          name="contactCode"
          label="Contact code"
          autoComplete="off"
          maxLength={6}
          className="font-mono"
          description="Up to 6 characters."
        />
        <Area name="notes" label="Notes" rows={2} className="sm:col-span-2" />
        <Tick
          name="getsPurchaseOrders"
          label="Gets purchase orders"
          description="Offered when a PO is emailed, in place of the supplier's own address."
          className="sm:col-span-2"
        />
        <Tick
          name="getsQuoteRequests"
          label="Gets quote requests"
          description="Offered when a request for prices is emailed."
          className="sm:col-span-2"
        />
        <Tick
          name="isMain"
          label="Main contact"
          description="Replaces the supplier's current main contact."
          className="sm:col-span-2"
        />
        <Tick
          name="isRemittance"
          label="Remittances"
          description="Who we tell when we pay them."
          className="sm:col-span-2"
        />
      </div>
    </RecordForm>
  );
}
